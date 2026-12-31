mod destinations;
mod environment;
mod snapshot;
use arcavin_agent_protocol::*;
use arcavin_connectors::SourceConfig;
use serde::{Deserialize, de::DeserializeOwned};
use std::{env, fs, path::PathBuf, time::Duration};
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    server_url: String,
    ca_file: PathBuf,
    identity_file: PathBuf,
    enrollment_file: PathBuf,
    #[serde(default)]
    sources: Vec<SourceConfig>,
}
#[tokio::main]
async fn main() {
    if run().await.is_err() {
        eprintln!("Agent stopped: check local configuration and TLS files.");
        std::process::exit(1)
    }
}
async fn post<T: DeserializeOwned>(
    client: &reqwest::Client,
    url: &str,
    body: &impl serde::Serialize,
) -> Result<T, ()> {
    let mut request = client.post(url).json(body);
    if url.ends_with("/agent/v1/poll") {
        // Earlier gateways reject unknown JSON fields but ignore extension headers.
        request = request
            .header(transfer::HEADER, transfer::VERSION.to_string())
            .header(transfer::INCREMENTAL_HEADER, "1");
        for (_, header) in transfer::CAPABILITIES {
            request = request.header(header, "1");
        }
    }
    receive(request, 600_000).await
}
async fn receive<T: DeserializeOwned>(
    request: reqwest::RequestBuilder,
    limit: usize,
) -> Result<T, ()> {
    let mut r = request.send().await.map_err(|_| ())?;
    if !r.status().is_success() {
        return Err(());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = r.chunk().await.map_err(|_| ())? {
        if bytes.len() + chunk.len() > limit {
            return Err(());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| ())
}
async fn run() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt().with_env_filter("warn").init();
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let path = env::var("ARCAVIN_AGENT_CONFIG")?;
    let mut config: Config = serde_json::from_slice(&fs::read(path)?)?;
    let mut inventory = environment::load(
        &mut config.sources,
        env::vars_os().filter_map(|(key, value)| {
            let key = key.into_string().ok()?;
            (key.starts_with("ARCAVIN_SOURCE_") || key == "ARCAVIN_AUTO_REGISTER_SOURCES")
                .then(|| (key, value.into_string().unwrap_or_default()))
        }),
    )?;
    let mut recovery = None;
    let mut receipt = None;
    let mut comparison = None;
    let (destinations, policies) = destinations::load(&config.sources)?;
    let mut rejected = Vec::new();
    let url = reqwest::Url::parse(&config.server_url)?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
        || config.sources.len() > 32
        || config.sources.iter().any(|s| !s.valid())
    {
        return Err("Invalid agent configuration".into());
    }
    let mut names = std::collections::BTreeSet::new();
    if config.sources.iter().any(|s| !names.insert(&s.name)) {
        return Err("Duplicate source".into());
    }
    let client = reqwest::Client::builder()
        .http1_only()
        .no_proxy()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .tls_certs_only([reqwest::Certificate::from_pem(&fs::read(&config.ca_file)?)?])
        .identity(reqwest::Identity::from_pem(&fs::read(
            &config.identity_file,
        )?)?)
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(10))
        .build()?;
    let endpoint = |path: &str| format!("{}agent/v1/{path}", url.as_str());
    let mut failures = 0u32;
    loop {
        if let Some(items) = inventory.as_mut() {
            environment::observe(items, &config.sources);
        }
        let offers = destinations.borrow().clone();
        let response = post::<PollResponse>(
            &client,
            &endpoint("poll"),
            &Poll {
                comparison: comparison.clone(),
                destinations: offers,
                inventory: inventory.clone(),
                protocol_version: PROTOCOL_VERSION,
            },
        )
        .await;
        match response {
            Ok(response) => {
                if policies.iter().any(|p| p.pilot)
                    && let Ok(task) = post::<Option<PilotTask>>(
                        &client,
                        &endpoint("pilot"),
                        &PilotPoll {
                            receipt: receipt.clone(),
                        },
                    )
                    .await
                {
                    receipt = if let Some(task) = task {
                        Some(destinations::publish(&policies, task).await)
                    } else {
                        None
                    };
                }
                if policies.iter().any(|p| p.pilot)
                    && let Ok(task) = post::<Option<ComparisonTask>>(
                        &client,
                        &endpoint("recovery"),
                        &RecoveryPoll {
                            receipt: recovery.clone(),
                        },
                    )
                    .await
                {
                    recovery = if let Some(job) = task {
                        Some(destinations::compare(&policies, job, true).await)
                    } else {
                        None
                    };
                }
                comparison = if let Some(job) = response.comparison {
                    Some(destinations::compare(&policies, job, false).await)
                } else {
                    None
                };
                failures = 0;
                if response.rejected_aliases != rejected {
                    rejected = response.rejected_aliases;
                    if !rejected.is_empty() {
                        tracing::warn!(
                            "Source registration conflict. Check aliases, names and capacity."
                        )
                    }
                }
                if let Some(task) = response.snapshot
                    && response.transfer == Some(transfer::Reply::ContractV1)
                {
                    let source = config.sources.iter().find(|s| {
                        s.name == task.local_source
                            && matches!(&task.open.message,transfer::Message::Open{plan} if plan.connector==s.connector)
                            && inventory
                                .iter()
                                .flatten()
                                .find(|ad| ad.local_name == s.name)
                                .map(|ad| ad.target_digest.as_str())
                                == task.target_digest.as_deref()
                    });
                    snapshot::execute(&client, &endpoint("transfer"), source, task).await;
                }
                if let Some(task) = response.task {
                    if task.protocol_version != PROTOCOL_VERSION || !task.operation.valid() {
                        continue;
                    }
                    let output = if let Some(source) = config.sources.iter().find(|s| {
                        s.name == task.local_source
                            && s.connector == task.connector
                            && inventory
                                .iter()
                                .flatten()
                                .find(|ad| ad.local_name == s.name)
                                .map(|ad| ad.target_digest.as_str())
                                == task.target_digest.as_deref()
                    }) {
                        arcavin_connectors::execute(source, &task.operation).await
                    } else {
                        Output::Error {
                            code: ConnectorError::SourceDenied,
                        }
                    };
                    let completion = Completion {
                        protocol_version: PROTOCOL_VERSION,
                        id: task.id,
                        lease_token: task.lease_token,
                        output,
                    };
                    // Exact completion replay is safe. Unconfirmed work is otherwise reclaimed by lease.
                    if post::<()>(&client, &endpoint("complete"), &completion)
                        .await
                        .is_err()
                    {
                        let _ = post::<()>(&client, &endpoint("complete"), &completion).await;
                    }
                }
            }
            Err(_) => {
                failures = failures.saturating_add(1);
                // Poll first on every start: an enrollment response lost in transit does not
                // require replaying the consumed token or persisting a new agent secret.
                if let Ok(token) = fs::read_to_string(&config.enrollment_file) {
                    let _ = post::<Enrolled>(
                        &client,
                        &endpoint("enroll"),
                        &Enrollment {
                            protocol_version: PROTOCOL_VERSION,
                            token: token.trim().into(),
                        },
                    )
                    .await;
                }
                if failures == 1 {
                    tracing::warn!("Agent connection unavailable; retrying with bounded backoff");
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(if failures == 0 {
            500
        } else {
            1000 * u64::from(failures.min(15))
        }))
        .await;
    }
}

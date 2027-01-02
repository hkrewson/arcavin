//! Independent local policy. Never route destination connections through source jobs.
use arcavin_agent_protocol::{Connector, DestinationOffer, TableRef};
use arcavin_connectors::outbound::{Endpoint, file_identity};
use arcavin_connectors::{NetworkSource, Password, SourceConfig};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs, path::PathBuf, time::Duration};
use tokio::sync::watch;

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    #[serde(default)]
    pub pilot: bool,
    alias: String,
    #[serde(default)]
    connector: Connector,
    #[serde(default)]
    database_file: PathBuf,
    #[serde(skip)]
    file_id: Option<(u64, u64)>,
    #[serde(default)]
    host: String,
    #[serde(default)]
    port: u16,
    #[serde(default)]
    database: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    password_file: PathBuf,
    #[serde(default)]
    ca_file: PathBuf,
    table: TableRef,
    insert: bool,
    update: bool,
}
impl Config {
    fn offer(&self) -> DestinationOffer {
        let target = if self.connector == Connector::Sqlite {
            serde_json::json!([self.connector, self.database_file, self.file_id, self.table])
        } else {
            serde_json::json!([
                self.connector,
                self.host,
                self.port,
                self.database,
                self.username,
                self.table
            ])
        };
        let relation = if self.connector == Connector::Sqlite {
            serde_json::json!([
                self.connector,
                self.database_file,
                self.table.table.to_ascii_lowercase()
            ])
        } else if self.connector == Connector::Mysql {
            serde_json::json!([
                self.connector,
                self.host.to_ascii_lowercase(),
                self.port,
                self.database.to_lowercase(),
                self.table.table.to_lowercase()
            ])
        } else {
            serde_json::json!([
                self.connector,
                self.host.to_ascii_lowercase(),
                self.port,
                self.database,
                self.table
            ])
        };
        DestinationOffer {
            connector: self.connector,
            schema_digest: None,
            pilot: self.pilot,
            columns: vec![],
            relation_digest: Some(
                Sha256::digest(relation.to_string())
                    .iter()
                    .map(|b| format!("{b:02x}"))
                    .collect(),
            ),
            alias: self.alias.clone(),
            target_digest: Sha256::digest(target.to_string())
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect(),
            table: self.table.clone(),
            insert: self.insert,
            update: self.update,
            verified: false,
        }
    }
    fn connection(&self) -> Endpoint {
        if self.connector == Connector::Sqlite {
            return Endpoint::File(self.database_file.clone(), self.file_id);
        }
        Endpoint::Network(
            self.connector,
            NetworkSource {
                host: self.host.clone(),
                port: self.port,
                database: self.database.clone(),
                username: self.username.clone(),
                password: Password::File(self.password_file.clone()),
                ca: Some(self.ca_file.clone()),
            },
        )
    }
    async fn probe(&self) -> DestinationOffer {
        let mut offer = self.offer();
        let connection = self.connection();
        if let Ok(Ok(Some((columns, digest)))) =
            tokio::time::timeout(Duration::from_secs(4), connection.verify(&offer)).await
        {
            offer.schema_digest = digest;
            offer.columns = columns;
            if offer.valid() {
                offer.verified = true
            } else {
                offer.schema_digest = None;
                offer.columns.clear()
            }
        }
        offer
    }
}

// Credentials can be supplied through a URL file or environment sources.
// Compare locally, never include the values in an error or offer.
fn shares_reader(c: &Config, source: &SourceConfig) -> bool {
    if c.connector == Connector::Sqlite || source.connector == Connector::Sqlite {
        return false;
    }
    let writer = Password::File(c.password_file.clone()).read();
    let overlaps = |user: &str, password: Option<String>| {
        c.username.eq_ignore_ascii_case(user) || (writer.is_some() && writer == password)
    };
    if let Some(reader) = &source.network {
        return matches!(&reader.password,Password::File(path) if path==&c.password_file)
            || overlaps(&reader.username, reader.password.read());
    }
    let Some(path) = &source.database_url_file else {
        return true;
    };
    if path == &c.password_file {
        return true;
    }
    let Some(url) = fs::read_to_string(path)
        .ok()
        .and_then(|v| reqwest::Url::parse(v.trim()).ok())
    else {
        return true;
    };
    let decode = |s: &str| {
        percent_encoding::percent_decode_str(s)
            .decode_utf8_lossy()
            .into_owned()
    };
    overlaps(&decode(url.username()), url.password().map(decode))
}

fn parse(bytes: &[u8], sources: &[SourceConfig]) -> Result<Vec<Config>, &'static str> {
    let invalid = "Invalid destination configuration";
    let mut configs: Vec<Config> = serde_json::from_slice(bytes).map_err(|_| invalid)?;
    for c in &mut configs {
        if c.connector == Connector::Sqlite {
            let path = &c.database_file;
            if !c.host.is_empty()
                || c.port != 0
                || !c.database.is_empty()
                || !c.username.is_empty()
                || !c.password_file.as_os_str().is_empty()
                || !c.ca_file.as_os_str().is_empty()
                || c.table.schema != "main"
                || path.parent() != Some(std::path::Path::new("/outbound"))
                || path.extension() != Some(std::ffi::OsStr::new("sqlite"))
            {
                return Err(invalid);
            }
            c.file_id = Some(file_identity(path).ok_or(invalid)?);
            if sources
                .iter()
                .filter_map(|s| s.database_file.as_ref())
                .any(|source| source == path || file_identity(source) == c.file_id)
            {
                return Err(invalid);
            }
        } else if !c.database_file.as_os_str().is_empty()
            || c.connector == Connector::Mysql && c.table.schema != c.database
        {
            return Err(invalid);
        }
    }
    let mut aliases = HashSet::new();
    if configs.len() > 16
        || configs.iter().any(|c| {
            !c.offer().valid()
                || !aliases.insert(&c.alias)
                || sources
                    .iter()
                    .any(|s| s.name == c.alias || shares_reader(c, s))
                || (c.connector != Connector::Sqlite
                    && (c.port == 0
                        || c.host.is_empty()
                        || !c.host.bytes().all(|b| {
                            b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b':')
                        })
                        || [&c.database, &c.username].iter().any(|v| {
                            v.is_empty() || v.len() > 63 || v.chars().any(char::is_control)
                        })
                        || !c.password_file.is_absolute()
                        || !c.ca_file.is_absolute()
                        || c.password_file == c.ca_file))
        })
    {
        return Err(invalid);
    }
    Ok(configs)
}
type Inventory = (watch::Receiver<Vec<DestinationOffer>>, Vec<Config>);
pub fn load(sources: &[SourceConfig]) -> Result<Inventory, &'static str> {
    let (tx, rx) = watch::channel(vec![]);
    let Some(path) = std::env::var_os("ARCAVIN_DESTINATIONS_FILE") else {
        return Ok((rx, vec![]));
    };
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err("Expected absolute destination path");
    }
    let configs = parse(
        &fs::read(path).map_err(|_| "Missing destination configuration")?,
        sources,
    )?;
    tx.send_replace(configs.iter().map(Config::offer).collect());
    let policies = configs.clone();
    tokio::spawn(async move {
        loop {
            let mut tasks = tokio::task::JoinSet::new();
            for config in &configs {
                let config = config.clone();
                tasks.spawn(async move { config.probe().await });
            }
            let mut offers = Vec::new();
            while let Some(Ok(item)) = tasks.join_next().await {
                offers.push(item)
            }
            tx.send_replace(offers);
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
    Ok((rx, policies))
}
use arcavin_agent_protocol::{ComparisonReply, ComparisonTask};
pub async fn compare(configs: &[Config], job: ComparisonTask, recovery: bool) -> ComparisonReply {
    let mut reply = ComparisonReply {
        token: job.token,
        rows: None,
    };
    let mut declared = job.input.offer.clone();
    declared.verified = false;
    declared.schema_digest = None;
    declared.columns.clear();
    if let Some(c) = configs
        .iter()
        .find(|c| (!recovery || c.pilot) && c.offer() == declared)
    {
        reply.rows = tokio::time::timeout(
            Duration::from_secs(5),
            c.connection().compare(&job.input, recovery),
        )
        .await
        .ok()
        .and_then(Result::ok)
        .flatten();
    }
    reply
}

use arcavin_agent_protocol::{PilotOutcome, PilotReceipt, PilotTask};
pub async fn publish(configs: &[Config], task: PilotTask) -> PilotReceipt {
    let mut declared = task.comparison.offer.clone();
    declared.verified = false;
    declared.schema_digest = None;
    declared.columns.clear();
    let outcome = if let Some(c) = configs.iter().find(|c| c.pilot && c.offer() == declared) {
        tokio::time::timeout(Duration::from_secs(8), c.connection().publish(&task))
            .await
            .unwrap_or(PilotOutcome::Unknown)
    } else {
        PilotOutcome::Failed
    };
    PilotReceipt {
        token: task.token,
        outcome,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> serde_json::Value {
        serde_json::json!({"alias":"catalog","host":"warehouse.internal","port":5432,"database":"reporting","username":"publisher","password_file":"/private/credential","ca_file":"/private/root","table":{"schema":"public","table":"volumes"},"insert":true,"update":false})
    }
    #[test]
    fn separate_reader_identity() {
        let mut source: SourceConfig = serde_json::from_value(
            serde_json::json!({"name":"read","tables":[{"schema":"public","table":"catalog"}]}),
        )
        .unwrap();
        source.network = Some(NetworkSource {
            host: "source".into(),
            port: 5432,
            database: "other".into(),
            username: "publisher".into(),
            password: Password::Value("fixture".into()),
            ca: None,
        });
        let bytes = serde_json::to_vec(&vec![sample()]).unwrap();
        assert!(parse(&bytes, std::slice::from_ref(&source)).is_err());
        let network = source.network.as_mut().unwrap();
        network.username = "reader".into();
        network.password = Password::File("/private/credential".into());
        assert!(parse(&bytes, &[source]).is_err());
    }
    #[test]
    fn credentials_stay_local_and_identity_changes_invalidate_approval() {
        let mut cfg: Config = serde_json::from_value(sample()).unwrap();
        let original = cfg.offer();
        let wire = serde_json::to_string(&original).unwrap();
        for private in [
            "warehouse.internal",
            "reporting",
            "publisher",
            "private",
            "credential",
            "ca_file",
        ] {
            assert!(!wire.contains(private))
        }
        cfg.password_file = "/private/new".into();
        assert_eq!(original.target_digest, cfg.offer().target_digest);
        cfg.username = "new_publisher".into();
        assert_ne!(original.target_digest, cfg.offer().target_digest);
    }
    #[test]
    fn publishing_requires_a_local_opt_in() {
        let mut cfg: Config = serde_json::from_value(sample()).unwrap();
        let prior = cfg.offer();
        assert!(!prior.pilot);
        assert!(serde_json::to_value(&prior).unwrap().get("pilot").is_none());
        cfg.pilot = true;
        assert!(cfg.offer().pilot);
        assert!(prior != cfg.offer());
    }
    #[test]
    fn policy_rejects_ambiguous_or_unsafe_settings() {
        for (field, value) in [
            ("password", serde_json::json!("inline")),
            ("password_file", serde_json::json!("relative")),
            ("insert", serde_json::json!(false)),
            ("host", serde_json::json!("/socket")),
            ("delete", serde_json::json!(true)),
        ] {
            let mut item = sample();
            item[field] = value;
            assert!(parse(&serde_json::to_vec(&[item]).unwrap(), &[]).is_err());
        }
        assert!(parse(&serde_json::to_vec(&[sample(), sample()]).unwrap(), &[]).is_err());
    }
}

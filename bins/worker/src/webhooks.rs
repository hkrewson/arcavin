//! Only the explicitly started dispatcher reads the operator's routing file.
use arcavin_managed::automations::{Delivery, DeliveryOutcome, claim_delivery, finish_delivery};
use reqwest::{Client, Url};
use ring::hmac;
use serde::Deserialize;
use sqlx::PgPool;
use std::{
    net::{Ipv4Addr, SocketAddr},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Route {
    workspace_id: Uuid,
    destination: String,
    secret_ref: String,
    key_hex: String,
    url: String,
    ipv4: Ipv4Addr,
    #[serde(default)]
    allow_private: bool,
    ca_pem: Option<String>,
}
fn endpoint(route: &Route) -> Option<(Client, Url, hmac::Key)> {
    let url = Url::parse(&route.url).ok()?;
    let host = url.domain()?;
    let ip = route.ipv4;
    if url.scheme() != "https"
        || !host.contains('.')
        || host.ends_with('.')
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.query().is_some()
        || ip.is_loopback()
        || ip.is_link_local()
        || (ip.is_private() && !route.allow_private)
        || ip.octets()[0] == 0
        || ip.octets()[0] >= 224
        || matches!(
            ip.octets(),
            [100, 64..=127, _, _] | [192, 0, 0, _] | [198, 18..=19, _, _] | [168, 63, 129, 16]
        )
    {
        return None;
    }
    let mut key = [0u8; 32];
    hex::decode_to_slice(&route.key_hex, &mut key).ok()?;
    let mut builder = Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .resolve(
            host,
            SocketAddr::new(ip.into(), url.port_or_known_default()?),
        )
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(8));
    if let Some(pem) = &route.ca_pem {
        builder = builder.tls_certs_only([reqwest::Certificate::from_pem(pem.as_bytes()).ok()?]);
    }
    Some((
        builder.build().ok()?,
        url,
        hmac::Key::new(hmac::HMAC_SHA256, &key),
    ))
}
async fn send(job: &Delivery, path: &str) -> Option<DeliveryOutcome> {
    let routes: Vec<Route> = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    let mut matching = routes
        .iter()
        .filter(|r| r.workspace_id == job.workspace && r.destination == job.action.destination);
    let route = matching.next()?;
    if matching.next().is_some() || route.secret_ref != job.action.secret_ref {
        return None;
    }
    let (client, url, key) = endpoint(route)?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_secs()
        .to_string();
    let mut mac = hmac::Context::with_key(&key);
    mac.update(stamp.as_bytes());
    mac.update(b".");
    mac.update(&job.body);
    let signature = format!("v1={}", hex::encode(mac.sign().as_ref()));
    let result = client
        .post(url)
        .header("Content-Type", "application/json")
        .header("Idempotency-Key", job.id.to_string())
        .header("X-Arcavin-Timestamp", stamp)
        .header("X-Arcavin-Signature", signature)
        .body(job.body.clone())
        .send()
        .await;
    Some(match result {
        Ok(response) => DeliveryOutcome::Response(response.status().as_u16()),
        Err(_) => DeliveryOutcome::Transport,
    })
}

pub async fn dispatch(pool: &PgPool, once: bool) -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::var("ARCAVIN_WEBHOOK_ROUTES_FILE")
        .map_err(|_| "Missing webhook routing file setting")?;
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    loop {
        if !arcavin_metadata::schema_ready(pool).await {
            if once {
                return Err("Database schema is not ready".into());
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
            continue;
        }
        let worked = if let Some(job) = claim_delivery(pool).await? {
            let result = send(&job, &path)
                .await
                .unwrap_or(DeliveryOutcome::Unconfigured);
            finish_delivery(pool, &job, result).await?;
            true
        } else {
            false
        };
        if once {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(if worked { 250 } else { 1500 })).await;
    }
}

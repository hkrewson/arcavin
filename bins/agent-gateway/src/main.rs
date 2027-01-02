use hyper_util::{rt::TokioIo, service::TowerToHyperService};
use rustls::{RootCertStore, ServerConfig, server::WebPkiClientVerifier};
use sqlx::postgres::PgPoolOptions;
use std::{env, fs, io::BufReader, sync::Arc, time::Duration};
use tokio_rustls::TlsAcceptor;
#[tokio::main]
async fn main() {
    if run().await.is_err() {
        eprintln!(
            "Agent gateway stopped: check TLS files, bind address and database configuration."
        );
        std::process::exit(1)
    }
}
async fn run() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt().with_env_filter("info").init();
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let _ = provider.as_ref().clone().install_default();
    let cert = fs::read(env::var("ARCAVIN_TLS_CERT_FILE")?)?;
    let key = fs::read(env::var("ARCAVIN_TLS_KEY_FILE")?)?;
    let ca = fs::read(env::var("ARCAVIN_CLIENT_CA_FILE")?)?;
    let certs = rustls_pemfile::certs(&mut BufReader::new(cert.as_slice()))
        .collect::<Result<Vec<_>, _>>()?;
    let key = rustls_pemfile::private_key(&mut BufReader::new(key.as_slice()))?
        .ok_or("Missing private key")?;
    let mut roots = RootCertStore::empty();
    for cert in rustls_pemfile::certs(&mut BufReader::new(ca.as_slice())) {
        roots.add(cert?)?;
    }
    let verifier =
        WebPkiClientVerifier::builder_with_provider(Arc::new(roots), provider.clone()).build()?;
    let mut config = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()?
        .with_client_cert_verifier(verifier)
        .with_single_cert(certs, key)?;
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    let acceptor = TlsAcceptor::from(Arc::new(config));
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(2))
        .connect_lazy(&env::var("DATABASE_URL")?)?;
    let restricted: bool = sqlx::query_scalar(
        "SELECT current_user='arcavin_gateway'
      AND NOT pg_has_role(current_user,'arcavin_app','MEMBER')
      AND NOT pg_has_role(current_user,'arcavin_migrator','MEMBER')
      AND NOT has_any_column_privilege(current_user,'metadata.accounts','SELECT,INSERT,UPDATE')
      AND NOT has_column_privilege(current_user,'metadata.access_tokens','token_hash','SELECT')",
    )
    .fetch_one(&pool)
    .await?;
    if !restricted {
        return Err("Restricted gateway identity required".into());
    }
    let app = arcavin_api::agent_router(pool);
    let listener = tokio::net::TcpListener::bind(
        env::var("ARCAVIN_AGENT_BIND").unwrap_or_else(|_| "127.0.0.1:8443".into()),
    )
    .await?;
    let slots = Arc::new(tokio::sync::Semaphore::new(128));
    tracing::info!("mTLS agent listener started");
    loop {
        let (socket, _) = listener.accept().await?;
        let Ok(permit) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let acceptor = acceptor.clone();
        let app = app.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let Ok(Ok(tls)) =
                tokio::time::timeout(Duration::from_secs(5), acceptor.accept(socket)).await
            else {
                return;
            };
            let Some(cert) = tls.get_ref().1.peer_certificates().and_then(|c| c.first()) else {
                return;
            };
            let identity = arcavin_agents::CertificateIdentity(arcavin_agents::hash(cert.as_ref()));
            let app = app.layer(axum::Extension(identity));
            // One request per validated handshake bounds certificate lifetime and slow clients.
            let _ = tokio::time::timeout(
                Duration::from_secs(15),
                hyper::server::conn::http1::Builder::new()
                    .keep_alive(false)
                    .serve_connection(TokioIo::new(tls), TowerToHyperService::new(app)),
            )
            .await;
        });
    }
}

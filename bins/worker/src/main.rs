mod webhooks;
use sqlx::postgres::PgPoolOptions;
use std::{env, time::Duration};
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt().with_env_filter("info").init();
    let url = env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is required")?;
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(2))
        .connect_lazy(&url)
        .map_err(|_| "Invalid database configuration")?;
    if let Some(flag) = env::args().find(|a| a == "--webhooks" || a == "--webhook-once") {
        return webhooks::dispatch(&pool, flag == "--webhook-once").await;
    }
    if let Some(mode) = env::args().find(|v| v == "--scripts" || v == "--script-once") {
        let path = "/ipc/runner.sock";
        if mode == "--script-once" {
            if !arcavin_metadata::schema_ready(&pool).await {
                return Err("Database schema is not ready".into());
            }
            arcavin_managed::automations::run_script_once(&pool, path).await?;
        } else {
            tokio::select! {()=automations(&pool,Some(path))=>{},()=shutdown()=>{}}
        }
        pool.close().await;
        return Ok(());
    }
    if env::args().any(|a| a == "--automation-once") {
        if !arcavin_metadata::schema_ready(&pool).await {
            return Err("Database schema is not ready".into());
        }
        arcavin_managed::automations::run_once(&pool).await?;
        return Ok(());
    }
    if env::args().any(|a| a == "--sync-once") {
        if !arcavin_metadata::schema_ready(&pool).await {
            return Err("Database schema is not ready".into());
        }
        arcavin_managed::sync::run_once(&pool).await?;
        return Ok(());
    }
    tracing::info!("Arcavin background worker started");
    tokio::select! {
        ()=run(&pool)=>{},
        ()=automations(&pool,None)=>{},
        ()=shutdown()=>{}
    }
    // Dropping a page rolls back its transaction. Its lease expires for recovery.
    pool.close().await;
    Ok(())
}
async fn run(pool: &sqlx::PgPool) {
    loop {
        let delay = if !arcavin_metadata::schema_ready(pool).await {
            Duration::from_secs(2)
        } else {
            if !matches!(
                tokio::time::timeout(
                    Duration::from_secs(20),
                    arcavin_managed::sync::run_once(pool)
                )
                .await,
                Ok(Ok(_))
            ) {
                tracing::warn!("Synchronization deferred; durable work will retry");
            }
            match tokio::time::timeout(
                Duration::from_secs(20),
                arcavin_managed::jobs::run_once(pool),
            )
            .await
            {
                Ok(Ok(true)) => Duration::from_millis(10),
                Ok(Ok(false)) => Duration::from_millis(500),
                _ => {
                    tracing::warn!("Calculation deferred; durable work will retry");
                    Duration::from_secs(2)
                }
            }
        };
        tokio::time::sleep(delay).await;
    }
}
async fn automations(pool: &sqlx::PgPool, socket: Option<&str>) {
    loop {
        let delay = if !arcavin_metadata::schema_ready(pool).await {
            2000
        } else {
            match tokio::time::timeout(Duration::from_secs(15), async {
                match socket {
                    Some(path) => arcavin_managed::automations::run_script_once(pool, path).await,
                    None => arcavin_managed::automations::run_once(pool).await,
                }
            })
            .await
            {
                Ok(Ok(true)) => 10,
                Ok(Ok(false)) => 500,
                _ => {
                    tracing::warn!("Automation work deferred");
                    2000
                }
            }
        };
        tokio::time::sleep(Duration::from_millis(delay)).await;
    }
}
async fn shutdown() {
    let interrupt = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {()=interrupt=>{},()=terminate=>{}}
}

use sqlx::postgres::PgPoolOptions;
use std::{env, path::Path, time::Duration};
#[tokio::main]
async fn main() {
    if let Err(message) = run().await {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
async fn run() -> Result<(), String> {
    let args: Vec<String> = env::args().collect();
    if !matches!(
        args.get(1).map(String::as_str),
        Some("migrate" | "bootstrap" | "owner-code")
    ) {
        return Err(
            "Usage: arcavin-admin migrate | bootstrap <new-token-file> | owner-code <new-file>"
                .into(),
        );
    }
    let url =
        env::var("MIGRATION_DATABASE_URL").map_err(|_| "MIGRATION_DATABASE_URL is required")?;
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(5))
        .after_connect(|conn, _| {
            Box::pin(async move {
                sqlx::query("SET search_path TO metadata, public")
                    .execute(conn)
                    .await?;
                Ok(())
            })
        })
        .connect(&url)
        .await
        .map_err(|_| "Administrative database connection failed (details redacted)")?;
    if args[1] == "migrate" {
        arcavin_metadata::MIGRATOR.run(&pool).await.map_err(|_|"Migration failed: inspect schema permissions or migration checksums; no raw database error is logged")?;
        println!("Metadata migrations are current.");
    } else if args[1] == "owner-code" {
        let file = args.get(2).ok_or("owner-code requires a new file")?;
        arcavin_metadata::accounts::owner_code(&pool, Path::new(file))
            .await
            .map_err(
                |_| "Code unavailable. Check the schema, single human owner and new file path.",
            )?;
        println!("One-time owner code written. It expires in 30 minutes.");
    } else {
        let path = args.get(2).ok_or("bootstrap requires a new output file")?;
        arcavin_metadata::bootstrap(&pool,Path::new(path)).await.map_err(|_|"Bootstrap refused or failed: requires an empty workspace catalog and a new writable token file")?;
        println!(
            "Owner initialized. The seven-day token was written to the requested private file; it is not logged."
        );
    }
    pool.close().await;
    Ok(())
}

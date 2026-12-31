//! A destination owns a dedicated connection. Dropping it never returns a
//! partially executed transaction or a named lock to a pool.
use super::*;
use sha2::{Digest, Sha256};
use sqlx::{MySqlConnection, SqliteConnection};
use std::{collections::BTreeSet, path::Path};
mod schema;
mod write;

type Result<T> = std::result::Result<T, sqlx::Error>;
type Schema = (Vec<DestinationColumn>, Option<String>);

pub enum Endpoint {
    Network(Connector, NetworkSource),
    File(PathBuf, Option<(u64, u64)>),
}
enum Db {
    Mysql(MySqlConnection),
    Sqlite(SqliteConnection),
}
#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Read,
    Write,
    Recover,
}

#[cfg(unix)]
pub fn file_identity(path: &Path) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    let m = std::fs::symlink_metadata(path).ok()?;
    (m.is_file() && m.nlink() == 1 && path.canonicalize().ok()? == path)
        .then_some((m.dev(), m.ino()))
}
#[cfg(not(unix))]
pub fn file_identity(_: &Path) -> Option<(u64, u64)> {
    None
}

fn quote(s: &str) -> String {
    format!("`{}`", s.replace('`', "``"))
}
fn table(o: &DestinationOffer) -> String {
    format!("{}.{}", quote(&o.table.schema), quote(&o.table.table))
}
fn digest(value: &str) -> Option<String> {
    Some(
        Sha256::digest(value.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect(),
    )
}
fn denied() -> sqlx::Error {
    sqlx::Error::Protocol("Destination policy mismatch".into())
}
impl Endpoint {
    fn same_file(&self) -> bool {
        match self {
            Self::File(path, id) => id.is_some() && file_identity(path) == *id,
            _ => true,
        }
    }
    async fn open(&self, o: &DestinationOffer, mode: Mode) -> Result<Db> {
        if !o.valid() || mode != Mode::Read && !o.pilot {
            return Err(denied());
        }
        match self {
            Self::File(path, _)
                if o.connector == Connector::Sqlite
                    && o.table.schema == "main"
                    && self.same_file() =>
            {
                let mut db = sqlx::sqlite::SqliteConnectOptions::new()
                    .filename(path)
                    .create_if_missing(false)
                    .read_only(mode == Mode::Read)
                    .foreign_keys(true)
                    .pragma("trusted_schema", "OFF")
                    .busy_timeout(Duration::from_secs(2))
                    .disable_statement_logging()
                    .connect()
                    .await?;
                if !self.same_file() {
                    return Err(denied());
                }
                sqlx::query(if mode == Mode::Read {
                    "BEGIN"
                } else {
                    "BEGIN IMMEDIATE"
                })
                .execute(&mut db)
                .await?;
                if mode != Mode::Write {
                    sqlx::query("PRAGMA query_only=ON").execute(&mut db).await?;
                }
                Ok(Db::Sqlite(db))
            }
            Self::Network(Connector::Mysql, n)
                if o.connector == Connector::Mysql && n.database == o.table.schema =>
            {
                let mut db = sqlx::mysql::MySqlConnectOptions::new()
                    .host(&n.host)
                    .port(n.port)
                    .username(&n.username)
                    .database(&n.database)
                    .password(&n.password.read().ok_or_else(denied)?)
                    .ssl_ca(n.ca.as_ref().ok_or_else(denied)?)
                    .ssl_mode(sqlx::mysql::MySqlSslMode::VerifyIdentity)
                    .charset("utf8mb4")
                    .disable_statement_logging()
                    .connect()
                    .await?;
                for sql in [
                    "SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,NO_ENGINE_SUBSTITUTION'",
                    "SET SESSION innodb_lock_wait_timeout=2",
                    "SET SESSION lock_wait_timeout=2",
                    "SET SESSION max_execution_time=3000",
                    "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ",
                ] {
                    sqlx::raw_sql(sql).execute(&mut db).await?;
                }
                if mode != Mode::Read {
                    let lock = sqlx::query_scalar::<_, i64>("SELECT GET_LOCK(?,0)")
                        .bind(o.relation_digest.as_ref().ok_or_else(denied)?)
                        .fetch_one(&mut db)
                        .await?;
                    if lock != 1 {
                        return Err(denied());
                    }
                }
                sqlx::raw_sql(if mode == Mode::Write {
                    "START TRANSACTION READ WRITE"
                } else {
                    "START TRANSACTION READ ONLY"
                })
                .execute(&mut db)
                .await?;
                Ok(Db::Mysql(db))
            }
            _ => Err(denied()),
        }
    }
    pub async fn verify(&self, o: &DestinationOffer) -> Result<Option<Schema>> {
        if let Self::Network(Connector::Postgresql, n) = self {
            return Ok(verify_destination(n, o).await?.map(|v| (v, None)));
        }
        let mut db = self.open(o, Mode::Read).await?;
        Ok(Some(db.schema(o).await?))
    }
    pub async fn compare(&self, q: &Comparison, recovery: bool) -> Result<Option<Cells>> {
        if let Self::Network(Connector::Postgresql, n) = self {
            return if recovery {
                recover_destination(n, q).await
            } else {
                compare_destination(n, q).await
            };
        }
        let mode = if recovery { Mode::Recover } else { Mode::Read };
        let mut db = self.open(&q.offer, mode).await?;
        db.validate(q).await?;
        Ok(Some(db.read(q, false).await?))
    }
    pub async fn publish(&self, t: &PilotTask) -> PilotOutcome {
        if let Self::Network(Connector::Postgresql, n) = self {
            return super::publish(n, t).await;
        }
        self.execute(t).await.unwrap_or(PilotOutcome::Failed)
    }
}

fn key_parameter(q: &Comparison) -> &'static str {
    if q.offer.connector == Connector::Mysql
        && q.offer
            .columns
            .iter()
            .any(|c| c.primary_key && c.data_type != "text")
    {
        "CAST(? AS SIGNED)"
    } else {
        "?"
    }
}

impl Db {
    async fn validate(&mut self, q: &Comparison) -> Result<()> {
        let o = &q.offer;
        let (columns, hash) = self.schema(o).await?;
        if !o.verified
            || columns != o.columns
            || hash != o.schema_digest
            || q.keys.len() > 100
            || !(2..=64).contains(&q.columns.len())
            || q.keys.iter().collect::<BTreeSet<_>>().len() != q.keys.len()
            || q.columns.iter().collect::<BTreeSet<_>>().len() != q.columns.len()
            || columns.iter().filter(|c| c.primary_key).count() != 1
        {
            return Err(denied());
        }
        for (i, name) in q.columns.iter().enumerate() {
            if !columns.iter().any(|c| {
                c.name == *name
                    && c.primary_key == (i == 0)
                    && !c.generated
                    && matches!(
                        c.data_type.as_str(),
                        "text" | "int2" | "int4" | "int8" | "date"
                    )
                    && !(i == 0 && c.data_type == "date")
            }) {
                return Err(denied());
            }
        }
        Ok(())
    }
    async fn read(&mut self, q: &Comparison, lock: bool) -> Result<Cells> {
        if q.keys.is_empty() {
            return Ok(vec![]);
        }
        let mysql = matches!(self, Self::Mysql(_));
        let fields = q
            .columns
            .iter()
            .map(|name| {
                let col = quote(name);
                if mysql {
                    format!("LEFT(CAST({col} AS CHAR CHARACTER SET utf8mb4),4097)")
                } else {
                    format!(
                        "CASE WHEN {col}='' THEN '' ELSE substr(CAST({col} AS BLOB),1,4097) END"
                    )
                }
            })
            .collect::<Vec<_>>()
            .join(",");
        let suffix = if mysql && lock {
            if q.offer.update {
                " FOR UPDATE"
            } else {
                " FOR SHARE"
            }
        } else {
            ""
        };
        let sql = format!(
            "SELECT {fields} FROM {} WHERE {} IN ({}) LIMIT 101{suffix}",
            table(&q.offer),
            quote(&q.columns[0]),
            vec![key_parameter(q); q.keys.len()].join(",")
        );
        let mut rows = vec![];
        let mut size = 1;
        macro_rules! read {
            ($db:expr) => {{
                let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));
                for k in &q.keys {
                    query = query.bind(k)
                }
                let mut stream = query.fetch($db);
                while let Some(row) = stream.try_next().await? {
                    let cells = (0..q.columns.len())
                        .map(|i| row.try_get_unchecked::<Option<String>, _>(i))
                        .collect::<Result<Vec<_>>>()?;
                    size += 1 + serde_json::to_vec(&cells).map_err(|_| denied())?.len();
                    if size > 65536
                        || cells
                            .iter()
                            .flatten()
                            .any(|v| v.len() > 4096 || v.contains('\0'))
                        || cells[0].as_ref().is_none_or(|k| !q.keys.contains(k))
                    {
                        return Err(denied());
                    }
                    rows.push(cells)
                }
            }};
        }
        match self {
            Self::Mysql(db) => read!(db),
            Self::Sqlite(db) => read!(db),
        }
        rows.sort();
        Ok(rows)
    }
    async fn run(&mut self, sql: String, values: &[Option<String>]) -> Result<u64> {
        macro_rules! run {
            ($db:expr) => {{
                let mut stmt = sqlx::query(sqlx::AssertSqlSafe(sql));
                for value in values {
                    stmt = stmt.bind(value.as_deref())
                }
                stmt.execute($db).await?.rows_affected()
            }};
        }
        Ok(match self {
            Self::Mysql(db) => run!(db),
            Self::Sqlite(db) => run!(db),
        })
    }
}

//! Agent-local connectors. Structured requests, explicit table allowlist,
//! read-only sources, keyset paging and exact text wire values.
pub mod outbound;
mod pair_snapshot;
mod pilot;
pub use pilot::{publish, recover_destination};
mod catalog;
mod foreign_keys;
mod integer;
mod reader;
pub mod snapshot;
use arcavin_agent_protocol::*;
use futures_util::TryStreamExt;
use serde::Deserialize;
use sqlx::{
    ConnectOptions, Row,
    postgres::{PgConnectOptions, PgPoolOptions, PgSslMode},
};
use std::{collections::BTreeMap, path::PathBuf, str::FromStr, time::Duration};
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceConfig {
    pub reader_policy: Option<reader::ReaderPolicy>,
    pub name: String,
    #[serde(skip)]
    pub network: Option<NetworkSource>,
    #[serde(default)]
    pub connector: Connector,
    pub database_url_file: Option<PathBuf>,
    pub database_file: Option<PathBuf>,
    #[serde(default)]
    pub tables: Vec<TableRef>,
    #[serde(default)]
    pub schemas: Vec<String>,
    #[serde(default)]
    pub allow_plaintext: bool,
}
// Kept in process memory. This type intentionally has no Debug or Serialize.
pub struct NetworkSource {
    pub host: String,
    pub port: u16,
    pub database: String,
    pub username: String,
    pub password: Password,
    pub ca: Option<PathBuf>,
}
pub enum Password {
    Value(String),
    File(PathBuf),
}
impl Password {
    pub fn read(&self) -> Option<String> {
        let value = match self {
            Self::Value(v) => v.clone(),
            Self::File(p) => std::fs::read_to_string(p)
                .ok()?
                .trim_end_matches(['\r', '\n'])
                .to_owned(),
        };
        (!value.is_empty() && !value.contains('\0')).then_some(value)
    }
}
impl SourceConfig {
    pub fn valid(&self) -> bool {
        (match self.connector {
            Connector::Sqlite => {
                self.database_file.as_ref().is_some_and(|p| p.is_absolute())
                    && self.database_url_file.is_none()
                    && self.network.is_none()
                    && !self.allow_plaintext
                    && self.tables.iter().all(|t| t.schema == "main")
            }
            driver => {
                (self.database_url_file.is_some() ^ self.network.is_some())
                    && self.database_file.is_none()
                    && (driver == Connector::Postgresql || !self.allow_plaintext)
            }
        }) && !self.name.is_empty()
            && self.name.len() <= 120
            && (self.tables.is_empty() != self.schemas.is_empty())
            && self
                .reader_policy
                .as_ref()
                .is_none_or(reader::ReaderPolicy::valid)
            && catalog::valid_schemas(self)
            && self.tables.len() <= 100
            && self.tables.iter().all(valid_table)
    }
}
fn ident(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}
fn supported(t: &str) -> bool {
    matches!(
        t,
        "uuid"
            | "text"
            | "varchar"
            | "bpchar"
            | "int2"
            | "int4"
            | "int8"
            | "numeric"
            | "float4"
            | "float8"
            | "bool"
            | "date"
            | "timestamp"
            | "timestamptz"
            | "time"
            | "timetz"
            | "json"
            | "jsonb"
    )
}
async fn check_scope(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    config: &SourceConfig,
    table: &TableRef,
) -> Result<(), ConnectorError> {
    if !config.schemas.is_empty() && !sqlx::query_scalar::<_,bool>(
                "SELECT EXISTS (SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname=$2 AND NOT c.relispartition AND has_schema_privilege(n.oid,'USAGE'))"
            ).bind(&table.schema).bind(&table.table).fetch_one(&mut **tx).await.map_err(|_|ConnectorError::SourceUnavailable)? {
                return Err(ConnectorError::SourceDenied);
            }
    Ok(())
}
async fn describe(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    table: &TableRef,
) -> Result<DiscoveredTable, ConnectorError> {
    let rows=sqlx::query("SELECT a.attname,t.typname,tn.nspname AS type_schema,NOT a.attnotnull AS nullable,EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey)) AS primary_key,has_table_privilege(c.oid,'SELECT') AS can_read,has_table_privilege(c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') AS can_write FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid JOIN pg_catalog.pg_type t ON t.oid=a.atttypid JOIN pg_catalog.pg_namespace tn ON tn.oid=t.typnamespace WHERE n.nspname=$1 AND c.relname=$2 AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum LIMIT 101")
 .bind(&table.schema).bind(&table.table).fetch_all(&mut **tx).await.map_err(|_|ConnectorError::SourceUnavailable)?;
    if rows.is_empty() {
        return Err(ConnectorError::SourceDenied);
    }
    if rows.len() > 100 {
        return Err(ConnectorError::UnsupportedSchema);
    }
    if rows
        .iter()
        .any(|r| !r.get::<bool, _>("can_read") || r.get::<bool, _>("can_write"))
    {
        return Err(ConnectorError::SourceDenied);
    }
    let columns = rows
        .iter()
        .map(|r| Column {
            name: r.get("attname"),
            data_type: r.get("typname"),
            nullable: r.get("nullable"),
            primary_key: r.get("primary_key"),
        })
        .collect::<Vec<_>>();
    let pk = columns.iter().filter(|c| c.primary_key).collect::<Vec<_>>();
    let valid_key = pk.len() == 1
        && !pk[0].nullable
        && matches!(pk[0].data_type.as_str(), "uuid" | "int2" | "int4" | "int8");
    let mut unsupported_columns = rows
        .iter()
        .zip(&columns)
        .filter(|(r, c)| {
            r.get::<String, _>("type_schema") != "pg_catalog" || !supported(&c.data_type)
        })
        .map(|(_, c)| c.name.clone())
        .collect::<Vec<_>>();
    let readable = valid_key && unsupported_columns.is_empty();
    if !valid_key || unsupported_columns.contains(&pk[0].name) {
        unsupported_columns.clear()
    }
    Ok(DiscoveredTable {
        unsupported_columns,
        table: table.clone(),
        columns,
        readable,
    })
}
pub async fn execute(config: &SourceConfig, operation: &Operation) -> Output {
    if config
        .reader_policy
        .as_ref()
        .is_some_and(|p| !p.permits(operation))
    {
        return Output::Error {
            code: ConnectorError::SourceDenied,
        };
    }
    match tokio::time::timeout(Duration::from_secs(8), dispatch(config, operation)).await {
        Ok(Ok(output))
            if config
                .reader_policy
                .as_ref()
                .is_some_and(|p| !p.output(&output)) =>
        {
            Output::Error {
                code: ConnectorError::ResultTooLarge,
            }
        }
        Ok(Ok(output)) => output,
        Ok(Err(code)) => Output::Error { code },
        Err(_) => Output::Error {
            code: ConnectorError::QueryTimeout,
        },
    }
}
async fn dispatch(config: &SourceConfig, operation: &Operation) -> Result<Output, ConnectorError> {
    let Operation::Incremental {
        table,
        known,
        columns,
    } = operation
    else {
        return run(config, operation).await;
    };
    if !operation.valid() {
        return Err(ConnectorError::SourceDenied);
    }
    let mut result = run(
        config,
        &Operation::Snapshot {
            columns: columns.clone(),
            table: table.clone(),
        },
    )
    .await?;
    let Output::Snapshot {
        schema,
        rows,
        unchanged,
        ..
    } = &mut result
    else {
        return Err(ConnectorError::UnsupportedSchema);
    };
    let key = schema
        .columns
        .iter()
        .find(|c| c.primary_key)
        .ok_or(ConnectorError::UnsupportedSchema)?;
    let mut same = Vec::new();
    for row in std::mem::take(rows) {
        let id = row
            .get(&key.name)
            .and_then(Option::as_deref)
            .and_then(|s| source_key(&key.data_type, s))
            .ok_or(ConnectorError::UnsupportedSchema)?;
        if known.get(&id).is_some_and(|h| *h == row_hash(&row)) {
            same.push(id)
        } else {
            rows.push(row)
        }
    }
    *unchanged = Some(same);
    if serde_json::to_vec(&result)
        .map_err(|_| ConnectorError::SourceUnavailable)?
        .len()
        > MAX_RESULT_BYTES
    {
        return Err(ConnectorError::ResultTooLarge);
    }
    Ok(result)
}
// Build projections exclusively from the current catalog, before reading any row values.
fn project(mut schema: DiscoveredTable, op: &Operation) -> Result<DiscoveredTable, ConnectorError> {
    if let Some(selection) = op.columns() {
        if (!schema.readable && schema.unsupported_columns.is_empty())
            || !valid_projection(selection)
            || selection
                .iter()
                .any(|c| schema.unsupported_columns.contains(&c.name))
        {
            return Err(ConnectorError::UnsupportedSchema);
        }
        schema.readable = true;
        schema.unsupported_columns.clear();
        schema.columns = selection
            .iter()
            .map(|expected| {
                schema
                    .columns
                    .iter()
                    .find(|c| *c == expected)
                    .cloned()
                    .ok_or(ConnectorError::UnsupportedSchema)
            })
            .collect::<Result<_, _>>()?;
    }
    Ok(schema)
}
fn database_url(config: &SourceConfig) -> Result<String, ConnectorError> {
    let url = config
        .database_url_file
        .as_ref()
        .map(std::fs::read_to_string)
        .transpose()
        .map_err(|_| ConnectorError::SourceUnavailable)?
        .unwrap_or_default();
    Ok(url)
}
async fn postgres_read(
    config: &SourceConfig,
    url: &str,
) -> Result<(sqlx::PgPool, sqlx::Transaction<'static, sqlx::Postgres>), ConnectorError> {
    let options = if let Some(n) = &config.network {
        let mut opts = PgConnectOptions::new()
            .host(&n.host)
            .port(n.port)
            .database(&n.database)
            .username(&n.username)
            .password(&n.password.read().ok_or(ConnectorError::SourceUnavailable)?);
        if let Some(path) = &n.ca {
            opts = opts.ssl_root_cert(path);
        }
        opts
    } else {
        PgConnectOptions::from_str(url.trim()).map_err(|_| ConnectorError::SourceUnavailable)?
    }
    .ssl_mode(if config.allow_plaintext {
        PgSslMode::Disable
    } else {
        PgSslMode::VerifyFull
    })
    .application_name("arcavin-agent")
    .disable_statement_logging();
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(2))
        .connect_with(options)
        .await
        .map_err(|_| ConnectorError::SourceUnavailable)?;
    let mut tx = pool
        .begin()
        .await
        .map_err(|_| ConnectorError::SourceUnavailable)?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await
        .map_err(|_| ConnectorError::SourceUnavailable)?;
    sqlx::query("SET LOCAL statement_timeout='3s'")
        .execute(&mut *tx)
        .await
        .map_err(|_| ConnectorError::SourceUnavailable)?;
    sqlx::query("SET LOCAL lock_timeout='1s'")
        .execute(&mut *tx)
        .await
        .map_err(|_| ConnectorError::SourceUnavailable)?;
    let powerful:bool=sqlx::query_scalar("SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname=current_user").fetch_one(&mut *tx).await.map_err(|_|ConnectorError::SourceUnavailable)?;
    if powerful {
        return Err(ConnectorError::SourceDenied);
    }
    Ok((pool, tx))
}
fn wire_row(
    row: &sqlx::postgres::PgRow,
    schema: &DiscoveredTable,
) -> Result<transfer::Row, ConnectorError> {
    let mut values = BTreeMap::new();
    for column in &schema.columns {
        let value: Option<String> = row
            .try_get(column.name.as_str())
            .map_err(|_| ConnectorError::UnsupportedSchema)?;
        if value.as_ref().is_some_and(|v| v.len() > 4096) {
            return Err(ConnectorError::ResultTooLarge);
        }
        values.insert(column.name.clone(), value);
    }
    Ok(values)
}
async fn run(config: &SourceConfig, operation: &Operation) -> Result<Output, ConnectorError> {
    if !config.valid() || !operation.valid() {
        return Err(ConnectorError::SourceDenied);
    }
    if let Operation::Read { table, .. } | Operation::Snapshot { table, .. } = operation
        && !catalog::allowed(config, table)
    {
        return Err(ConnectorError::SourceDenied);
    }
    if let Operation::Relationships { tables } = operation
        && tables.iter().any(|t| !catalog::allowed(config, t))
    {
        return Err(ConnectorError::SourceDenied);
    }
    if config.connector == Connector::Sqlite {
        return integer::sqlite(config, operation).await;
    }
    let url = database_url(config)?;
    if config.connector == Connector::Mysql {
        return integer::mysql(config, operation, url.trim()).await;
    }
    let (pool, mut tx) = postgres_read(config, &url).await?;
    let output = match operation {
        Operation::Incremental { .. } => return Err(ConnectorError::SourceDenied),
        Operation::Relationships { tables } => {
            for table in tables {
                check_scope(&mut tx, config, table).await?;
            }
            foreign_keys::inspect!(tx, tables, describe, postgres)
        }
        Operation::Discover | Operation::DiscoverMore { .. } => {
            catalog::discover!(tx, config, operation, describe, postgres)
        }
        Operation::Read { .. } | Operation::Snapshot { .. } => {
            let (table, after, limit, snapshot) = match operation {
                Operation::Read {
                    table,
                    after,
                    limit,
                    ..
                } => (table, *after, *limit, false),
                Operation::Snapshot { table, .. } => (table, None, MAX_SNAPSHOT_ROWS as u32, true),
                _ => unreachable!(),
            };
            let marker:(String,String)=sqlx::query_as("SELECT pg_current_snapshot()::text,to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')").fetch_one(&mut *tx).await.map_err(|_|ConnectorError::SourceUnavailable)?;
            check_scope(&mut tx, config, table).await?;
            let schema = project(describe(&mut tx, table).await?, operation)?;
            if !schema.readable {
                return Err(ConnectorError::UnsupportedSchema);
            }
            let key = schema
                .columns
                .iter()
                .find(|c| c.primary_key)
                .ok_or(ConnectorError::UnsupportedSchema)?;
            let pk = &key.name;
            let uuid_key = key.data_type == "uuid";
            let cursor_type = if uuid_key { "uuid" } else { "bigint" };
            // Identifiers come only from allowlisted catalog objects and are quoted; the cursor/limit are bound.
            // Bound individual text values BEFORE network transfer, then reject any truncation.
            let columns = schema
                .columns
                .iter()
                .map(|c| format!("left({}::text,4097) AS {}", ident(&c.name), ident(&c.name)))
                .collect::<Vec<_>>()
                .join(",");
            let query = format!(
                "SELECT {columns} FROM {}.{} AS src WHERE ($1::{cursor_type} IS NULL OR src.{}>$1) ORDER BY src.{} LIMIT $2",
                ident(&table.schema),
                ident(&table.table),
                ident(pk),
                ident(pk)
            );
            // Order by the native key, not its projected text alias.
            let query = sqlx::query(sqlx::AssertSqlSafe(query));
            let query = if uuid_key {
                query.bind(after)
            } else {
                let cursor = match after {
                    Some(id) => Some(integer_after(id).ok_or(ConnectorError::SourceDenied)?),
                    None => None,
                };
                query.bind(cursor)
            };
            let mut stream = query.bind(i64::from(limit) + 1).fetch(&mut *tx);
            let mut rows = Vec::new();
            let mut bytes = 0;
            let mut more = false;
            while let Some(row) = stream
                .try_next()
                .await
                .map_err(|_| ConnectorError::SourceUnavailable)?
            {
                if rows.len() == limit as usize {
                    more = true;
                    break;
                }
                let values = wire_row(&row, &schema)?;
                bytes += serde_json::to_vec(&values)
                    .map_err(|_| ConnectorError::SourceUnavailable)?
                    .len();
                if bytes > MAX_RESULT_BYTES - 4096 {
                    return Err(ConnectorError::ResultTooLarge);
                }
                rows.push(values);
            }
            drop(stream);
            let next_cursor = if more {
                rows.last()
                    .and_then(|r| r.get(pk))
                    .and_then(|v| v.as_ref())
                    .and_then(|v| source_key(&key.data_type, v))
            } else {
                None
            };
            if snapshot {
                if more {
                    return Err(ConnectorError::ResultTooLarge);
                }
                Output::Snapshot {
                    unchanged: None,
                    schema,
                    rows,
                    source_snapshot: marker.0,
                    captured_at: marker.1,
                }
            } else {
                Output::Records {
                    table: table.clone(),
                    primary_key: pk.clone(),
                    rows,
                    next_cursor,
                }
            }
        }
    };
    if serde_json::to_vec(&output)
        .map_err(|_| ConnectorError::SourceUnavailable)?
        .len()
        > MAX_RESULT_BYTES
    {
        return Err(ConnectorError::ResultTooLarge);
    }
    tx.commit()
        .await
        .map_err(|_| ConnectorError::SourceUnavailable)?;
    pool.close().await;
    Ok(output)
}
/// Verify the declared table using only catalog reads. No DML or arbitrary SQL.
pub async fn verify_destination(
    n: &NetworkSource,
    offer: &DestinationOffer,
) -> Result<Option<Vec<DestinationColumn>>, sqlx::Error> {
    let Some(mut tx) = destination_tx(n, false).await? else {
        return Ok(None);
    };
    inspect(&mut tx, offer).await
}
async fn destination_tx(
    n: &NetworkSource,
    write: bool,
) -> Result<Option<sqlx::Transaction<'static, sqlx::Postgres>>, sqlx::Error> {
    let (Some(password), Some(ca)) = (n.password.read(), n.ca.as_ref()) else {
        return Ok(None);
    };
    let options = PgConnectOptions::new()
        .host(&n.host)
        .port(n.port)
        .database(&n.database)
        .username(&n.username)
        .password(&password)
        .ssl_root_cert(ca)
        .ssl_mode(PgSslMode::VerifyFull)
        .application_name("arcavin-destination-check")
        .disable_statement_logging();
    let mut tx = PgPoolOptions::new()
        .max_connections(1)
        .connect_lazy_with(options)
        .begin()
        .await?;
    sqlx::query(if write {
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ WRITE"
    } else {
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"
    })
    .execute(&mut *tx)
    .await?;
    sqlx::query("SET LOCAL search_path=pg_catalog")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL statement_timeout='4s'")
        .execute(&mut *tx)
        .await?;
    Ok(Some(tx))
}
async fn inspect(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    offer: &DestinationOffer,
) -> Result<Option<Vec<DestinationColumn>>, sqlx::Error> {
    let verified=sqlx::query_scalar::<_,bool>("SELECT NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
 AND NOT pg_has_role(c.relowner,'MEMBER') AND has_schema_privilege(s.oid,'USAGE')
 AND NOT has_schema_privilege(s.oid,'CREATE')
 AND NOT pg_has_role((SELECT datdba FROM pg_catalog.pg_database WHERE datname=current_database()),'MEMBER')
 AND has_table_privilege(c.oid,'SELECT')
 AND has_table_privilege(c.oid,'INSERT')=$3 AND has_table_privilege(c.oid,'UPDATE')=$4
 AND has_any_column_privilege(c.oid,'INSERT')=$3 AND has_any_column_privilege(c.oid,'UPDATE')=$4
 AND NOT has_any_column_privilege(c.oid,'REFERENCES')
 AND NOT has_table_privilege(c.oid,'DELETE,TRUNCATE,TRIGGER,REFERENCES')
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace s ON s.oid=c.relnamespace
 JOIN pg_catalog.pg_roles r ON r.rolname=current_user
 WHERE s.nspname=$1 AND c.relname=$2 AND c.relkind='r' AND NOT c.relrowsecurity")
 .bind(&offer.table.schema).bind(&offer.table.table).bind(offer.insert).bind(offer.update)
 .fetch_optional(&mut **tx).await?;
    if !verified.unwrap_or(false) {
        return Ok(None);
    }
    // Do not send default expressions, data or user-defined types to Studio.
    let rows=sqlx::query("SELECT a.attname,
        CASE WHEN a.atttypid IN (16,20,21,23,25,1082,2950) OR (a.atttypid=1700 AND a.atttypmod=-1)
        THEN t.typname::text ELSE 'unsupported' END AS kind,
        EXISTS(SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid=c.oid AND k.contype='p' AND a.attnum=ANY(k.conkey)) AS pk,
        NOT a.attnotnull AS nullable, a.atthasdef AS has_default,
        (a.attidentity<>'' OR a.attgenerated<>'') AS generated
        FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace s ON s.oid=c.relnamespace
        JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
        WHERE s.nspname=$1 AND c.relname=$2 AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum LIMIT 101")
        .bind(&offer.table.schema).bind(&offer.table.table).fetch_all(&mut **tx).await?;
    if rows.is_empty() || rows.len() > 100 {
        return Ok(None);
    }
    let mut columns = Vec::new();
    for r in rows {
        columns.push(DestinationColumn {
            name: r.try_get("attname")?,
            data_type: r.try_get("kind")?,
            primary_key: r.try_get("pk")?,
            nullable: r.try_get("nullable")?,
            generated: r.try_get("generated")?,
            has_default: r.try_get("has_default")?,
        });
    }
    Ok(Some(columns))
}

type Cells = Vec<Vec<Option<String>>>;
pub async fn compare_destination(
    n: &NetworkSource,
    q: &Comparison,
) -> Result<Option<Cells>, sqlx::Error> {
    let Some(mut tx) = destination_tx(n, false).await? else {
        return Ok(None);
    };
    compare_tx(&mut tx, q, false).await
}
async fn compare_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    q: &Comparison,
    lock: bool,
) -> Result<Option<Cells>, sqlx::Error> {
    let o = &q.offer;
    if !o.verified || !o.valid() || q.keys.len() > 100 || !(2..=64).contains(&q.columns.len()) {
        return Ok(None);
    }
    let table = format!("{}.{}", ident(&o.table.schema), ident(&o.table.table));
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "LOCK TABLE ONLY {table} IN ACCESS SHARE MODE"
    )))
    .execute(&mut **tx)
    .await?;
    if inspect(tx, o).await?.as_ref() != Some(&o.columns) {
        return Ok(None);
    }
    let mut select = Vec::new();
    let mut key_type = None;
    for (i, name) in q.columns.iter().enumerate() {
        let Some(c) = o.columns.iter().find(|c| {
            c.name == *name
                && c.primary_key == (i == 0)
                && !c.generated
                && c.data_type != "unsupported"
        }) else {
            return Ok(None);
        };
        if i == 0
            && matches!(
                c.data_type.as_str(),
                "uuid" | "text" | "int2" | "int4" | "int8"
            )
        {
            key_type = Some(&c.data_type)
        }
        let col = ident(name);
        let value = match c.data_type.as_str() {
            "numeric" => format!("trim_scale({col})::text"),
            "date" => format!("to_char({col},'YYYY-MM-DD')"),
            _ => format!("{col}::text"),
        };
        select.push(format!("left({value},4097)"));
    }
    let Some(ty) = key_type else { return Ok(None) };
    let sql = format!(
        "SELECT {} FROM ONLY {table} WHERE {}=ANY($1::text[]::{ty}[]) LIMIT 101",
        select.join(","),
        ident(&q.columns[0])
    );
    let sql = if lock {
        format!("{sql} FOR UPDATE")
    } else {
        sql
    };
    let mut stream = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(&q.keys)
        .fetch(&mut **tx);
    let mut rows = vec![];
    let mut size = 1;
    while let Some(row) = stream.try_next().await? {
        let cells = (0..q.columns.len())
            .map(|i| row.try_get::<Option<String>, _>(i))
            .collect::<Result<Vec<_>, _>>()?;
        size += 1 + serde_json::to_vec(&cells).unwrap_or_default().len();
        if size > 65536 || cells.iter().flatten().any(|s| s.len() > 4096) {
            return Ok(None);
        }
        rows.push(cells);
    }
    Ok(Some(rows))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identifiers_are_quoted_not_executed() {
        assert_eq!(ident("a\"; DROP TABLE x;--"), "\"a\"\"; DROP TABLE x;--\"");
    }
    #[test]
    fn bounds_and_capabilities() {
        assert!(
            !Operation::Read {
                columns: None,
                table: TableRef {
                    schema: "public".into(),
                    table: "x".into()
                },
                after: None,
                limit: 101
            }
            .valid()
        );
        assert!(!supported("custom_type"));
        assert!(supported("numeric"));
    }
}

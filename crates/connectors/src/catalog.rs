// Schema scope is local policy. A cursor only changes the start of a listing.
use super::*;
use sqlx::{MySqlConnection, SqliteConnection};

pub(super) const PAGE: usize = 16;
pub(super) fn valid_schemas(c: &SourceConfig) -> bool {
    c.schemas.len() <= 32
        && c.schemas.iter().enumerate().all(|(i, s)| {
            !s.is_empty()
                && s.len() <= 63
                && !c.schemas[..i].contains(s)
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                && match c.connector {
                    Connector::Sqlite => s == "main",
                    Connector::Postgresql => !s.starts_with("pg_") && s != "information_schema",
                    Connector::Mysql => !matches!(
                        s.to_ascii_lowercase().as_str(),
                        "mysql" | "sys" | "performance_schema" | "information_schema"
                    ),
                }
        })
}
pub(super) fn allowed(c: &SourceConfig, t: &TableRef) -> bool {
    c.tables.contains(t)
        || (c.schemas.contains(&t.schema)
            && (c.connector != Connector::Sqlite
                || !t.table.to_ascii_lowercase().starts_with("sqlite_")))
}
type Names = Result<Vec<String>, ConnectorError>;
pub(super) async fn postgres(db: &mut sqlx::PgConnection, schema: &str, after: &str) -> Names {
    sqlx::query_scalar(
        "SELECT c.relname::text FROM pg_catalog.pg_class c
     JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname=$1 AND c.relkind IN ('r','p') AND NOT c.relispartition
     AND has_schema_privilege(n.oid,'USAGE') AND has_table_privilege(c.oid,'SELECT')
     AND NOT has_table_privilege(c.oid,'INSERT,UPDATE,DELETE,TRUNCATE')
     AND c.relname::text COLLATE \"C\" > $2
     ORDER BY c.relname::text COLLATE \"C\" LIMIT $3",
    )
    .bind(schema)
    .bind(after)
    .bind(PAGE as i64 + 1)
    .fetch_all(db)
    .await
    .map_err(|_| ConnectorError::SourceUnavailable)
}
pub(super) async fn sqlite(db: &mut SqliteConnection, _schema: &str, after: &str) -> Names {
    sqlx::query_scalar("SELECT name FROM pragma_table_list WHERE schema='main' AND type='table'
        AND lower(substr(name,1,7))!='sqlite_' AND name COLLATE BINARY > ? ORDER BY name COLLATE BINARY LIMIT ?")
    .bind(after).bind(PAGE as i64+1).fetch_all(db).await.map_err(|_|ConnectorError::SourceUnavailable)
}
pub(super) async fn mysql(db: &mut MySqlConnection, schema: &str, after: &str) -> Names {
    sqlx::query_scalar("SELECT TABLE_NAME FROM information_schema.TABLES WHERE BINARY TABLE_SCHEMA=?
        AND TABLE_TYPE='BASE TABLE' AND ENGINE='InnoDB' AND BINARY TABLE_NAME>? ORDER BY BINARY TABLE_NAME LIMIT ?")
    .bind(schema).bind(after).bind(PAGE as i64+1).fetch_all(db).await.map_err(|_|ConnectorError::SourceUnavailable)
}

// The transaction and bind types differ across SQL drivers. Keep the scope,
// pagination, and failure policy identical across all three.
macro_rules! discover {
    ($tx:ident,$c:ident,$op:ident,$describe:ident,$list:ident) => {{
        let mut refs = $c.tables.clone();
        let after = match $op {
            Operation::DiscoverMore { after } => {
                if !$c.schemas.contains(&after.schema) {
                    return Err(ConnectorError::SourceDenied);
                }
                Some(after)
            }
            _ => None,
        };
        let mut schemas = $c.schemas.iter().collect::<Vec<_>>();
        schemas.sort();
        for schema in schemas {
            if after.is_some_and(|t| schema < &t.schema) {
                continue;
            }
            let start = after
                .filter(|t| &t.schema == schema)
                .map_or("", |t| t.table.as_str());
            for table in catalog::$list(&mut $tx, schema, start).await? {
                let t = TableRef {
                    schema: schema.clone(),
                    table,
                };
                if !valid_table(&t) {
                    return Err(ConnectorError::UnsupportedSchema);
                }
                refs.push(t);
            }
            if refs.len() > catalog::PAGE {
                break;
            }
        }
        let next_table = if !$c.schemas.is_empty() && refs.len() > catalog::PAGE {
            refs.truncate(catalog::PAGE);
            refs.last().cloned()
        } else {
            None
        };
        let mut tables = Vec::new();
        for t in &refs {
            let description = match $describe(&mut $tx, t).await {
                Ok(table) => table,
                Err(ConnectorError::UnsupportedSchema) if !$c.schemas.is_empty() => {
                    DiscoveredTable {
                        unsupported_columns: vec![],
                        table: t.clone(),
                        readable: false,
                        columns: vec![],
                    }
                }
                Err(code) => return Err(code),
            };
            tables.push(description);
        }
        Output::Discovery { tables, next_table }
    }};
}
pub(super) use discover;

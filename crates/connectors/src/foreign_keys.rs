use super::*;
use sqlx::{MySqlConnection, PgConnection, SqliteConnection};

// Local catalog rows may refer to private tables. Resolve both endpoints against
// the authorized selection before constructing any wire metadata.
type Reference = (String, String, String, Option<String>);
type References = Result<Vec<Reference>, ConnectorError>;
pub(super) async fn postgres(db: &mut PgConnection, t: &TableRef) -> References {
    sqlx::query_as("SELECT a.attname::text,n.nspname::text,p.relname::text,b.attname::text
        FROM pg_catalog.pg_constraint k
        JOIN pg_catalog.pg_class c ON c.oid=k.conrelid
        JOIN pg_catalog.pg_namespace s ON s.oid=c.relnamespace
        JOIN pg_catalog.pg_class p ON p.oid=k.confrelid
        JOIN pg_catalog.pg_namespace n ON n.oid=p.relnamespace
        JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum=k.conkey[1]
        JOIN pg_catalog.pg_attribute b ON b.attrelid=p.oid AND b.attnum=k.confkey[1]
        WHERE s.nspname=$1 AND c.relname=$2 AND k.contype='f' AND cardinality(k.conkey)=1 LIMIT 101")
        .bind(&t.schema).bind(&t.table).fetch_all(db).await.map_err(|_|ConnectorError::SourceUnavailable)
}
pub(super) async fn mysql(db: &mut MySqlConnection, t: &TableRef) -> References {
    sqlx::query_as("SELECT CAST(k.COLUMN_NAME AS CHAR),CAST(k.REFERENCED_TABLE_SCHEMA AS CHAR),
        CAST(k.REFERENCED_TABLE_NAME AS CHAR),CAST(k.REFERENCED_COLUMN_NAME AS CHAR)
        FROM information_schema.KEY_COLUMN_USAGE k
        WHERE BINARY k.TABLE_SCHEMA=? AND BINARY k.TABLE_NAME=? AND k.REFERENCED_TABLE_NAME IS NOT NULL
        AND k.ORDINAL_POSITION=1 AND NOT EXISTS (SELECT 1 FROM information_schema.KEY_COLUMN_USAGE m
            WHERE m.TABLE_SCHEMA=k.TABLE_SCHEMA AND m.TABLE_NAME=k.TABLE_NAME AND m.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND m.ORDINAL_POSITION>1) LIMIT 101")
        .bind(&t.schema).bind(&t.table).fetch_all(db).await.map_err(|_|ConnectorError::SourceUnavailable)
}
pub(super) async fn sqlite(db: &mut SqliteConnection, t: &TableRef) -> References {
    sqlx::query_as("SELECT [from],'main',[table],[to] FROM pragma_foreign_key_list(?,'main') GROUP BY id HAVING count(*)=1 LIMIT 101")
        .bind(&t.table).fetch_all(db).await.map_err(|_|ConnectorError::SourceUnavailable)
}
pub(super) fn resolve(
    tables: &[DiscoveredTable],
    raw: Vec<Reference>,
    child: &TableRef,
    keys: &mut Vec<ForeignKey>,
) -> Result<(), ConnectorError> {
    if raw.len() > 100 {
        return Err(ConnectorError::ResultTooLarge);
    }
    for (child_column, schema, table, target) in raw {
        let parent = TableRef { schema, table };
        let Some(parent_column) = target.or_else(|| {
            tables
                .iter()
                .find(|t| t.table == parent)?
                .columns
                .iter()
                .find(|c| c.primary_key)
                .map(|c| c.name.clone())
        }) else {
            continue;
        };
        let key = ForeignKey {
            child: child.clone(),
            child_column,
            parent,
            parent_column,
        };
        if key.matches(tables) {
            keys.push(key)
        }
    }
    Ok(())
}
macro_rules! inspect {
    ($tx:ident,$refs:ident,$describe:ident,$driver:ident) => {{
        let mut tables = Vec::new();
        for t in $refs {
            tables.push($describe(&mut $tx, t).await?);
        }
        let mut foreign_keys = Vec::new();
        for t in $refs {
            foreign_keys::resolve(
                &tables,
                foreign_keys::$driver(&mut $tx, t).await?,
                t,
                &mut foreign_keys,
            )?;
        }
        foreign_keys.sort();
        foreign_keys.dedup();
        if foreign_keys.len() > 100 {
            return Err(ConnectorError::ResultTooLarge);
        }
        Output::Relationships {
            tables,
            foreign_keys,
        }
    }};
}
pub(super) use inspect;

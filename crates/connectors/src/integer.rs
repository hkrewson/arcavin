//! Read-only integer-key sources. Keep source values as text across the wire.
use super::*;
use ConnectorError::{ResultTooLarge, SourceDenied, SourceUnavailable, UnsupportedSchema};
use sqlx::{
    Connection, MySqlConnection, SqliteConnection,
    mysql::{MySqlConnectOptions, MySqlSslMode},
    sqlite::SqliteConnectOptions,
};
type Result<T> = std::result::Result<T, ConnectorError>;
fn unavailable(_: sqlx::Error) -> ConnectorError {
    SourceUnavailable
}
fn quote(name: &str) -> String {
    format!("`{}`", name.replace('`', "``"))
}
fn qualified(t: &TableRef) -> String {
    format!("{}.{}", quote(&t.schema), quote(&t.table))
}
fn schema(t: &TableRef, columns: Vec<Column>) -> Result<DiscoveredTable> {
    if columns.is_empty() {
        return Err(SourceDenied);
    }
    if columns.len() > 100
        || columns
            .iter()
            .any(|c| c.name.is_empty() || c.name.len() > 63)
    {
        return Err(UnsupportedSchema);
    }
    let mut keys = columns.iter().filter(|c| c.primary_key);
    let valid_key = keys
        .next()
        .is_some_and(|c| c.data_type == "int8" && !c.nullable)
        && keys.next().is_none();
    let unsupported_columns = columns
        .iter()
        .filter(|c| valid_key && c.data_type == "unsupported")
        .map(|c| c.name.clone())
        .collect::<Vec<_>>();
    let readable = valid_key && unsupported_columns.is_empty();
    Ok(DiscoveredTable {
        unsupported_columns,
        table: t.clone(),
        columns,
        readable,
    })
}
async fn sqlite_schema(db: &mut SqliteConnection, t: &TableRef) -> Result<DiscoveredTable> {
    let regular: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM pragma_table_list WHERE schema='main' AND type='table' AND name=?",
    )
    .bind(&t.table)
    .fetch_one(&mut *db)
    .await
    .map_err(unavailable)?;
    if regular != 1 {
        return Err(SourceDenied);
    }
    let rows=sqlx::query("SELECT name,upper(trim(type)),[notnull],pk,hidden FROM pragma_table_xinfo(?, 'main') ORDER BY cid LIMIT 101").bind(&t.table).fetch_all(db).await.map_err(unavailable)?;
    let mut columns = vec![];
    for r in rows {
        let ty: String = r.try_get(1).map_err(unavailable)?;
        let pk = r.get::<i64, _>(3) > 0;
        let kind = if r.get::<i64, _>(4) != 0 {
            "unsupported"
        } else {
            match ty.split('(').next().unwrap_or("").trim() {
                "INTEGER" | "INT" | "BIGINT" | "SMALLINT" | "TINYINT" => "int8",
                "TEXT" | "CHAR" | "VARCHAR" | "CLOB" | "DATE" | "DATETIME" | "TIMESTAMP" => "text",
                _ => "unsupported",
            }
        };
        columns.push(Column {
            name: r.try_get(0).map_err(unavailable)?,
            data_type: kind.into(),
            nullable: r.get::<i64, _>(2) == 0 && !(pk && ty == "INTEGER"),
            primary_key: pk,
        });
    }
    schema(t, columns)
}
async fn mysql_schema(db: &mut MySqlConnection, t: &TableRef) -> Result<DiscoveredTable> {
    let engine:Option<String>=sqlx::query_scalar("SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND TABLE_TYPE='BASE TABLE' AND ENGINE='InnoDB'").bind(&t.schema).bind(&t.table).fetch_optional(&mut *db).await.map_err(unavailable)?;
    if engine.is_none() {
        return Err(SourceDenied);
    }
    // Pin the table definition and require a complete SELECT grant.
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT * FROM {} LIMIT 0",
        qualified(t)
    )))
    .execute(&mut *db)
    .await
    .map_err(|_| SourceDenied)?;
    let rows = sqlx::query(
        "SELECT c.COLUMN_NAME,c.DATA_TYPE,c.IS_NULLABLE,
 CASE WHEN k.COLUMN_NAME IS NULL THEN '' ELSE 'PRI' END,c.COLUMN_TYPE,c.EXTRA
 FROM information_schema.COLUMNS c
 JOIN information_schema.TABLES t USING (TABLE_SCHEMA,TABLE_NAME)
 LEFT JOIN information_schema.KEY_COLUMN_USAGE k
 ON k.TABLE_SCHEMA=c.TABLE_SCHEMA AND k.TABLE_NAME=c.TABLE_NAME
 AND k.COLUMN_NAME=c.COLUMN_NAME AND k.CONSTRAINT_NAME='PRIMARY'
 WHERE BINARY c.TABLE_SCHEMA=? AND BINARY c.TABLE_NAME=? AND t.ENGINE='InnoDB'
 ORDER BY c.ORDINAL_POSITION LIMIT 101",
    )
    .bind(&t.schema)
    .bind(&t.table)
    .fetch_all(db)
    .await
    .map_err(unavailable)?;
    let mut columns = vec![];
    for r in rows {
        let field = |i: usize| r.try_get_unchecked::<String, _>(i).map_err(unavailable);
        let native = field(1)?;
        let ty = native.as_str();
        let kind = if field(5)?.contains("GENERATED") && !field(5)?.contains("DEFAULT_GENERATED") {
            "unsupported"
        } else {
            match ty {
                "tinyint" | "smallint" | "mediumint" | "int" | "bigint"
                    if ty != "bigint" || !field(4)?.contains("unsigned") =>
                {
                    "int8"
                }
                "decimal" | "tinyint" | "smallint" | "mediumint" | "int" | "bigint" => "numeric",
                "text" | "varchar" | "char" | "tinytext" | "mediumtext" | "longtext" | "date"
                | "datetime" | "timestamp" | "time" | "json" | "enum" | "set" => "text",
                _ => "unsupported",
            }
        };
        columns.push(Column {
            name: field(0)?,
            data_type: kind.into(),
            nullable: field(2)? == "YES",
            primary_key: field(3)? == "PRI",
        });
    }
    schema(t, columns)
}
async fn sqlite_connection(c: &SourceConfig) -> Result<SqliteConnection> {
    let file = c.database_file.as_ref().ok_or(SourceDenied)?;
    let options = SqliteConnectOptions::new()
        .filename(file)
        .read_only(true)
        .create_if_missing(false)
        .pragma("trusted_schema", "OFF")
        .pragma("query_only", "ON")
        .busy_timeout(Duration::from_secs(1))
        .disable_statement_logging();
    options.connect().await.map_err(unavailable)
}
pub(super) async fn sqlite(c: &SourceConfig, op: &Operation) -> Result<Output> {
    let mut db = sqlite_connection(c).await?;
    let mut tx = db.begin().await.map_err(unavailable)?;
    extract!(tx, c, op, sqlite_schema, sqlite)
}
async fn mysql_connection(c: &SourceConfig, url: &str) -> Result<MySqlConnection> {
    let opts = if let Some(n) = &c.network {
        let mut opts = MySqlConnectOptions::new()
            .host(&n.host)
            .port(n.port)
            .database(&n.database)
            .username(&n.username)
            .password(&n.password.read().ok_or(SourceUnavailable)?);
        if let Some(path) = &n.ca {
            opts = opts.ssl_ca(path);
        }
        opts
    } else {
        if !url.starts_with("mysql://") {
            return Err(SourceDenied);
        }
        MySqlConnectOptions::from_str(url).map_err(unavailable)?
    }
    .ssl_mode(MySqlSslMode::VerifyIdentity)
    .disable_statement_logging();
    let mut db = opts.connect().await.map_err(unavailable)?;
    let grants = sqlx::query("SHOW GRANTS")
        .fetch_all(&mut db)
        .await
        .map_err(unavailable)?;
    for r in grants {
        let grant: String = r.try_get_unchecked(0).map_err(unavailable)?;
        if !(grant.starts_with("GRANT SELECT ON ") || grant.starts_with("GRANT USAGE ON "))
            || grant.contains("WITH GRANT OPTION")
        {
            return Err(SourceDenied);
        }
    }
    for statement in [
        "SET SESSION time_zone='+00:00'",
        "SET SESSION max_execution_time=3000",
        "SET SESSION lock_wait_timeout=2",
        "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
    ] {
        sqlx::query(statement)
            .execute(&mut db)
            .await
            .map_err(unavailable)?;
    }
    Ok(db)
}
pub(super) async fn mysql(c: &SourceConfig, op: &Operation, url: &str) -> Result<Output> {
    let mut db = mysql_connection(c, url).await?;
    let mut tx = db.begin().await.map_err(unavailable)?;
    extract!(tx, c, op, mysql_schema, mysql)
}
struct Page {
    schema: DiscoveredTable,
    key: String,
    limit: usize,
    after: Option<i64>,
    snapshot: bool,
    rows: Vec<BTreeMap<String, Option<String>>>,
    bytes: usize,
    more: bool,
}
impl Page {
    fn new(schema: DiscoveredTable, op: &Operation) -> Result<Self> {
        if !schema.readable {
            return Err(UnsupportedSchema);
        }
        let key = schema
            .columns
            .iter()
            .find(|c| c.primary_key)
            .ok_or(UnsupportedSchema)?
            .name
            .clone();
        let (after, limit, snapshot) = match op {
            Operation::Read { after, limit, .. } => (
                match after {
                    Some(id) => Some(integer_after(*id).ok_or(SourceDenied)?),
                    None => None,
                },
                *limit as usize,
                false,
            ),
            Operation::Snapshot { .. } => (None, MAX_SNAPSHOT_ROWS, true),
            _ => return Err(SourceDenied),
        };
        Ok(Self {
            schema,
            key,
            after,
            limit,
            snapshot,
            rows: vec![],
            bytes: 0,
            more: false,
        })
    }
    fn query(&self, driver: Connector) -> String {
        let fields = self
            .schema
            .columns
            .iter()
            .map(|c| Self::projection(driver, c))
            .collect::<Vec<_>>()
            .join(",");
        let pk = quote(&self.key);
        format!(
            "SELECT {fields} FROM {} WHERE (? IS NULL OR {pk}>?) ORDER BY {pk} LIMIT ?",
            qualified(&self.schema.table)
        )
    }
    fn projection(driver: Connector, c: &Column) -> String {
        let id = quote(&c.name);
        if driver == Connector::Mysql {
            format!("LEFT(CAST({id} AS CHAR CHARACTER SET utf8mb4),4097)")
        } else {
            let storage = if c.data_type == "int8" {
                "integer"
            } else {
                "text"
            };
            // SQLite may return NULL for a zero-length blob slice. Only coalesce
            // inside the matching storage branch so real NULLs remain distinct.
            // Byte slicing keeps embedded NULs and invalid UTF-8 detectable before publishing.
            format!(
                "CASE WHEN {id} IS NULL THEN NULL WHEN typeof({id})='{storage}' THEN coalesce(substr(CAST({id} AS BLOB),1,4097),X'') ELSE X'00' END"
            )
        }
    }
    fn push(&mut self, field: impl FnMut(usize) -> Result<Option<String>>) -> Result<bool> {
        if self.rows.len() == self.limit {
            self.more = true;
            return Ok(false);
        }
        let row = self.decode(field)?;
        self.bytes += serde_json::to_vec(&row)
            .map_err(|_| SourceUnavailable)?
            .len();
        if self.bytes > MAX_RESULT_BYTES {
            return Err(ResultTooLarge);
        }
        self.rows.push(row);
        Ok(true)
    }
    fn decode(
        &self,
        mut field: impl FnMut(usize) -> Result<Option<String>>,
    ) -> Result<transfer::Row> {
        let mut row = BTreeMap::new();
        for (i, c) in self.schema.columns.iter().enumerate() {
            let v = field(i)?;
            if let Some(s) = &v {
                if s.len() > 4096 {
                    return Err(ResultTooLarge);
                }
                if s.contains('\0') {
                    return Err(UnsupportedSchema);
                }
            } else if !c.nullable {
                return Err(UnsupportedSchema);
            }
            row.insert(c.name.clone(), v);
        }
        Ok(row)
    }
    fn finish(self, driver: Connector, captured_at: String) -> Result<Output> {
        if self.snapshot {
            if self.more {
                return Err(ResultTooLarge);
            }
            return Ok(Output::Snapshot {
                unchanged: None,
                schema: self.schema,
                rows: self.rows,
                source_snapshot: format!("{}:{}", driver.name(), uuid::Uuid::new_v4()),
                captured_at,
            });
        }
        let next_cursor = if self.more {
            Some(
                self.rows
                    .last()
                    .and_then(|r| r.get(&self.key))
                    .and_then(|s| s.as_deref())
                    .and_then(integer_key)
                    .ok_or(UnsupportedSchema)?,
            )
        } else {
            None
        };
        Ok(Output::Records {
            table: self.schema.table,
            primary_key: self.key,
            rows: self.rows,
            next_cursor,
        })
    }
}
// Keep discovery and the single ordered SELECT on the same read-only transaction.
// SQLx uses distinct bind and row types for the two drivers.
macro_rules! capture_rows {
    ($tx:ident,$op:ident,$open:ident,$requested:ident,$known:expr,$schema:expr) => {{
        let driver = $requested.connector;
        let captured = chrono::Utc::now();
        let schema = project($schema, $op)?;
        let mut builder = snapshot::Builder::new(
            $open,
            $requested,
            &schema,
            format!("{}:{}", driver.name(), uuid::Uuid::new_v4()),
            captured,
            $known,
        )?;
        let page = Page::new(schema, $op)?;
        let mut stream = sqlx::query(sqlx::AssertSqlSafe(page.query(driver)))
            .bind(None::<i64>)
            .bind(None::<i64>)
            .bind(transfer::MAX_ROWS as i64 + 1)
            .fetch(&mut *$tx);
        while let Some(row) = stream.try_next().await.map_err(unavailable)? {
            builder.push(page.decode(|i| {
                row.try_get_unchecked::<Option<String>, _>(i)
                    .map_err(|_| UnsupportedSchema)
            })?)?;
        }
        drop(stream);
        $tx.commit().await.map_err(unavailable)?;
        builder.finish()
    }};
}

pub(super) async fn capture(
    c: &SourceConfig,
    op: &Operation,
    open: &transfer::Frame,
    requested: &transfer::Plan,
    known: &transfer::Checkpoint,
) -> Result<snapshot::Capture> {
    match c.connector {
        Connector::Sqlite => {
            let mut db = sqlite_connection(c).await?;
            let mut tx = db.begin().await.map_err(unavailable)?;
            capture_rows!(
                tx,
                op,
                open,
                requested,
                known,
                sqlite_schema(&mut tx, &requested.table).await?
            )
        }
        Connector::Mysql => {
            let mut db = mysql_connection(c, database_url(c)?.trim()).await?;
            let mut tx = db.begin().await.map_err(unavailable)?;
            capture_rows!(
                tx,
                op,
                open,
                requested,
                known,
                mysql_schema(&mut tx, &requested.table).await?
            )
        }
        Connector::Postgresql => Err(SourceDenied),
    }
}

// SQLx has distinct row and bind types for each driver.
macro_rules! extract {
    ($tx:ident,$c:ident,$op:ident,$describe:ident,$list:ident) => {{
        let captured = chrono::Utc::now().to_rfc3339();
        let output = match $op {
            Operation::Incremental { .. } => return Err(SourceDenied),
            Operation::Relationships { tables } => {
                foreign_keys::inspect!($tx, tables, $describe, $list)
            }
            Operation::Discover | Operation::DiscoverMore { .. } => {
                catalog::discover!($tx, $c, $op, $describe, $list)
            }
            Operation::Snapshot { table, .. } | Operation::Read { table, .. } => {
                let mut page = Page::new(project($describe(&mut $tx, table).await?, $op)?, $op)?;
                let mut stream = sqlx::query(sqlx::AssertSqlSafe(page.query($c.connector)))
                    .bind(page.after)
                    .bind(page.after)
                    .bind(page.limit as i64 + 1)
                    .fetch(&mut *$tx);
                while let Some(row) = stream.try_next().await.map_err(unavailable)? {
                    if !page.push(|i| {
                        row.try_get_unchecked::<Option<String>, _>(i)
                            .map_err(|_| UnsupportedSchema)
                    })? {
                        break;
                    }
                }
                drop(stream);
                page.finish($c.connector, captured)?
            }
        };
        if serde_json::to_vec(&output)
            .map_err(|_| SourceUnavailable)?
            .len()
            > MAX_RESULT_BYTES
        {
            return Err(ResultTooLarge);
        }
        $tx.commit().await.map_err(unavailable)?;
        Ok(output)
    }};
}
use extract;

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sqlite_preserves_empty_text_and_null() {
        let mut db = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        let column = Column {
            name: "label".into(),
            data_type: "text".into(),
            nullable: true,
            primary_key: false,
        };
        let projection = Page::projection(Connector::Sqlite, &column);
        let query = format!(
            "WITH sample(label) AS (VALUES (NULL),(''),(' '),(char(0))) SELECT {projection} FROM sample"
        );
        let rows = sqlx::query(sqlx::AssertSqlSafe(query))
            .fetch_all(&mut db)
            .await
            .unwrap();
        let values = rows
            .iter()
            .map(|r| r.try_get_unchecked::<Option<String>, _>(0).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(
            values,
            [None, Some("".into()), Some(" ".into()), Some("\0".into())]
        );
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn sqlite_replacement_keeps_one_file_per_capture() -> Result<()> {
        use std::fs;
        use transfer::{Frame, Message, Plan};
        use uuid::Uuid;
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let file = dir.join("current.sqlite");
        let next = dir.join("next.sqlite");
        for (path, label) in [(&file, "before"), (&next, "after")] {
            let mut db = SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(true)
                .connect()
                .await
                .unwrap();
            sqlx::query("CREATE TABLE items(id INTEGER PRIMARY KEY, label TEXT)")
                .execute(&mut db)
                .await
                .unwrap();
            sqlx::query("WITH RECURSIVE seq(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<1001) INSERT INTO items SELECT i, ? FROM seq").bind(label).execute(&mut db).await.unwrap();
            db.close().await.unwrap();
            let mut permissions = fs::metadata(path).unwrap().permissions();
            permissions.set_readonly(true);
            fs::set_permissions(path, permissions).unwrap();
        }
        let table = TableRef {
            schema: "main".into(),
            table: "items".into(),
        };
        let config:SourceConfig=serde_json::from_value(serde_json::json!({"name":"fixture","connector":"sqlite","tables":[table],"database_file":file})).unwrap();
        let op = &Operation::Snapshot {
            table: table.clone(),
            columns: None,
        };
        let open = &Frame {
            version: transfer::VERSION,
            run_id: Uuid::new_v4(),
            attempt_id: Uuid::new_v4(),
            lease_token: Uuid::new_v4(),
            message: Message::Open {
                plan: Plan {
                    connector: Connector::Sqlite,
                    table,
                    columns: vec![],
                    incremental: false,
                },
            },
        };
        let Message::Open { plan: requested } = &open.message else {
            unreachable!()
        };
        let mut db = sqlite_connection(&config).await?;
        let mut tx = db.begin().await.map_err(unavailable)?;
        let schema = sqlite_schema(&mut tx, &requested.table).await?;
        fs::rename(next, &file).unwrap();
        let known = transfer::Checkpoint::new();
        let first = capture_rows!(tx, op, open, requested, &known, schema)?;
        let second = capture(&config, op, open, requested, &known).await?;
        for (result, expected) in [(first, "before"), (second, "after")] {
            assert_eq!(result.batches.len(), 2);
            let mut count = 0;
            for bytes in result.batches {
                let frame: Frame = serde_json::from_slice(&bytes).unwrap();
                let Message::Batch { rows, .. } = frame.message else {
                    panic!("expected batch")
                };
                count += rows.len();
                assert!(
                    rows.iter()
                        .all(|row| row["label"].as_deref() == Some(expected))
                );
            }
            assert_eq!(count, 1001);
        }
        db.close().await.unwrap();
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
        Ok(())
    }
}

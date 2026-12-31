use super::*;

impl Db {
    pub(super) async fn schema(&mut self, o: &DestinationOffer) -> Result<Schema> {
        let schema = match self {
            Self::Mysql(db) => mysql(db, o).await?,
            Self::Sqlite(db) => sqlite(db, o).await?,
        };
        if schema.0.is_empty() || schema.0.len() > 100 {
            return Err(denied());
        }
        Ok(schema)
    }
}
async fn sqlite(db: &mut SqliteConnection, o: &DestinationOffer) -> Result<Schema> {
    let t = &o.table.table;
    let ddl = sqlx::query_scalar::<_, String>(
        "SELECT sql FROM main.sqlite_schema WHERE name=? AND type='table'
         AND name IN (SELECT name FROM pragma_table_list WHERE schema='main' AND type='table' AND [strict]=1)
         AND NOT EXISTS(SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND tbl_name=? COLLATE NOCASE)"
    ).bind(t).bind(t).fetch_one(&mut *db).await?;
    if t.to_ascii_lowercase().starts_with("sqlite_") {
        return Err(denied());
    }
    let journal = sqlx::query_scalar::<_, String>("PRAGMA journal_mode")
        .fetch_one(&mut *db)
        .await?;
    if !matches!(journal.as_str(), "wal" | "delete" | "truncate" | "persist") {
        return Err(denied());
    }
    let rows = sqlx::query(
        "SELECT name,upper(type),[notnull],pk,hidden,dflt_value IS NOT NULL
         FROM pragma_table_xinfo(?,'main') ORDER BY cid LIMIT 101",
    )
    .bind(t)
    .fetch_all(db)
    .await?;
    let mut columns = vec![];
    for row in rows {
        let pk = row.try_get::<i64, _>(3)? > 0;
        let kind = match row.try_get::<&str, _>(1)? {
            "INTEGER" | "INT" => "int8",
            "TEXT" => "text",
            _ => "unsupported",
        };
        columns.push(DestinationColumn {
            name: row.try_get(0)?,
            primary_key: pk,
            nullable: !pk && row.try_get::<i64, _>(2)? == 0,
            generated: row.try_get::<i64, _>(4)? != 0,
            has_default: row.try_get::<i64, _>(5)? != 0,
            data_type: kind.into(),
        });
    }
    Ok((columns, digest(&ddl)))
}

fn grant_ok(s: &str, o: &DestinationOffer) -> bool {
    let Some((grant, _)) = s.split_once(" TO ") else {
        return false;
    };
    if s.contains("WITH GRANT OPTION") {
        return false;
    }
    if grant == "GRANT USAGE ON *.*" {
        return true;
    }
    let mut rights = vec!["SELECT"];
    if o.insert {
        rights.push("INSERT")
    }
    if o.update {
        rights.push("UPDATE")
    }
    grant == format!("GRANT {} ON {}", rights.join(", "), table(o))
}
async fn mysql(db: &mut MySqlConnection, o: &DestinationOffer) -> Result<Schema> {
    // Take a metadata lock before inspecting the table, held through COMMIT.
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT 1 FROM {} LIMIT 0",
        table(o)
    )))
    .execute(&mut *db)
    .await?;
    let grants = sqlx::raw_sql("SHOW GRANTS").fetch_all(&mut *db).await?;
    let mut table_grant = false;
    for r in grants {
        let line: String = r.try_get_unchecked(0)?;
        if !grant_ok(&line, o) {
            return Err(denied());
        }
        table_grant |= line.starts_with("GRANT SELECT");
    }
    if !table_grant {
        return Err(denied());
    }
    let t = &o.table.table;
    let eligible = sqlx::query(
        "SELECT 1 FROM information_schema.tables
         WHERE table_schema=DATABASE() AND BINARY table_name=BINARY ?
         AND table_type='BASE TABLE' AND engine='InnoDB' AND CURRENT_ROLE()='NONE'
         AND NOT EXISTS(SELECT 1 FROM information_schema.triggers
                        WHERE trigger_schema=DATABASE() AND event_object_table=?)",
    )
    .bind(t)
    .bind(t)
    .fetch_optional(&mut *db)
    .await?;
    if eligible.is_none() {
        return Err(denied());
    }
    let rows = sqlx::query(
        "SELECT column_name,column_type,is_nullable,column_key,extra,column_default,
                collation_name,generation_expression
         FROM information_schema.columns
         WHERE table_schema=DATABASE() AND BINARY table_name=BINARY ?
         ORDER BY ordinal_position LIMIT 101",
    )
    .bind(t)
    .fetch_all(db)
    .await?;
    let mut columns = vec![];
    let mut signature = vec![];
    for row in rows {
        let data = (0..8)
            .map(|i| row.try_get_unchecked::<Option<String>, _>(i))
            .collect::<Result<Vec<_>>>()?;
        let value = |i: usize| data[i].as_deref().unwrap_or("");
        let kind = match value(1) {
            "smallint" => "int2",
            "int" => "int4",
            "bigint" => "int8",
            "date" => "date",
            v if (v.starts_with("varchar(") || matches!(v, "text" | "mediumtext" | "longtext"))
                && value(6).starts_with("utf8mb4_") =>
            {
                "text"
            }
            _ => "unsupported",
        };
        let generated = value(4).contains("auto_increment") || !value(7).is_empty();
        if value(4).contains("on update") {
            return Err(denied());
        }
        columns.push(DestinationColumn {
            name: value(0).into(),
            primary_key: value(3) == "PRI",
            nullable: value(2) == "YES",
            generated,
            has_default: data[5].is_some(),
            data_type: kind.into(),
        });
        signature.push(data);
    }
    Ok((
        columns,
        digest(&serde_json::to_string(&signature).map_err(|_| denied())?),
    ))
}

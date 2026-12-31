use super::*;
use PilotOutcome::*;

impl Endpoint {
    pub(super) async fn execute(&self, t: &PilotTask) -> Result<PilotOutcome> {
        let q = &t.comparison;
        let o = &q.offer;
        let expired = || chrono::Utc::now().timestamp() >= t.deadline;
        if expired()
            || !o.pilot
            || t.insert && !o.insert
            || t.update && !o.update
            || q.keys.is_empty()
            || q.keys.len() != t.patches.len()
        {
            return Ok(Failed);
        }
        let mut db = self.open(o, Mode::Write).await?;
        if expired() || db.validate(q).await.is_err() {
            return Ok(Conflict);
        }
        let mut before = t.before.clone();
        before.sort();
        if db.read(q, true).await? != before {
            return Ok(Conflict);
        }
        let mut expected = BTreeMap::new();
        let mut writes = 0;
        for (key, patch) in q.keys.iter().zip(&t.patches) {
            let prior = before.iter().find(|r| r[0].as_ref() == Some(key));
            let insert = prior.is_none();
            if insert && !t.insert || !insert && !t.update && !patch.is_empty() {
                return Ok(Failed);
            }
            let mut cells = prior
                .cloned()
                .unwrap_or_else(|| vec![None; q.columns.len()]);
            cells[0] = Some(key.clone());
            let mut indices = vec![0];
            for (i, v) in patch {
                if *i >= cells.len()
                    || indices.contains(i)
                    || v.as_ref()
                        .is_some_and(|v| v.len() > 4096 || v.contains('\0'))
                {
                    return Ok(Failed);
                }
                cells[*i] = v.clone();
                indices.push(*i);
            }
            if insert || !patch.is_empty() {
                let (sql, values) = statement(q, insert, &cells, &indices);
                if expired() || db.run(sql, &values).await? != 1 {
                    return Ok(Failed);
                }
                writes += 1;
            }
            expected.insert(key, (cells, indices, insert));
        }
        if writes == 0 {
            return Ok(Failed);
        }
        let observed = db.read(q, false).await?;
        if observed.len() != expected.len() {
            return Ok(Failed);
        }
        for row in &observed {
            let (cells, indices, insert) = expected
                .remove(row[0].as_ref().ok_or_else(denied)?)
                .ok_or_else(denied)?;
            if (insert && indices.iter().any(|i| row[*i] != cells[*i]))
                || (!insert && cells != *row)
            {
                return Ok(Failed);
            }
        }
        if expired() || !self.same_file() {
            return Ok(Failed);
        }
        let commit = match &mut db {
            Db::Mysql(conn) => sqlx::raw_sql("COMMIT").execute(conn).await.map(|_| ()),
            Db::Sqlite(conn) => sqlx::query("COMMIT").execute(conn).await.map(|_| ()),
        };
        if commit.is_err() {
            return Ok(Unknown);
        }
        drop(db);
        Ok(
            if self.compare(q, false).await.ok().flatten() == Some(observed) {
                Verified
            } else {
                Unverified
            },
        )
    }
}

fn statement(
    q: &Comparison,
    insert: bool,
    cells: &[Option<String>],
    indices: &[usize],
) -> (String, Vec<Option<String>>) {
    let relation = table(&q.offer);
    let names = indices
        .iter()
        .map(|i| quote(&q.columns[*i]))
        .collect::<Vec<_>>();
    let mut values = indices
        .iter()
        .map(|i| cells[*i].clone())
        .collect::<Vec<_>>();
    // Override SQLite conflict policies that could silently replace another row.
    let policy = if q.offer.connector == Connector::Sqlite {
        " OR ABORT"
    } else {
        ""
    };
    let sql = if insert {
        format!(
            "INSERT{policy} INTO {relation} ({}) VALUES ({})",
            names.join(","),
            vec!["?"; names.len()].join(",")
        )
    } else {
        values.rotate_left(1);
        let set = names
            .iter()
            .skip(1)
            .map(|name| format!("{name}=?"))
            .collect::<Vec<_>>()
            .join(",");
        format!(
            "UPDATE{policy} {relation} SET {set} WHERE {}={}",
            names[0],
            key_parameter(q)
        )
    };
    (sql, values)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::Connection;

    #[tokio::test]
    async fn sqlite_cannot_replace_a_different_key_or_hide_schema_drift() -> Result<()> {
        let mut connection = SqliteConnection::connect("sqlite:").await?;
        sqlx::raw_sql("CREATE TABLE prices (sku TEXT PRIMARY KEY, note TEXT UNIQUE ON CONFLICT REPLACE, units INTEGER) STRICT;
            INSERT INTO prices VALUES ('A','',9007199254740993), ('B',NULL,NULL);")
            .execute(&mut connection).await?;
        let mut db = Db::Sqlite(connection);
        let mut offer: DestinationOffer = serde_json::from_value(serde_json::json!({
            "alias":"prices", "connector":"sqlite","insert":true,"update":true,
            "verified":true,"target_digest":"a".repeat(64),"table":{"schema":"main","table":"prices"}
        })).unwrap();
        (offer.columns, offer.schema_digest) = db.schema(&offer).await?;
        let q = Comparison {
            offer,
            columns: vec!["sku".into(), "note".into(), "units".into()],
            keys: vec!["A".into(), "B".into()],
        };
        db.validate(&q).await?;
        let original = db.read(&q, false).await?;
        assert_eq!(original[0][1].as_deref(), Some(""));
        assert_eq!(original[0][2].as_deref(), Some("9007199254740993"));
        assert_eq!(original[1][1], None);
        for (insert, key) in [(true, "C"), (false, "B")] {
            let (sql, binds) = statement(
                &q,
                insert,
                &[Some(key.into()), Some(String::new()), None],
                &[0, 1],
            );
            assert!(db.run(sql, &binds).await.is_err());
            assert_eq!(db.read(&q, false).await?, original);
        }
        db.run("ALTER TABLE prices ADD COLUMN extra TEXT".into(), &[])
            .await?;
        assert!(db.validate(&q).await.is_err());
        db.run(
            "CREATE TRIGGER side_effect AFTER UPDATE ON prices BEGIN SELECT 1; END".into(),
            &[],
        )
        .await?;
        assert!(db.schema(&q.offer).await.is_err());
        Ok(())
    }
}

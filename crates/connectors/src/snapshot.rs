//! Capture once, keeping only encoded batches and one batch of decoded rows.
//! Commit the read before any network delivery or acknowledgement retries.
use super::*;
use ConnectorError::{ResultTooLarge, SourceDenied, SourceUnavailable, UnsupportedSchema};
use transfer::{Assignment, Frame, Message, Plan, Row as WireRow};

pub struct Capture {
    rows: usize,
    pub begin: Vec<u8>,
    pub batches: Vec<Vec<u8>>,
    pub finish: Vec<u8>,
}

fn encode(open: &Frame, plan: &Plan, message: Message) -> Result<Vec<u8>, ConnectorError> {
    Frame { message, ..*open }
        .encode(plan)
        .map_err(|e| match e {
            transfer::Error::TooLarge => ResultTooLarge,
            _ => UnsupportedSchema,
        })
}

fn flush(
    open: &Frame,
    plan: &Plan,
    batches: &mut Vec<Vec<u8>>,
    rows: &mut Vec<WireRow>,
    unchanged: &mut Vec<uuid::Uuid>,
) -> Result<(), ConnectorError> {
    unchanged.sort_unstable();
    let message = Message::Batch {
        sequence: batches.len() as u32,
        rows: std::mem::take(rows),
        unchanged: std::mem::take(unchanged),
    };
    batches.push(encode(open, plan, message)?);
    Ok(())
}

pub async fn capture(
    config: &SourceConfig,
    task: &Assignment,
    known: &transfer::Checkpoint,
) -> Result<Capture, ConnectorError> {
    if !config.permits_transfer(task) {
        return Err(SourceDenied);
    }
    let capture = tokio::time::timeout(Duration::from_secs(8), read(config, task, known))
        .await
        .map_err(|_| ConnectorError::QueryTimeout)??;
    if config.reader_policy.is_some() {
        let bytes = capture.begin.len()
            + capture.finish.len()
            + capture.batches.iter().map(Vec::len).sum::<usize>();
        if !config.allow_capture(capture.rows, bytes) {
            return Err(ResultTooLarge);
        }
    }
    Ok(capture)
}

async fn read(
    config: &SourceConfig,
    task: &Assignment,
    known: &transfer::Checkpoint,
) -> Result<Capture, ConnectorError> {
    let open = &task.open;
    let Message::Open { plan: requested } = &open.message else {
        return Err(SourceDenied);
    };
    let table = &requested.table;
    if !config.valid()
        || requested.connector != config.connector
        || config.name != task.local_source
        || (!requested.incremental && !known.is_empty())
        || !catalog::allowed(config, table)
        || open.encode(requested).is_err()
        || (!task.all_columns && requested.columns.is_empty())
    {
        return Err(SourceDenied);
    }
    let op = Operation::Snapshot {
        table: table.clone(),
        columns: (!task.all_columns).then(|| requested.columns.clone()),
    };
    if config.connector != Connector::Postgresql {
        return integer::capture(config, &op, open, requested, known).await;
    }
    let (pool, mut tx) = postgres_read(config, &database_url(config)?).await?;
    let (marker, captured_at): (String, chrono::DateTime<chrono::Utc>) =
        sqlx::query_as("SELECT pg_current_snapshot()::text,transaction_timestamp()")
            .fetch_one(&mut *tx)
            .await
            .map_err(|_| SourceUnavailable)?;
    check_scope(&mut tx, config, table).await?;
    let schema = project(describe(&mut tx, table).await?, &op)?;
    let mut builder = Builder::new(open, requested, &schema, marker, captured_at, known)?;
    let key = schema
        .columns
        .iter()
        .find(|c| c.primary_key)
        .ok_or(UnsupportedSchema)?;
    let columns = schema
        .columns
        .iter()
        .map(|c| {
            format!(
                "left(src.{}::text,4097) AS {}",
                ident(&c.name),
                ident(&c.name)
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    let statement = format!(
        "SELECT {columns} FROM {}.{} AS src ORDER BY src.{} LIMIT $1",
        ident(&table.schema),
        ident(&table.table),
        ident(&key.name)
    );
    let mut stream = sqlx::query(sqlx::AssertSqlSafe(statement))
        .bind(transfer::MAX_ROWS as i64 + 1)
        .fetch(&mut *tx);
    while let Some(row) = stream.try_next().await.map_err(|_| SourceUnavailable)? {
        builder.push(wire_row(&row, &schema)?)?;
    }
    drop(stream);
    tx.commit().await.map_err(|_| SourceUnavailable)?;
    pool.close().await;
    builder.finish()
}

// All drivers use the same wire size accounting and hold at most one decoded batch.
pub(super) struct Builder<'a> {
    open: &'a Frame,
    plan: Plan,
    begin: Vec<u8>,
    batches: Vec<Vec<u8>>,
    rows: Vec<WireRow>,
    unchanged: Vec<uuid::Uuid>,
    known: &'a transfer::Checkpoint,
    count: usize,
    row_bytes: usize,
    batch_bytes: usize,
}

impl<'a> Builder<'a> {
    pub(super) fn new(
        open: &'a Frame,
        requested: &Plan,
        schema: &DiscoveredTable,
        marker: String,
        captured_at: chrono::DateTime<chrono::Utc>,
        known: &'a transfer::Checkpoint,
    ) -> Result<Self, ConnectorError> {
        if !schema.readable
            || (!requested.columns.is_empty() && requested.columns != schema.columns)
        {
            return Err(UnsupportedSchema);
        }
        let plan = Plan {
            columns: schema.columns.clone(),
            ..requested.clone()
        };
        let begin = encode(
            open,
            &plan,
            Message::Begin {
                plan: plan.clone(),
                source_snapshot: marker,
                captured_at,
            },
        )?;
        Ok(Self {
            open,
            plan,
            begin,
            batches: vec![],
            rows: vec![],
            unchanged: vec![],
            known,
            count: 0,
            row_bytes: 2,
            batch_bytes: 0,
        })
    }

    pub(super) fn push(&mut self, values: WireRow) -> Result<(), ConnectorError> {
        // The codec verifies the exact frame size including metadata.
        const PAYLOAD: usize = MAX_RESULT_BYTES - 512;
        let bytes = serde_json::to_vec(&values)
            .map_err(|_| SourceUnavailable)?
            .len();
        self.row_bytes += bytes + usize::from(self.count > 0);
        self.count += 1;
        if self.count > transfer::MAX_ROWS
            || self.row_bytes > transfer::MAX_ROW_BYTES
            || bytes + 1 > PAYLOAD
        {
            return Err(ResultTooLarge);
        }
        // Count the original row above, even when the batch carries just its ID.
        let same = if self.plan.incremental {
            let key = self
                .plan
                .columns
                .iter()
                .find(|c| c.primary_key)
                .ok_or(UnsupportedSchema)?;
            let id = values
                .get(&key.name)
                .and_then(Option::as_deref)
                .and_then(|v| source_key(&key.data_type, v))
                .ok_or(UnsupportedSchema)?;
            self.known
                .get(&id)
                .filter(|hash| **hash == row_hash(&values))
                .map(|_| id)
        } else {
            None
        };
        let size = if same.is_some() { 39 } else { bytes + 1 };
        if self.rows.len() + self.unchanged.len() == MAX_SNAPSHOT_ROWS
            || self.batch_bytes + size > PAYLOAD
        {
            flush(
                self.open,
                &self.plan,
                &mut self.batches,
                &mut self.rows,
                &mut self.unchanged,
            )?;
            self.batch_bytes = 0;
        }
        self.batch_bytes += size;
        if let Some(id) = same {
            self.unchanged.push(id);
        } else {
            self.rows.push(values);
        }
        Ok(())
    }

    pub(super) fn finish(mut self) -> Result<Capture, ConnectorError> {
        if !self.rows.is_empty() || !self.unchanged.is_empty() {
            flush(
                self.open,
                &self.plan,
                &mut self.batches,
                &mut self.rows,
                &mut self.unchanged,
            )?;
        }
        let finish = encode(
            self.open,
            &self.plan,
            Message::Finish {
                batches: self.batches.len() as u32,
                rows: self.count,
                row_bytes: self.row_bytes,
            },
        )?;
        Ok(Capture {
            rows: self.count,
            begin: self.begin,
            batches: self.batches,
            finish,
        })
    }
}

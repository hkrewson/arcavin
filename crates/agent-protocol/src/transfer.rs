//! Opt-in snapshot transfer over the existing authenticated agent channel.
use super::*;

pub const CAPABILITIES: [(Connector, &str); 3] = [
    (Connector::Postgresql, "arcavin-postgres-snapshots"),
    (Connector::Mysql, "arcavin-mysql-snapshots"),
    (Connector::Sqlite, "arcavin-sqlite-snapshots"),
];

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Assignment {
    pub local_source: String,
    pub target_digest: Option<String>,
    pub all_columns: bool,
    pub open: Frame,
}

pub const INCREMENTAL_HEADER: &str = "arcavin-incremental-transfer";
pub type Checkpoint = BTreeMap<Uuid, String>;
pub const HEADER: &str = "arcavin-snapshot-transfer";
pub const VERSION: u16 = 1;
pub const MAX_ROWS: usize = 10_002;
pub const MAX_ROW_BYTES: usize = 10_000_000;
pub const MAX_STAGING_BYTES: usize = 16_000_000;
pub const MAX_SECONDS: u32 = 120;
pub const MAX_OUTSTANDING: u32 = 1;

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Reply {
    ContractV1,
    UnsupportedVersion,
}

pub fn negotiate(offered: u16) -> Reply {
    if offered == VERSION {
        Reply::ContractV1
    } else {
        Reply::UnsupportedVersion
    }
}

pub type Row = BTreeMap<String, Option<String>>;

/// Immutable projection and mode authorized for this lease.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    pub connector: Connector,
    pub table: TableRef,
    pub columns: Vec<Column>,
    pub incremental: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Frame {
    pub version: u16,
    pub run_id: Uuid,
    pub attempt_id: Uuid,
    pub lease_token: Uuid,
    pub message: Message,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Message {
    Open {
        plan: Plan,
    },
    Checkpoint {
        sequence: u32,
        known: Checkpoint,
        last: bool,
    },
    Begin {
        plan: Plan,
        source_snapshot: String,
        captured_at: chrono::DateTime<chrono::Utc>,
    },
    Batch {
        sequence: u32,
        rows: Vec<Row>,
        unchanged: Vec<Uuid>,
    },
    Ack {
        sequence: u32,
    },
    Finish {
        batches: u32,
        rows: usize,
        row_bytes: usize,
    },
    Abort {
        code: ConnectorError,
    },
}

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    UnsupportedVersion,
    TooLarge,
    InvalidFrame,
}

// Use the same limit on both sides. Stop serializing as soon as the envelope overflows.
#[derive(Default)]
struct Buffer(Vec<u8>);
impl std::io::Write for Buffer {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        if bytes.len() > MAX_RESULT_BYTES - self.0.len() {
            return Err(std::io::ErrorKind::FileTooLarge.into());
        }
        self.0.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl Frame {
    pub fn encode(&self, plan: &Plan) -> Result<Vec<u8>, Error> {
        self.validate(plan)?;
        let mut buf = Buffer::default();
        serde_json::to_writer(&mut buf, self).map_err(|_| Error::TooLarge)?;
        Ok(buf.0)
    }

    pub fn decode(bytes: &[u8], plan: &Plan) -> Result<Self, Error> {
        if bytes.len() > MAX_RESULT_BYTES {
            return Err(Error::TooLarge);
        }
        let frame: Self = serde_json::from_slice(bytes).map_err(|_| Error::InvalidFrame)?;
        frame.validate(plan)?;
        Ok(frame)
    }

    fn validate(&self, plan: &Plan) -> Result<(), Error> {
        if self.version != VERSION {
            return Err(Error::UnsupportedVersion);
        }
        if self.run_id.is_nil()
            || self.attempt_id.is_nil()
            || self.lease_token.is_nil()
            || !valid_table(&plan.table)
            || plan.incremental && plan.columns.is_empty()
        {
            return Err(Error::InvalidFrame);
        }
        if plan.columns.is_empty() {
            return match &self.message {
                Message::Open { plan: requested } if requested == plan => Ok(()),
                Message::Abort { .. } => Ok(()),
                _ => Err(Error::InvalidFrame),
            };
        }
        if !valid_projection(&plan.columns) {
            return Err(Error::InvalidFrame);
        }
        let pk = plan
            .columns
            .iter()
            .find(|c| c.primary_key)
            .ok_or(Error::InvalidFrame)?;
        let key_type = pk.data_type.as_str();
        let valid_id = |id: &Uuid| {
            key_type == "uuid"
                || integer_after(*id)
                    .and_then(|n| source_key(key_type, &n.to_string()))
                    .is_some()
        };
        if !match plan.connector {
            Connector::Postgresql => matches!(key_type, "uuid" | "int2" | "int4" | "int8"),
            _ => key_type == "int8",
        } {
            return Err(Error::InvalidFrame);
        }
        let valid = match &self.message {
            Message::Open { plan: offered } => offered == plan,
            Message::Begin {
                plan: captured,
                source_snapshot,
                ..
            } => captured == plan && (1..=4096).contains(&source_snapshot.len()),
            Message::Checkpoint {
                sequence,
                known,
                last,
            } => {
                plan.incremental
                    && (*sequence as usize) < MAX_ROWS
                    && (!known.is_empty() || (*last && *sequence == 0))
                    && known.len() <= MAX_SNAPSHOT_ROWS
                    && known.iter().all(|(id, hash)| {
                        valid_id(id)
                            && hash.len() == 64
                            && hash.bytes().all(|b| b.is_ascii_hexdigit())
                    })
            }
            Message::Batch {
                sequence,
                rows,
                unchanged,
            } => {
                (*sequence as usize) < MAX_ROWS
                    && (1..=MAX_SNAPSHOT_ROWS).contains(&(rows.len() + unchanged.len()))
                    && (plan.incremental || unchanged.is_empty())
                    && unchanged.iter().all(valid_id)
                    && unchanged.windows(2).all(|pair| pair[0] < pair[1])
                    && rows.iter().all(|row| {
                        row.len() == plan.columns.len()
                            && plan.columns.iter().all(|c| match row.get(&c.name) {
                                Some(Some(v)) => {
                                    v.len() <= 4096
                                        && (!c.primary_key || source_key(key_type, v).is_some())
                                }
                                Some(None) => c.nullable,
                                None => false,
                            })
                    })
            }
            Message::Ack { sequence } => (*sequence as usize) < MAX_ROWS,
            Message::Finish {
                batches,
                rows,
                row_bytes,
            } => {
                *rows <= MAX_ROWS
                    && (2..=MAX_ROW_BYTES).contains(row_bytes)
                    && if *rows == 0 {
                        *batches == 0 && *row_bytes == 2
                    } else {
                        (rows.div_ceil(MAX_SNAPSHOT_ROWS)..=*rows).contains(&(*batches as usize))
                            && *row_bytes > 2
                    }
            }
            Message::Abort { .. } => true,
        };
        valid.then_some(()).ok_or(Error::InvalidFrame)
    }
}

#[cfg(test)]
mod tests;

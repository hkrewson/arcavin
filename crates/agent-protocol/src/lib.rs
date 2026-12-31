//! Versioned, bounded read-only protocol. It deliberately cannot carry SQL or credentials.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use utoipa::ToSchema;
use uuid::Uuid;
pub mod pair_snapshot;
pub mod transfer;
pub const PROTOCOL_VERSION: u32 = 2;
pub const MAX_SNAPSHOT_ROWS: usize = 1000;
pub const MAX_RESULT_BYTES: usize = 524_288;
#[derive(Clone, Debug, Serialize, Deserialize, ToSchema, PartialEq, Eq, PartialOrd, Ord)]
#[serde(deny_unknown_fields)]
pub struct TableRef {
    pub schema: String,
    pub table: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum Operation {
    Relationships {
        tables: Vec<TableRef>,
    },
    Discover,
    DiscoverMore {
        after: TableRef,
    },
    Incremental {
        table: TableRef,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        columns: Option<Vec<Column>>,
        known: BTreeMap<Uuid, String>,
    },
    Snapshot {
        table: TableRef,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        columns: Option<Vec<Column>>,
    },
    Read {
        table: TableRef,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        columns: Option<Vec<Column>>,
        after: Option<Uuid>,
        limit: u32,
    },
}
impl Operation {
    pub fn columns(&self) -> Option<&[Column]> {
        match self {
            Self::Snapshot { columns, .. }
            | Self::Read { columns, .. }
            | Self::Incremental { columns, .. } => columns.as_deref(),
            _ => None,
        }
    }
    pub fn valid(&self) -> bool {
        if self.columns().is_some_and(|cols| !valid_projection(cols)) {
            return false;
        }
        match self {
            Self::Relationships { tables } => {
                (1..=12).contains(&tables.len())
                    && tables
                        .iter()
                        .enumerate()
                        .all(|(i, t)| valid_table(t) && !tables[..i].contains(t))
            }
            Self::Discover => true,
            Self::DiscoverMore { after } => valid_table(after),
            Self::Incremental { table, known, .. } => {
                valid_table(table)
                    && known.len() <= MAX_SNAPSHOT_ROWS
                    && known
                        .values()
                        .all(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
            }
            Self::Snapshot { table, .. } => valid_table(table),
            Self::Read { table, limit, .. } => valid_table(table) && (1..=100).contains(limit),
        }
    }
}
pub fn valid_projection(columns: &[Column]) -> bool {
    let mut names = std::collections::BTreeSet::new();
    columns.len() <= 100
        && columns.iter().filter(|c| c.primary_key).count() == 1
        && columns.iter().all(|c| {
            !c.name.is_empty()
                && c.name.len() <= 63
                && names.insert(&c.name)
                && !c.data_type.is_empty()
                && c.data_type.len() <= 120
                && (!c.primary_key || !c.nullable)
        })
}
pub fn valid_table(t: &TableRef) -> bool {
    [&t.schema, &t.table]
        .iter()
        .all(|v| !v.is_empty() && v.len() <= 63 && !v.chars().any(char::is_control))
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Column {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
    pub primary_key: bool,
}
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct DiscoveredTable {
    /// Non-empty only when excluding these columns makes a table readable.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unsupported_columns: Vec<String>,
    pub table: TableRef,
    pub columns: Vec<Column>,
    pub readable: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, ToSchema, PartialEq, Eq, PartialOrd, Ord)]
#[serde(deny_unknown_fields)]
pub struct ForeignKey {
    pub child: TableRef,
    pub child_column: String,
    pub parent: TableRef,
    pub parent_column: String,
}
impl ForeignKey {
    pub fn matches(&self, tables: &[DiscoveredTable]) -> bool {
        let column = |table: &TableRef, name: &str| {
            tables
                .iter()
                .find(|t| {
                    &t.table == table
                        && (t.readable || !t.unsupported_columns.is_empty())
                        && !t.unsupported_columns.iter().any(|n| n == name)
                })
                .and_then(|t| t.columns.iter().find(|c| c.name == name))
        };
        let (Some(child), Some(parent)) = (
            column(&self.child, &self.child_column),
            column(&self.parent, &self.parent_column),
        ) else {
            return false;
        };
        let integer = |c: &Column| matches!(c.data_type.as_str(), "int2" | "int4" | "int8");
        parent.primary_key
            && ((child.data_type == "uuid" && parent.data_type == "uuid")
                || (integer(child) && integer(parent)))
    }
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Output {
    Relationships {
        tables: Vec<DiscoveredTable>,
        foreign_keys: Vec<ForeignKey>,
    },
    Snapshot {
        schema: DiscoveredTable,
        rows: Vec<BTreeMap<String, Option<String>>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unchanged: Option<Vec<Uuid>>,
        source_snapshot: String,
        captured_at: String,
    },
    Discovery {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        next_table: Option<TableRef>,
        tables: Vec<DiscoveredTable>,
    },
    Records {
        table: TableRef,
        primary_key: String,
        rows: Vec<BTreeMap<String, Option<String>>>,
        next_cursor: Option<Uuid>,
    },
    Error {
        code: ConnectorError,
    },
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConnectorError {
    SourceUnavailable,
    SourceDenied,
    UnsupportedSchema,
    ResultTooLarge,
    QueryTimeout,
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Task {
    pub protocol_version: u32,
    pub id: Uuid,
    pub lease_token: Uuid,
    #[serde(default, skip_serializing_if = "Connector::postgres")]
    pub connector: Connector,
    pub local_source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_digest: Option<String>,
    pub operation: Operation,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Completion {
    pub protocol_version: u32,
    pub id: Uuid,
    pub lease_token: Uuid,
    pub output: Output,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Poll {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comparison: Option<ComparisonReply>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub destinations: Vec<DestinationOffer>,
    pub protocol_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inventory: Option<Vec<Advertisement>>,
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Advertisement {
    pub local_name: String,
    pub name: String,
    pub connector: Connector,
    pub target_digest: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_age_minutes: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modified_unix: Option<i64>,
}
#[derive(Serialize, Deserialize)]
pub struct PollResponse {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pair_snapshot: Option<pair_snapshot::Agreement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<transfer::Assignment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer: Option<transfer::Reply>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comparison: Option<ComparisonTask>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rejected_aliases: Vec<String>,
    pub task: Option<Task>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Enrollment {
    pub protocol_version: u32,
    pub token: String,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct Enrolled {
    pub agent_id: Uuid,
    pub workspace_id: Uuid,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Connector {
    #[default]
    Postgresql,
    Mysql,
    Sqlite,
}
impl Connector {
    fn postgres(&self) -> bool {
        *self == Self::Postgresql
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Postgresql => "postgresql",
            Self::Mysql => "mysql",
            Self::Sqlite => "sqlite",
        }
    }
}

// Keep signed ordering in the low 64 bits of the existing UUID cursor.
const KEY_TAG: u128 = 0x72796d6d61508000_u128 << 64;
pub fn integer_key(raw: &str) -> Option<Uuid> {
    let n = raw.parse::<i64>().ok()?;
    (n.to_string() == raw).then(|| Uuid::from_u128(KEY_TAG | u128::from((n as u64) ^ (1 << 63))))
}
pub fn integer_after(id: Uuid) -> Option<i64> {
    (id.as_u128() >> 64 == KEY_TAG >> 64).then_some(((id.as_u128() as u64) ^ (1 << 63)) as i64)
}
pub fn row_hash(row: &BTreeMap<String, Option<String>>) -> String {
    use sha2::{Digest, Sha256};
    let bytes = serde_json::to_vec(row).expect("string map is JSON serializable");
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
/// Keep the type from discovery authoritative, including integer width.
pub fn source_key(data_type: &str, raw: &str) -> Option<Uuid> {
    match data_type {
        "uuid" => Uuid::parse_str(raw).ok().filter(|id| id.to_string() == raw),
        "int2" => {
            raw.parse::<i16>().ok()?;
            integer_key(raw)
        }
        "int4" => {
            raw.parse::<i32>().ok()?;
            integer_key(raw)
        }
        "int8" => integer_key(raw),
        _ => None,
    }
}

#[derive(Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DestinationColumn {
    pub name: String,
    pub data_type: String,
    pub primary_key: bool,
    pub nullable: bool,
    pub generated: bool,
    pub has_default: bool,
}

/// One exact destination table. No connection details or executable requests.
#[derive(Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DestinationOffer {
    #[serde(default, skip_serializing_if = "Connector::postgres")]
    pub connector: Connector,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schema_digest: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pilot: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub columns: Vec<DestinationColumn>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relation_digest: Option<String>,
    pub alias: String,
    pub target_digest: String,
    pub table: TableRef,
    pub insert: bool,
    pub update: bool,
    pub verified: bool,
}
impl DestinationOffer {
    pub fn valid(&self) -> bool {
        let mut names = std::collections::BTreeSet::new();
        self.schema_digest
            .as_ref()
            .is_none_or(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            && (!self.verified
                || self.connector == Connector::Postgresql
                || self.schema_digest.is_some())
            && self.columns.len() <= 100
            && self.columns.iter().all(|c| {
                !c.name.is_empty()
                    && c.name.len() <= 63
                    && !c.name.chars().any(char::is_control)
                    && names.insert(&c.name)
                    && matches!(
                        c.data_type.as_str(),
                        "text"
                            | "uuid"
                            | "bool"
                            | "date"
                            | "int2"
                            | "int4"
                            | "int8"
                            | "numeric"
                            | "unsupported"
                    )
            })
            && self.relation_digest.as_ref().is_none_or(|d| {
                d.len() == 64
                    && d.bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            })
            && (self.insert || self.update)
            && valid_table(&self.table)
            && !self.alias.is_empty()
            && self.alias.len() <= 64
            && self
                .alias
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'-' | b'_'))
            && self.target_digest.len() == 64
            && self
                .target_digest
                .bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    }
}

#[cfg(test)]
mod keys {
    #[test]
    fn typed_source_keys_preserve_width_and_format() {
        for (ty, min, max) in [
            ("int2", i16::MIN as i64, i16::MAX as i64),
            ("int4", i32::MIN as i64, i32::MAX as i64),
            ("int8", i64::MIN, i64::MAX),
        ] {
            for n in [min, 0, max] {
                assert_eq!(
                    source_key(ty, &n.to_string()).and_then(integer_after),
                    Some(n)
                );
            }
            for n in [i128::from(min) - 1, i128::from(max) + 1] {
                assert!(source_key(ty, &n.to_string()).is_none());
            }
            for bad in [
                "01",
                "+1",
                "-0",
                "1.0",
                "",
                "00000000-0000-0000-0000-000000000000",
            ] {
                assert!(source_key(ty, bad).is_none());
            }
        }
        assert!(source_key("uuid", "123").is_none());
        assert!(source_key("text", "123").is_none());
    }
    use super::*;
    #[test]
    fn signed_order_and_round_trip() {
        let nums = [i64::MIN, -1, 0, 1, i64::MAX];
        let ids = nums.map(|n| integer_key(&n.to_string()).unwrap());
        assert!(ids.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(ids.map(integer_after), nums.map(Some));
        assert!(integer_after(Uuid::nil()).is_none());
        assert!(integer_key("01").is_none());
    }
}

#[derive(Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Comparison {
    pub offer: DestinationOffer,
    pub columns: Vec<String>,
    pub keys: Vec<String>,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct ComparisonTask {
    pub token: Uuid,
    pub input: Comparison,
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct ComparisonReply {
    pub token: Uuid,
    pub rows: Option<Vec<Vec<Option<String>>>>,
}

// A single-use, bounded destination task. Column zero is always the key.
// Each patch contains indices into comparison.columns, never SQL fragments.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PilotTask {
    pub token: Uuid,
    pub deadline: i64,
    pub comparison: Comparison,
    pub before: Vec<Vec<Option<String>>>,
    pub patches: Vec<Vec<(usize, Option<String>)>>,
    pub insert: bool,
    pub update: bool,
}
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PilotOutcome {
    Verified,
    Conflict,
    Failed,
    Unknown,
    Unverified,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PilotReceipt {
    pub token: Uuid,
    pub outcome: PilotOutcome,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PilotPoll {
    pub receipt: Option<PilotReceipt>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecoveryPoll {
    pub receipt: Option<ComparisonReply>,
}

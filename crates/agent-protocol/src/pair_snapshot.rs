//! Independent of large transfers. Version 1 covers two standard reads.
use super::*;

pub const HEADERS: [(Connector, &str); 3] = [
    (Connector::Postgresql, "arcavin-postgres-pair-snapshot"),
    (Connector::Mysql, "arcavin-mysql-pair-snapshot"),
    (Connector::Sqlite, "arcavin-sqlite-pair-snapshot"),
];

#[derive(Serialize, Deserialize)]
pub struct Agreement {
    pub version: u16,
    pub connectors: Vec<String>,
}

impl Agreement {
    pub fn supports(reply: Option<&Self>, connector: &Connector) -> bool {
        reply.is_some_and(|r| r.version == 1 && r.connectors.iter().any(|c| c == connector.name()))
    }
}

/// Exact, bounded projections. A missing column list cannot widen a read.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Projection {
    pub table: TableRef,
    pub columns: Vec<Column>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Assignment {
    pub attempt: Uuid,
    pub lease: Uuid,
    pub connector: Connector,
    pub local_source: String,
    pub target_digest: Option<String>,
    pub policy: [u8; 32],
    pub members: [Projection; 2],
}

impl Assignment {
    pub fn valid(&self) -> bool {
        !self.attempt.is_nil()
            && !self.lease.is_nil()
            && self.members[0].table != self.members[1].table
            && self
                .members
                .iter()
                .all(|p| valid_table(&p.table) && valid_projection(&p.columns))
    }

    pub fn receipt(&self) -> Receipt {
        use sha2::{Digest, Sha256};
        Receipt {
            attempt: self.attempt,
            lease: self.lease,
            projection: Sha256::digest(serde_json::to_vec(self).expect("serializable pair plan"))
                .into(),
        }
    }
}

/// An agent echoes the exact plan it checked without returning source identifiers.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Receipt {
    pub attempt: Uuid,
    pub lease: Uuid,
    pub projection: [u8; 32],
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn require_matching_gateway_and_engine() {
        for (json, expected) in [
            (r#"{"task":null,"transfer":"contract_v1"}"#, false),
            (
                r#"{"task":null,"pair_snapshot":{"version":2,"connectors":["sqlite"]}}"#,
                false,
            ),
            (
                r#"{"task":null,"pair_snapshot":{"version":1,"connectors":["mysql"]}}"#,
                false,
            ),
            (
                r#"{"task":null,"pair_snapshot":{"version":1,"connectors":["sqlite"]}}"#,
                true,
            ),
        ] {
            let r: PollResponse = serde_json::from_str(json).unwrap();
            assert_eq!(
                Agreement::supports(r.pair_snapshot.as_ref(), &Connector::Sqlite),
                expected
            );
        }
    }
}

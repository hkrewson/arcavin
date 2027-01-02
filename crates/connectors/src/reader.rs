//! Local reader restrictions are never supplied by the manager.
use super::*;
use serde::Serialize;
use std::collections::BTreeSet;

#[derive(Serialize, Deserialize, Ord, PartialOrd, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Permission {
    Discover,
    Relationships,
    Read,
    Snapshot,
    Incremental,
    Transfer,
    Pair,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReaderPolicy {
    operations: BTreeSet<Permission>,
    columns: Option<BTreeSet<String>>,
    max_rows: usize,
    max_bytes: usize,
}

impl ReaderPolicy {
    pub(super) fn valid(&self) -> bool {
        !self.operations.is_empty()
            && (1..=transfer::MAX_ROWS).contains(&self.max_rows)
            && (1..=transfer::MAX_STAGING_BYTES).contains(&self.max_bytes)
            && self.columns.as_ref().is_none_or(|cols| {
                !cols.is_empty()
                    && cols.len() <= 100
                    && cols.iter().all(|s| {
                        !s.trim().is_empty() && s.len() <= 255 && !s.chars().any(char::is_control)
                    })
            })
    }

    fn projected(&self, columns: Option<&[Column]>) -> bool {
        self.columns.as_ref().is_none_or(|allowed| {
            columns.is_some_and(|list| {
                !list.is_empty() && list.iter().all(|c| allowed.contains(&c.name))
            })
        })
    }

    pub(super) fn permits(&self, op: &Operation) -> bool {
        let action = match op {
            Operation::Discover | Operation::DiscoverMore { .. } => Permission::Discover,
            Operation::Relationships { .. } => Permission::Relationships,
            Operation::Read { limit, .. } if *limit as usize > self.max_rows => return false,
            Operation::Read { .. } => Permission::Read,
            Operation::Snapshot { .. } => Permission::Snapshot,
            Operation::Incremental { .. } => Permission::Incremental,
        };
        self.operations.contains(&action) && self.projected(op.columns())
    }
    pub(super) fn output(&self, output: &Output) -> bool {
        let count = match output {
            Output::Snapshot {
                rows, unchanged, ..
            } => rows.len() + unchanged.as_ref().map_or(0, Vec::len),
            Output::Records { rows, .. } => rows.len(),
            Output::Relationships {
                tables,
                foreign_keys,
            } => tables.len() + foreign_keys.len(),
            Output::Discovery { tables, .. } => tables.len(),
            Output::Error { .. } => return true,
        };
        count <= self.max_rows
            && serde_json::to_vec(output).is_ok_and(|v| v.len() <= self.max_bytes)
    }
    pub(super) fn pair(&self, columns: &[Column]) -> bool {
        self.operations.contains(&Permission::Pair)
            && self.operations.contains(&Permission::Snapshot)
            && self.projected(Some(columns))
    }
}

impl SourceConfig {
    pub fn permits_transfer(&self, task: &transfer::Assignment) -> bool {
        let transfer::Message::Open { plan } = &task.open.message else {
            return false;
        };
        self.valid()
            && catalog::allowed(self, &plan.table)
            && self.connector == plan.connector
            && self.name == task.local_source
            && self.reader_policy.as_ref().is_none_or(|p| {
                p.operations.contains(&Permission::Transfer)
                    && p.operations.contains(if plan.incremental {
                        &Permission::Incremental
                    } else {
                        &Permission::Snapshot
                    })
                    && p.projected((!task.all_columns).then_some(plan.columns.as_slice()))
            })
    }
    pub(super) fn allow_capture(&self, rows: usize, bytes: usize) -> bool {
        self.reader_policy
            .as_ref()
            .is_none_or(|p| rows <= p.max_rows && bytes <= p.max_bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn local_policy_precedes_connection() {
        let cfg:SourceConfig=serde_json::from_value(serde_json::json!({"connector":"sqlite","name":"fixture","database_file":"/missing.sqlite","tables":[{"schema":"main","table":"inventory"}],
 "reader_policy":{"operations":["read","discover"],"columns":["id"],"max_rows":3,"max_bytes":100}})).unwrap();
        assert!(cfg.valid());
        let op = |name: &str, limit: u32, table: &str| Operation::Read {
            table: TableRef {
                schema: "main".into(),
                table: table.into(),
            },
            columns: Some(vec![Column {
                name: name.into(),
                data_type: "int8".into(),
                nullable: false,
                primary_key: true,
            }]),
            after: None,
            limit,
        };
        let p = cfg.reader_policy.as_ref().unwrap();
        assert!(p.permits(&op("id", 3, "inventory")));
        for denied in [
            Operation::Discover,
            op("private", 3, "inventory"),
            op("id", 4, "inventory"),
            op("id", 1, "other"),
            Operation::Snapshot {
                table: cfg.tables[0].clone(),
                columns: None,
            },
        ] {
            assert!(matches!(
                execute(&cfg, &denied).await,
                Output::Error {
                    code: ConnectorError::SourceDenied
                }
            ));
        }
        assert!(!cfg.allow_capture(4, 20));
        assert!(!cfg.allow_capture(1, 101));
        assert!(cfg.allow_capture(3, 100));
    }
}

//! Check both members before opening a source and again before returning any rows.
use super::*;
use arcavin_agent_protocol::pair_snapshot::{Assignment, Receipt};
use sha2::{Digest, Sha256};

impl SourceConfig {
    /// Only local policy inputs participate. Never serialize connection credentials.
    pub fn pair_policy(&self) -> Result<[u8; 32], ConnectorError> {
        if !self.valid() {
            return Err(ConnectorError::SourceDenied);
        }
        let bytes = serde_json::to_vec(&(
            &self.name,
            self.connector,
            &self.tables,
            &self.schemas,
            &self.reader_policy,
        ))
        .map_err(|_| ConnectorError::SourceDenied)?;
        Ok(Sha256::digest(bytes).into())
    }

    pub fn authorize_pair(
        &self,
        plan: &Assignment,
        target: Option<&str>,
    ) -> Result<Receipt, ConnectorError> {
        if self.name != plan.local_source
            || self.connector != plan.connector
            || target != plan.target_digest.as_deref()
            || self.pair_policy()? != plan.policy
            || !plan.valid()
            || plan.members.iter().any(|m| {
                !catalog::allowed(self, &m.table)
                    || self
                        .reader_policy
                        .as_ref()
                        .is_some_and(|p| !p.pair(&m.columns))
            })
        {
            return Err(ConnectorError::SourceDenied);
        }
        Ok(plan.receipt())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use arcavin_agent_protocol::pair_snapshot::Projection;
    use uuid::Uuid;
    #[test]
    fn both_members_require_current_policy() {
        let mut config:SourceConfig=serde_json::from_str(r#"{"connector":"sqlite","name":"books","database_file":"/tmp/books.sqlite","schemas":["main"]}"#).unwrap();
        let mut plan = Assignment {
            attempt: Uuid::new_v4(),
            lease: Uuid::new_v4(),
            connector: Connector::Sqlite,
            local_source: "books".into(),
            target_digest: None,
            policy: config.pair_policy().unwrap(),
            members: ["series", "volumes"].map(|name| Projection {
                table: TableRef {
                    schema: "main".into(),
                    table: name.into(),
                },
                columns: vec![Column {
                    name: "id".into(),
                    primary_key: true,
                    nullable: false,
                    data_type: "integer".into(),
                }],
            }),
        };
        assert!(config.authorize_pair(&plan, None).is_ok());
        assert!(config.authorize_pair(&plan, Some("different")).is_err());
        config.schemas.clear();
        config.tables = plan.members.each_ref().map(|m| m.table.clone()).to_vec();
        assert!(config.authorize_pair(&plan, None).is_err());
        plan.policy = config.pair_policy().unwrap();
        assert!(config.authorize_pair(&plan, None).is_ok());
        for i in 0..2 {
            config.tables = vec![plan.members[i].table.clone()];
            plan.policy = config.pair_policy().unwrap();
            assert!(matches!(
                config.authorize_pair(&plan, None),
                Err(ConnectorError::SourceDenied)
            ));
        }
    }
}

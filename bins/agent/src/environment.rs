use arcavin_agent_protocol::{Advertisement, Connector, TableRef};
use arcavin_connectors::{NetworkSource, Password, SourceConfig};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::PathBuf};

type Settings = BTreeMap<String, String>;
type Result<T> = std::result::Result<T, &'static str>;
const INVALID: &str = "Invalid agent source settings";

fn take(map: &mut Settings, key: &str) -> Result<String> {
    map.remove(key)
        .filter(|v| !v.trim().is_empty() && !v.chars().any(char::is_control))
        .ok_or(INVALID)
}
fn path(value: String) -> Result<PathBuf> {
    let p = PathBuf::from(value);
    if !p.is_absolute() {
        return Err(INVALID);
    }
    Ok(p)
}
pub(super) fn load(
    sources: &mut Vec<SourceConfig>,
    env: impl IntoIterator<Item = (String, String)>,
) -> Result<Option<Vec<Advertisement>>> {
    let mut groups: BTreeMap<String, Settings> = BTreeMap::new();
    let mut enabled = false;
    for (key, value) in env {
        if key == "ARCAVIN_AUTO_REGISTER_SOURCES" {
            enabled = value.parse().map_err(|_| INVALID)?;
            continue;
        }
        let (id, field) = key
            .strip_prefix("ARCAVIN_SOURCE_")
            .and_then(|k| k.split_once('_'))
            .ok_or(INVALID)?;
        if id.is_empty()
            || id.len() > 64
            || !id
                .bytes()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        {
            return Err(INVALID);
        }
        groups
            .entry(id.to_ascii_lowercase())
            .or_default()
            .insert(field.into(), value);
    }
    if !enabled {
        return if groups.is_empty() {
            Ok(None)
        } else {
            Err(INVALID)
        };
    }
    if groups.len() + sources.len() > 32 {
        return Err(INVALID);
    }
    let mut inventory = Vec::new();
    for (alias, mut fields) in groups {
        let connector = match take(&mut fields, "TYPE")?.as_str() {
            "postgresql" => Connector::Postgresql,
            "mysql" => Connector::Mysql,
            "sqlite" => Connector::Sqlite,
            _ => return Err(INVALID),
        };
        let name = fields.remove("NAME").unwrap_or_else(|| alias.clone());
        if name.trim() != name
            || name.is_empty()
            || name.chars().count() > 120
            || name.chars().any(char::is_control)
            || name.contains("://")
            || sources.iter().any(|s| s.name == alias)
        {
            return Err(INVALID);
        }
        let mut tables = Vec::new();
        let schemas = if fields.contains_key("SCHEMAS") {
            take(&mut fields, "SCHEMAS")?
                .split(',')
                .map(|s| s.trim().to_owned())
                .collect()
        } else {
            vec![]
        };
        if schemas.is_empty() {
            for pair in take(&mut fields, "TABLES")?.split(',') {
                let (schema, table) = pair.trim().split_once('.').ok_or(INVALID)?;
                if [schema, table].iter().any(|v| {
                    !v.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
                }) {
                    return Err(INVALID);
                }
                let item = TableRef {
                    schema: schema.into(),
                    table: table.into(),
                };
                if tables.contains(&item) {
                    return Err(INVALID);
                }
                tables.push(item);
            }
        }
        let mut source = SourceConfig {
            reader_policy: fields
                .remove("READER_POLICY")
                .map(|v| serde_json::from_str(&v).map_err(|_| INVALID))
                .transpose()?,
            schemas,
            name: alias.clone(),
            connector,
            tables,
            network: None,
            database_url_file: None,
            database_file: None,
            allow_plaintext: false,
        };
        let max_age_minutes = if connector == Connector::Sqlite {
            fields
                .remove("MAX_AGE_MINUTES")
                .map(|v| {
                    v.parse::<i32>()
                        .ok()
                        .filter(|n| (1..=10080).contains(n))
                        .ok_or(INVALID)
                })
                .transpose()?
        } else {
            None
        };
        let endpoint = if connector == Connector::Sqlite {
            let file = path(take(&mut fields, "FILE")?)?;
            let endpoint = serde_json::json!([connector, file]);
            source.database_file = Some(file);
            endpoint
        } else {
            let host = take(&mut fields, "HOST")?;
            if host.contains(['/', '@', '?', '#']) || host.chars().any(char::is_whitespace) {
                return Err(INVALID);
            }
            let port = match fields.remove("PORT") {
                Some(v) => v.parse::<u16>().ok().filter(|p| *p != 0).ok_or(INVALID)?,
                None if connector == Connector::Mysql => 3306,
                None => 5432,
            };
            let database = take(&mut fields, "DATABASE")?;
            let username = take(&mut fields, "USERNAME")?;
            let password = match (fields.remove("PASSWORD"), fields.remove("PASSWORD_FILE")) {
                (Some(v), None) => Password::Value(v),
                (None, Some(p)) => Password::File(path(p)?),
                _ => return Err(INVALID),
            };
            if password.read().is_none() {
                return Err(INVALID);
            }
            let ca = fields.remove("CA_FILE").map(path).transpose()?;
            let endpoint = serde_json::json!([connector, host, port, database, username]);
            source.network = Some(NetworkSource {
                host,
                port,
                database,
                username,
                password,
                ca,
            });
            endpoint
        };
        if !fields.is_empty() || !source.valid() {
            return Err(INVALID);
        }
        let target_digest = Sha256::digest(endpoint.to_string())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        inventory.push(Advertisement {
            local_name: alias,
            name,
            connector,
            target_digest,
            max_age_minutes,
            modified_unix: None,
        });
        sources.push(source);
    }
    Ok(Some(inventory))
}

pub(super) fn observe(items: &mut [Advertisement], sources: &[SourceConfig]) {
    for item in items.iter_mut().filter(|i| i.max_age_minutes.is_some()) {
        item.modified_unix = sources
            .iter()
            .find(|s| s.name == item.local_name)
            .and_then(|s| s.database_file.as_ref())
            .and_then(|p| p.metadata().ok())
            .filter(|m| m.is_file())
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .and_then(|d| i64::try_from(d.as_secs()).ok())
            .filter(|s| *s <= 253402300799);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn settings() -> Settings {
        [
            ("ARCAVIN_AUTO_REGISTER_SOURCES", "true"),
            ("ARCAVIN_SOURCE_SALES_TYPE", "postgresql"),
            ("ARCAVIN_SOURCE_SALES_HOST", "private.internal"),
            ("ARCAVIN_SOURCE_SALES_DATABASE", "private_catalog"),
            ("ARCAVIN_SOURCE_SALES_USERNAME", "local_reader"),
            ("ARCAVIN_SOURCE_SALES_PASSWORD", "special:@/?#%$"),
            ("ARCAVIN_SOURCE_SALES_TABLES", "public.items,public.labels"),
        ]
        .into_iter()
        .map(|(k, v)| (k.into(), v.into()))
        .collect()
    }
    #[test]
    fn poll_contains_only_metadata_and_password_rotation_keeps_identity() {
        let mut local = vec![];
        let ad = load(&mut local, settings()).unwrap().unwrap();
        assert!(!local[0].allow_plaintext);
        assert_eq!(local[0].network.as_ref().unwrap().port, 5432);
        assert_eq!(local[0].tables.len(), 2);
        let wire = serde_json::to_value(arcavin_agent_protocol::Poll {
            comparison: None,
            destinations: vec![],
            protocol_version: 2,
            inventory: Some(ad.clone()),
        })
        .unwrap();
        assert_eq!(
            wire["inventory"][0],
            serde_json::json!({"name":"sales","local_name":"sales","connector":"postgresql","target_digest":ad[0].target_digest})
        );
        let mut map = settings();
        map.insert("ARCAVIN_SOURCE_SALES_PASSWORD".into(), "changed".into());
        assert_eq!(
            ad[0].target_digest,
            load(&mut vec![], map.clone()).unwrap().unwrap()[0].target_digest
        );
        map.insert("ARCAVIN_SOURCE_SALES_DATABASE".into(), "other".into());
        assert_ne!(
            ad[0].target_digest,
            load(&mut vec![], map).unwrap().unwrap()[0].target_digest
        );
    }
    #[test]
    fn schema_scope_is_explicit_and_exclusive() {
        let mut map = settings();
        let key = "ARCAVIN_SOURCE_SALES_SCHEMAS".to_string();
        map.insert(key.clone(), "public, reports".into());
        assert!(load(&mut vec![], map.clone()).is_err());
        map.remove("ARCAVIN_SOURCE_SALES_TABLES");
        let mut local = vec![];
        load(&mut local, map.clone()).unwrap();
        assert_eq!(local[0].schemas, ["public", "reports"]);
        for invalid in [
            "",
            "*",
            "public,",
            "public,public",
            "pg_catalog",
            "information_schema",
        ] {
            map.insert(key.clone(), invalid.into());
            assert!(load(&mut vec![], map.clone()).is_err());
        }
    }
    #[test]
    fn reject_ambiguous_or_incomplete_settings() {
        for (key, value) in [
            ("PORT", "0"),
            ("TABLES", "public.*"),
            ("TABLES", "public.a,public.a"),
            ("PASSWORD_FILE", "/tmp/a"),
            ("PASSWORD", ""),
            ("NAME", "postgres://reader"),
            ("ALLOW_PLAINTEXT", "true"),
            ("HOST", "db/path"),
        ] {
            let mut map = settings();
            map.insert(format!("ARCAVIN_SOURCE_SALES_{key}"), value.into());
            assert!(load(&mut vec![], map).is_err());
        }
        let mut map = settings();
        map.remove("ARCAVIN_AUTO_REGISTER_SOURCES");
        assert!(load(&mut vec![], map).is_err());
        let mut local = vec![];
        load(&mut local, settings()).unwrap();
        assert!(load(&mut local, settings()).is_err());
    }
    #[test]
    fn legacy_poll_stays_compatible() {
        let poll = arcavin_agent_protocol::Poll {
            comparison: None,
            destinations: vec![],
            protocol_version: 2,
            inventory: load(&mut vec![], Settings::new()).unwrap(),
        };
        assert_eq!(
            serde_json::to_string(&poll).unwrap(),
            r#"{"protocol_version":2}"#
        );
    }
}

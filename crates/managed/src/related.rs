//! One-hop virtual fields. Only physical scalar inputs are eligible, so opposite
//! directions and self relationships cannot form calculation cycles.
use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use utoipa::ToSchema;

#[derive(Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RelatedSpec {
    pub relationship_id: Uuid,
    pub children: bool,
    pub target_field: Option<FieldId>,
    pub operation: Option<Aggregate>,
}
#[derive(Clone, Copy, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Aggregate {
    Sum,
    Average,
    Min,
    Max,
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct RelatedField {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mirror_parent_field: Option<FieldId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mirror_child_field: Option<FieldId>,

    pub spec: RelatedSpec,
    pub target_table: TableId,
    pub child_field: Option<FieldId>,
    pub source_kind: Option<FieldKind>,
    pub relationship_name: String,
    pub target_name: Option<String>,
}

pub(crate) async fn register(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    table: &ManagedTable,
    field: &FieldView,
    spec: RelatedSpec,
) -> Result<(), ServiceError> {
    let ws = table.workspace_id;
    let r = relationships::get_relationship(tx, ws, spec.relationship_id).await?;
    let (origin, target) = if spec.children {
        (r.parent_table, r.child_table)
    } else {
        (r.child_table, r.parent_table)
    };
    if origin != table.id {
        return Err(ServiceError::InvalidInput);
    }
    let other = if target == table.id {
        if !a.scopes.contains(&Action::TableRead) {
            return Err(ServiceError::Forbidden);
        }
        table
    } else {
        &catalog::load_table(tx, a, ws, target, Action::TableRead).await?
    };
    let (p, c) = if spec.children {
        (table, other)
    } else {
        (other, table)
    };
    if r.mirror_parent_field
        .is_some_and(|id| !p.fields.iter().any(|f| f.id == id))
        || r.mirror_child_field
            .is_some_and(|id| !c.fields.iter().any(|f| f.id == id))
    {
        return Err(ServiceError::NotFound);
    }
    let source = spec
        .target_field
        .map(|id| {
            other
                .fields
                .iter()
                .find(|f| f.id == id)
                .ok_or(ServiceError::InvalidInput)
        })
        .transpose()?;
    if source.is_some_and(|f| {
        f.kind.related()
            || matches!(
                f.kind,
                FieldKind::Formula
                    | FieldKind::Attachment
                    | FieldKind::MultiSelect
                    | FieldKind::Collaborator
            )
    }) {
        return Err(ServiceError::InvalidInput);
    }
    let valid = match field.kind {
        FieldKind::LinkedRecord => spec.operation.is_none(),
        FieldKind::Lookup => source.is_some() && spec.operation.is_none(),
        FieldKind::Count => source.is_none() && spec.operation.is_none(),
        FieldKind::Rollup => source.is_some_and(|f| f.kind.numeric()) && spec.operation.is_some(),
        _ => false,
    };
    if !valid {
        return Err(ServiceError::InvalidInput);
    }
    sqlx::query("INSERT INTO metadata.related_fields(field_id,table_id,relationship_id,children,target_table,target_field,operation) VALUES($1,$2,$3,$4,$5,$6,$7)")
 .bind(field.id.0).bind(origin.0).bind(r.id).bind(spec.children).bind(target.0).bind(spec.target_field.map(|id|id.0)).bind(spec.operation.map(|op|match op{Aggregate::Sum=>"sum",Aggregate::Average=>"average",Aggregate::Min=>"min",Aggregate::Max=>"max"})).execute(&mut **tx).await?;
    Ok(())
}
pub(crate) async fn attach(
    tx: &mut Transaction<'_, Postgres>,
    table: &mut ManagedTable,
) -> Result<(), ServiceError> {
    if !table.fields.iter().any(|f| f.kind.related()) {
        return Ok(());
    }
    let rows=sqlx::query("SELECT d.field_id,d.relationship_id,d.target_table,d.target_field,d.operation,d.children,r.child_field,r.mirror_parent_field,r.mirror_child_field,r.name,f.kind,f.name AS target_name FROM metadata.related_fields d JOIN metadata.relationships r ON r.id=d.relationship_id LEFT JOIN metadata.catalog_fields f ON f.id=d.target_field WHERE d.table_id=$1").bind(table.id.0).fetch_all(&mut **tx).await?;
    for field in table.fields.iter_mut().filter(|f| f.kind.related()) {
        let row = rows
            .iter()
            .find(|r| r.get::<Uuid, _>("field_id") == field.id.0)
            .ok_or(ServiceError::Unavailable)?;
        field.read_only = true;
        field.related = Some(RelatedField {
            mirror_parent_field: row
                .get::<Option<Uuid>, _>("mirror_parent_field")
                .map(FieldId),
            mirror_child_field: row
                .get::<Option<Uuid>, _>("mirror_child_field")
                .map(FieldId),
            spec: RelatedSpec {
                relationship_id: row.get("relationship_id"),
                children: row.get("children"),
                target_field: row.get::<Option<Uuid>, _>("target_field").map(FieldId),
                operation: serde_json::from_value(json!(row.get::<Option<String>, _>("operation")))
                    .map_err(|_| ServiceError::Unavailable)?,
            },
            target_table: TableId(row.get("target_table")),
            child_field: row.get::<Option<Uuid>, _>("child_field").map(FieldId),
            source_kind: serde_json::from_value(json!(row.get::<Option<String>, _>("kind")))
                .map_err(|_| ServiceError::Unavailable)?,
            relationship_name: row.get("name"),
            target_name: row.get("target_name"),
        });
    }
    Ok(())
}

// View access on the origin never grants read access to the target table.
// Check the native key, label/value field and token ceiling before formula pruning.
pub(crate) async fn restrict(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    table: &mut ManagedTable,
) -> Result<(), ServiceError> {
    if !table.fields.iter().any(|f| f.related.is_some()) {
        return Ok(());
    }
    let ws = table.workspace_id;
    let rules = sqlx::query(
        "SELECT table_id,field_id,level FROM metadata.acl_for($1,$2) WHERE view_id IS NULL",
    )
    .bind(ws.0)
    .bind(actor.principal_id.0)
    .fetch_all(&mut **tx)
    .await?;
    let level = |id: TableId, f: Option<FieldId>| {
        rules
            .iter()
            .find(|r| {
                r.get::<Uuid, _>("table_id") == id.0
                    && r.get::<Option<Uuid>, _>("field_id") == f.map(|i| i.0)
            })
            .map(|r| r.get::<i32, _>("level"))
    };
    let local = table.id;
    let visible: std::collections::HashSet<_> = table.fields.iter().map(|f| f.id).collect();
    let readable = |id: TableId, f: FieldId| {
        if id == local {
            visible.contains(&f)
        } else {
            actor.role == Role::Owner || level(id, Some(f)) != Some(0)
        }
    };
    table.fields.retain(|f| {
        let Some(r) = &f.related else { return true };
        let peer = r.target_table;
        arcavin_policy::allows(
            actor,
            ws,
            Some(peer),
            &arcavin_metadata::access::actions(level(peer, None)),
            Action::TableRead,
        ) && r
            .spec
            .target_field
            .is_none_or(|field| readable(peer, field))
            && r.mirror_parent_field
                .is_none_or(|f| readable(if r.spec.children { local } else { peer }, f))
            && r.mirror_child_field
                .is_none_or(|f| readable(if r.spec.children { peer } else { local }, f))
            && r.child_field
                .is_none_or(|field| readable(if r.spec.children { peer } else { local }, field))
    });
    Ok(())
}

impl RelatedField {
    fn join(&self, origin: TableId) -> String {
        let from = physical(origin);
        let to = physical(self.target_table);
        if let Some(field) = self.child_field {
            let key = column(field);
            let predicate = if self.spec.children {
                format!("peer.{key}=origin.id")
            } else {
                format!("peer.id=origin.{key}")
            };
            format!("{from} origin JOIN {to} peer ON {predicate}")
        } else {
            let (local, remote) = if self.spec.children {
                ("parent_record", "child_record")
            } else {
                ("child_record", "parent_record")
            };
            if let (Some(pk), Some(fk)) = (self.mirror_parent_field, self.mirror_child_field) {
                let (p, c) = if self.spec.children {
                    (origin, self.target_table)
                } else {
                    (self.target_table, origin)
                };
                let pairs = relationships::mirror_pairs(p, c, pk, fk);
                return format!(
                    "{from} origin JOIN {pairs} l ON l.{local}=origin.id JOIN {to} peer ON peer.id=l.{remote}"
                );
            }
            format!(
                "{from} origin JOIN metadata.platform_links l ON l.{local}=origin.id AND l.relationship_id='{}'::uuid JOIN {to} peer ON peer.id=l.{remote}",
                self.spec.relationship_id
            )
        }
    }
    fn query(&self, origin: TableId, kind: FieldKind) -> Result<String, ServiceError> {
        let join = self.join(origin);
        let source = self
            .spec
            .target_field
            .map_or_else(|| "peer.id".into(), |f| format!("peer.{}", column(f)));
        let value = if self.source_kind.is_some_and(FieldKind::numeric) {
            format!("({source})::text")
        } else {
            source.clone()
        };
        let expr = match kind {
            FieldKind::Count => "to_jsonb(count(*)::text)".to_string(),
            FieldKind::Rollup => {
                let op = match self.spec.operation.ok_or(ServiceError::Unavailable)? {
                    Aggregate::Sum => format!("sum({source})"),
                    Aggregate::Average => format!("round(avg(({source})::numeric(60,24)),18)"),
                    Aggregate::Min => format!("min({source})"),
                    Aggregate::Max => format!("max({source})"),
                };
                format!("to_jsonb(trim_scale({op})::text)")
            }
            FieldKind::Lookup if !self.spec.children => format!("to_jsonb({value})"),
            FieldKind::LinkedRecord | FieldKind::Lookup => {
                let item = if kind == FieldKind::LinkedRecord {
                    format!("jsonb_build_object('id',peer.id,'label',left(({source})::text,120))")
                } else {
                    format!("to_jsonb({value})")
                };
                // Bound list previews independently of the full count and numeric aggregates.
                return Ok(format!(
                    "SELECT k,jsonb_build_object('total',count(*),'items',jsonb_agg(item ORDER BY dest) FILTER(WHERE n<=20)) AS result FROM (SELECT origin.id k,peer.id dest,{item} item,row_number() OVER(PARTITION BY origin.id ORDER BY peer.id) n FROM {join} WHERE origin.id=ANY($1)) p GROUP BY k"
                ));
            }
            _ => return Err(ServiceError::Unavailable),
        };
        let group = if kind == FieldKind::Lookup {
            ""
        } else {
            " GROUP BY origin.id"
        };
        Ok(format!(
            "SELECT origin.id k,coalesce({expr},'null'::jsonb) AS result FROM {join} WHERE origin.id=ANY($1){group}"
        ))
    }
}

pub(crate) async fn fill(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    records: &mut [RecordView],
) -> Result<(), ServiceError> {
    if records.is_empty() {
        return Ok(());
    }
    let ids = records.iter().map(|r| r.id.0).collect::<Vec<_>>();
    for field in &table.fields {
        let Some(r) = &field.related else { continue };
        let query = r.query(table.id, field.kind)?;
        let rows = sqlx::query(sqlx::AssertSqlSafe(query))
            .bind(&ids)
            .fetch_all(&mut **tx)
            .await?;
        let mut results = rows
            .into_iter()
            .map(|row| (row.get::<Uuid, _>("k"), row.get::<Value, _>("result")))
            .collect::<std::collections::HashMap<_, _>>();
        let key = field.id.0.to_string();
        for row in records.iter_mut() {
            let value = results
                .remove(&row.id.0)
                .unwrap_or_else(|| match field.kind {
                    FieldKind::Count => json!("0"),
                    FieldKind::LinkedRecord => json!({"total":0,"items":[]}),
                    FieldKind::Lookup if r.spec.children => json!({"total":0,"items":[]}),
                    _ => Value::Null,
                });
            row.values.insert(key.clone(), value);
        }
    }
    Ok(())
}

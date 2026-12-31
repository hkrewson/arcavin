use crate::*;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct Occurrence {
    pub id: Uuid,
    pub table_id: TableId,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub version: i64,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateOccurrence {
    pub request_id: Uuid,
    pub table_id: TableId,
    pub name: String,
    pub x: i32,
    pub y: i32,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateOccurrence {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub name: String,
    pub x: i32,
    pub y: i32,
}
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum RelationshipKind {
    Native,
    Platform,
}
impl RelationshipKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Native => "native",
            Self::Platform => "platform",
        }
    }
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct Relationship {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_count: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mirror_parent_field: Option<FieldId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mirror_child_field: Option<FieldId>,

    pub cardinality: String,
    pub parent_key: String,
    pub delete_behavior: String,
    pub id: Uuid,
    pub name: String,
    pub parent_occurrence: Uuid,
    pub child_occurrence: Uuid,
    pub parent_table: TableId,
    pub child_table: TableId,
    pub kind: RelationshipKind,
    pub child_field: Option<FieldId>,
    pub version: i64,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateRelationship {
    pub request_id: Uuid,
    pub name: String,
    pub parent_occurrence: Uuid,
    pub child_occurrence: Uuid,
    pub kind: RelationshipKind,
    pub child_field: Option<FieldId>,
    pub expected_parent_version: i64,
    pub expected_child_version: i64,
}
#[derive(Serialize, ToSchema)]
pub struct RelationshipReview {
    pub valid: bool,
    pub parent_version: i64,
    pub child_version: i64,
    pub orphan_count: i64,
    pub null_count: i64,
    pub parent_key: String,
    pub cardinality: String,
    pub delete_behavior: String,
}
#[derive(Serialize, ToSchema)]
pub struct RelationshipGraph {
    pub occurrences: Vec<Occurrence>,
    pub relationships: Vec<Relationship>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct LinkCommand {
    pub request_id: Uuid,
    pub parent_record: RecordId,
    pub child_record: RecordId,
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct LinkResult {
    pub relationship_id: Uuid,
    pub parent_record: RecordId,
    pub child_record: RecordId,
    pub linked: bool,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateRelated {
    pub request_id: Uuid,
    pub parent_record: RecordId,
    pub values: std::collections::BTreeMap<String, serde_json::Value>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Children,
    Parent,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RelatedQuery {
    pub record_id: RecordId,
    pub direction: Direction,
    pub after: Option<Uuid>,
    pub limit: Option<u32>,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CandidateQuery {
    pub record_id: RecordId,
    pub direction: Direction,
    pub query: String,
    pub after: Option<Uuid>,
}
#[derive(Serialize, ToSchema)]
pub struct LinkCandidate {
    pub id: RecordId,
    pub revision: i64,
    pub label: String,
    pub detail: Option<String>,
}
#[derive(Serialize, ToSchema)]
pub struct CandidatePage {
    pub records: Vec<LinkCandidate>,
    pub next_cursor: Option<Uuid>,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct LinkBatch {
    pub request_id: Uuid,
    pub parent: BatchTarget,
    pub children: Vec<BatchTarget>,
    pub linked: bool,
}

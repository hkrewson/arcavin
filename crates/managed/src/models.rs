use arcavin_domain::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum FieldKind {
    Text,
    Decimal,
    Checkbox,
    SingleSelect,
    Currency,
    Percent,
    Rating,
    Date,
    MultiSelect,
    Collaborator,
    Attachment,
    LinkedRecord,
    Lookup,
    Rollup,
    Count,
    Uuid,
    Formula,
}
impl FieldKind {
    pub fn related(self) -> bool {
        matches!(
            self,
            Self::LinkedRecord | Self::Lookup | Self::Rollup | Self::Count
        )
    }
    pub fn numeric(self) -> bool {
        matches!(
            self,
            Self::Decimal | Self::Rating | Self::Currency | Self::Percent
        )
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Currency => "currency",
            Self::Percent => "percent",
            Self::Rating => "rating",
            Self::Date => "date",
            Self::MultiSelect => "multi_select",
            Self::Collaborator => "collaborator",
            Self::Attachment => "attachment",
            Self::LinkedRecord => "linked_record",
            Self::Lookup => "lookup",
            Self::Rollup => "rollup",
            Self::Count => "count",

            Self::Decimal => "decimal",
            Self::Checkbox => "checkbox",
            Self::SingleSelect => "single_select",
            Self::Uuid => "uuid",
            Self::Formula => "formula",
        }
    }
    pub(crate) fn sql_type(self) -> &'static str {
        match self {
            Self::Text | Self::SingleSelect => "text",
            Self::Decimal | Self::Currency | Self::Percent | Self::Rating => "numeric",
            Self::Date => "date",
            Self::Collaborator => "uuid",
            Self::MultiSelect | Self::Attachment => "jsonb",
            Self::Checkbox => "boolean",
            Self::Uuid => "uuid",
            Self::Formula | Self::LinkedRecord | Self::Lookup | Self::Rollup | Self::Count => {
                "numeric"
            }
        }
    }
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct FieldView {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub option_colors: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_value: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub validation: Option<crate::FieldRules>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub related: Option<crate::related::RelatedField>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub collaborators: BTreeMap<Uuid, String>,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub source_column: Option<String>,
    pub id: FieldId,
    pub name: String,
    pub kind: FieldKind,
    pub options: Vec<String>,
    pub version: i64,
    #[serde(default)]
    pub formula: Option<FormulaView>,
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct ManagedTable {
    #[serde(default)]
    pub restricted: bool,
    #[serde(default)]
    pub mirror: Option<crate::sync::MirrorInfo>,
    pub id: TableId,
    pub workspace_id: WorkspaceId,
    pub name: String,
    pub version: i64,
    pub fields: Vec<FieldView>,
    pub dataset_id: DatasetId,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateTable {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub setup: Option<crate::TableSetup>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dataset_id: Option<DatasetId>,
    pub request_id: Uuid,
    pub name: String,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateField {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub option_colors: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub settings: Option<FieldSettings>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub copy_values_from: Option<FieldId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub related: Option<crate::related::RelatedSpec>,
    pub request_id: Uuid,
    pub expected_version: i64,
    pub name: String,
    pub kind: FieldKind,
    #[serde(default)]
    pub options: Vec<String>,
    /// Zero-based index in the resulting table. Defaults to appending a new field.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<usize>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Rename {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub name: String,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateField {
    /// Validate the proposed change against all records and roll it back.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub option_colors: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub settings: Option<FieldSettings>,
    pub request_id: Uuid,
    pub expected_version: i64,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<FieldKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<usize>,
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct RecordView {
    #[serde(default)]
    pub source: Option<RecordSource>,
    pub id: RecordId,
    pub revision: i64,
    pub values: BTreeMap<String, Value>,
    #[serde(default)]
    pub formula_errors: BTreeMap<String, String>,
    #[serde(default)]
    pub variable_revisions: BTreeMap<String, i64>,
    #[serde(default)]
    pub formula_revisions: BTreeMap<String, i64>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateRecord {
    pub request_id: Uuid,
    pub values: BTreeMap<String, Value>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateRecord {
    pub request_id: Uuid,
    pub expected_revision: i64,
    pub values: BTreeMap<String, Value>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct DeleteRecord {
    pub request_id: Uuid,
    pub expected_revision: i64,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct DeletedRecord {
    pub id: RecordId,
    pub deleted: bool,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RecordQuery {
    pub after: Option<Uuid>,
    pub limit: Option<u32>,
}
#[derive(Serialize, ToSchema)]
pub struct RecordPage {
    pub records: Vec<RecordView>,
    pub next_cursor: Option<Uuid>,
}

#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct FormulaView {
    pub expression: String,
    pub language_version: i32,
    pub version: i64,
    pub field_dependencies: Vec<FieldId>,
    pub variable_dependencies: Vec<VariableId>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveFormula {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub field_id: Option<FieldId>,
    pub name: String,
    pub expression: String,
    /// Zero-based index in the resulting table. Defaults to appending a new field.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<usize>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PreviewFormula {
    pub expression: String,
    pub field_id: Option<FieldId>,
    pub record_id: Option<RecordId>,
}
#[derive(Serialize, ToSchema)]
pub struct FormulaDiagnostic {
    pub code: String,
    pub message: String,
    pub offset: usize,
}
#[derive(Serialize, ToSchema)]
pub struct FormulaPreview {
    pub valid: bool,
    pub diagnostic: Option<FormulaDiagnostic>,
    pub formula: Option<FormulaView>,
    pub value: Option<String>,
    pub error: Option<String>,
    pub sampled: bool,
}
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum VariableScope {
    Table,
    Dataset,
    Global,
}
impl VariableScope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Table => "table",
            Self::Dataset => "dataset",
            Self::Global => "global",
        }
    }
}
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum VariableKind {
    Decimal,
    Text,
    Boolean,
}
impl VariableKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Decimal => "decimal",
            Self::Text => "text",

            Self::Boolean => "boolean",
        }
    }
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct VariableView {
    pub id: VariableId,
    pub name: String,
    pub scope: VariableScope,
    pub kind: VariableKind,
    pub value: Value,
    pub version: i64,
    pub table_id: Option<TableId>,
    pub dataset_id: Option<DatasetId>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateVariable {
    pub request_id: Uuid,
    pub name: String,
    pub scope: VariableScope,
    pub kind: VariableKind,
    pub value: Value,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateVariable {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub name: String,
    pub value: Value,
}
fn initial_version() -> i64 {
    1
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct DatasetView {
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default = "initial_version")]
    pub version: i64,
    pub id: DatasetId,
    pub name: String,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateDataset {
    pub request_id: Uuid,
    pub name: String,
}
#[derive(Serialize, ToSchema)]
pub struct DependencyView {
    pub field_id: FieldId,
    pub fields: Vec<FieldId>,
    pub variables: Vec<VariableId>,
}

#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct RecordSource {
    pub present: bool,
    pub last_seen_run_id: Uuid,
    pub last_seen_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct FieldSettings {
    pub rules: crate::FieldRules,
    pub default_value: Option<Value>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RemoveField {
    pub request_id: Uuid,
    pub expected_version: i64,
}

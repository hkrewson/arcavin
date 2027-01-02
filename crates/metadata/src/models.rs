use arcavin_domain::*;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Debug)]
pub enum ServiceError {
    Unauthenticated,
    Forbidden,
    NotFound,
    Conflict,
    InvalidInput,
    DuplicateValue,
    FieldValidation,
    TransferVersion,
    TransferAgent,
    TransferDisabled,
    ScheduleDisabled,
    SnapshotExtractor,
    Unavailable,
}
impl From<sqlx::Error> for ServiceError {
    fn from(error: sqlx::Error) -> Self {
        if let sqlx::Error::Database(ref db) = error {
            match db.code().as_deref() {
                Some("23514" | "23P01" | "23505")
                    if db.constraint().is_some_and(|c| {
                        c.starts_with("f_")
                            && ["_required", "_unique", "_min", "_max"]
                                .iter()
                                .any(|suffix| c.ends_with(suffix))
                    }) =>
                {
                    return if db.code().as_deref() == Some("23514") {
                        Self::FieldValidation
                    } else {
                        Self::DuplicateValue
                    };
                }
                Some("23503" | "23505" | "40001" | "40P01") => return Self::Conflict,
                Some("22001" | "22003" | "22P02") => return Self::InvalidInput,
                _ => {}
            }
        }
        Self::Unavailable
    }
}
impl std::fmt::Display for ServiceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}
impl std::error::Error for ServiceError {}

#[derive(Serialize, ToSchema)]
pub struct IdentityView {
    pub principal_id: PrincipalId,
    pub display_name: String,
    pub kind: PrincipalKind,
    pub workspace_id: WorkspaceId,
    pub role: Role,
    pub scopes: Vec<Action>,
    pub table_ids: Option<Vec<TableId>>,
    pub expires_at: DateTime<Utc>,
}
#[derive(Serialize, ToSchema)]
pub struct WorkspaceView {
    pub id: WorkspaceId,
    pub name: String,
    pub version: i64,
}
#[derive(Serialize, ToSchema)]
pub struct TableView {
    pub description: Option<String>,
    pub dataset_id: Option<DatasetId>,
    pub dataset_name: Option<String>,
    pub favorite: bool,
    pub mirrored: bool,
    pub id: TableId,
    pub workspace_id: WorkspaceId,
    pub name: String,
    pub version: i64,
}
#[derive(Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum WriteRestriction {
    ViewerRole,
    TokenScope,
    TableGrant,
}

#[derive(Serialize, ToSchema)]
pub struct PermissionsView {
    /// First blocking boundary for an otherwise readable table.
    pub write_restriction: Option<WriteRestriction>,
    pub table_id: TableId,
    pub read: bool,
    pub write: bool,
    pub schema: bool,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RenameWorkspace {
    pub name: String,
    pub expected_version: i64,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreatePrincipal {
    pub display_name: String,
    pub kind: PrincipalKind,
    pub role: Role,
}
#[derive(Serialize, ToSchema)]
pub struct PrincipalView {
    pub id: PrincipalId,
    pub display_name: String,
    pub kind: PrincipalKind,
    pub role: Role,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct IssueToken {
    pub principal_id: PrincipalId,
    pub label: String,
    pub scopes: Vec<Action>,
    pub table_ids: Option<Vec<TableId>>,
    pub expires_in_hours: u32,
}
// Deliberately no Debug implementation: this response contains a one-time secret.
#[derive(Serialize, ToSchema)]
pub struct IssuedToken {
    pub id: TokenId,
    pub token: String,
    pub expires_at: DateTime<Utc>,
}
#[derive(Serialize, ToSchema)]
pub struct TokenView {
    pub id: TokenId,
    pub principal_id: PrincipalId,
    pub label: String,
    pub scopes: Vec<Action>,
    pub table_ids: Option<Vec<TableId>>,
    pub expires_at: DateTime<Utc>,
    pub revoked_at: Option<DateTime<Utc>>,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SetGrant {
    pub actions: Vec<Action>,
}

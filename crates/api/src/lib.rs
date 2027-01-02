//! Versioned HTTP boundary; protected metadata operations share one authorization service.
mod access;
mod accounts;
mod agent_routes;
mod auth;
mod automation_routes;
mod formula_routes;
mod interface_routes;
mod managed_routes;
mod metadata_routes;
mod relationship_routes;
mod sync_routes;
mod theme_routes;
use axum::{Json, Router, extract::State, http::StatusCode, response::IntoResponse, routing::get};
use metadata_routes::Security;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use utoipa::{OpenApi, ToSchema};

#[derive(Clone)]
pub struct AppState {
    pub database: PgPool,
}

#[derive(Debug, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StorageStatus {
    Available,
    Unavailable,
}

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct SystemInfo {
    pub product: String,
    pub version: String,
    pub api_version: String,
    pub storage: StorageStatus,
    /// Implemented product capabilities; authorization is checked separately for every request.
    pub capabilities: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct Health {
    pub status: String,
}

#[derive(Debug, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    DependencyUnavailable,
    NotFound,
    MethodNotAllowed,
    Unauthenticated,
    Forbidden,
    InvalidInput,
    DuplicateValue,
    FieldValidation,
    UnsupportedTransfer,
    Conflict,
}

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct ErrorDetail {
    pub code: ErrorCode,
    pub message: String,
    pub retryable: bool,
}

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct ErrorResponse {
    pub error: ErrorDetail,
}

fn error(status: StatusCode, code: ErrorCode, message: &str, retryable: bool) -> impl IntoResponse {
    (
        status,
        Json(ErrorResponse {
            error: ErrorDetail {
                code,
                message: message.into(),
                retryable,
            },
        }),
    )
}

/// Liveness only: restarting a healthy process cannot repair a database outage.
#[utoipa::path(get, path = "/health/live", operation_id = "getLiveness", responses((status = 200, body = Health)))]
async fn live() -> Json<Health> {
    Json(Health {
        status: "alive".into(),
    })
}

async fn storage_available(state: &AppState) -> bool {
    matches!(
        tokio::time::timeout(
            std::time::Duration::from_secs(2),
            arcavin_metadata::schema_ready(&state.database),
        )
        .await,
        Ok(true)
    )
}

#[utoipa::path(get, path = "/health/ready", operation_id = "getReadiness", responses(
    (status = 200, body = Health), (status = 503, body = ErrorResponse)
))]
async fn ready(State(state): State<AppState>) -> axum::response::Response {
    if storage_available(&state).await {
        (
            StatusCode::OK,
            Json(Health {
                status: "ready".into(),
            }),
        )
            .into_response()
    } else {
        error(
            StatusCode::SERVICE_UNAVAILABLE,
            ErrorCode::DependencyUnavailable,
            "Managed storage is unavailable. Retry when the database is ready.",
            true,
        )
        .into_response()
    }
}

#[utoipa::path(get, path = "/api/v1/system", operation_id = "getSystem", responses((status = 200, body = SystemInfo)))]
async fn system(State(state): State<AppState>) -> Json<SystemInfo> {
    Json(SystemInfo {
        product: "Arcavin".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        api_version: "v1".into(),
        storage: if storage_available(&state).await {
            StorageStatus::Available
        } else {
            StorageStatus::Unavailable
        },
        capabilities: vec![
            "managed_tables".into(),
            "record_crud".into(),
            "formulas".into(),
            "scoped_variables".into(),
            "durable_calculation".into(),
            "live_updates".into(),
            "agents".into(),
            "postgresql_sources".into(),
            "inward_sync".into(),
            "relationships".into(),
        ],
    })
}

async fn not_found() -> impl IntoResponse {
    error(
        StatusCode::NOT_FOUND,
        ErrorCode::NotFound,
        "The requested endpoint does not exist.",
        false,
    )
}
async fn method_not_allowed() -> impl IntoResponse {
    error(
        StatusCode::METHOD_NOT_ALLOWED,
        ErrorCode::MethodNotAllowed,
        "This endpoint does not support that method.",
        false,
    )
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Arcavin API",
        version = "0.1.0",
        description = "Versioned Arcavin API. Bearer authentication protects workspace metadata. Local development only."
    ),
    modifiers(&Security),
    paths(relationship_routes::review_connection,relationship_routes::connect_tables,relationship_routes::manage_relationship,managed_routes::archive,managed_routes::edit_catalog,managed_routes::record_comments,managed_routes::add_comment,managed_routes::remove_field,access::save_report,access::save_board_layout,managed_routes::grid_layout,managed_routes::save_grid_layout,managed_routes::save_default,managed_routes::preview_validation,managed_routes::save_validation,managed_routes::record_history,managed_routes::undo_change,access::patch_view,access::search_grid,automation_routes::list_automations,automation_routes::save_automation,automation_routes::automation_history,automation_routes::start_automation,interface_routes::published,interface_routes::publishing,interface_routes::publish,interface_routes::dashboard,interface_routes::export_dashboard,interface_routes::summaries,interface_routes::list_interfaces,interface_routes::save_interface,interface_routes::interface_history,theme_routes::list_themes,theme_routes::get_theme,theme_routes::theme_history,theme_routes::validate_theme,theme_routes::create_theme,theme_routes::update_theme,theme_routes::delete_theme,theme_routes::get_appearance,theme_routes::save_appearance,theme_routes::save_defaults,managed_routes::batch_records,managed_routes::export_records,formula_routes::favorite_table,formula_routes::move_table,formula_routes::rename_dataset,access::preview_view,access::delete_view,access::save_view,access::create_in_view,access::directory,access::change_access,access::list_views,access::open_view,access::filtered_view,access::edit_view,accounts::access,accounts::revoke,accounts::sign_in,accounts::activate,accounts::resume,accounts::sign_out,accounts::password,accounts::profile,accounts::list,accounts::update,relationship_routes::relationship_graph,relationship_routes::create_occurrence,relationship_routes::update_occurrence,relationship_routes::review_relationship,relationship_routes::create_relationship,relationship_routes::candidates,relationship_routes::edit_links,relationship_routes::link_records,relationship_routes::unlink_records,relationship_routes::create_related,relationship_routes::related_records,sync_routes::mirror_quality,sync_routes::mirror_schema,sync_routes::evolve_mirror,sync_routes::import_mirrors,sync_routes::create_mirror,sync_routes::start_sync,sync_routes::cancel_sync,sync_routes::configure_sync,sync_routes::mirror_pairs,sync_routes::start_pair_refresh,sync_routes::cancel_pair_refresh,sync_routes::change_mirror_pair,sync_routes::sync_health,sync_routes::schedule_preview,sync_routes::sync_runs,agent_routes::list_agents, agent_routes::register_agent, agent_routes::rotate_agent, agent_routes::revoke_agent, agent_routes::get_control,agent_routes::change_control,agent_routes::deliveries,agent_routes::publish_plan,agent_routes::review_plan,agent_routes::review_history,agent_routes::get_preview,agent_routes::start_preview,agent_routes::get_mapping,agent_routes::save_mapping,agent_routes::list_destinations,agent_routes::set_destination,agent_routes::list_sources, agent_routes::create_source, agent_routes::set_source, agent_routes::request_source_read, agent_routes::get_source_job, live, ready, system, managed_routes::calculation_status, metadata_routes::me, metadata_routes::get_workspace, metadata_routes::rename, metadata_routes::list_tables, metadata_routes::table_permissions, metadata_routes::grant, metadata_routes::principal, metadata_routes::issue, metadata_routes::tokens, metadata_routes::revoke, managed_routes::create_table, managed_routes::get_table, managed_routes::rename_table, managed_routes::add_field, managed_routes::rename_field, managed_routes::list_records, managed_routes::create_record, managed_routes::get_record, managed_routes::update_record, managed_routes::delete_record, formula_routes::list_datasets, formula_routes::create_dataset, formula_routes::list_variables, formula_routes::create_variable, formula_routes::update_variable, formula_routes::trace_formula, formula_routes::preview_formula, formula_routes::save_formula, formula_routes::dependencies),
    components(schemas(
        Health,
        SystemInfo,
        StorageStatus,
        ErrorResponse,
        ErrorDetail,
        ErrorCode
    ))
)]
struct ApiDocument;

pub fn openapi() -> utoipa::openapi::OpenApi {
    ApiDocument::openapi()
}

pub fn router(database: PgPool) -> Router {
    // Only record writes need room for base64 attachments.
    let record_body = axum::extract::DefaultBodyLimit::max(256 * 1024);
    Router::new()
        .route(
            "/api/v1/workspaces/{workspace}/acl",
            get(access::directory).post(access::change_access),
        )
        .route(
            "/api/v1/workspaces/{workspace}/automations",
            get(automation_routes::list_automations).post(automation_routes::save_automation),
        )
        .route(
            "/api/v1/workspaces/{workspace}/automations/{automation}/runs",
            get(automation_routes::automation_history).post(automation_routes::start_automation),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/published",
            get(interface_routes::published),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/interfaces/{draft}/publication",
            get(interface_routes::publishing).post(interface_routes::publish),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/dashboard/export",
            axum::routing::post(interface_routes::export_dashboard),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/dashboard",
            axum::routing::post(interface_routes::dashboard),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/summaries",
            axum::routing::post(interface_routes::summaries),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/interfaces",
            get(interface_routes::list_interfaces).post(interface_routes::save_interface),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/interfaces/{draft}",
            get(interface_routes::interface_history),
        )
        .route(
            "/api/v1/workspaces/{workspace}/search",
            axum::routing::post(access::search_grid),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views",
            get(access::list_views).post(access::save_view),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/view-preview",
            axum::routing::post(access::preview_view),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/delete",
            axum::routing::post(access::delete_view),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}",
            get(access::open_view).post(access::filtered_view),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/records/batch",
            axum::routing::post(access::patch_view).layer(record_body),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/records",
            axum::routing::post(access::create_in_view).layer(record_body),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/records/{record}",
            axum::routing::patch(access::edit_view).layer(record_body),
        )
        .route(
            "/api/v1/auth/access",
            get(accounts::access).post(accounts::revoke),
        )
        .route("/api/v1/auth/login", axum::routing::post(accounts::sign_in))
        .route(
            "/api/v1/auth/claim",
            axum::routing::post(accounts::activate),
        )
        .route(
            "/api/v1/auth/password",
            axum::routing::post(accounts::password),
        )
        .route(
            "/api/v1/auth/profile",
            axum::routing::post(accounts::profile),
        )
        .route("/api/v1/auth/session", get(accounts::resume))
        .route(
            "/api/v1/auth/logout",
            axum::routing::post(accounts::sign_out),
        )
        .route(
            "/api/v1/auth/users",
            get(accounts::list).post(accounts::update),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/plan",
            axum::routing::post(relationship_routes::review_connection),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/connect",
            axum::routing::post(relationship_routes::connect_tables),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/manage",
            axum::routing::post(relationship_routes::manage_relationship),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/graph",
            axum::routing::get(relationship_routes::relationship_graph),
        )
        .route(
            "/api/v1/workspaces/{workspace}/occurrences",
            axum::routing::post(relationship_routes::create_occurrence),
        )
        .route(
            "/api/v1/workspaces/{workspace}/occurrences/{id}",
            axum::routing::patch(relationship_routes::update_occurrence),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/review",
            axum::routing::post(relationship_routes::review_relationship),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships",
            axum::routing::post(relationship_routes::create_relationship),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/{id}/candidates",
            axum::routing::post(relationship_routes::candidates),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/{id}/links/batch",
            axum::routing::post(relationship_routes::edit_links),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/{id}/links",
            axum::routing::post(relationship_routes::link_records)
                .delete(relationship_routes::unlink_records),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/{id}/records",
            axum::routing::post(relationship_routes::create_related).layer(record_body),
        )
        .route(
            "/api/v1/workspaces/{workspace}/relationships/{id}/query",
            axum::routing::post(relationship_routes::related_records),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{id}/sync/quality",
            axum::routing::get(sync_routes::mirror_quality),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{id}/sync/schema",
            axum::routing::get(sync_routes::mirror_schema).post(sync_routes::evolve_mirror),
        )
        .route(
            "/api/v1/workspaces/{workspace}/mirrors/batch",
            axum::routing::post(sync_routes::import_mirrors),
        )
        .route(
            "/api/v1/workspaces/{workspace}/mirrors",
            axum::routing::post(sync_routes::create_mirror),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{id}/sync",
            axum::routing::post(sync_routes::start_sync).patch(sync_routes::configure_sync),
        )
        .route(
            "/api/v1/workspaces/{workspace}/sync/pairs/cancel",
            axum::routing::post(sync_routes::cancel_pair_refresh),
        )
        .route(
            "/api/v1/workspaces/{workspace}/sync/pairs/refresh",
            axum::routing::post(sync_routes::start_pair_refresh),
        )
        .route(
            "/api/v1/workspaces/{workspace}/sync/pairs",
            axum::routing::get(sync_routes::mirror_pairs).post(sync_routes::change_mirror_pair),
        )
        .route(
            "/api/v1/workspaces/{workspace}/sync/health",
            axum::routing::get(sync_routes::sync_health),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{id}/sync/cancel",
            axum::routing::post(sync_routes::cancel_sync),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{id}/sync/schedule",
            axum::routing::get(sync_routes::schedule_preview),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{id}/sync/runs",
            axum::routing::get(sync_routes::sync_runs),
        )
        .route(
            "/api/v1/workspaces/{workspace}/agents",
            axum::routing::get(agent_routes::list_agents).post(agent_routes::register_agent),
        )
        .route(
            "/api/v1/workspaces/{workspace}/agents/{id}/rotate",
            axum::routing::post(agent_routes::rotate_agent),
        )
        .route(
            "/api/v1/workspaces/{workspace}/agents/{id}",
            axum::routing::delete(agent_routes::revoke_agent),
        )
        .route(
            "/api/v1/workspaces/{workspace}/destinations/{id}/mapping/recovery",
            axum::routing::get(agent_routes::get_control).post(agent_routes::change_control),
        )
        .route(
            "/api/v1/workspaces/{workspace}/destinations/{id}/mapping/deliveries",
            axum::routing::get(agent_routes::deliveries).post(agent_routes::publish_plan),
        )
        .route(
            "/api/v1/workspaces/{workspace}/destinations/{id}/mapping/reviews",
            axum::routing::get(agent_routes::review_history).post(agent_routes::review_plan),
        )
        .route(
            "/api/v1/workspaces/{workspace}/destinations/{id}/mapping/previews",
            axum::routing::post(agent_routes::start_preview),
        )
        .route(
            "/api/v1/workspaces/{workspace}/destinations/{id}/mapping/previews/{preview}",
            axum::routing::get(agent_routes::get_preview),
        )
        .route(
            "/api/v1/workspaces/{workspace}/destinations/{id}/mapping",
            axum::routing::get(agent_routes::get_mapping).post(agent_routes::save_mapping),
        )
        .route(
            "/api/v1/workspaces/{workspace}/destinations",
            axum::routing::get(agent_routes::list_destinations),
        )
        .route(
            "/api/v1/workspaces/{workspace}/destinations/{id}",
            axum::routing::patch(agent_routes::set_destination),
        )
        .route(
            "/api/v1/workspaces/{workspace}/sources",
            axum::routing::get(agent_routes::list_sources).post(agent_routes::create_source),
        )
        .route(
            "/api/v1/workspaces/{workspace}/sources/{id}",
            axum::routing::patch(agent_routes::set_source),
        )
        .route(
            "/api/v1/workspaces/{workspace}/sources/{id}/requests",
            axum::routing::post(agent_routes::request_source_read),
        )
        .route(
            "/api/v1/workspaces/{workspace}/source-jobs/{id}",
            axum::routing::get(agent_routes::get_source_job),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/calculation",
            get(managed_routes::calculation_status),
        )
        .route("/health/live", get(live))
        .route("/health/ready", get(ready))
        .route("/api/v1/system", get(system))
        .route("/api/v1/openapi.json", get(|| async { Json(openapi()) }))
        .route(
            "/api/v1/workspaces/{workspace}/datasets/{dataset}",
            axum::routing::patch(formula_routes::rename_dataset),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/favorite",
            axum::routing::put(formula_routes::favorite_table),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/dataset",
            axum::routing::put(formula_routes::move_table),
        )
        .route(
            "/api/v1/themes",
            get(theme_routes::list_themes).post(theme_routes::create_theme),
        )
        .route(
            "/api/v1/themes/validate",
            axum::routing::post(theme_routes::validate_theme),
        )
        .route(
            "/api/v1/themes/{id}",
            get(theme_routes::get_theme)
                .patch(theme_routes::update_theme)
                .delete(theme_routes::delete_theme),
        )
        .route(
            "/api/v1/themes/{id}/history",
            get(theme_routes::theme_history),
        )
        .route(
            "/api/v1/me/appearance",
            get(theme_routes::get_appearance).put(theme_routes::save_appearance),
        )
        .route(
            "/api/v1/appearance/{scope}",
            axum::routing::put(theme_routes::save_defaults),
        )
        .route("/api/v1/me", get(metadata_routes::me))
        .route(
            "/api/v1/workspaces/{workspace}",
            get(metadata_routes::get_workspace).patch(metadata_routes::rename),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables",
            get(metadata_routes::list_tables).post(managed_routes::create_table),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/permissions",
            get(metadata_routes::table_permissions),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/grants/{principal}",
            axum::routing::put(metadata_routes::grant),
        )
        .route(
            "/api/v1/workspaces/{workspace}/principals",
            axum::routing::post(metadata_routes::principal),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tokens",
            get(metadata_routes::tokens).post(metadata_routes::issue),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tokens/{token}",
            axum::routing::delete(metadata_routes::revoke),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}",
            get(managed_routes::get_table).patch(managed_routes::rename_table),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/fields",
            axum::routing::post(managed_routes::add_field),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}",
            axum::routing::patch(managed_routes::rename_field),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}/delete",
            axum::routing::post(managed_routes::remove_field),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}/default",
            axum::routing::put(managed_routes::save_default),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}/validation",
            axum::routing::post(managed_routes::preview_validation)
                .put(managed_routes::save_validation),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/records/{record}/comments",
            get(managed_routes::record_comments).post(managed_routes::add_comment),
        )
        .route(
            "/api/v1/workspaces/{workspace}/catalog/archive",
            get(managed_routes::archive).post(managed_routes::edit_catalog),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/records/history",
            get(managed_routes::record_history).post(managed_routes::undo_change),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/records/batch",
            axum::routing::post(managed_routes::batch_records).layer(record_body),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/records/export",
            get(managed_routes::export_records),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/records",
            get(managed_routes::list_records)
                .post(managed_routes::create_record)
                .layer(record_body),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/records/{record}",
            get(managed_routes::get_record)
                .patch(managed_routes::update_record)
                .layer(record_body)
                .delete(managed_routes::delete_record),
        )
        .route(
            "/api/v1/workspaces/{workspace}/datasets",
            get(formula_routes::list_datasets).post(formula_routes::create_dataset),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/variables",
            get(formula_routes::list_variables).post(formula_routes::create_variable),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/variables/{variable}",
            axum::routing::patch(formula_routes::update_variable),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/formulas",
            axum::routing::put(formula_routes::save_formula),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/formulas/preview",
            axum::routing::post(formula_routes::preview_formula),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/records/{record}/formulas/{field}/trace",
            get(formula_routes::trace_formula),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/reports",
            axum::routing::put(access::save_report),
        )
        .route(
            "/api/v1/workspaces/{workspace}/views/{view}/board-layout",
            axum::routing::put(access::save_board_layout),
        )
        .route(
            "/api/v1/workspaces/{workspace}/grid-layouts/{kind}/{target}",
            get(managed_routes::grid_layout).put(managed_routes::save_grid_layout),
        )
        .route(
            "/api/v1/workspaces/{workspace}/tables/{table}/dependencies",
            get(formula_routes::dependencies),
        )
        .layer(axum::extract::DefaultBodyLimit::max(16 * 1024))
        .layer(axum::middleware::from_fn(no_store))
        .fallback(not_found)
        .method_not_allowed_fallback(method_not_allowed)
        .with_state(AppState { database })
}

async fn no_store(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response.headers_mut().insert(
        axum::http::header::X_CONTENT_TYPE_OPTIONS,
        axum::http::HeaderValue::from_static("nosniff"),
    );
    response
}

/// Only the mTLS listener mounts this router. CertificateIdentity must be supplied
/// by its TLS handshake; the public API never trusts identity headers.
pub fn agent_router(database: PgPool) -> Router {
    Router::new()
        .route(
            "/agent/v1/enroll",
            axum::routing::post(agent_routes::enroll),
        )
        .route(
            "/agent/v1/recovery",
            axum::routing::post(agent_routes::recovery),
        )
        .route("/agent/v1/pilot", axum::routing::post(agent_routes::pilot))
        .route(
            "/agent/v1/transfer",
            axum::routing::post(agent_routes::transfer_frame).layer(
                axum::extract::DefaultBodyLimit::max(arcavin_agent_protocol::MAX_RESULT_BYTES),
            ),
        )
        .route("/agent/v1/poll", axum::routing::post(agent_routes::poll))
        .route(
            "/agent/v1/complete",
            axum::routing::post(agent_routes::complete),
        )
        .layer(axum::extract::DefaultBodyLimit::max(600_000))
        .layer(axum::middleware::from_fn(
            |request: axum::extract::Request, next: axum::middleware::Next| async move {
                let mut response = next.run(request).await;
                response.headers_mut().insert(
                    axum::http::header::CACHE_CONTROL,
                    axum::http::HeaderValue::from_static("no-store"),
                );
                response
            },
        ))
        .with_state(AppState { database })
}

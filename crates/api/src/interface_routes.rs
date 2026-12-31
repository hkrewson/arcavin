use crate::{
    AppState,
    auth::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated},
};
use arcavin_domain::WorkspaceId;
use arcavin_managed::interfaces::{
    self, DashboardExport, DashboardQuery, DashboardResult, ExportQuery, HistoryQuery,
    InterfaceReceipt, InterfaceVersion, PublicationChange, PublicationReceipt, Publishing,
    SaveInterface, SummaryQuery, SummaryResult,
};
use axum::{Json, extract::State};
use uuid::Uuid;

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/views/{view}/interfaces",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),security(("bearerAuth"=[])),responses((status=200,body=Vec<InterfaceVersion>),(status=401),(status=403),(status=404)))]
pub async fn list_interfaces(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
) -> Result<Json<Vec<InterfaceVersion>>, ApiError> {
    Ok(Json(
        interfaces::read(&s.database, &a, ws, view, None).await?,
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/views/{view}/interfaces/{draft}",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path),("draft"=Uuid,Path),("before"=Option<i64>,Query)),security(("bearerAuth"=[])),responses((status=200,body=Vec<InterfaceVersion>),(status=400),(status=401),(status=403),(status=404)))]
pub async fn interface_history(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view, draft)): ApiPath<(WorkspaceId, Uuid, Uuid)>,
    ApiQuery(query): ApiQuery<HistoryQuery>,
) -> Result<Json<Vec<InterfaceVersion>>, ApiError> {
    Ok(Json(
        interfaces::read(&s.database, &a, ws, view, Some((draft, query))).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/views/{view}/interfaces",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),request_body=SaveInterface,security(("bearerAuth"=[])),responses((status=200,body=InterfaceReceipt),(status=400),(status=401),(status=403),(status=404),(status=409)))]
pub async fn save_interface(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<SaveInterface>,
) -> Result<Json<InterfaceReceipt>, ApiError> {
    Ok(Json(
        interfaces::save(&s.database, &a, ws, view, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/views/{view}/summaries",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),request_body=SummaryQuery,security(("bearerAuth"=[])),responses((status=200,body=Vec<SummaryResult>),(status=400),(status=401),(status=403),(status=404),(status=409)))]
pub async fn summaries(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<SummaryQuery>,
) -> Result<Json<Vec<SummaryResult>>, ApiError> {
    Ok(Json(
        interfaces::summaries(&s.database, &a, ws, view, input).await?,
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/views/{view}/published",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),security(("bearerAuth"=[])),responses((status=200,body=Vec<InterfaceVersion>),(status=401),(status=403),(status=404)))]
pub async fn published(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
) -> Result<Json<Vec<InterfaceVersion>>, ApiError> {
    Ok(Json(
        interfaces::published(&s.database, &a, ws, view).await?,
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/views/{view}/interfaces/{draft}/publication",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path),("draft"=Uuid,Path)),security(("bearerAuth"=[])),responses((status=200,body=Publishing),(status=401),(status=403),(status=404)))]
pub async fn publishing(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view, draft)): ApiPath<(WorkspaceId, Uuid, Uuid)>,
) -> Result<Json<Publishing>, ApiError> {
    Ok(Json(
        interfaces::publishing(&s.database, &a, ws, view, draft).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/views/{view}/interfaces/{draft}/publication",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path),("draft"=Uuid,Path)),request_body=PublicationChange,security(("bearerAuth"=[])),responses((status=200,body=PublicationReceipt),(status=400),(status=401),(status=403),(status=404),(status=409)))]
pub async fn publish(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view, draft)): ApiPath<(WorkspaceId, Uuid, Uuid)>,
    ApiJson(input): ApiJson<PublicationChange>,
) -> Result<Json<PublicationReceipt>, ApiError> {
    Ok(Json(
        interfaces::publish(&s.database, &a, ws, view, draft, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/views/{view}/dashboard",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),request_body=DashboardQuery,security(("bearerAuth"=[])),responses((status=200,body=Vec<DashboardResult>),(status=400),(status=401),(status=403),(status=404),(status=409)))]
pub async fn dashboard(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<DashboardQuery>,
) -> Result<Json<Vec<DashboardResult>>, ApiError> {
    Ok(Json(
        interfaces::dashboard(&s.database, &a, ws, view, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/views/{view}/dashboard/export",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),request_body=ExportQuery,security(("bearerAuth"=[])),responses((status=200,body=DashboardExport),(status=400),(status=401),(status=403),(status=404),(status=409)))]
pub async fn export_dashboard(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<ExportQuery>,
) -> Result<Json<DashboardExport>, ApiError> {
    Ok(Json(
        interfaces::export_dashboard(&s.database, &a, ws, view, input).await?,
    ))
}

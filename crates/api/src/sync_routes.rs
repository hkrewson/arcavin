use crate::{
    AppState, ErrorResponse,
    auth::{ApiError, ApiJson, ApiPath, Authenticated},
};
use arcavin_domain::{TableId, WorkspaceId};
use arcavin_managed::{ManagedTable, sync::*};
use axum::{Json, extract::State};
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/mirrors",operation_id="create_mirror",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CreateMirror,responses((status=200,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_mirror(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CreateMirror>,
) -> Result<Json<ManagedTable>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::create(&s.database, &a, ws, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{id}/sync",operation_id="start_sync",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=TableId,Path)),request_body=StartSync,responses((status=200,body=SyncRun),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn start_sync(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<StartSync>,
) -> Result<Json<SyncRun>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::start(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/tables/{id}/sync",operation_id="configure_sync",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=TableId,Path)),request_body=ConfigureMirror,responses((status=200,body=MirrorInfo),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn configure_sync(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<ConfigureMirror>,
) -> Result<Json<MirrorInfo>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::configure(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{id}/sync/schedule",operation_id="schedule_preview",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=TableId,Path)),responses((status=200,body=SchedulePreview),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn schedule_preview(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<Json<SchedulePreview>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::schedule_preview(&s.database, &a, ws, id).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{id}/sync/runs",operation_id="sync_runs",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=TableId,Path)),responses((status=200,body=Vec<SyncRun>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn sync_runs(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<Json<Vec<SyncRun>>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::runs(&s.database, &a, ws, id).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/mirrors/batch",operation_id="import_mirrors",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=MirrorBatch,responses((status=200,body=MirrorBatchResult),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn import_mirrors(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<MirrorBatch>,
) -> Result<Json<MirrorBatchResult>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::import_batch(&s.database, &a, ws, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{id}/sync/schema",operation_id="evolve_mirror",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=TableId,Path)),request_body=EvolveMirror,responses((status=200,body=MirrorInfo),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn evolve_mirror(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<EvolveMirror>,
) -> Result<Json<MirrorInfo>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::evolve_mirror(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{id}/sync/schema",operation_id="mirror_schema",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=TableId,Path)),responses((status=200,body=MirrorSchema),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn mirror_schema(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<Json<MirrorSchema>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::mirror_schema(&s.database, &a, ws, id).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/sync/health",operation_id="sync_health",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=Vec<SyncHealth>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn sync_health(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<Json<Vec<SyncHealth>>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::health(&s.database, &a, ws).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{id}/sync/quality",operation_id="mirror_quality",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=TableId,Path)),responses((status=200,body=MirrorQuality),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn mirror_quality(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<Json<MirrorQuality>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::mirror_quality(&s.database, &a, ws, id).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{id}/sync/cancel",operation_id="cancel_sync",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=TableId,Path)),request_body=CancelSync,responses((status=200,body=SyncRun),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn cancel_sync(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<CancelSync>,
) -> Result<Json<SyncRun>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::cancel(&s.database, &a, ws, id, input).await?,
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/sync/pairs",operation_id="mirror_pairs",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=MirrorPairs),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn mirror_pairs(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<Json<MirrorPairs>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::mirror_pairs(&s.database, &a, ws).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/sync/pairs",operation_id="change_mirror_pair",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=ChangeMirrorPair,responses((status=200,body=PairReceipt),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn change_mirror_pair(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<ChangeMirrorPair>,
) -> Result<Json<PairReceipt>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::change_mirror_pair(&s.database, &a, ws, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/sync/pairs/refresh",operation_id="start_pair_refresh",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=StartPairRefresh,responses((status=200,body=PairRefresh),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn start_pair_refresh(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<StartPairRefresh>,
) -> Result<Json<PairRefresh>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::start_pair_refresh(&s.database, &a, ws, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/sync/pairs/cancel",operation_id="cancel_pair_refresh",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CancelPairRefresh,responses((status=200,body=PairRefresh),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn cancel_pair_refresh(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CancelPairRefresh>,
) -> Result<Json<PairRefresh>, ApiError> {
    Ok(Json(
        arcavin_managed::sync::cancel_pair_refresh(&s.database, &a, ws, input).await?,
    ))
}

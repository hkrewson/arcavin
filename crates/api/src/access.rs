use crate::{
    AppState,
    auth::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated},
};
use arcavin_domain::{RecordId, WorkspaceId};
use arcavin_managed::{
    RecordView, UpdateRecord,
    views::{self, DeleteView, SaveView, ViewCreate, ViewName, ViewPage},
};
use arcavin_metadata::access::{self, AccessChange, Directory};
use axum::{Json, extract::State, http::StatusCode};
use uuid::Uuid;

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/acl",params(("workspace"=WorkspaceId,Path)),security(("bearerAuth"=[])),responses((status=200,body=Directory),(status=403)))]
pub async fn directory(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<Json<Directory>, ApiError> {
    Ok(Json(access::directory(&s.database, &a, ws).await?))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/acl",params(("workspace"=WorkspaceId,Path)),request_body=AccessChange,security(("bearerAuth"=[])),responses((status=204),(status=403),(status=409)))]
pub async fn change_access(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<AccessChange>,
) -> Result<StatusCode, ApiError> {
    access::change(&s.database, &a, ws, input).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/views",params(("workspace"=WorkspaceId,Path)),security(("bearerAuth"=[])),responses((status=200,body=Vec<ViewName>),(status=403)))]
pub async fn list_views(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<Json<Vec<ViewName>>, ApiError> {
    Ok(Json(views::list(&s.database, &a, ws).await?))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/views/{view}",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path),("limit"=Option<u32>,Query),("after"=Option<Uuid>,Query),("board"=Option<Uuid>,Query),("pages"=Option<String>,Query),("calendar"=Option<Uuid>,Query),("start"=Option<String>,Query),("days"=Option<u32>,Query),("day"=Option<u32>,Query),("agenda"=Option<u32>,Query),("timeline"=Option<Uuid>,Query),("dependency"=Option<Uuid>,Query),("finish"=Option<Uuid>,Query),("timeline_group"=Option<Uuid>,Query),("timeline_page"=Option<u32>,Query),("issues"=Option<bool>,Query),("summaries"=Option<bool>,Query),("publication"=Option<Uuid>,Query),("publication_version"=Option<i64>,Query),("drill"=Option<String>,Query),("drill_field"=Option<Uuid>,Query),("measured"=Option<bool>,Query),("period"=Option<arcavin_managed::Period>,Query),("periods"=Option<u32>,Query),("time_zone"=Option<String>,Query),("group_by"=Option<Uuid>,Query),("parent_relationship"=Option<Uuid>,Query),("measure"=Option<Uuid>,Query)),security(("bearerAuth"=[])),responses((status=200,body=ViewPage),(status=404)))]
pub async fn open_view(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiQuery(input): ApiQuery<views::ViewQuery>,
) -> Result<Json<ViewPage>, ApiError> {
    Ok(Json(
        views::query_view(&s.database, &a, ws, view, input).await?,
    ))
}
#[utoipa::path(post,request_body=Vec<arcavin_managed::layout::LinkedFilter>,path="/api/v1/workspaces/{workspace}/views/{view}",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path),("limit"=Option<u32>,Query),("after"=Option<Uuid>,Query),("board"=Option<Uuid>,Query),("pages"=Option<String>,Query),("calendar"=Option<Uuid>,Query),("start"=Option<String>,Query),("days"=Option<u32>,Query),("day"=Option<u32>,Query),("agenda"=Option<u32>,Query),("timeline"=Option<Uuid>,Query),("dependency"=Option<Uuid>,Query),("finish"=Option<Uuid>,Query),("timeline_group"=Option<Uuid>,Query),("timeline_page"=Option<u32>,Query),("issues"=Option<bool>,Query),("summaries"=Option<bool>,Query),("publication"=Option<Uuid>,Query),("publication_version"=Option<i64>,Query),("drill"=Option<String>,Query),("drill_field"=Option<Uuid>,Query),("measured"=Option<bool>,Query),("period"=Option<arcavin_managed::Period>,Query),("periods"=Option<u32>,Query),("time_zone"=Option<String>,Query),("group_by"=Option<Uuid>,Query),("parent_relationship"=Option<Uuid>,Query),("measure"=Option<Uuid>,Query)),security(("bearerAuth"=[])),responses((status=200,body=ViewPage),(status=404)))]
pub async fn filtered_view(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiQuery(mut input): ApiQuery<views::ViewQuery>,
    ApiJson(filters): ApiJson<Vec<arcavin_managed::layout::LinkedFilter>>,
) -> Result<Json<ViewPage>, ApiError> {
    input.filters = filters;
    Ok(Json(
        views::query_view(&s.database, &a, ws, view, input).await?,
    ))
}
#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/views/{view}/records/{record}",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path),("record"=RecordId,Path)),request_body=UpdateRecord,security(("bearerAuth"=[])),responses((status=200,body=RecordView),(status=403),(status=404),(status=409)))]
pub async fn edit_view(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view, record)): ApiPath<(WorkspaceId, Uuid, RecordId)>,
    ApiJson(input): ApiJson<UpdateRecord>,
) -> Result<Json<RecordView>, ApiError> {
    Ok(Json(
        views::edit(&s.database, &a, ws, view, record, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/views",params(("workspace"=WorkspaceId,Path)),request_body=SaveView,security(("bearerAuth"=[])),responses((status=200,body=ViewName),(status=403),(status=409)))]
pub async fn save_view(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<SaveView>,
) -> Result<Json<ViewName>, ApiError> {
    Ok(Json(views::save(&s.database, &a, ws, input).await?))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/views/{view}/records",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),request_body=ViewCreate,security(("bearerAuth"=[])),responses((status=201,body=RecordView),(status=400),(status=403),(status=409)))]
pub async fn create_in_view(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<ViewCreate>,
) -> Result<(StatusCode, Json<RecordView>), ApiError> {
    Ok((
        StatusCode::CREATED,
        Json(views::create(&s.database, &a, ws, view, input).await?),
    ))
}

use arcavin_managed::search::{SearchPage, SearchQuery};
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/search",params(("workspace"=WorkspaceId,Path)),request_body=SearchQuery,security(("bearerAuth"=[])),responses((status=200,body=SearchPage),(status=400),(status=403),(status=404),(status=409)))]
pub async fn search_grid(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<SearchQuery>,
) -> Result<Json<SearchPage>, ApiError> {
    Ok(Json(
        arcavin_managed::search::find(&s.database, &a, ws, input).await?,
    ))
}

use arcavin_managed::{BatchResult, ViewPatch};
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/views/{view}/records/batch",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),request_body=ViewPatch,security(("bearerAuth"=[])),responses((status=200,body=BatchResult),(status=400),(status=403),(status=404),(status=409)))]
pub async fn patch_view(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<ViewPatch>,
) -> Result<Json<BatchResult>, ApiError> {
    Ok(Json(
        arcavin_managed::patch_view(&s.database, &a, ws, view, input).await?,
    ))
}

#[utoipa::path(put,path="/api/v1/workspaces/{workspace}/views/{view}/board-layout",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),request_body=arcavin_managed::SaveBoardLayout,security(("bearerAuth"=[])),responses((status=200,body=i64),(status=400),(status=403),(status=404),(status=409)))]
pub async fn save_board_layout(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<arcavin_managed::SaveBoardLayout>,
) -> Result<Json<i64>, ApiError> {
    Ok(Json(
        arcavin_managed::save_board_layout(&s.database, &a, ws, view, input).await?,
    ))
}

#[utoipa::path(put,path="/api/v1/workspaces/{workspace}/views/{view}/reports",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),request_body=arcavin_managed::SaveReport,security(("bearerAuth"=[])),responses((status=200,body=i64),(status=400),(status=403),(status=404),(status=409)))]
pub async fn save_report(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, view)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<arcavin_managed::SaveReport>,
) -> Result<Json<i64>, ApiError> {
    Ok(Json(
        arcavin_managed::save_report(&s.database, &a, ws, view, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/views/{view}/delete",params(("workspace"=WorkspaceId,Path),("view"=Uuid,Path)),request_body=DeleteView,security(("bearerAuth"=[])),responses((status=204),(status=403),(status=409)))]
pub async fn delete_view(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<DeleteView>,
) -> Result<StatusCode, ApiError> {
    views::delete(&s.database, &a, ws, id, input).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/view-preview",params(("workspace"=WorkspaceId,Path),("table"=arcavin_domain::TableId,Path)),request_body=arcavin_managed::layout::Layout,security(("bearerAuth"=[])),responses((status=200,body=arcavin_managed::RecordPage),(status=400),(status=403),(status=404)))]
pub async fn preview_view(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, arcavin_domain::TableId)>,
    ApiJson(layout): ApiJson<arcavin_managed::layout::Layout>,
) -> Result<Json<arcavin_managed::RecordPage>, ApiError> {
    Ok(Json(
        views::preview(&s.database, &a, ws, table, layout).await?,
    ))
}

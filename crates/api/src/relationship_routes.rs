use crate::{
    AppState, ErrorResponse,
    auth::{ApiError, ApiJson, ApiPath, Authenticated},
};
use arcavin_domain::WorkspaceId;
use arcavin_managed::{BatchResult, RecordPage, RecordView, relationships::*};
use axum::{Json, extract::State};
#[derive(serde::Deserialize)]
pub struct GraphQuery {
    impact: Option<uuid::Uuid>,
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/relationships/graph",operation_id="relationship_graph",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("impact"=Option<uuid::Uuid>,Query)),responses((status=200,body=RelationshipGraph),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn relationship_graph(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    crate::auth::ApiQuery(query): crate::auth::ApiQuery<GraphQuery>,
) -> Result<Json<RelationshipGraph>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::graph(&s.database, &a, ws, query.impact).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/occurrences",operation_id="create_occurrence",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CreateOccurrence,responses((status=200,body=Occurrence),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_occurrence(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CreateOccurrence>,
) -> Result<Json<Occurrence>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::create_occurrence(&s.database, &a, ws, input).await?,
    ))
}
#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/occurrences/{id}",operation_id="update_occurrence",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=UpdateOccurrence,responses((status=200,body=Occurrence),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn update_occurrence(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<UpdateOccurrence>,
) -> Result<Json<Occurrence>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::update_occurrence(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships/review",operation_id="review_relationship",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CreateRelationship,responses((status=200,body=RelationshipReview),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn review_relationship(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CreateRelationship>,
) -> Result<Json<RelationshipReview>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::review(&s.database, &a, ws, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships",operation_id="create_relationship",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CreateRelationship,responses((status=200,body=Relationship),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_relationship(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CreateRelationship>,
) -> Result<Json<Relationship>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::create(&s.database, &a, ws, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships/{id}/links",operation_id="link_records",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=LinkCommand,responses((status=200,body=LinkResult),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn link_records(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<LinkCommand>,
) -> Result<Json<LinkResult>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::set_link(&s.database, &a, ws, id, input, true).await?,
    ))
}
#[utoipa::path(delete,path="/api/v1/workspaces/{workspace}/relationships/{id}/links",operation_id="unlink_records",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=LinkCommand,responses((status=200,body=LinkResult),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn unlink_records(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<LinkCommand>,
) -> Result<Json<LinkResult>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::set_link(&s.database, &a, ws, id, input, false).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships/{id}/records",operation_id="create_related",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=CreateRelated,responses((status=200,body=RecordView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_related(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<CreateRelated>,
) -> Result<Json<RecordView>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::create_related(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships/{id}/query",operation_id="related_records",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=RelatedQuery,responses((status=200,body=RecordPage),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn related_records(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<RelatedQuery>,
) -> Result<Json<RecordPage>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::related(&s.database, &a, ws, id, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships/{id}/candidates",operation_id="candidates",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=CandidateQuery,responses((status=200,body=CandidatePage),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn candidates(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<CandidateQuery>,
) -> Result<Json<CandidatePage>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::candidates(&s.database, &a, ws, id, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships/{id}/links/batch",operation_id="edit_links",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=LinkBatch,responses((status=200,body=BatchResult),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn edit_links(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<LinkBatch>,
) -> Result<Json<BatchResult>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::edit_links(&s.database, &a, ws, id, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships/plan",operation_id="review_connection",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=ConnectionPlan,responses((status=200,body=RelationshipReview),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn review_connection(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<ConnectionPlan>,
) -> Result<Json<RelationshipReview>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::review_connection(&s.database, &a, ws, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships/connect",operation_id="connect_tables",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=ConnectionPlan,responses((status=200,body=Relationship),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn connect_tables(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<ConnectionPlan>,
) -> Result<Json<Relationship>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::connect_tables(&s.database, &a, ws, input).await?,
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/relationships/manage",operation_id="manage_relationship",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=ManageRelationship,responses((status=200,body=uuid::Uuid),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn manage_relationship(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<ManageRelationship>,
) -> Result<Json<uuid::Uuid>, ApiError> {
    Ok(Json(
        arcavin_managed::relationships::manage_relationship(&s.database, &a, ws, input).await?,
    ))
}

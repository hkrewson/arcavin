use crate::{
    AppState, ErrorResponse,
    auth::{ApiError, ApiJson, ApiPath, Authenticated},
};
use arcavin_domain::*;
use arcavin_managed::*;
use axum::{Json, extract::State, http::StatusCode};

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/datasets",operation_id="list_datasets",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=Vec<DatasetView>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn list_datasets(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<(StatusCode, Json<Vec<DatasetView>>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::list_datasets(&s.database, &a, ws).await?),
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/datasets",operation_id="create_dataset",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CreateDataset,responses((status=201,body=DatasetView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_dataset(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CreateDataset>,
) -> Result<(StatusCode, Json<DatasetView>), ApiError> {
    Ok((
        StatusCode::from_u16(201).expect("valid HTTP status"),
        Json(arcavin_managed::create_dataset(&s.database, &a, ws, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/variables",operation_id="list_variables",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),responses((status=200,body=Vec<VariableView>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn list_variables(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<(StatusCode, Json<Vec<VariableView>>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::list_variables(&s.database, &a, ws, table).await?),
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/variables",operation_id="create_variable",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=CreateVariable,responses((status=201,body=VariableView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_variable(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<CreateVariable>,
) -> Result<(StatusCode, Json<VariableView>), ApiError> {
    Ok((
        StatusCode::from_u16(201).expect("valid HTTP status"),
        Json(arcavin_managed::create_variable(&s.database, &a, ws, table, input).await?),
    ))
}

#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/tables/{table}/variables/{variable}",operation_id="update_variable",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("variable"=VariableId,Path)),request_body=UpdateVariable,responses((status=200,body=VariableView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn update_variable(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, variable)): ApiPath<(WorkspaceId, TableId, VariableId)>,
    ApiJson(input): ApiJson<UpdateVariable>,
) -> Result<(StatusCode, Json<VariableView>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::update_variable(&s.database, &a, ws, table, variable, input).await?),
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/formulas/preview",operation_id="preview_formula",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=PreviewFormula,responses((status=200,body=FormulaPreview),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn preview_formula(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<PreviewFormula>,
) -> Result<(StatusCode, Json<FormulaPreview>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::preview_formula(&s.database, &a, ws, table, input).await?),
    ))
}

#[utoipa::path(put,path="/api/v1/workspaces/{workspace}/tables/{table}/formulas",operation_id="save_formula",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=SaveFormula,responses((status=200,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn save_formula(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<SaveFormula>,
) -> Result<(StatusCode, Json<ManagedTable>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::save_formula(&s.database, &a, ws, table, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/dependencies",operation_id="dependencies",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),responses((status=200,body=Vec<DependencyView>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn dependencies(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<(StatusCode, Json<Vec<DependencyView>>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::dependencies(&s.database, &a, ws, table).await?),
    ))
}

#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/datasets/{dataset}",operation_id="rename_dataset",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("dataset"=DatasetId,Path)),request_body=Rename,responses((status=200,body=DatasetView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn rename_dataset(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, DatasetId)>,
    ApiJson(input): ApiJson<Rename>,
) -> Result<Json<DatasetView>, ApiError> {
    Ok(Json(
        arcavin_managed::rename_dataset(&s.database, &a, ws, id, input).await?,
    ))
}

#[utoipa::path(put,path="/api/v1/workspaces/{workspace}/tables/{table}/dataset",operation_id="move_table",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=MoveTable,responses((status=200,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn move_table(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<MoveTable>,
) -> Result<Json<ManagedTable>, ApiError> {
    Ok(Json(
        arcavin_managed::move_table(&s.database, &a, ws, id, input).await?,
    ))
}

#[utoipa::path(put,path="/api/v1/workspaces/{workspace}/tables/{table}/favorite",operation_id="favorite_table",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=FavoriteTable,responses((status=200,body=bool),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn favorite_table(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<FavoriteTable>,
) -> Result<Json<bool>, ApiError> {
    Ok(Json(
        arcavin_managed::favorite_table(&s.database, &a, ws, id, input).await?,
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/records/{record}/formulas/{field}/trace",operation_id="trace_formula",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("record"=RecordId,Path),("field"=FieldId,Path)),responses((status=200,body=FormulaTrace),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn trace_formula(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, record, field)): ApiPath<(WorkspaceId, TableId, RecordId, FieldId)>,
) -> Result<Json<FormulaTrace>, ApiError> {
    Ok(Json(
        arcavin_managed::trace_formula(&s.database, &a, ws, table, record, field).await?,
    ))
}

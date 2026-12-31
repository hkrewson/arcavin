use crate::{
    AppState, ErrorResponse,
    auth::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated},
};
use arcavin_domain::*;
use arcavin_managed::*;
use axum::{Json, extract::State, http::StatusCode};

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables",operation_id="create_table",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CreateTable,responses((status=201,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_table(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CreateTable>,
) -> Result<(StatusCode, Json<ManagedTable>), ApiError> {
    Ok((
        StatusCode::from_u16(201).expect("valid HTTP status"),
        Json(arcavin_managed::create_table(&s.database, &a, ws, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}",operation_id="get_table",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),responses((status=200,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn get_table(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<(StatusCode, Json<ManagedTable>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::get_table(&s.database, &a, ws, table).await?),
    ))
}

#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/tables/{table}",operation_id="rename_table",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=Rename,responses((status=200,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn rename_table(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<Rename>,
) -> Result<(StatusCode, Json<ManagedTable>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::rename_table(&s.database, &a, ws, table, input).await?),
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/fields",operation_id="add_field",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=CreateField,responses((status=201,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn add_field(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<CreateField>,
) -> Result<(StatusCode, Json<ManagedTable>), ApiError> {
    Ok((
        StatusCode::from_u16(201).expect("valid HTTP status"),
        Json(arcavin_managed::add_field(&s.database, &a, ws, table, input).await?),
    ))
}

#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}",operation_id="rename_field",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("field"=FieldId,Path)),request_body=UpdateField,responses((status=200,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn rename_field(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, field)): ApiPath<(WorkspaceId, TableId, FieldId)>,
    ApiJson(input): ApiJson<UpdateField>,
) -> Result<(StatusCode, Json<ManagedTable>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::rename_field(&s.database, &a, ws, table, field, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/records",operation_id="list_records",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("after"=Option<uuid::Uuid>,Query),("limit"=Option<u32>,Query)),responses((status=200,body=RecordPage),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn list_records(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiQuery(input): ApiQuery<RecordQuery>,
) -> Result<(StatusCode, Json<RecordPage>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::list_records(&s.database, &a, ws, table, input).await?),
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/records",operation_id="create_record",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=CreateRecord,responses((status=201,body=RecordView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_record(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<CreateRecord>,
) -> Result<(StatusCode, Json<RecordView>), ApiError> {
    Ok((
        StatusCode::from_u16(201).expect("valid HTTP status"),
        Json(arcavin_managed::create_record(&s.database, &a, ws, table, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/records/{record}",operation_id="get_record",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("record"=RecordId,Path)),responses((status=200,body=RecordView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn get_record(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, record)): ApiPath<(WorkspaceId, TableId, RecordId)>,
) -> Result<(StatusCode, Json<RecordView>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::get_record(&s.database, &a, ws, table, record).await?),
    ))
}

#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/tables/{table}/records/{record}",operation_id="update_record",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("record"=RecordId,Path)),request_body=UpdateRecord,responses((status=200,body=RecordView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn update_record(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, record)): ApiPath<(WorkspaceId, TableId, RecordId)>,
    ApiJson(input): ApiJson<UpdateRecord>,
) -> Result<(StatusCode, Json<RecordView>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::update_record(&s.database, &a, ws, table, record, input).await?),
    ))
}

#[utoipa::path(delete,path="/api/v1/workspaces/{workspace}/tables/{table}/records/{record}",operation_id="delete_record",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("record"=RecordId,Path)),request_body=DeleteRecord,responses((status=200,body=DeletedRecord),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn delete_record(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, record)): ApiPath<(WorkspaceId, TableId, RecordId)>,
    ApiJson(input): ApiJson<DeleteRecord>,
) -> Result<(StatusCode, Json<DeletedRecord>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::delete_record(&s.database, &a, ws, table, record, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/calculation",operation_id="calculation_status",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),responses((status=200,body=arcavin_managed::jobs::CalculationStatus),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn calculation_status(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<Json<arcavin_managed::jobs::CalculationStatus>, ApiError> {
    Ok(Json(
        arcavin_managed::jobs::status(&s.database, &a, ws, table).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/records/batch",operation_id="batch_records",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=RecordBatch,responses((status=200,body=BatchResult),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn batch_records(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<RecordBatch>,
) -> Result<(StatusCode, Json<BatchResult>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::batch_records(&s.database, &a, ws, table, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/records/export",operation_id="export_records",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("ids"=Option<String>,Query)),responses((status=200,body=RecordExport),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn export_records(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiQuery(input): ApiQuery<ExportQuery>,
) -> Result<(StatusCode, Json<RecordExport>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::export_records(&s.database, &a, ws, table, input).await?),
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/records/history",operation_id="undo_change",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),request_body=UndoChange,responses((status=200,body=BatchResult),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn undo_change(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
    ApiJson(input): ApiJson<UndoChange>,
) -> Result<(StatusCode, Json<BatchResult>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::undo_change(&s.database, &a, ws, table, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/records/history",operation_id="record_history",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),responses((status=200,body=[RecordChange]),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn record_history(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<(StatusCode, Json<Vec<RecordChange>>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::record_history(&s.database, &a, ws, table).await?),
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}/validation",operation_id="preview_validation",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("field"=FieldId,Path)),request_body=ValidationInput,responses((status=200,body=ValidationReport),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn preview_validation(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, field)): ApiPath<(WorkspaceId, TableId, FieldId)>,
    ApiJson(input): ApiJson<ValidationInput>,
) -> Result<(StatusCode, Json<ValidationReport>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::preview_validation(&s.database, &a, ws, table, field, input).await?),
    ))
}

#[utoipa::path(put,path="/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}/validation",operation_id="save_validation",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("field"=FieldId,Path)),request_body=SaveValidation,responses((status=200,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn save_validation(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, field)): ApiPath<(WorkspaceId, TableId, FieldId)>,
    ApiJson(input): ApiJson<SaveValidation>,
) -> Result<(StatusCode, Json<ManagedTable>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::save_validation(&s.database, &a, ws, table, field, input).await?),
    ))
}
#[utoipa::path(put,path="/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}/default",operation_id="save_default",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("field"=FieldId,Path)),request_body=SaveDefault,responses((status=200,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn save_default(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, field)): ApiPath<(WorkspaceId, TableId, FieldId)>,
    ApiJson(input): ApiJson<SaveDefault>,
) -> Result<(StatusCode, Json<ManagedTable>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::save_default(&s.database, &a, ws, table, field, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/grid-layouts/{kind}/{target}",operation_id="grid_layout",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("kind"=String,Path),("target"=uuid::Uuid,Path)),responses((status=200,body=GridLayout),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn grid_layout(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, kind, target)): ApiPath<(WorkspaceId, String, uuid::Uuid)>,
) -> Result<Json<GridLayout>, ApiError> {
    Ok(Json(
        arcavin_managed::grid_layout(&s.database, &a, ws, &kind, target).await?,
    ))
}

#[utoipa::path(put,path="/api/v1/workspaces/{workspace}/grid-layouts/{kind}/{target}",operation_id="save_grid_layout",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("kind"=String,Path),("target"=uuid::Uuid,Path)),request_body=SaveGridLayout,responses((status=200,body=i64),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn save_grid_layout(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, kind, target)): ApiPath<(WorkspaceId, String, uuid::Uuid)>,
    ApiJson(input): ApiJson<SaveGridLayout>,
) -> Result<Json<i64>, ApiError> {
    Ok(Json(
        arcavin_managed::save_grid_layout(&s.database, &a, ws, &kind, target, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/fields/{field}/delete",operation_id="remove_field",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("field"=FieldId,Path)),request_body=RemoveField,responses((status=200,body=ManagedTable),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn remove_field(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, field)): ApiPath<(WorkspaceId, TableId, FieldId)>,
    ApiJson(input): ApiJson<RemoveField>,
) -> Result<(StatusCode, Json<ManagedTable>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::remove_field(&s.database, &a, ws, table, field, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/records/{record}/comments",operation_id="record_comments",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("record"=RecordId,Path)),responses((status=200,body=[RecordComment]),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn record_comments(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, record)): ApiPath<(WorkspaceId, TableId, RecordId)>,
) -> Result<(StatusCode, Json<Vec<RecordComment>>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::record_comments(&s.database, &a, ws, table, record).await?),
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tables/{table}/records/{record}/comments",operation_id="add_comment",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("record"=RecordId,Path)),request_body=AddComment,responses((status=200,body=uuid::Uuid),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn add_comment(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, record)): ApiPath<(WorkspaceId, TableId, RecordId)>,
    ApiJson(input): ApiJson<AddComment>,
) -> Result<(StatusCode, Json<uuid::Uuid>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::add_comment(&s.database, &a, ws, table, record, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/catalog/archive",operation_id="archive",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=[ArchivedItem]),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn archive(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<(StatusCode, Json<Vec<ArchivedItem>>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::archive(&s.database, &a, ws).await?),
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/catalog/archive",operation_id="edit_catalog",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CatalogEdit,responses((status=200,body=uuid::Uuid),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn edit_catalog(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CatalogEdit>,
) -> Result<(StatusCode, Json<uuid::Uuid>), ApiError> {
    Ok((
        StatusCode::from_u16(200).expect("valid HTTP status"),
        Json(arcavin_managed::edit_catalog(&s.database, &a, ws, input).await?),
    ))
}

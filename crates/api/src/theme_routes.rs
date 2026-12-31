use crate::{
    AppState, ErrorResponse,
    auth::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated},
};
use arcavin_metadata::{
    ServiceError,
    themes::{self, *},
};
use axum::{Json, extract::State, http::StatusCode};
use serde_json::Value;
#[utoipa::path(get,path="/api/v1/themes",operation_id="list_themes",security(("bearerAuth"=[])),responses((status=200,body=Vec<Theme>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn list_themes(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
) -> Result<Json<Vec<Theme>>, ApiError> {
    let db = &s.database;
    let result = { themes::list(db, &a).await? };
    Ok(Json(result))
}
#[utoipa::path(get,path="/api/v1/themes/{id}",operation_id="get_theme",security(("bearerAuth"=[])),params(("id"=String,Path)),responses((status=200,body=Theme),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn get_theme(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(id): ApiPath<String>,
) -> Result<Json<Theme>, ApiError> {
    let db = &s.database;
    let result = {
        themes::list(db, &a)
            .await?
            .into_iter()
            .find(|t| t.definition["id"] == id)
            .ok_or(ServiceError::NotFound)?
    };
    Ok(Json(result))
}
#[utoipa::path(get,path="/api/v1/themes/{id}/history",operation_id="theme_history",security(("bearerAuth"=[])),params(("id"=String,Path)),responses((status=200,body=Vec<Theme>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn theme_history(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(id): ApiPath<String>,
) -> Result<Json<Vec<Theme>>, ApiError> {
    let db = &s.database;
    let result = { themes::history(db, &a, &id).await? };
    Ok(Json(result))
}
#[utoipa::path(post,path="/api/v1/themes/validate",operation_id="validate_theme",security(("bearerAuth"=[])),request_body=Value,responses((status=200,body=Validation),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn validate_theme(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiJson(input): ApiJson<Value>,
) -> Result<Json<Validation>, ApiError> {
    let db = &s.database;
    let result = { themes::validate(db, &a, input).await? };
    Ok(Json(result))
}
#[utoipa::path(post,path="/api/v1/themes",operation_id="create_theme",security(("bearerAuth"=[])),request_body=Value,responses((status=200,body=Theme),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_theme(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiJson(input): ApiJson<Value>,
) -> Result<Json<Theme>, ApiError> {
    let db = &s.database;
    let result = {
        let id = input["id"]
            .as_str()
            .ok_or(ServiceError::InvalidInput)?
            .to_owned();
        themes::change(db, &a, &id, 0, Some(input))
            .await?
            .ok_or(ServiceError::Unavailable)?
    };
    Ok(Json(result))
}
#[utoipa::path(patch,path="/api/v1/themes/{id}",operation_id="update_theme",security(("bearerAuth"=[])),params(("id"=String,Path)),request_body=ThemeWrite,responses((status=200,body=Theme),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn update_theme(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(id): ApiPath<String>,
    ApiJson(input): ApiJson<ThemeWrite>,
) -> Result<Json<Theme>, ApiError> {
    let db = &s.database;
    let result = {
        if input.expected_version <= 0 {
            return Err(ApiError(ServiceError::InvalidInput));
        }
        themes::change(db, &a, &id, input.expected_version, Some(input.definition))
            .await?
            .ok_or(ServiceError::Unavailable)?
    };
    Ok(Json(result))
}
#[utoipa::path(delete,path="/api/v1/themes/{id}",operation_id="delete_theme",security(("bearerAuth"=[])),params(("id"=String,Path),("expected_version"=i64,Query)),responses((status=204),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn delete_theme(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(id): ApiPath<String>,
    ApiQuery(input): ApiQuery<ThemeVersion>,
) -> Result<StatusCode, ApiError> {
    let db = &s.database;
    themes::change(db, &a, &id, input.expected_version, None).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(get,path="/api/v1/me/appearance",operation_id="get_appearance",security(("bearerAuth"=[])),responses((status=200,body=Preferences),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn get_appearance(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
) -> Result<Json<Preferences>, ApiError> {
    let db = &s.database;
    let result = { themes::read(db, &a).await? };
    Ok(Json(result))
}
#[utoipa::path(put,path="/api/v1/me/appearance",operation_id="save_appearance",security(("bearerAuth"=[])),request_body=AppearanceWrite,responses((status=200,body=Preferences),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn save_appearance(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiJson(input): ApiJson<AppearanceWrite>,
) -> Result<Json<Preferences>, ApiError> {
    let db = &s.database;
    let result = { themes::save(db, &a, "personal", input).await? };
    Ok(Json(result))
}
#[utoipa::path(put,path="/api/v1/appearance/{scope}",operation_id="save_defaults",security(("bearerAuth"=[])),params(("scope"=String,Path)),request_body=AppearanceWrite,responses((status=200,body=Preferences),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn save_defaults(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(scope): ApiPath<String>,
    ApiJson(input): ApiJson<AppearanceWrite>,
) -> Result<Json<Preferences>, ApiError> {
    let db = &s.database;
    let result = {
        if scope != "workspace" && scope != "installation" {
            return Err(ApiError(ServiceError::InvalidInput));
        }
        themes::save(db, &a, &scope, input).await?
    };
    Ok(Json(result))
}

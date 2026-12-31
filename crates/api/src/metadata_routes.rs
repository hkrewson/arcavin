use crate::{
    AppState, ErrorResponse,
    auth::{ApiError, ApiJson, ApiPath, Authenticated},
};
use arcavin_domain::*;
use arcavin_metadata::*;
use axum::{Json, extract::State, http::StatusCode};

#[utoipa::path(get,path="/api/v1/me",operation_id="getIdentity",security(("bearerAuth"=[])),responses((status=200,body=IdentityView),(status=401,body=ErrorResponse),(status=503,body=ErrorResponse),(status=400,body=ErrorResponse)))]
pub async fn me(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
) -> Result<Json<IdentityView>, ApiError> {
    Ok(Json(identity(&s.database, &a).await?))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}",operation_id="getWorkspace",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=WorkspaceView),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=400,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn get_workspace(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(id): ApiPath<WorkspaceId>,
) -> Result<Json<WorkspaceView>, ApiError> {
    Ok(Json(workspace(&s.database, &a, id).await?))
}

#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}",operation_id="renameWorkspace",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=RenameWorkspace,responses((status=200,body=WorkspaceView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn rename(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(id): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<RenameWorkspace>,
) -> Result<Json<WorkspaceView>, ApiError> {
    Ok(Json(rename_workspace(&s.database, &a, id, input).await?))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables",operation_id="listTables",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=Vec<TableView>),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=400,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn list_tables(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(id): ApiPath<WorkspaceId>,
) -> Result<Json<Vec<TableView>>, ApiError> {
    Ok(Json(tables(&s.database, &a, id).await?))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tables/{table}/permissions",operation_id="getTablePermissions",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path)),responses((status=200,body=PermissionsView),(status=401,body=ErrorResponse),(status=404,body=ErrorResponse),(status=400,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn table_permissions(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table)): ApiPath<(WorkspaceId, TableId)>,
) -> Result<Json<PermissionsView>, ApiError> {
    Ok(Json(permissions(&s.database, &a, ws, table).await?))
}

#[utoipa::path(put,path="/api/v1/workspaces/{workspace}/tables/{table}/grants/{principal}",operation_id="setTableGrant",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("table"=TableId,Path),("principal"=PrincipalId,Path)),request_body=SetGrant,responses((status=204),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn grant(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, table, principal)): ApiPath<(WorkspaceId, TableId, PrincipalId)>,
    ApiJson(input): ApiJson<SetGrant>,
) -> Result<StatusCode, ApiError> {
    set_grant(&s.database, &a, ws, table, principal, input).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/principals",operation_id="createPrincipal",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CreatePrincipal,responses((status=201,body=PrincipalView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn principal(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CreatePrincipal>,
) -> Result<(StatusCode, Json<PrincipalView>), ApiError> {
    Ok((
        StatusCode::CREATED,
        Json(create_principal(&s.database, &a, ws, input).await?),
    ))
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/tokens",operation_id="issueToken",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=IssueToken,responses((status=201,body=IssuedToken),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn issue(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<IssueToken>,
) -> Result<(StatusCode, Json<IssuedToken>), ApiError> {
    Ok((
        StatusCode::CREATED,
        Json(issue_token(&s.database, &a, ws, input).await?),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/tokens",operation_id="listTokens",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=Vec<TokenView>),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=400,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn tokens(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<Json<Vec<TokenView>>, ApiError> {
    Ok(Json(list_tokens(&s.database, &a, ws).await?))
}

#[utoipa::path(delete,path="/api/v1/workspaces/{workspace}/tokens/{token}",operation_id="revokeToken",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path),("token"=TokenId,Path)),responses((status=204),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=400,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn revoke(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, token)): ApiPath<(WorkspaceId, TokenId)>,
) -> Result<StatusCode, ApiError> {
    revoke_token(&s.database, &a, ws, token).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub struct Security;
impl utoipa::Modify for Security {
    fn modify(&self, api: &mut utoipa::openapi::OpenApi) {
        use utoipa::openapi::security::{HttpAuthScheme, HttpBuilder, SecurityScheme};
        if let Some(components) = api.components.as_mut() {
            components.add_security_scheme(
                "bearerAuth",
                SecurityScheme::Http(
                    HttpBuilder::new()
                        .scheme(HttpAuthScheme::Bearer)
                        .bearer_format("opaque")
                        .build(),
                ),
            );
        }
    }
}

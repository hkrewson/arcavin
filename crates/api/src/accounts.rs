use crate::{
    AppState,
    auth::{ApiError, ApiJson},
};
use arcavin_metadata::{ServiceError, accounts::*};
use arcavin_policy::Actor;
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

const COOKIE: &str = "__Host-arcavin";
fn headers_ok(h: &HeaderMap) -> Result<&str, ApiError> {
    if h.contains_key(header::AUTHORIZATION)
        || h.get("sec-fetch-site").and_then(|s| s.to_str().ok()) != Some("same-origin")
    {
        return Err(ApiError(ServiceError::Forbidden));
    }
    h.get("x-arcavin-studio")
        .and_then(|s| s.to_str().ok())
        .ok_or(ApiError(ServiceError::Forbidden))
}
pub async fn from_cookie(state: &AppState, h: &HeaderMap, resume: bool) -> Result<Actor, ApiError> {
    let denied = || ApiError(ServiceError::Unauthenticated);
    let mut values = h
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|s| s.trim().strip_prefix("__Host-arcavin="));
    let secret = values.next().ok_or_else(denied)?;
    if values.next().is_some() {
        return Err(denied());
    }
    let key = headers_ok(h)?;
    let expected = if resume && key == "resume" {
        None
    } else {
        Some(key.parse().map_err(|_| denied())?)
    };
    Ok(arcavin_metadata::browser_actor(&state.database, secret, expected).await?)
}
#[derive(Serialize, ToSchema)]
pub struct Handle {
    session_id: Uuid,
}
fn sign_in_response(step: SignIn) -> Response {
    match step {
        SignIn::Complete(session) => response(session),
        SignIn::Pending(c) => (StatusCode::ACCEPTED, Json(c)).into_response(),
    }
}
fn response(s: Session) -> Response {
    (
        [(
            header::SET_COOKIE,
            format!(
                "{COOKIE}={}; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict",
                s.secret
            ),
        )],
        Json(Handle { session_id: s.id }),
    )
        .into_response()
}
#[utoipa::path(post,path="/api/v1/auth/login",operation_id="login",request_body=Login,responses((status=200,body=Handle),(status=202,body=Challenge),(status=401),(status=403)))]
pub async fn sign_in(
    State(s): State<AppState>,
    h: HeaderMap,
    ApiJson(input): ApiJson<Login>,
) -> Result<Response, ApiError> {
    headers_ok(&h)?;
    Ok(sign_in_response(login(&s.database, input).await?))
}
#[utoipa::path(post,path="/api/v1/auth/claim",operation_id="claimAccount",request_body=Claim,responses((status=200,body=Handle),(status=202,body=Challenge),(status=401),(status=403)))]
pub async fn activate(
    State(s): State<AppState>,
    h: HeaderMap,
    ApiJson(input): ApiJson<Claim>,
) -> Result<Response, ApiError> {
    headers_ok(&h)?;
    Ok(sign_in_response(claim(&s.database, input).await?))
}
#[utoipa::path(get,path="/api/v1/auth/session",operation_id="resumeSession",responses((status=200,body=Handle),(status=401)))]
pub async fn resume(State(s): State<AppState>, h: HeaderMap) -> Result<Json<Handle>, ApiError> {
    let a = from_cookie(&s, &h, true).await?;
    Ok(Json(Handle {
        session_id: a.token_id.0,
    }))
}
#[utoipa::path(post,path="/api/v1/auth/logout",operation_id="endSession",responses((status=204),(status=401)))]
pub async fn sign_out(State(s): State<AppState>, h: HeaderMap) -> Result<Response, ApiError> {
    let a = from_cookie(&s, &h, false).await?;
    logout(&s.database, &a).await?;
    Ok((
        [(
            header::SET_COOKIE,
            "__Host-arcavin=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict",
        )],
        StatusCode::NO_CONTENT,
    )
        .into_response())
}
#[utoipa::path(post,path="/api/v1/auth/profile",operation_id="renameProfile",request_body=ProfileEdit,responses((status=204),(status=400),(status=401),(status=403),(status=409)))]
pub async fn profile(
    State(s): State<AppState>,
    h: HeaderMap,
    ApiJson(input): ApiJson<ProfileEdit>,
) -> Result<StatusCode, ApiError> {
    let actor = from_cookie(&s, &h, false).await?;
    rename_self(&s.database, &actor, input).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(post,path="/api/v1/auth/password",operation_id="changePassword",request_body=ChangePassword,responses((status=200,body=Handle),(status=401)))]
pub async fn password(
    State(s): State<AppState>,
    h: HeaderMap,
    ApiJson(input): ApiJson<ChangePassword>,
) -> Result<Response, ApiError> {
    let a = from_cookie(&s, &h, false).await?;
    Ok(response(change(&s.database, &a, input).await?))
}
#[utoipa::path(get,path="/api/v1/auth/users",operation_id="listUsers",responses((status=200,body=Vec<User>),(status=403)))]
pub async fn list(State(s): State<AppState>, h: HeaderMap) -> Result<Json<Vec<User>>, ApiError> {
    let a = from_cookie(&s, &h, false).await?;
    Ok(Json(users(&s.database, &a).await?))
}
#[utoipa::path(post,path="/api/v1/auth/users",operation_id="manageUser",request_body=Manage,responses((status=200,body=Receipt),(status=403)))]
pub async fn update(
    State(s): State<AppState>,
    h: HeaderMap,
    ApiJson(input): ApiJson<Manage>,
) -> Result<Json<Receipt>, ApiError> {
    let a = from_cookie(&s, &h, false).await?;
    Ok(Json(manage(&s.database, &a, input).await?))
}
#[utoipa::path(get,path="/api/v1/auth/access",operation_id="activeAccess",responses((status=200,body=Vec<ActiveAccess>),(status=401)))]
pub async fn access(
    State(s): State<AppState>,
    h: HeaderMap,
) -> Result<Json<Vec<ActiveAccess>>, ApiError> {
    let actor = from_cookie(&s, &h, false).await?;
    Ok(Json(active_access(&s.database, &actor).await?))
}
#[utoipa::path(post,path="/api/v1/auth/access",operation_id="revokeAccess",request_body=RevokeAccess,responses((status=204),(status=401),(status=403)))]
pub async fn revoke(
    State(s): State<AppState>,
    h: HeaderMap,
    ApiJson(input): ApiJson<RevokeAccess>,
) -> Result<StatusCode, ApiError> {
    let actor = from_cookie(&s, &h, false).await?;
    end_access(&s.database, &actor, input).await?;
    Ok(StatusCode::NO_CONTENT)
}

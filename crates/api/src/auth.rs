use crate::{AppState, ErrorCode, ErrorDetail, ErrorResponse};
use arcavin_metadata::ServiceError;
use arcavin_policy::Actor;
use axum::{
    extract::{FromRequest, FromRequestParts, Json, Path, Request},
    http::{StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
};
use serde::de::DeserializeOwned;

pub struct ApiError(pub ServiceError);
impl From<ServiceError> for ApiError {
    fn from(e: ServiceError) -> Self {
        Self(e)
    }
}
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code, message, retryable) = match self.0 {
            ServiceError::Unauthenticated => (
                StatusCode::UNAUTHORIZED,
                ErrorCode::Unauthenticated,
                "Sign in again or check your credentials.",
                false,
            ),
            ServiceError::Forbidden => (
                StatusCode::FORBIDDEN,
                ErrorCode::Forbidden,
                "This identity or token does not permit the operation.",
                false,
            ),
            ServiceError::NotFound => (
                StatusCode::NOT_FOUND,
                ErrorCode::NotFound,
                "The resource is not available.",
                false,
            ),
            ServiceError::ScheduleDisabled => (
                StatusCode::CONFLICT,
                ErrorCode::UnsupportedTransfer,
                "Large scheduled transfers are disabled.",
                false,
            ),
            ServiceError::SnapshotExtractor => (
                StatusCode::CONFLICT,
                ErrorCode::UnsupportedTransfer,
                "The agent needs snapshot extraction support for this connector.",
                false,
            ),
            ServiceError::TransferVersion
            | ServiceError::TransferAgent
            | ServiceError::TransferDisabled => (
                StatusCode::CONFLICT,
                ErrorCode::UnsupportedTransfer,
                match self.0 {
                    ServiceError::TransferVersion => {
                        "Unsupported snapshot transfer version. This gateway recognizes version 1."
                    }
                    ServiceError::TransferAgent => {
                        "A recent agent poll advertising snapshot transfer version 1 is required."
                    }
                    _ => {
                        "Snapshot transfer version 1 is recognized. Larger imports are not enabled for this connector."
                    }
                },
                false,
            ),
            ServiceError::Conflict => (
                StatusCode::CONFLICT,
                ErrorCode::Conflict,
                "The resource changed. Reload it before trying again.",
                false,
            ),
            ServiceError::DuplicateValue => (
                StatusCode::BAD_REQUEST,
                ErrorCode::DuplicateValue,
                "A unique field contains a duplicate value.",
                false,
            ),
            ServiceError::FieldValidation => (
                StatusCode::BAD_REQUEST,
                ErrorCode::FieldValidation,
                "Check required fields and permitted ranges.",
                false,
            ),
            ServiceError::InvalidInput => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidInput,
                "The request contains invalid or unsupported values.",
                false,
            ),
            ServiceError::Unavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::DependencyUnavailable,
                "Managed storage is unavailable or not ready.",
                true,
            ),
        };
        let mut response = (
            status,
            Json(ErrorResponse {
                error: ErrorDetail {
                    code,
                    message: message.into(),
                    retryable,
                },
            }),
        )
            .into_response();
        if status == StatusCode::UNAUTHORIZED {
            response.headers_mut().insert(
                header::WWW_AUTHENTICATE,
                header::HeaderValue::from_static("Bearer"),
            );
        }
        response
    }
}
pub struct Authenticated(pub Actor);
impl FromRequestParts<AppState> for Authenticated {
    type Rejection = ApiError;
    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let headers = &parts.headers;
        if !headers.contains_key(header::AUTHORIZATION) {
            return Ok(Self(
                crate::accounts::from_cookie(state, headers, false).await?,
            ));
        }
        if headers.get_all(header::AUTHORIZATION).iter().count() != 1 {
            return Err(ApiError(ServiceError::Unauthenticated));
        }
        let value = headers
            .get(header::AUTHORIZATION)
            .and_then(|h| h.to_str().ok())
            .ok_or(ApiError(ServiceError::Unauthenticated))?;
        let (scheme, token) = value
            .split_once(' ')
            .ok_or(ApiError(ServiceError::Unauthenticated))?;
        if !scheme.eq_ignore_ascii_case("bearer") {
            return Err(ApiError(ServiceError::Unauthenticated));
        }
        let actor = tokio::time::timeout(
            std::time::Duration::from_secs(3),
            arcavin_metadata::authenticate(&state.database, token),
        )
        .await
        .map_err(|_| ApiError(ServiceError::Unavailable))??;
        Ok(Self(actor))
    }
}
pub struct ApiPath<T>(pub T);
impl<S, T> FromRequestParts<S> for ApiPath<T>
where
    S: Send + Sync,
    T: DeserializeOwned + Send,
{
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        Path::<T>::from_request_parts(parts, state)
            .await
            .map(|Path(v)| Self(v))
            .map_err(|_| ApiError(ServiceError::InvalidInput))
    }
}
pub struct ApiJson<T>(pub T);
impl<S, T> FromRequest<S> for ApiJson<T>
where
    S: Send + Sync,
    T: DeserializeOwned + Send,
{
    type Rejection = ApiError;
    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        Json::<T>::from_request(request, state)
            .await
            .map(|Json(v)| Self(v))
            .map_err(|_| ApiError(ServiceError::InvalidInput))
    }
}

pub struct ApiQuery<T>(pub T);
impl<S, T> FromRequestParts<S> for ApiQuery<T>
where
    S: Send + Sync,
    T: DeserializeOwned + Send,
{
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        axum::extract::Query::<T>::from_request_parts(parts, state)
            .await
            .map(|axum::extract::Query(v)| Self(v))
            .map_err(|_| ApiError(ServiceError::InvalidInput))
    }
}

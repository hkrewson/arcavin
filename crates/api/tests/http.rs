use arcavin_api::{ErrorCode, ErrorResponse, StorageStatus, SystemInfo};
use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use sqlx::postgres::PgPoolOptions;
use std::time::Duration;
use tower::ServiceExt;

fn app() -> axum::Router {
    let pool = PgPoolOptions::new()
        .acquire_timeout(Duration::from_millis(100))
        .connect_lazy("postgres://fixture:fixture@127.0.0.1:1/fixture")
        .unwrap();
    arcavin_api::router(pool)
}

#[tokio::test]
async fn liveness_does_not_depend_on_storage() {
    let response = app()
        .oneshot(Request::get("/health/live").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn unavailable_storage_returns_sanitized_retryable_error() {
    let response = app()
        .oneshot(Request::get("/health/ready").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    let body = to_bytes(response.into_body(), 4096).await.unwrap();
    let error: ErrorResponse = serde_json::from_slice(&body).unwrap();
    assert_eq!(error.error.code, ErrorCode::DependencyUnavailable);
    assert!(error.error.retryable);
    assert!(!String::from_utf8_lossy(&body).contains("fixture"));
}

#[tokio::test]
async fn system_reports_partial_availability_and_implemented_capabilities() {
    let response = app()
        .oneshot(Request::get("/api/v1/system").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = to_bytes(response.into_body(), 4096).await.unwrap();
    let info: SystemInfo = serde_json::from_slice(&body).unwrap();
    assert_eq!(info.api_version, "v1");
    assert_eq!(info.storage, StorageStatus::Unavailable);
    assert_eq!(
        info.capabilities,
        vec![
            "managed_tables",
            "record_crud",
            "formulas",
            "scoped_variables",
            "durable_calculation",
            "live_updates",
            "agents",
            "postgresql_sources",
            "inward_sync",
            "relationships"
        ]
    );
}

#[tokio::test]
async fn unknown_routes_and_methods_use_the_error_contract() {
    for (path, method, status, code) in [
        (
            "/api/v1/tables",
            "GET",
            StatusCode::NOT_FOUND,
            ErrorCode::NotFound,
        ),
        (
            "/api/v1/system",
            "POST",
            StatusCode::METHOD_NOT_ALLOWED,
            ErrorCode::MethodNotAllowed,
        ),
    ] {
        let response = app()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .method(method)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        let body = to_bytes(response.into_body(), 4096).await.unwrap();
        let error: ErrorResponse = serde_json::from_slice(&body).unwrap();
        assert_eq!(error.error.code, code);
    }
}

#[test]
fn committed_contract_matches_rust_definition() {
    let committed: serde_json::Value =
        serde_json::from_str(include_str!("../../../contracts/openapi.json")).unwrap();
    let actual = serde_json::to_value(arcavin_api::openapi()).unwrap();
    assert_eq!(
        committed, actual,
        "Run npm run api:generate after changing Rust API definitions"
    );
}

#[tokio::test]
async fn protected_routes_fail_closed_before_database_or_input_parsing() {
    for path in [
        "/api/v1/me",
        "/api/v1/me/appearance",
        "/api/v1/themes",
        "/api/v1/themes/forest",
        "/api/v1/workspaces/not-a-uuid",
    ] {
        for headers in [
            vec![],
            vec!["Bearer invalid"],
            vec!["Bearer invalid", "Bearer invalid"],
        ] {
            let mut request = Request::builder().uri(path);
            for value in headers {
                request = request.header("Authorization", value);
            }
            let response = app()
                .oneshot(request.body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
            assert_eq!(response.headers()["www-authenticate"], "Bearer");
            assert_eq!(response.headers()["cache-control"], "no-store");
            let body = to_bytes(response.into_body(), 4096).await.unwrap();
            let error: ErrorResponse = serde_json::from_slice(&body).unwrap();
            assert_eq!(error.error.code, ErrorCode::Unauthenticated);
        }
    }
}

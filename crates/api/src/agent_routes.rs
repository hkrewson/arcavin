use crate::{
    AppState, ErrorResponse,
    auth::{ApiError, ApiJson, ApiPath, ApiQuery, Authenticated},
};
use arcavin_agent_protocol::*;
use arcavin_agents::*;
use arcavin_domain::WorkspaceId;
use axum::{
    Json,
    extract::{Extension, State},
};
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/agents",operation_id="list_agents",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=Vec<AgentView>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn list_agents(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<Json<Vec<AgentView>>, ApiError> {
    Ok(Json(
        arcavin_agents::list_agents(&s.database, &a, ws).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/agents",operation_id="register_agent",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=RegisterAgent,responses((status=200,body=EnrollmentIssued),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn register_agent(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<RegisterAgent>,
) -> Result<Json<EnrollmentIssued>, ApiError> {
    Ok(Json(
        arcavin_agents::register(&s.database, &a, ws, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/agents/{id}/rotate",operation_id="rotate_agent",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=RotateAgent,responses((status=200,body=EnrollmentIssued),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn rotate_agent(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<RotateAgent>,
) -> Result<Json<EnrollmentIssued>, ApiError> {
    Ok(Json(
        arcavin_agents::rotate(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(delete,path="/api/v1/workspaces/{workspace}/agents/{id}",operation_id="revoke_agent",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path),("expected_version"=Option<i64>,Query)),responses((status=200,body=()),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn revoke_agent(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiQuery(input): ApiQuery<Revocation>,
) -> Result<Json<()>, ApiError> {
    Ok(Json(
        arcavin_agents::revoke(&s.database, &a, ws, id, input.expected_version).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/sources",operation_id="list_sources",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=Vec<SourceView>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn list_sources(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<Json<Vec<SourceView>>, ApiError> {
    Ok(Json(
        arcavin_agents::list_sources(&s.database, &a, ws).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/sources",operation_id="create_source",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),request_body=CreateSource,responses((status=200,body=uuid::Uuid),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn create_source(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<CreateSource>,
) -> Result<Json<uuid::Uuid>, ApiError> {
    Ok(Json(
        arcavin_agents::create_source(&s.database, &a, ws, input).await?,
    ))
}
#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/sources/{id}",operation_id="set_source",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=SetSource,responses((status=200,body=()),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn set_source(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<SetSource>,
) -> Result<Json<()>, ApiError> {
    Ok(Json(
        arcavin_agents::set_source(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/sources/{id}/requests",operation_id="request_source_read",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=RequestRead,responses((status=200,body=JobView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn request_source_read(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<RequestRead>,
) -> Result<Json<JobView>, ApiError> {
    Ok(Json(
        arcavin_agents::request(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/source-jobs/{id}",operation_id="get_source_job",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),responses((status=200,body=JobView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn get_source_job(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
) -> Result<Json<JobView>, ApiError> {
    Ok(Json(
        arcavin_agents::get_job(&s.database, &a, ws, id).await?,
    ))
}
pub async fn enroll(
    State(s): State<AppState>,
    Extension(cert): Extension<CertificateIdentity>,
    ApiJson(input): ApiJson<Enrollment>,
) -> Result<Json<Enrolled>, ApiError> {
    if !arcavin_metadata::schema_ready(&s.database).await {
        return Err(arcavin_metadata::ServiceError::Unavailable.into());
    }
    Ok(Json(
        arcavin_agents::enroll(&s.database, &cert, input).await?,
    ))
}
pub async fn poll(
    State(s): State<AppState>,
    Extension(cert): Extension<CertificateIdentity>,
    headers: axum::http::HeaderMap,
    ApiJson(input): ApiJson<Poll>,
) -> Result<Json<PollResponse>, ApiError> {
    if !arcavin_metadata::schema_ready(&s.database).await {
        return Err(arcavin_metadata::ServiceError::Unavailable.into());
    }
    let mut offers = headers.get_all(transfer::HEADER).iter();
    let offered = offers
        .next()
        .map(|h| {
            h.to_str()
                .ok()
                .and_then(|s| s.parse::<u16>().ok())
                .filter(|v| *v > 0 && v.to_string().as_bytes() == h.as_bytes())
                .ok_or(arcavin_metadata::ServiceError::InvalidInput)
        })
        .transpose()?;
    if offers.next().is_some() {
        return Err(arcavin_metadata::ServiceError::InvalidInput.into());
    }
    let mut connectors = Vec::new();
    if offered == Some(transfer::VERSION) {
        for (connector, header) in transfer::CAPABILITIES {
            let mut values = headers.get_all(header).iter();
            if values.next().is_some_and(|h| h == "1") && values.next().is_none() {
                connectors.push(connector.name());
            }
        }
    }
    let mut offers = headers.get_all(transfer::INCREMENTAL_HEADER).iter();
    let incremental = !connectors.is_empty()
        && offers.next().is_some_and(|h| h == "1")
        && offers.next().is_none();
    let mut paired = Vec::new();
    for (connector, header) in pair_snapshot::HEADERS {
        let mut values = headers.get_all(header).iter();
        if values.next().is_some_and(|v| v == "1") && values.next().is_none() {
            paired.push(connector.name());
        }
    }
    let mut reply = arcavin_agents::poll(
        &s.database,
        &cert,
        input,
        offered,
        &connectors,
        incremental,
        &paired,
    )
    .await?;
    if !connectors.is_empty() && reply.task.is_none() && reply.comparison.is_none() {
        reply.snapshot = arcavin_managed::sync::claim_snapshot(&s.database, &cert).await?;
    }
    Ok(Json(reply))
}
pub async fn complete(
    State(s): State<AppState>,
    Extension(cert): Extension<CertificateIdentity>,
    ApiJson(input): ApiJson<Completion>,
) -> Result<Json<()>, ApiError> {
    if !arcavin_metadata::schema_ready(&s.database).await {
        return Err(arcavin_metadata::ServiceError::Unavailable.into());
    }
    Ok(Json(
        arcavin_agents::complete(&s.database, &cert, input).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/destinations",operation_id="list_destinations",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path)),responses((status=200,body=Vec<DestinationView>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn list_destinations(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<Json<Vec<DestinationView>>, ApiError> {
    Ok(Json(
        arcavin_agents::list_destinations(&s.database, &a, ws).await?,
    ))
}
#[utoipa::path(patch,path="/api/v1/workspaces/{workspace}/destinations/{id}",operation_id="set_destination",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=SetDestination,responses((status=200,body=()),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn set_destination(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<SetDestination>,
) -> Result<Json<()>, ApiError> {
    Ok(Json(
        arcavin_agents::set_destination(&s.database, &a, ws, id, input).await?,
    ))
}

use arcavin_managed::publishing::{
    MappingView, Preview, PreviewRequest, PreviewTicket, ReviewEntry, ReviewHistory, ReviewRequest,
    SaveMapping,
};
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping",operation_id="get_mapping",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),responses((status=200,body=MappingView),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn get_mapping(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
) -> Result<Json<MappingView>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::get_mapping(&s.database, &a, ws, id).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping",operation_id="save_mapping",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=SaveMapping,responses((status=200,body=MappingView),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn save_mapping(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<SaveMapping>,
) -> Result<Json<MappingView>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::save_mapping(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping/previews",operation_id="start_preview",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=PreviewRequest,responses((status=200,body=PreviewTicket),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn start_preview(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<PreviewRequest>,
) -> Result<Json<PreviewTicket>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::start_preview(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping/previews/{preview}",operation_id="get_preview",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path),("preview"=uuid::Uuid,Path)),responses((status=200,body=Preview),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn get_preview(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id, preview)): ApiPath<(WorkspaceId, uuid::Uuid, uuid::Uuid)>,
) -> Result<Json<Preview>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::get_preview(&s.database, &a, ws, id, preview).await?,
    ))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping/reviews",operation_id="review_plan",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=ReviewRequest,responses((status=200,body=ReviewEntry),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn review_plan(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<ReviewRequest>,
) -> Result<Json<ReviewEntry>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::review_plan(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping/reviews",operation_id="review_history",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),responses((status=200,body=ReviewHistory),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn review_history(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
) -> Result<Json<ReviewHistory>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::review_history(&s.database, &a, ws, id).await?,
    ))
}

use arcavin_managed::publishing::{Delivery, PublishRequest};
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping/deliveries",operation_id="publish_plan",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=PublishRequest,responses((status=200,body=Delivery),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn publish_plan(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<PublishRequest>,
) -> Result<Json<Delivery>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::publish_plan(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping/deliveries",operation_id="deliveries",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),responses((status=200,body=Vec<Delivery>),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn deliveries(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
) -> Result<Json<Vec<Delivery>>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::deliveries(&s.database, &a, ws, id).await?,
    ))
}

pub async fn pilot(
    State(s): State<AppState>,
    Extension(cert): Extension<CertificateIdentity>,
    ApiJson(input): ApiJson<PilotPoll>,
) -> Result<Json<Option<PilotTask>>, ApiError> {
    if !arcavin_metadata::schema_ready(&s.database).await {
        return Err(arcavin_metadata::ServiceError::Unavailable.into());
    }
    Ok(Json(
        arcavin_managed::publishing::exchange_pilot(&s.database, &cert, input).await?,
    ))
}

use arcavin_managed::publishing::{ChangeControl, Control};
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping/recovery",operation_id="change_control",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),request_body=ChangeControl,responses((status=200,body=Control),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn change_control(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
    ApiJson(input): ApiJson<ChangeControl>,
) -> Result<Json<Control>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::change_control(&s.database, &a, ws, id, input).await?,
    ))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/destinations/{id}/mapping/recovery",operation_id="get_control",security(("bearerAuth"=[])),params(("workspace"=WorkspaceId,Path), ("id"=uuid::Uuid,Path)),responses((status=200,body=Control),(status=400,body=ErrorResponse),(status=401,body=ErrorResponse),(status=403,body=ErrorResponse),(status=404,body=ErrorResponse),(status=409,body=ErrorResponse),(status=503,body=ErrorResponse)))]
pub async fn get_control(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, uuid::Uuid)>,
) -> Result<Json<Control>, ApiError> {
    Ok(Json(
        arcavin_managed::publishing::get_control(&s.database, &a, ws, id).await?,
    ))
}

pub async fn recovery(
    State(s): State<AppState>,
    Extension(cert): Extension<CertificateIdentity>,
    ApiJson(input): ApiJson<RecoveryPoll>,
) -> Result<Json<Option<ComparisonTask>>, ApiError> {
    if !arcavin_metadata::schema_ready(&s.database).await {
        return Err(arcavin_metadata::ServiceError::Unavailable.into());
    }
    Ok(Json(
        arcavin_managed::publishing::exchange_recovery(&s.database, &cert, input).await?,
    ))
}

pub async fn transfer_frame(
    State(s): State<AppState>,
    Extension(cert): Extension<CertificateIdentity>,
    ApiJson(frame): ApiJson<transfer::Frame>,
) -> Result<Json<Option<transfer::Frame>>, ApiError> {
    if !arcavin_metadata::schema_ready(&s.database).await {
        return Err(arcavin_metadata::ServiceError::Unavailable.into());
    }
    Ok(Json(
        arcavin_managed::sync::receive_transfer(&s.database, &cert, frame).await?,
    ))
}

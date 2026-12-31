use crate::{
    AppState,
    auth::{ApiError, ApiJson, ApiPath, Authenticated},
};
use arcavin_domain::WorkspaceId;
use arcavin_managed::automations::*;
use axum::{Json, extract::State};
use uuid::Uuid;
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/automations",params(("workspace"=WorkspaceId,Path)),security(("bearerAuth"=[])),responses((status=200,body=Vec<Automation>),(status=400),(status=401),(status=403),(status=404),(status=409)))]
pub async fn list_automations(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
) -> Result<Json<Vec<Automation>>, ApiError> {
    Ok(Json(list(&s.database, &a, ws).await?))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/automations",params(("workspace"=WorkspaceId,Path)),request_body=SaveAutomation,security(("bearerAuth"=[])),responses((status=200,body=AutomationReceipt),(status=400),(status=401),(status=403),(status=404),(status=409)))]
pub async fn save_automation(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath(ws): ApiPath<WorkspaceId>,
    ApiJson(input): ApiJson<SaveAutomation>,
) -> Result<Json<AutomationReceipt>, ApiError> {
    Ok(Json(save(&s.database, &a, ws, input).await?))
}
#[utoipa::path(get,path="/api/v1/workspaces/{workspace}/automations/{automation}/runs",params(("workspace"=WorkspaceId,Path),("automation"=Uuid,Path)),security(("bearerAuth"=[])),responses((status=200,body=Vec<AutomationRun>),(status=400),(status=401),(status=403),(status=404),(status=409)))]
pub async fn automation_history(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, Uuid)>,
) -> Result<Json<Vec<AutomationRun>>, ApiError> {
    Ok(Json(history(&s.database, &a, ws, id).await?))
}
#[utoipa::path(post,path="/api/v1/workspaces/{workspace}/automations/{automation}/runs",params(("workspace"=WorkspaceId,Path),("automation"=Uuid,Path)),request_body=StartAutomation,security(("bearerAuth"=[])),responses((status=200,body=AutomationReceipt),(status=400),(status=401),(status=403),(status=404),(status=409)))]
pub async fn start_automation(
    State(s): State<AppState>,
    Authenticated(a): Authenticated,
    ApiPath((ws, id)): ApiPath<(WorkspaceId, Uuid)>,
    ApiJson(input): ApiJson<StartAutomation>,
) -> Result<Json<AutomationReceipt>, ApiError> {
    Ok(Json(start(&s.database, &a, ws, id, input).await?))
}

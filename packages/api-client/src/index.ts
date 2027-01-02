import type { components } from "./generated";
export type SystemInfo = components["schemas"]["SystemInfo"];
export type ErrorResponse = components["schemas"]["ErrorResponse"];

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// Types are generated; untrusted JSON is still validated at the network boundary.
function parseSystem(value: unknown): SystemInfo {
  if (typeof value !== "object" || value === null)
    throw new ApiError("Unexpected server response.", 0, "invalid_response");
  const data = value as Record<string, unknown>;
  if (
    data.product !== "Arcavin" ||
    typeof data.version !== "string" ||
    data.api_version !== "v1" ||
    (data.storage !== "available" && data.storage !== "unavailable") ||
    !Array.isArray(data.capabilities) ||
    !data.capabilities.every((item) => typeof item === "string")
  ) {
    throw new ApiError(
      "The server response does not match this client’s API contract.",
      0,
      "invalid_response",
    );
  }
  return data as SystemInfo;
}

export async function getSystem(signal?: AbortSignal): Promise<SystemInfo> {
  const response = await fetch("/api/v1/system", {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new ApiError(
      "The Arcavin server could not complete the request.",
      response.status,
      "request_failed",
    );
  }
  try {
    return parseSystem(await response.json());
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      "The server returned an unreadable response.",
      response.status,
      "invalid_response",
    );
  }
}

export type IdentityView = components["schemas"]["IdentityView"];
export type WorkspaceView = components["schemas"]["WorkspaceView"];
const roles = ["owner", "editor", "viewer"];
const actions = [
  "workspace_read",
  "workspace_manage",
  "table_read",
  "table_write",
  "table_schema",
];
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function identityValue(value: unknown): IdentityView {
  const d = value as Record<string, unknown> | null;
  if (
    !d ||
    !uuid(d.principal_id) ||
    !uuid(d.workspace_id) ||
    typeof d.display_name !== "string" ||
    typeof d.role !== "string" ||
    !roles.includes(d.role) ||
    (d.kind !== "human" && d.kind !== "service") ||
    !Array.isArray(d.scopes) ||
    !d.scopes.every((v) => typeof v === "string" && actions.includes(v)) ||
    !(
      d.table_ids === null ||
      (Array.isArray(d.table_ids) && d.table_ids.every(uuid))
    ) ||
    typeof d.expires_at !== "string" ||
    !Number.isFinite(Date.parse(d.expires_at))
  ) {
    throw new ApiError("Invalid identity response.", 0, "invalid_response");
  }
  return d as IdentityView;
}
function workspaceValue(value: unknown): WorkspaceView {
  const d = value as Record<string, unknown> | null;
  if (
    !d ||
    !uuid(d.id) ||
    typeof d.name !== "string" ||
    !Number.isSafeInteger(d.version) ||
    Number(d.version) < 1
  ) {
    throw new ApiError("Invalid workspace response.", 0, "invalid_response");
  }
  return d as WorkspaceView;
}
async function authorized<T>(
  path: string,
  token: string,
  decode: (value: unknown) => T,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal: signal ?? AbortSignal.timeout(5000),
    cache: "no-store",
    headers: {
      ...(token.startsWith("session:")
        ? { "X-Arcavin-Studio": token.slice(8) }
        : { Authorization: `Bearer ${token}` }),
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    if (response.status === 400) {
      const detail = await response.json().catch(() => null);
      const code = detail?.error?.code;
      if (code === "duplicate_value" || code === "field_validation") {
        throw new ApiError(
          code === "duplicate_value"
            ? "A unique field contains a duplicate value."
            : "Check required fields and permitted ranges.",
          400,
          code,
        );
      }
    }
    if (response.status === 409 && path.endsWith("/sync")) {
      const detail = await response.json().catch(() => null);
      if (detail?.error?.code === "unsupported_transfer")
        throw new ApiError(
          "Large transfer unavailable. Check the connector setting and the agent’s capabilities and last poll.",
          409,
          "unsupported_transfer",
        );
    }
    const messages: Record<number, string> = {
      400: "Check the supplied values and try again.",
      401: "This token is invalid, expired, or revoked.",
      403: "Your identity or token does not permit this action.",
      409: "The workspace changed. Refresh before saving again.",
      503: "Workspace storage is not available. Try again shortly.",
    };
    throw new ApiError(
      messages[response.status] ?? "The request could not be completed.",
      response.status,
      "request_failed",
    );
  }
  return decode(response.status === 204 ? undefined : await response.json());
}
export const getIdentity = (token: string, signal?: AbortSignal) =>
  authorized("/api/v1/me", token, identityValue, "GET", undefined, signal);
export const getWorkspace = (id: string, token: string, signal?: AbortSignal) =>
  authorized(
    `/api/v1/workspaces/${encodeURIComponent(id)}`,
    token,
    workspaceValue,
    "GET",
    undefined,
    signal,
  );
export const renameWorkspace = (
  id: string,
  name: string,
  version: number,
  token: string,
) =>
  authorized(
    `/api/v1/workspaces/${encodeURIComponent(id)}`,
    token,
    workspaceValue,
    "PATCH",
    { name, expected_version: version },
  );

export type ManagedTable = components["schemas"]["ManagedTable"];
export type FieldView = components["schemas"]["FieldView"];
export type RelatedSpec = components["schemas"]["RelatedSpec"];
export type FieldKind = components["schemas"]["FieldKind"];
export type RecordView = components["schemas"]["RecordView"];
export type RecordPage = components["schemas"]["RecordPage"];
export type PermissionsView = components["schemas"]["PermissionsView"];
export type TableView = components["schemas"]["TableView"];
function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new ApiError("Invalid data response.", 0, "invalid_response");
  return value as Record<string, unknown>;
}
function invalid(): never {
  throw new ApiError(
    "The data response does not match this client’s API contract.",
    0,
    "invalid_response",
  );
}
const revision = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) > 0;
export type ScheduleTransfer = components["schemas"]["ScheduleTransfer"];

function validateScheduleTransfer(mirror: unknown) {
  if (mirror == null) return;
  const { schedule_transfer: size, schedule_check } = object(mirror);
  if (schedule_check != null) {
    const check = object(schedule_check);
    if (
      typeof check.due_at !== "string" ||
      !Number.isFinite(Date.parse(check.due_at)) ||
      !Number.isSafeInteger(check.missed_intervals) ||
      Number(check.missed_intervals) < 0 ||
      (check.blocked_reason != null && typeof check.blocked_reason !== "string")
    )
      invalid();
  }
  // Servers before migration 49 omit the setting.
  if (size !== undefined && size !== "standard" && size !== "large") invalid();
}

function managedValue(value: unknown): ManagedTable {
  const d = object(value);
  validateScheduleTransfer(d.mirror);
  if (
    !uuid(d.id) ||
    !uuid(d.workspace_id) ||
    typeof d.name !== "string" ||
    !revision(d.version) ||
    !Array.isArray(d.fields)
  )
    invalid();
  for (const raw of d.fields) {
    const f = object(raw);
    if (
      !uuid(f.id) ||
      typeof f.name !== "string" ||
      !revision(f.version) ||
      typeof f.kind !== "string" ||
      ![
        "text",
        "decimal",
        "checkbox",
        "single_select",
        "currency",
        "percent",
        "rating",
        "date",
        "multi_select",
        "collaborator",
        "attachment",
        "linked_record",
        "lookup",
        "rollup",
        "count",

        "uuid",
        "formula",
      ].includes(f.kind) ||
      !Array.isArray(f.options) ||
      !f.options.every((v) => typeof v === "string")
    )
      invalid();
  }
  return d as ManagedTable;
}
function recordValue(value: unknown): RecordView {
  const r = object(value);
  if (!uuid(r.id) || !revision(r.revision)) invalid();
  const values = object(r.values);
  if (
    !Object.entries(values).every(
      ([id, v]) =>
        uuid(id) &&
        (v === null ||
          typeof v === "string" ||
          typeof v === "boolean" ||
          (typeof v === "object" &&
            "total" in v &&
            typeof v.total === "number" &&
            Number.isSafeInteger(v.total) &&
            "items" in v &&
            Array.isArray(v.items) &&
            v.items.length <= 20 &&
            v.items.every(
              (i: unknown) =>
                i === null ||
                typeof i === "string" ||
                typeof i === "boolean" ||
                (typeof i === "object" &&
                  "id" in i &&
                  uuid(i.id) &&
                  "label" in i &&
                  (i.label === null || typeof i.label === "string")),
            )) ||
          (Array.isArray(v) && v.every((item) => typeof item === "string")) ||
          (typeof v === "object" &&
            "name" in v &&
            typeof v.name === "string" &&
            "data" in v &&
            typeof v.data === "string")),
    )
  )
    invalid();
  if (
    r.formula_errors !== undefined &&
    !Object.entries(object(r.formula_errors)).every(
      ([id, value]) => uuid(id) && typeof value === "string",
    )
  )
    invalid();
  return r as RecordView;
}
const tablePath = (ws: string, id?: string) =>
  `/api/v1/workspaces/${encodeURIComponent(ws)}/tables${id ? `/${encodeURIComponent(id)}` : ""}`;
export const listTables = (ws: string, token: string, signal?: AbortSignal) =>
  authorized(
    tablePath(ws),
    token,
    (value) => {
      if (!Array.isArray(value)) invalid();
      for (const raw of value) {
        const t = object(raw);
        if (
          !uuid(t.id) ||
          !uuid(t.workspace_id) ||
          (t.dataset_id != null && !uuid(t.dataset_id)) ||
          (t.dataset_name != null && typeof t.dataset_name !== "string") ||
          (t.favorite !== undefined && typeof t.favorite !== "boolean") ||
          (t.mirrored !== undefined && typeof t.mirrored !== "boolean") ||
          typeof t.name !== "string" ||
          !revision(t.version)
        )
          invalid();
      }
      return value as TableView[];
    },
    "GET",
    undefined,
    signal,
  );
export const getTable = (
  ws: string,
  id: string,
  token: string,
  signal?: AbortSignal,
) =>
  authorized(tablePath(ws, id), token, managedValue, "GET", undefined, signal);
export const getPermissions = (
  ws: string,
  id: string,
  token: string,
  signal?: AbortSignal,
) =>
  authorized(
    tablePath(ws, id) + "/permissions",
    token,
    (value) => {
      const p = object(value);
      if (
        !uuid(p.table_id) ||
        typeof p.read !== "boolean" ||
        typeof p.write !== "boolean" ||
        typeof p.schema !== "boolean"
      )
        invalid();
      return p as PermissionsView;
    },
    "GET",
    undefined,
    signal,
  );
export const listRecords = (
  ws: string,
  id: string,
  token: string,
  after?: string,
  signal?: AbortSignal,
) =>
  authorized(
    tablePath(ws, id) +
      "/records?limit=100" +
      (after ? `&after=${encodeURIComponent(after)}` : ""),
    token,
    (value) => {
      const p = object(value);
      if (
        !Array.isArray(p.records) ||
        !(p.next_cursor === null || uuid(p.next_cursor))
      )
        invalid();
      return {
        records: p.records.map(recordValue),
        next_cursor: p.next_cursor,
      } as RecordPage;
    },
    "GET",
    undefined,
    signal,
  );
export const getRecord = (
  ws: string,
  id: string,
  record: string,
  token: string,
) =>
  authorized(
    tablePath(ws, id) + "/records/" + encodeURIComponent(record),
    token,
    recordValue,
  );
export const managedCommand = (
  ws: string,
  id: string | undefined,
  suffix: string,
  method: string,
  body: unknown,
  token: string,
): Promise<
  ManagedTable | RecordView | VariableView | { id: string; deleted: boolean }
> =>
  authorized(
    tablePath(ws, id) + suffix,
    token,
    (value) => {
      const d = object(value);
      if ("scope" in d) return variableValue(d);
      if ("fields" in d) return managedValue(d);
      if ("values" in d) return recordValue(d);
      if (!uuid(d.id) || d.deleted !== true) invalid();
      return { id: d.id, deleted: true };
    },
    method,
    body,
  );

export type VariableView = components["schemas"]["VariableView"];
export type FormulaPreview = components["schemas"]["FormulaPreview"];
export type DatasetView = components["schemas"]["DatasetView"];
function variableValue(value: unknown): VariableView {
  const v = object(value);
  if (
    !uuid(v.id) ||
    typeof v.name !== "string" ||
    !revision(v.version) ||
    typeof v.scope !== "string" ||
    !["table", "dataset", "global"].includes(v.scope) ||
    typeof v.kind !== "string" ||
    !["decimal", "text", "boolean"].includes(v.kind)
  )
    invalid();
  if (
    v.value !== null &&
    (v.kind === "boolean"
      ? typeof v.value !== "boolean"
      : typeof v.value !== "string")
  )
    invalid();
  return v as VariableView;
}
export const listVariables = (ws: string, table: string, token: string) =>
  authorized(tablePath(ws, table) + "/variables", token, (value) => {
    if (!Array.isArray(value)) invalid();
    return value.map(variableValue);
  });
export const previewFormula = (
  ws: string,
  table: string,
  body: components["schemas"]["PreviewFormula"],
  token: string,
) =>
  authorized(
    tablePath(ws, table) + "/formulas/preview",
    token,
    (value) => {
      const p = object(value);
      if (
        typeof p.valid !== "boolean" ||
        typeof p.sampled !== "boolean" ||
        !(p.value === null || typeof p.value === "string") ||
        !(p.error === null || typeof p.error === "string")
      )
        invalid();
      if (p.diagnostic !== null) {
        const d = object(p.diagnostic);
        if (
          typeof d.code !== "string" ||
          typeof d.message !== "string" ||
          !Number.isSafeInteger(d.offset)
        )
          invalid();
      }
      return p as FormulaPreview;
    },
    "POST",
    body,
  );
export const listDatasets = (ws: string, token: string) =>
  authorized(
    `/api/v1/workspaces/${encodeURIComponent(ws)}/datasets`,
    token,
    (value) => {
      if (!Array.isArray(value)) invalid();
      for (const d of value) {
        const v = object(d);
        if (!uuid(v.id) || typeof v.name !== "string") invalid();
      }
      return value as DatasetView[];
    },
  );
export const createDataset = (
  ws: string,
  name: string,
  request_id: string,
  token: string,
) =>
  authorized(
    `/api/v1/workspaces/${encodeURIComponent(ws)}/datasets`,
    token,
    (value) => {
      const d = object(value);
      if (!uuid(d.id) || typeof d.name !== "string") invalid();
      return d as DatasetView;
    },
    "POST",
    { name, request_id },
  );

export type CalculationStatus = components["schemas"]["CalculationStatus"];
export const getCalculationStatus = (
  ws: string,
  table: string,
  token: string,
  signal?: AbortSignal,
) =>
  authorized(
    tablePath(ws, table) + "/calculation",
    token,
    (value) => {
      const d = object(value);
      if (
        !revision(d.generation) ||
        !Number.isSafeInteger(d.completed_generation) ||
        Number(d.completed_generation) < 0 ||
        Number(d.completed_generation) > Number(d.generation) ||
        !Number.isSafeInteger(d.attempts) ||
        Number(d.attempts) < 0 ||
        !["current", "pending", "calculating", "retrying"].includes(
          String(d.state),
        )
      )
        invalid();
      return d as CalculationStatus;
    },
    "GET",
    undefined,
    signal,
  );

export type SyncProgress = components["schemas"]["SyncProgress"];
export type TransferMode = "full" | "incremental";
function validateProgress(raw: unknown) {
  if (raw == null) return;
  const p = object(raw);
  if (
    [p.large_transfer, p.scheduled, p.incremental].some(
      (v) => typeof v !== "boolean",
    ) ||
    [p.rows_received, p.elapsed_seconds].some(
      (v) => !Number.isSafeInteger(v) || Number(v) < 0,
    ) ||
    (p.attempt != null && !revision(p.attempt))
  )
    invalid();
}
function syncRunValue(value: unknown) {
  const r = object(value);
  if (
    !uuid(r.id) ||
    !uuid(r.table_id) ||
    typeof r.state !== "string" ||
    (r.pair_run_id != null && !uuid(r.pair_run_id))
  )
    invalid();
  validateProgress(r.progress);
  return r as SyncRun;
}
export const cancelSync = (
  ws: string,
  table: string,
  run_id: string,
  request_id: string,
  token: string,
) =>
  authorized(
    tablePath(ws, table) + "/sync/cancel",
    token,
    syncRunValue,
    "POST",
    { run_id, request_id },
  );

export const startSync = (
  ws: string,
  table: string,
  request_id: string,
  token: string,
  retry?: components["schemas"]["RetrySync"],
  transfer?: TransferMode,
) =>
  authorized(tablePath(ws, table) + "/sync", token, syncRunValue, "POST", {
    request_id,
    retry,
    ...(transfer
      ? {
          transfer_version: 1,
          transfer_incremental: transfer === "incremental",
        }
      : {}),
  });

export type SyncHealth = components["schemas"]["SyncHealth"];
export const mirrorPairs = (ws: string, token: string, signal?: AbortSignal) =>
  authorized(
    relationshipRoot(ws) + "/sync/pairs",
    token,
    (value) => {
      const result = object(value);
      if (typeof result.enabled !== "boolean" || !Array.isArray(result.pairs))
        invalid();
      const members = new Set<string>();
      for (const raw of result.pairs) {
        const pair = object(raw);
        if (
          !uuid(pair.id) ||
          !uuid(pair.relationship_id) ||
          !revision(pair.version)
        )
          invalid();
        for (const id of [pair.parent_table, pair.child_table]) {
          if (!uuid(id) || members.has(id)) invalid();
          members.add(id);
        }
        for (const time of [pair.next_run_at, pair.schedule_due_at]) {
          if (
            time !== null &&
            (typeof time !== "string" || !Number.isFinite(Date.parse(time)))
          )
            invalid();
        }
        const minutes = pair.interval_minutes;
        if (
          (minutes === null) !== (pair.next_run_at === null) ||
          !Number.isSafeInteger(pair.missed_intervals) ||
          Number(pair.missed_intervals) < 0 ||
          (pair.schedule_blocked_reason !== null &&
            typeof pair.schedule_blocked_reason !== "string")
        )
          invalid();
        if (minutes !== null && (!revision(minutes) || Number(minutes) > 1440))
          invalid();
      }
      return result as components["schemas"]["MirrorPairs"];
    },
    "GET",
    undefined,
    signal,
  );

export const changeMirrorPair = (
  ws: string,
  body: components["schemas"]["ChangeMirrorPair"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/sync/pairs",
    token,
    (value) => {
      const result = object(value);
      if (
        !uuid(result.id) ||
        !revision(result.version) ||
        result.removed !== (body.change.action === "unpair")
      )
        invalid();
      return result as components["schemas"]["PairReceipt"];
    },
    "POST",
    body,
  );

function pairRefreshValue(value: unknown) {
  const result = object(value);
  if (
    !uuid(result.pair_run_id) ||
    !Array.isArray(result.members) ||
    result.members.length !== 2
  )
    invalid();
  const members = result.members.map(syncRunValue);
  if (
    members.some((run) => run.pair_run_id !== result.pair_run_id) ||
    members[0]!.table_id === members[1]!.table_id ||
    members[0]!.id === members[1]!.id
  )
    invalid();
  return result as components["schemas"]["PairRefresh"];
}

export const startPairRefresh = (
  ws: string,
  body: components["schemas"]["StartPairRefresh"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/sync/pairs/refresh",
    token,
    pairRefreshValue,
    "POST",
    body,
  );

export const cancelPairRefresh = (
  ws: string,
  body: components["schemas"]["CancelPairRefresh"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/sync/pairs/cancel",
    token,
    (value) => {
      const receipt = pairRefreshValue(value);
      if (
        receipt.pair_run_id !== body.pair_run_id ||
        receipt.members.some((run) => run.state !== "cancelled")
      )
        invalid();
      return receipt;
    },
    "POST",
    body,
  );

export const syncHealth = (ws: string, token: string, signal?: AbortSignal) =>
  authorized(
    relationshipRoot(ws) + "/sync/health",
    token,
    (value) => {
      if (!Array.isArray(value)) invalid();
      for (const raw of value) {
        const v = object(raw),
          m = object(v.mirror);
        validateScheduleTransfer(m);
        validateProgress(v.progress);
        if (
          !uuid(v.table_id) ||
          typeof v.name !== "string" ||
          typeof v.source_name !== "string" ||
          typeof v.agent_name !== "string" ||
          (v.pair_id != null && !uuid(v.pair_id)) ||
          (v.latest_pair_run_id != null &&
            (!uuid(v.latest_pair_run_id) || !v.pair_id)) ||
          typeof v.agent_status !== "string" ||
          typeof v.source_enabled !== "boolean" ||
          !revision(m.version) ||
          typeof m.state !== "string" ||
          !uuid(m.source_id)
        )
          invalid();
      }
      return value as SyncHealth[];
    },
    "GET",
    undefined,
    signal,
  );

export type Occurrence = components["schemas"]["Occurrence"];
export type Relationship = components["schemas"]["Relationship"];
export type RelationshipGraph = components["schemas"]["RelationshipGraph"];
export type RelationshipReview = components["schemas"]["RelationshipReview"];
const relationshipRoot = (ws: string) =>
  `/api/v1/workspaces/${encodeURIComponent(ws)}`;
function occurrenceValue(value: unknown): Occurrence {
  const r = object(value);
  if (
    !uuid(r.id) ||
    !uuid(r.table_id) ||
    typeof r.name !== "string" ||
    !revision(r.version) ||
    !Number.isSafeInteger(r.x) ||
    !Number.isSafeInteger(r.y)
  )
    invalid();
  return r as Occurrence;
}
function relationshipValue(value: unknown): Relationship {
  const r = object(value);
  if (
    !uuid(r.id) ||
    (r.link_count != null && !Number.isSafeInteger(r.link_count)) ||
    (r.description != null && typeof r.description !== "string") ||
    !uuid(r.parent_occurrence) ||
    !uuid(r.child_occurrence) ||
    !uuid(r.parent_table) ||
    !uuid(r.child_table) ||
    typeof r.name !== "string" ||
    !revision(r.version) ||
    !["native", "platform"].includes(String(r.kind)) ||
    r.cardinality !== "one_to_many" ||
    r.parent_key !== "record_id" ||
    r.delete_behavior !== "restrict" ||
    !(r.child_field === null || uuid(r.child_field))
  )
    invalid();
  return r as Relationship;
}
export const getRelationshipGraph = (
  ws: string,
  token: string,
  impact?: string,
) =>
  authorized(
    relationshipRoot(ws) +
      "/relationships/graph" +
      (impact ? "?impact=" + encodeURIComponent(impact) : ""),
    token,
    (value) => {
      const g = object(value);
      if (!Array.isArray(g.occurrences) || !Array.isArray(g.relationships))
        invalid();
      return {
        occurrences: g.occurrences.map(occurrenceValue),
        relationships: g.relationships.map(relationshipValue),
      };
    },
  );
export const createOccurrence = (
  ws: string,
  body: components["schemas"]["CreateOccurrence"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/occurrences",
    token,
    occurrenceValue,
    "POST",
    body,
  );
export const updateOccurrence = (
  ws: string,
  id: string,
  body: components["schemas"]["UpdateOccurrence"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + `/occurrences/${encodeURIComponent(id)}`,
    token,
    occurrenceValue,
    "PATCH",
    body,
  );
export const reviewRelationship = (
  ws: string,
  body: components["schemas"]["CreateRelationship"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/relationships/review",
    token,
    (value) => {
      const r = object(value);
      if (
        typeof r.valid !== "boolean" ||
        !revision(r.parent_version) ||
        !revision(r.child_version) ||
        !Number.isSafeInteger(r.orphan_count) ||
        !Number.isSafeInteger(r.null_count) ||
        r.parent_key !== "record_id" ||
        r.cardinality !== "one_to_many" ||
        r.delete_behavior !== "restrict"
      )
        invalid();
      return r as RelationshipReview;
    },
    "POST",
    body,
  );
export const createRelationship = (
  ws: string,
  body: components["schemas"]["CreateRelationship"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/relationships",
    token,
    relationshipValue,
    "POST",
    body,
  );
export const setPlatformLink = (
  ws: string,
  id: string,
  body: components["schemas"]["LinkCommand"],
  linked: boolean,
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + `/relationships/${encodeURIComponent(id)}/links`,
    token,
    (value) => {
      const r = object(value);
      if (
        !uuid(r.relationship_id) ||
        !uuid(r.parent_record) ||
        !uuid(r.child_record) ||
        typeof r.linked !== "boolean"
      )
        invalid();
      return r as components["schemas"]["LinkResult"];
    },
    linked ? "POST" : "DELETE",
    body,
  );
export const createRelatedRecord = (
  ws: string,
  id: string,
  body: components["schemas"]["CreateRelated"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + `/relationships/${encodeURIComponent(id)}/records`,
    token,
    recordValue,
    "POST",
    body,
  );
export const queryRelatedRecords = (
  ws: string,
  id: string,
  body: components["schemas"]["RelatedQuery"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + `/relationships/${encodeURIComponent(id)}/query`,
    token,
    (value) => {
      const p = object(value);
      if (
        !Array.isArray(p.records) ||
        !(p.next_cursor === null || uuid(p.next_cursor))
      )
        invalid();
      return {
        records: p.records.map(recordValue),
        next_cursor: p.next_cursor,
      } as RecordPage;
    },
    "POST",
    body,
  );

export type SourceView = components["schemas"]["SourceView"];
export type SourceJob = components["schemas"]["JobView"];
export type DiscoveredTable = components["schemas"]["DiscoveredTable"];
export type SyncRun = components["schemas"]["SyncRun"];
export const listSources = (ws: string, token: string) =>
  authorized(relationshipRoot(ws) + "/sources", token, (value) => {
    if (!Array.isArray(value)) invalid();
    for (const raw of value) {
      const s = object(raw);
      if (
        !uuid(s.id) ||
        !uuid(s.agent_id) ||
        typeof s.name !== "string" ||
        typeof s.local_name !== "string" ||
        typeof s.enabled !== "boolean" ||
        !revision(s.version)
      )
        invalid();
    }
    return value as SourceView[];
  });
function sourceJob(value: unknown): SourceJob {
  const j = object(value);
  if (!uuid(j.id) || !uuid(j.source_id) || typeof j.status !== "string")
    invalid();
  return j as SourceJob;
}
export const discoverSource = (
  ws: string,
  id: string,
  request_id: string,
  token: string,
  after?: DiscoveredTable["table"],
) =>
  authorized(
    relationshipRoot(ws) + `/sources/${encodeURIComponent(id)}/requests`,
    token,
    sourceJob,
    "POST",
    {
      request_id,
      operation: after
        ? { operation: "discover_more", after }
        : { operation: "discover" },
    },
  );
export const previewSource = (
  ws: string,
  id: string,
  table: DiscoveredTable["table"],
  after: string | null,
  request_id: string,
  token: string,
  signal?: AbortSignal,
  columns?: DiscoveredTable["columns"],
) =>
  authorized(
    relationshipRoot(ws) + `/sources/${encodeURIComponent(id)}/requests`,
    token,
    sourceJob,
    "POST",
    {
      request_id,
      operation: { operation: "read", table, after, limit: 10, columns },
    },
    signal,
  );
export const getSourceJob = (
  ws: string,
  id: string,
  token: string,
  signal?: AbortSignal,
) =>
  authorized(
    relationshipRoot(ws) + `/source-jobs/${encodeURIComponent(id)}`,
    token,
    sourceJob,
    "GET",
    undefined,
    signal,
  );
export const createMirror = (
  ws: string,
  body: components["schemas"]["CreateMirror"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/mirrors",
    token,
    managedValue,
    "POST",
    body,
  );
export type SchedulePreview = components["schemas"]["SchedulePreview"];
export const schedulePreview = (ws: string, id: string, token: string) =>
  authorized(tablePath(ws, id) + "/sync/schedule", token, (value) => {
    const p = object(value),
      m = object(p.mirror);
    validateScheduleTransfer(m);
    const options = [
      "ready",
      "source_unavailable",
      "agent_unavailable",
      "schedules_disabled",
      "connector_disabled",
      "unsupported",
      "baseline_required",
    ];
    if (
      !uuid(m.source_id) ||
      !revision(m.version) ||
      typeof m.enabled !== "boolean" ||
      !m.schedule_transfer ||
      typeof p.server_time !== "string" ||
      !Number.isFinite(Date.parse(p.server_time)) ||
      (p.paired !== undefined && typeof p.paired !== "boolean") ||
      (p.active_run_id != null && !uuid(p.active_run_id)) ||
      [p.standard, p.large_full, p.large_incremental].some(
        (v) => typeof v !== "string" || !options.includes(v),
      )
    )
      invalid();
    return p as SchedulePreview;
  });
export const configureMirror = (
  ws: string,
  id: string,
  body: components["schemas"]["ConfigureMirror"],
  token: string,
) =>
  authorized(
    tablePath(ws, id) + "/sync",
    token,
    (value) => {
      const m = object(value);
      validateScheduleTransfer(m);
      if (
        !uuid(m.source_id) ||
        !revision(m.version) ||
        typeof m.enabled !== "boolean" ||
        typeof m.state !== "string"
      )
        invalid();
      return m as components["schemas"]["MirrorInfo"];
    },
    "PATCH",
    body,
  );
export const listSyncRuns = (ws: string, id: string, token: string) =>
  authorized(tablePath(ws, id) + "/sync/runs", token, (value) => {
    if (!Array.isArray(value)) invalid();
    for (const raw of value) {
      const r = syncRunValue(raw);
      if (typeof r.created_at !== "string") invalid();
    }
    return value as SyncRun[];
  });

export type StudioUser = components["schemas"]["User"];
export type UserCommand = components["schemas"]["Manage"];
// This handle binds each tab to a session. Only the HttpOnly cookie authenticates it.
export async function studioRequest<T>(
  path: string,
  token: string,
  body?: unknown,
): Promise<T> {
  return authorized(
    "/api/v1/auth/" + path,
    token,
    (v) => v as T,
    body ? "POST" : "GET",
    body,
    AbortSignal.timeout(15000),
  );
}
export async function studioSession(
  path: "session" | "login" | "claim" | "password",
  body?: unknown,
  token = "session:resume",
) {
  const result = await studioRequest<components["schemas"]["Handle"]>(
    path,
    token,
    body,
  );
  if (!uuid(result.session_id))
    throw new ApiError("Invalid session", 0, "invalid_session");
  return "session:" + result.session_id;
}
export function grantTable(
  ws: string,
  table: string,
  id: string,
  actions: string[],
  token: string,
) {
  return authorized(
    `/api/v1/workspaces/${ws}/tables/${table}/grants/${id}`,
    token,
    () => undefined,
    "PUT",
    { actions },
  );
}

export type AccessChange = components["schemas"]["AccessChange"];
export type Directory = components["schemas"]["Directory"];
export type ViewPage = components["schemas"]["ViewPage"];
export type ViewName = components["schemas"]["ViewName"];
const aclRoot = (ws: string) => "/api/v1/workspaces/" + encodeURIComponent(ws);
export const directory = (ws: string, token: string) =>
  authorized(aclRoot(ws) + "/acl", token, (v) => v as Directory);
export const changeAccess = (ws: string, token: string, input: AccessChange) =>
  authorized(aclRoot(ws) + "/acl", token, () => undefined, "POST", input);
export const listViews = (ws: string, token: string) =>
  authorized(aclRoot(ws) + "/views", token, (v) => v as ViewName[]);
export type GroupRequest = {
  series?: components["schemas"]["TimeSeries"];
  group_by: string;
  measure?: string;
  parent_relationship?: string;
};
export type DrillRequest = {
  drill: string;
  drill_field?: string;
  measured?: boolean;
};
export type LinkedFilter = components["schemas"]["LinkedFilter"];
export const openView = (
  ws: string,
  token: string,
  id: string,
  after?: string,
  board?: { field: string; pages?: number[] },
  period?:
    | {
        calendar: string;
        start: string;
        days: number;
        day: number;
        agenda: number;
      }
    | {
        timeline: string;
        finish?: string;
        timeline_group?: string;
        dependency?: string;
        start: string;
        days: number;
        timeline_page: number;
        issues: boolean;
      },
  summaries = false,
  grouping?: GroupRequest,
  drill?: DrillRequest,
  filters?: LinkedFilter[],
  publication?: PublicationRef,
) => {
  const query = new URLSearchParams();
  if (publication) {
    query.set("publication", publication.id);
    query.set("publication_version", String(publication.version));
  }
  if (period) {
    for (const [key, value] of Object.entries(period))
      query.set(key, String(value));
  } else if (board) {
    query.set("board", board.field);
    if (board.pages) query.set("pages", board.pages.join(","));
  } else if (after) query.set("after", after);
  if (drill) {
    query.set("drill", drill.drill);
    query.set("limit", "25");
    if (drill.drill_field) query.set("drill_field", drill.drill_field);
    if (drill.measured) query.set("measured", "true");
  }
  if (summaries) query.set("summaries", "true");
  if (grouping) {
    query.set("group_by", grouping.group_by);
    if (grouping.series) {
      const { period, periods, time_zone } = grouping.series;
      query.set("period", period);
      query.set("periods", String(periods));
      if (time_zone) query.set("time_zone", time_zone);
    }
    if (grouping.parent_relationship)
      query.set("parent_relationship", grouping.parent_relationship);
    if (grouping.measure) query.set("measure", grouping.measure);
  }
  return authorized(
    aclRoot(ws) +
      "/views/" +
      encodeURIComponent(id) +
      (query.size ? "?" + query : ""),
    token,
    (v) => v as ViewPage,
    filters?.length ? "POST" : "GET",
    filters?.length ? filters : undefined,
  );
};
export const updateInView = (
  ws: string,
  token: string,
  id: string,
  record: string,
  body: components["schemas"]["UpdateRecord"],
) =>
  authorized(
    aclRoot(ws) +
      "/views/" +
      encodeURIComponent(id) +
      "/records/" +
      encodeURIComponent(record),
    token,
    recordValue,
    "PATCH",
    body,
  );

export type Layout = components["schemas"]["Layout"];
export type SaveView = components["schemas"]["SaveView"];
export const saveView = (ws: string, token: string, body: SaveView) =>
  authorized(aclRoot(ws) + "/views", token, (v) => v as ViewName, "POST", body);
export const createInView = (
  ws: string,
  token: string,
  id: string,
  body: components["schemas"]["ViewCreate"],
) =>
  authorized(
    aclRoot(ws) + "/views/" + encodeURIComponent(id) + "/records",
    token,
    recordValue,
    "POST",
    body,
  );

export const renameDataset = (
  ws: string,
  id: string,
  body: components["schemas"]["Rename"],
  token: string,
) =>
  authorized(
    "/api/v1/workspaces/" +
      encodeURIComponent(ws) +
      "/datasets/" +
      encodeURIComponent(id),
    token,
    (value) => {
      const d = object(value);
      if (d.id !== id || typeof d.name !== "string" || !revision(d.version))
        invalid();
      return d as DatasetView;
    },
    "PATCH",
    body,
  );
export const moveTable = (
  ws: string,
  id: string,
  body: components["schemas"]["MoveTable"],
  token: string,
) =>
  authorized(tablePath(ws, id) + "/dataset", token, managedValue, "PUT", body);
export const setTableFavorite = (
  ws: string,
  id: string,
  body: components["schemas"]["FavoriteTable"],
  token: string,
) =>
  authorized(
    tablePath(ws, id) + "/favorite",
    token,
    (value) => {
      if (value !== body.favorite) invalid();
      return body.favorite;
    },
    "PUT",
    body,
  );

export type AgentView = components["schemas"]["AgentView"];
export type EnrollmentIssued = components["schemas"]["EnrollmentIssued"];
const agentPath = (ws: string, id?: string) =>
  relationshipRoot(ws) + "/agents" + (id ? "/" + encodeURIComponent(id) : "");
export const listAgents = (ws: string, token: string) =>
  authorized(agentPath(ws), token, (value) => {
    if (!Array.isArray(value)) invalid();
    for (const raw of value) {
      const a = object(raw);
      if (
        !uuid(a.id) ||
        typeof a.name !== "string" ||
        !revision(a.version) ||
        typeof a.certificate_sha256 !== "string" ||
        !/^[0-9a-f]{64}$/.test(a.certificate_sha256) ||
        [
          a.enrolled_at,
          a.enrollment_expires_at,
          a.revoked_at,
          a.last_seen_at,
        ].some(
          (v) =>
            v != null &&
            (typeof v !== "string" || !Number.isFinite(Date.parse(v))),
        )
      )
        invalid();
    }
    return value as AgentView[];
  });
function enrollment(value: unknown) {
  const e = object(value);
  if (
    !uuid(e.agent_id) ||
    typeof e.token !== "string" ||
    !/^ave_[a-f0-9]{64}$/.test(e.token) ||
    !revision(e.expires_in_seconds)
  )
    invalid();
  return e as EnrollmentIssued;
}
export const registerAgent = (
  ws: string,
  body: components["schemas"]["RegisterAgent"],
  token: string,
) => authorized(agentPath(ws), token, enrollment, "POST", body);
export const rotateAgent = (
  ws: string,
  id: string,
  body: components["schemas"]["RotateAgent"],
  token: string,
) => authorized(agentPath(ws, id) + "/rotate", token, enrollment, "POST", body);
function emptyResult(value: unknown) {
  if (value !== null) invalid();
}
export const revokeAgent = (ws: string, agent: AgentView, token: string) =>
  authorized(
    agentPath(ws, agent.id) + "?expected_version=" + agent.version,
    token,
    emptyResult,
    "DELETE",
  );
export const createSource = (
  ws: string,
  body: components["schemas"]["CreateSource"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/sources",
    token,
    (value) => {
      if (!uuid(value)) invalid();
      return value as string;
    },
    "POST",
    body,
  );
export const configureSource = (
  ws: string,
  id: string,
  body: components["schemas"]["SetSource"],
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/sources/" + encodeURIComponent(id),
    token,
    emptyResult,
    "PATCH",
    body,
  );

export type RecordPatch = components["schemas"]["RecordPatch"];
export type BatchChange = components["schemas"]["BatchChange"];
export const batchRecords = (
  ws: string,
  id: string,
  token: string,
  body: components["schemas"]["RecordBatch"],
) =>
  authorized(
    tablePath(ws, id) + "/records/batch",
    token,
    (value) => {
      const result = object(value);
      if (!Array.isArray(result.ids) || !result.ids.every(uuid)) invalid();
      return result as components["schemas"]["BatchResult"];
    },
    "POST",
    body,
  );
export const patchViewRecords = (
  ws: string,
  id: string,
  token: string,
  body: components["schemas"]["ViewPatch"],
) =>
  authorized(
    aclRoot(ws) + "/views/" + encodeURIComponent(id) + "/records/batch",
    token,
    (value) => {
      const result = object(value);
      if (!Array.isArray(result.ids) || !result.ids.every(uuid)) invalid();
      return result as components["schemas"]["BatchResult"];
    },
    "POST",
    body,
  );
export const exportRecords = (
  ws: string,
  id: string,
  token: string,
  ids: string[] = [],
) =>
  authorized(
    tablePath(ws, id) +
      "/records/export" +
      (ids.length ? "?ids=" + encodeURIComponent(ids.join(",")) : ""),
    token,
    (value) => {
      const data = object(value);
      if (!Array.isArray(data.fields) || !Array.isArray(data.records))
        invalid();
      for (const field of data.fields)
        if (!uuid(object(field).id) || typeof object(field).name !== "string")
          invalid();
      return {
        fields: data.fields as FieldView[],
        records: data.records.map(recordValue),
      };
    },
  );

// Session and bearer handling stays in the application adapter.
export type AppearanceValues = components["schemas"]["Appearance"];
export type AppearancePreferences = components["schemas"]["Preferences"];
export type StoredTheme = components["schemas"]["Theme"];
export function appearanceClient(token: string) {
  const send = <T>(path: string, method = "GET", body?: unknown) =>
    authorized("/api/v1/" + path, token, (v) => v as T, method, body);
  function route(id: string) {
    if (!/^[a-z][a-z0-9-]{0,62}$/.test(id)) throw new Error("Invalid theme ID");
    return "themes/" + id;
  }
  return {
    list: () => send<StoredTheme[]>("themes"),
    get: (id: string) => send<StoredTheme>(route(id)),
    history: (id: string) => send<StoredTheme[]>(route(id) + "/history"),
    validate: (definition: unknown) =>
      send<components["schemas"]["Validation"]>(
        "themes/validate",
        "POST",
        definition,
      ),
    create: (definition: unknown) =>
      send<StoredTheme>("themes", "POST", definition),
    update: (id: string, definition: unknown, expected_version: number) =>
      send<StoredTheme>(route(id), "PATCH", { definition, expected_version }),
    remove: (id: string, expected_version: number) =>
      send<void>(route(id) + "?expected_version=" + expected_version, "DELETE"),
    preferences: () => send<AppearancePreferences>("me/appearance"),
    save: (
      scope: "personal" | "workspace" | "installation",
      values: AppearanceValues,
      expected_version: number,
    ) =>
      send<AppearancePreferences>(
        scope === "personal" ? "me/appearance" : "appearance/" + scope,
        "PUT",
        { values, expected_version },
      ),
  };
}

export type SummaryBlock = components["schemas"]["SummaryBlock"];
export type SummaryResult = components["schemas"]["SummaryResult"];
export function viewSummaries(
  ws: string,
  token: string,
  view: string,
  body: components["schemas"]["SummaryQuery"],
) {
  return authorized(
    aclRoot(ws) + "/views/" + encodeURIComponent(view) + "/summaries",
    token,
    (v) => v as SummaryResult[],
    "POST",
    body,
  );
}

export type Publishing = components["schemas"]["Publishing"];
export type PublicationChange = components["schemas"]["PublicationChange"];
export type InterfaceVersion = components["schemas"]["InterfaceVersion"];
export type SaveInterface = components["schemas"]["SaveInterface"];
export function interfaceDrafts(ws: string, token: string, view: string) {
  const path =
    aclRoot(ws) + "/views/" + encodeURIComponent(view) + "/interfaces";
  const versions = (value: unknown) => value as InterfaceVersion[];
  return {
    list: () => authorized(path, token, versions),
    published: () =>
      authorized(
        aclRoot(ws) + "/views/" + encodeURIComponent(view) + "/published",
        token,
        versions,
      ),
    publishing: (id: string) =>
      authorized(
        path + "/" + encodeURIComponent(id) + "/publication",
        token,
        (v) => v as Publishing,
      ),
    publish: (id: string, body: PublicationChange) =>
      authorized(
        path + "/" + encodeURIComponent(id) + "/publication",
        token,
        (v) => v as components["schemas"]["PublicationReceipt"],
        "POST",
        body,
      ),
    history: (id: string, before?: number) =>
      authorized(
        path +
          "/" +
          encodeURIComponent(id) +
          (before ? "?before=" + before : ""),
        token,
        versions,
      ),
    save: (body: SaveInterface) =>
      authorized(
        path,
        token,
        (v) => v as components["schemas"]["InterfaceReceipt"],
        "POST",
        body,
      ),
  };
}

export type MirrorBatch = components["schemas"]["MirrorBatch"];
export type MirrorBatchResult = components["schemas"]["MirrorBatchResult"];
export type ForeignKey = components["schemas"]["ForeignKey"];
export const inspectRelationships = (
  ws: string,
  id: string,
  tables: DiscoveredTable["table"][],
  request_id: string,
  token: string,
  signal?: AbortSignal,
) =>
  authorized(
    relationshipRoot(ws) + `/sources/${encodeURIComponent(id)}/requests`,
    token,
    sourceJob,
    "POST",
    { request_id, operation: { operation: "relationships", tables } },
    signal,
  );
export const importMirrors = (ws: string, body: MirrorBatch, token: string) =>
  authorized(
    relationshipRoot(ws) + "/mirrors/batch",
    token,
    (value) => {
      const result = object(value);
      if (
        !Array.isArray(result.table_ids) ||
        result.table_ids.length !== body.tables.length ||
        !result.table_ids.every(uuid) ||
        !Array.isArray(result.relationship_ids) ||
        !result.relationship_ids.every(uuid)
      )
        invalid();
      return value as MirrorBatchResult;
    },
    "POST",
    body,
  );

export type MirrorSchema = components["schemas"]["MirrorSchema"];
export type EvolveMirror = components["schemas"]["EvolveMirror"];
export const getMirrorSchema = (
  ws: string,
  id: string,
  token: string,
  signal?: AbortSignal,
) =>
  authorized(
    tablePath(ws, id) + "/sync/schema",
    token,
    (value) => {
      const data = object(value);
      if (
        !Array.isArray(object(data.schema).columns) ||
        !Array.isArray(data.peers)
      )
        invalid();
      return data as MirrorSchema;
    },
    "GET",
    undefined,
    signal,
  );
export const evolveMirror = (
  ws: string,
  id: string,
  body: EvolveMirror,
  token: string,
) =>
  authorized(
    tablePath(ws, id) + "/sync/schema",
    token,
    (value) => {
      const m = object(value);
      validateScheduleTransfer(m);
      if (
        !uuid(m.source_id) ||
        !revision(m.version) ||
        typeof m.enabled !== "boolean" ||
        typeof m.state !== "string"
      )
        invalid();
      return m as components["schemas"]["MirrorInfo"];
    },
    "POST",
    body,
  );

export type Automation = components["schemas"]["Automation"];
export type AutomationRun = components["schemas"]["AutomationRun"];
export function automations(ws: string, token: string) {
  const path = aclRoot(ws) + "/automations";
  const runs = (id: string) => path + "/" + encodeURIComponent(id) + "/runs";
  type Receipt = components["schemas"]["AutomationReceipt"];
  return {
    list: () => authorized(path, token, (v) => v as Automation[]),
    save: (body: components["schemas"]["SaveAutomation"]) =>
      authorized(path, token, (v) => v as Receipt, "POST", body),
    runs: (id: string) =>
      authorized(runs(id), token, (v) => v as AutomationRun[]),
    start: (id: string, body: components["schemas"]["StartAutomation"]) =>
      authorized(runs(id), token, (v) => v as Receipt, "POST", body),
  };
}

export type MirrorQuality = components["schemas"]["MirrorQuality"];
export const getMirrorQuality = (
  ws: string,
  id: string,
  token: string,
  signal?: AbortSignal,
) =>
  authorized(
    tablePath(ws, id) + "/sync/quality",
    token,
    (value) => {
      const d = object(value);
      const count = (v: unknown) =>
        typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
      if (
        !uuid(d.published_run_id) ||
        !revision(d.table_version) ||
        typeof d.checked_at !== "string" ||
        !Number.isFinite(Date.parse(d.checked_at)) ||
        ![
          d.present,
          d.retained,
          d.retained_with_local_values,
          d.missing_keys,
          d.duplicate_keys,
        ].every(count) ||
        !Array.isArray(d.links) ||
        !d.links.every((raw) => {
          const link = object(raw);
          return (
            uuid(link.parent) &&
            typeof link.child_column === "string" &&
            (link.parent_run_id == null || uuid(link.parent_run_id)) &&
            count(link.empty) &&
            count(link.unmatched)
          );
        })
      )
        invalid();
      return d as MirrorQuality;
    },
    "GET",
    undefined,
    signal,
  );

export type DestinationView = components["schemas"]["DestinationView"];
export const listDestinations = (ws: string, token: string) =>
  authorized(relationshipRoot(ws) + "/destinations", token, (value) => {
    if (!Array.isArray(value)) invalid();
    for (const raw of value) {
      const d = object(raw),
        o = object(d.offer),
        t = object(o.table);
      if (
        !uuid(d.id) ||
        !uuid(d.agent_id) ||
        !revision(d.version) ||
        typeof d.agent_name !== "string" ||
        typeof o.alias !== "string" ||
        typeof o.target_digest !== "string" ||
        (o.connector !== undefined &&
          !["mysql", "sqlite", "postgresql"].includes(String(o.connector))) ||
        (o.verified &&
          (o.connector === "mysql" || o.connector === "sqlite") &&
          (typeof o.schema_digest !== "string" ||
            !/^[a-f0-9]{64}$/.test(o.schema_digest))) ||
        (o.columns != null &&
          (!Array.isArray(o.columns) ||
            o.columns.length > 100 ||
            o.columns.some((raw) => {
              const c = object(raw);
              return (
                typeof c.name !== "string" ||
                typeof c.data_type !== "string" ||
                ![c.generated, c.nullable, c.primary_key, c.has_default].every(
                  (v) => typeof v === "boolean",
                )
              );
            }))) ||
        typeof t.schema !== "string" ||
        typeof t.table !== "string" ||
        ![
          d.online,
          d.advertised,
          d.allow_insert,
          d.allow_update,
          o.verified,
          o.insert,
          o.update,
        ].every((v) => typeof v === "boolean")
      )
        invalid();
    }
    return value as DestinationView[];
  });
export const configureDestination = (
  ws: string,
  id: string,
  token: string,
  input: components["schemas"]["SetDestination"],
) =>
  authorized(
    relationshipRoot(ws) + "/destinations/" + id,
    token,
    () => undefined,
    "PATCH",
    input,
  );

export type MappingView = components["schemas"]["MappingView"];
export type PublishField = components["schemas"]["PublishField"];
export type PublishMapping = components["schemas"]["PublishMapping"];
function mappingValue(value: unknown): MappingView {
  const data = object(value);
  if (
    typeof data.version !== "number" ||
    typeof data.checked_rows !== "number" ||
    (data.definition != null && !Array.isArray(object(data.definition).fields))
  )
    invalid();
  return data as MappingView;
}
export type PublishControl = components["schemas"]["Control"];
export type RecoveryAction = components["schemas"]["RecoveryAction"];
function controlValue(value: unknown): PublishControl {
  const c = object(value);
  if (typeof c.paused !== "boolean" || typeof c.revision !== "number")
    invalid();
  return c as PublishControl;
}
export type Delivery = components["schemas"]["Delivery"];
export type ReviewHistory = components["schemas"]["ReviewHistory"];
export type ReviewAction = components["schemas"]["ReviewAction"];
export type PublishPreview = components["schemas"]["Preview"];
export const destinationMapping = (ws: string, id: string, token: string) => {
  const path = relationshipRoot(ws) + "/destinations/" + id + "/mapping";
  return {
    read: () => authorized(path, token, mappingValue),
    control: () => authorized(path + "/recovery", token, controlValue),
    changeControl: (input: components["schemas"]["ChangeControl"]) =>
      authorized(path + "/recovery", token, controlValue, "POST", input),
    deliveries: () =>
      authorized(path + "/deliveries", token, (value) => {
        if (!Array.isArray(value)) return invalid();
        return value as Delivery[];
      }),
    publish: (input: components["schemas"]["PublishRequest"]) =>
      authorized(
        path + "/deliveries",
        token,
        (value) => {
          const row = object(value);
          if (row.preview_id !== input.preview_id || row.state !== "queued")
            invalid();
          return row as Delivery;
        },
        "POST",
        input,
      ),
    history: () =>
      authorized(path + "/reviews", token, (value) => {
        const data = object(value);
        if (!Array.isArray(data.entries)) invalid();
        return data as ReviewHistory;
      }),
    decide: (input: components["schemas"]["ReviewRequest"]) =>
      authorized(
        path + "/reviews",
        token,
        (value) => {
          const data = object(value);
          if (
            data.preview_id !== input.preview_id ||
            data.digest !== input.digest
          )
            invalid();
          return data as components["schemas"]["ReviewEntry"];
        },
        "POST",
        input,
      ),
    start: (expected_version: number) =>
      authorized(
        path + "/previews",
        token,
        (value) => {
          const { id } = object(value);
          if (typeof id !== "string") return invalid();
          return id;
        },
        "POST",
        { request_id: crypto.randomUUID(), expected_version },
      ),
    preview: (ticket: string) =>
      authorized(
        path + "/previews/" + encodeURIComponent(ticket),
        token,
        (value) => {
          const data = object(value);
          if (
            data.id !== ticket ||
            typeof data.expires_at !== "string" ||
            (data.rows != null && !Array.isArray(data.rows))
          )
            invalid();
          return data as PublishPreview;
        },
      ),
    save: (input: components["schemas"]["SaveMapping"]) =>
      authorized(path, token, mappingValue, "POST", input),
  };
};

export type SearchHit = components["schemas"]["SearchHit"];
export type SearchQuery = components["schemas"]["SearchQuery"];
export function searchGrid(
  ws: string,
  token: string,
  body: SearchQuery,
  signal: AbortSignal,
) {
  return authorized(
    aclRoot(ws) + "/search",
    token,
    (raw) => {
      const page = object(raw);
      if (
        !Array.isArray(page.hits) ||
        page.hits.length > 100 ||
        (page.next_cursor != null && !uuid(page.next_cursor))
      )
        invalid();
      for (const item of page.hits) {
        const hit = object(item);
        if (
          !uuid(hit.record_id) ||
          !uuid(hit.field_id) ||
          (hit.after != null && !uuid(hit.after)) ||
          typeof hit.excerpt !== "string" ||
          hit.excerpt.length > 362
        )
          invalid();
      }
      return page as components["schemas"]["SearchPage"];
    },
    "POST",
    body,
    signal,
  );
}

export type RecordChange = components["schemas"]["RecordChange"];
export const recordHistory = (ws: string, id: string, token: string) =>
  authorized(tablePath(ws, id) + "/records/history", token, (value) => {
    if (!Array.isArray(value)) invalid();
    for (const item of value) {
      const row = object(item);
      if (
        !uuid(row.id) ||
        typeof row.actor !== "string" ||
        typeof row.changed_at !== "string" ||
        typeof row.state !== "string" ||
        !Array.isArray(row.field_ids) ||
        !row.field_ids.every(uuid) ||
        !Array.isArray(row.record_ids) ||
        !row.record_ids.every(uuid)
      )
        invalid();
    }
    return value as RecordChange[];
  });
export const undoChange = (
  ws: string,
  id: string,
  token: string,
  body: components["schemas"]["UndoChange"],
) =>
  authorized(
    tablePath(ws, id) + "/records/history",
    token,
    (value) => {
      const result = object(value);
      if (!Array.isArray(result.ids) || !result.ids.every(uuid)) invalid();
      return result as components["schemas"]["BatchResult"];
    },
    "POST",
    body,
  );

export type FieldRules = components["schemas"]["FieldRules"];
export type ValidationReport = components["schemas"]["ValidationReport"];
export const previewValidation = (
  table: ManagedTable,
  field: string,
  token: string,
  rules: FieldRules,
) =>
  authorized(
    tablePath(table.workspace_id, table.id) +
      "/fields/" +
      encodeURIComponent(field) +
      "/validation",
    token,
    (value) => {
      const report = object(value);
      if (
        !["total", "invalid", "duplicates", "missing", "outside"].every((k) =>
          Number.isSafeInteger(report[k]),
        ) ||
        !Array.isArray(report.examples) ||
        !report.examples.every(uuid)
      )
        invalid();
      return report as ValidationReport;
    },
    "POST",
    { expected_version: table.version, rules },
  );

export type LinkCandidate = components["schemas"]["LinkCandidate"];
export type LinkBatch = components["schemas"]["LinkBatch"];
export const linkCandidates = (
  ws: string,
  id: string,
  token: string,
  body: components["schemas"]["CandidateQuery"],
  signal: AbortSignal,
) =>
  authorized(
    relationshipRoot(ws) +
      "/relationships/" +
      encodeURIComponent(id) +
      "/candidates",
    token,
    (value) => {
      const page = object(value);
      if (
        !Array.isArray(page.records) ||
        page.records.some(
          (row) =>
            !uuid(row?.id) ||
            !revision(row.revision) ||
            typeof row.label !== "string" ||
            (row.detail != null && typeof row.detail !== "string"),
        ) ||
        (page.next_cursor != null && !uuid(page.next_cursor))
      )
        invalid();
      return page as components["schemas"]["CandidatePage"];
    },
    "POST",
    body,
    signal,
  );
export const editLinks = (
  ws: string,
  id: string,
  token: string,
  body: LinkBatch,
) =>
  authorized(
    relationshipRoot(ws) +
      "/relationships/" +
      encodeURIComponent(id) +
      "/links/batch",
    token,
    (value) => {
      const result = object(value);
      if (!Array.isArray(result.ids) || !result.ids.every(uuid)) invalid();
      return result as components["schemas"]["BatchResult"];
    },
    "POST",
    body,
  );

export type FormulaTrace = components["schemas"]["FormulaTrace"];
export function traceFormula(
  ws: string,
  table: string,
  record: string,
  field: string,
  token: string,
  signal: AbortSignal,
) {
  const outcome = (item: Record<string, unknown>) =>
    (item.value == null || typeof item.value === "string") &&
    (item.error == null || typeof item.error === "string");
  return authorized(
    tablePath(ws, table) +
      "/records/" +
      encodeURIComponent(record) +
      "/formulas/" +
      encodeURIComponent(field) +
      "/trace",
    token,
    (value) => {
      const r = object(value);
      if (
        r.record_id !== record ||
        !revision(r.revision) ||
        typeof r.truncated !== "boolean" ||
        !Array.isArray(r.formulas) ||
        r.formulas[0]?.field_id !== field ||
        r.formulas.some(
          (f) =>
            !uuid(f?.field_id) ||
            typeof f.name !== "string" ||
            !revision(f.version) ||
            !outcome(f) ||
            !Array.isArray(f.steps) ||
            f.steps.some((item: unknown) => {
              const step = object(item);
              return (
                typeof step.expression !== "string" ||
                !outcome(step) ||
                (step.variable_version != null &&
                  !revision(step.variable_version))
              );
            }),
        )
      )
        invalid();
      return r as FormulaTrace;
    },
    "GET",
    undefined,
    signal,
  );
}

export type GridColumn = components["schemas"]["GridColumn"];
export type GridLayout = components["schemas"]["GridLayout"];
type GridTarget = { table_id: string } | { view_id: string };
const layoutPath = (ws: string, target: GridTarget) =>
  relationshipRoot(ws) +
  "/grid-layouts/" +
  ("table_id" in target
    ? "table/" + encodeURIComponent(target.table_id)
    : "view/" + encodeURIComponent(target.view_id));
export const getGridLayout = (
  ws: string,
  target: GridTarget,
  token: string,
  signal: AbortSignal,
) =>
  authorized(
    layoutPath(ws, target),
    token,
    (value) => {
      const item = object(value);
      if (
        !(item.version === 0 || revision(item.version)) ||
        !Array.isArray(item.columns) ||
        item.columns.some(
          (c) =>
            !uuid(c?.field_id) ||
            !Number.isInteger(c.width) ||
            c.width < 110 ||
            c.width > 580 ||
            typeof c.pinned !== "boolean",
        )
      )
        invalid();
      return item as GridLayout;
    },
    "GET",
    undefined,
    signal,
  );
export const saveGridLayout = (
  ws: string,
  target: GridTarget,
  token: string,
  body: components["schemas"]["SaveGridLayout"],
) =>
  authorized(
    layoutPath(ws, target),
    token,
    (value) => {
      if (!revision(value)) invalid();
      return value as number;
    },
    "PUT",
    body,
  );
export type BoardLayout = components["schemas"]["BoardLayout"];
export const saveBoardLayout = (
  ws: string,
  view: string,
  token: string,
  body: components["schemas"]["SaveBoardLayout"],
) =>
  authorized(
    aclRoot(ws) + "/views/" + encodeURIComponent(view) + "/board-layout",
    token,
    (value) => {
      if (!revision(value)) invalid();
      return value as number;
    },
    "PUT",
    body,
  );

export type SavedReport = components["schemas"]["SavedReport"];
export type ReportChange = components["schemas"]["ReportChange"];
export const saveReport = (
  ws: string,
  view: string,
  token: string,
  body: components["schemas"]["SaveReport"],
) =>
  authorized(
    aclRoot(ws) + "/views/" + encodeURIComponent(view) + "/reports",
    token,
    (value) => {
      if (!revision(value)) invalid();
      return value as number;
    },
    "PUT",
    body,
  );

export type DashboardPanel = components["schemas"]["DashboardPanel"];
export type DashboardResult = components["schemas"]["DashboardResult"];
export function dashboardCharts(
  ws: string,
  token: string,
  view: string,
  body: components["schemas"]["DashboardQuery"],
) {
  return authorized(
    aclRoot(ws) + "/views/" + encodeURIComponent(view) + "/dashboard",
    token,
    (value) => value as DashboardResult[],
    "POST",
    body,
  );
}

export type PublicationRef = components["schemas"]["PublicationRef"];
export type DashboardExport = components["schemas"]["DashboardExport"];
export function exportDashboard(
  ws: string,
  token: string,
  view: string,
  body: components["schemas"]["ExportQuery"],
) {
  return authorized(
    aclRoot(ws) + "/views/" + encodeURIComponent(view) + "/dashboard/export",
    token,
    (value) => value as DashboardExport,
    "POST",
    body,
  );
}

export const deleteView = (
  ws: string,
  token: string,
  id: string,
  body: components["schemas"]["DeleteView"],
) =>
  authorized(
    aclRoot(ws) + "/views/" + encodeURIComponent(id) + "/delete",
    token,
    () => undefined,
    "POST",
    body,
  );
export const previewView = (
  ws: string,
  token: string,
  id: string,
  layout: Layout,
  signal: AbortSignal,
) =>
  authorized(
    aclRoot(ws) + "/tables/" + encodeURIComponent(id) + "/view-preview",
    token,
    (v) => v as RecordPage,
    "POST",
    layout,
    signal,
  );

export type RecordComment = components["schemas"]["RecordComment"];
const commentsPath = (ws: string, id: string, record: string) =>
  tablePath(ws, id) + "/records/" + encodeURIComponent(record) + "/comments";
export const recordComments = (
  ws: string,
  id: string,
  record: string,
  token: string,
) =>
  authorized(commentsPath(ws, id, record), token, (data) => {
    if (!Array.isArray(data)) invalid();
    for (const item of data) {
      const row = object(item);
      if (
        !uuid(row.id) ||
        typeof row.author !== "string" ||
        typeof row.body !== "string" ||
        typeof row.created_at !== "string"
      )
        invalid();
    }
    return data as RecordComment[];
  });
export const addComment = (
  ws: string,
  id: string,
  record: string,
  token: string,
  body: components["schemas"]["AddComment"],
) =>
  authorized(
    commentsPath(ws, id, record),
    token,
    (data) => {
      if (!uuid(data)) invalid();
      return data;
    },
    "POST",
    body,
  );

export type ArchivedItem = components["schemas"]["ArchivedItem"];
export type CatalogEdit = components["schemas"]["CatalogEdit"];
export type TableSetup = components["schemas"]["TableSetup"];
const archivePath = (ws: string) =>
  `/api/v1/workspaces/${encodeURIComponent(ws)}/catalog/archive`;
export const listArchive = (ws: string, token: string) =>
  authorized(archivePath(ws), token, (value) => {
    if (!Array.isArray(value)) invalid();
    for (const item of value) {
      const row = object(item);
      if (
        !uuid(row.id) ||
        typeof row.name !== "string" ||
        typeof row.dataset !== "boolean" ||
        !Number.isInteger(row.version) ||
        !Number.isInteger(row.items)
      )
        invalid();
    }
    return value as ArchivedItem[];
  });
export const editCatalog = (ws: string, body: CatalogEdit, token: string) =>
  authorized(
    archivePath(ws),
    token,
    (value) => {
      if (!uuid(value)) invalid();
      return value as string;
    },
    "POST",
    body,
  );

export type ConnectionPlan = components["schemas"]["ConnectionPlan"];
export type ManageRelationship = components["schemas"]["ManageRelationship"];
export const reviewConnection = (
  ws: string,
  body: ConnectionPlan,
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/relationships/plan",
    token,
    (v) => {
      const r = object(v);
      if (
        typeof r.valid !== "boolean" ||
        !revision(r.parent_version) ||
        !revision(r.child_version) ||
        !Number.isInteger(r.orphan_count) ||
        !Number.isInteger(r.null_count)
      )
        invalid();
      return v as RelationshipReview;
    },
    "POST",
    body,
  );
export const connectTables = (
  ws: string,
  body: ConnectionPlan,
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/relationships/connect",
    token,
    relationshipValue,
    "POST",
    body,
  );
export const manageRelationship = (
  ws: string,
  body: ManageRelationship,
  token: string,
) =>
  authorized(
    relationshipRoot(ws) + "/relationships/manage",
    token,
    (v) => {
      if (!uuid(v)) invalid();
      return v as string;
    },
    "POST",
    body,
  );

export type ActiveAccess = components["schemas"]["ActiveAccess"];
export type Challenge = components["schemas"]["Challenge"];
export async function studioSignIn(path: "login" | "claim", body: unknown) {
  const result = await studioRequest<
    Challenge | components["schemas"]["Handle"]
  >(path, "session:resume", body);
  if ("enroll" in result) return result;
  if (!uuid(result.session_id))
    throw new ApiError("Invalid session", 0, "invalid_session");
  return "session:" + result.session_id;
}

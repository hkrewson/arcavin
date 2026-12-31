import { useRef } from "react";
import { ApiError } from "@arcavin/api-client";
import type { IdentityView, ManagedTable, RecordView } from "@arcavin/api-client";
export type Session = { token: string; identity: IdentityView };
export type OpenTable = (table: string, record?: string) => void;
export function message(error: unknown) {
  return error instanceof ApiError
    ? error.status === 409
      ? "This change conflicts with newer data or an existing relationship. Reload and review before retrying."
      : error.message
    : "The request could not be confirmed. Retry the same action to safely check its result.";
}
export function useCommands() {
  const pending = useRef(new Map<string, string>());
  return async function <T>(key: unknown, run: (id: string) => Promise<T>) {
    const signature = JSON.stringify(key);
    let id = pending.current.get(signature);
    if (!id) {
      id = crypto.randomUUID();
      pending.current.set(signature, id);
    }
    try {
      const result = await run(id);
      pending.current.delete(signature);
      return result;
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500)
        pending.current.delete(signature);
      throw e;
    }
  };
}
export function recordLabel(
  table: Pick<ManagedTable, "fields">,
  r: RecordView,
) {
  const field = table.fields.find(
    (f) =>
      f.kind === "text" &&
      r.values[f.id] != null &&
      String(r.values[f.id]).trim(),
  );
  return field ? String(r.values[field.id]) : r.id;
}

// AutomationContext is injected by the isolated runner. Context describes a proposed broader SDK.
import type { components } from "../api-client/src/generated";
type Schema = components["schemas"];
export type Patch = Omit<Schema["UpdateRecord"], "values"> & {
  values: Record<string, string | boolean | null>;
};
export interface Context {
  tables: {
    byId(tableId: string): {
      schema(): Promise<Schema["ManagedTable"]>;
      query(page: {
        after?: string;
        limit: number;
      }): Promise<Schema["RecordPage"]>;
      get(recordId: string): Promise<Schema["RecordView"]>;
      update(recordId: string, patch: Patch): Promise<Schema["RecordView"]>;
      variables(): Promise<Schema["VariableView"][]>;
    };
  };
  relationships: {
    query(
      id: string,
      query: Schema["RelatedQuery"],
    ): Promise<Schema["RecordPage"]>;
    link(
      id: string,
      command: Schema["LinkCommand"],
    ): Promise<Schema["LinkResult"]>;
  };
  /** Stable UUID for one operation in the same logical run, including retries. */
  requestId(operation: string): string;
}

export type AutomationCell = string | string[] | boolean | null;
export interface AutomationRecord {
  readonly id: string;
  readonly revision: number;
  readonly values: Readonly<Record<string, AutomationCell>>;
}
export interface AutomationContext {
  readonly tableId: string;
  readonly runId: string;
  readonly dryRun: boolean;
  readonly trigger: "created" | "updated" | "manual" | "interval";
  readonly fields: readonly string[];
  readonly writable: readonly string[];
  readonly records: readonly AutomationRecord[];
  tables: {
    byId(id: string): {
      query(): readonly AutomationRecord[];
      get(id: string): AutomationRecord | undefined;
      update(id: string, values: Record<string, AutomationCell>): void;
    };
  };
}

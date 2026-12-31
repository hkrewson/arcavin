import { useState, useEffect, useRef } from "react";
import {
  ApiError,
  traceFormula,
  type FormulaTrace,
  type ManagedTable,
  type RecordView,
} from "@arcavin/api-client";
import "./inspector.css";

const help: Record<string, string> = {
  division_by_zero: "Division by zero. Check the divisor or guard it with IF.",
  dependency_error:
    "An input calculation failed. Check the upstream results below.",
  numeric_overflow:
    "The number exceeds the calculation limit. Check the scale of the inputs.",
  invalid_value: "An input is not a supported decimal.",
  missing_reference:
    "A referenced value is unavailable. Check the saved definition.",
};
function result(item: { value?: string | null; error?: string | null }) {
  return item.error ? (
    <strong className="data-error">{item.error.replaceAll("_", " ")}</strong>
  ) : (
    <strong>{item.value ?? "Blank"}</strong>
  );
}

type Props = {
  table: ManagedTable;
  record: RecordView;
  token: string;
  onUnauthorized: () => void;
  field?: string;
};
export function FormulaInspector(props: Props) {
  const { table, record, field } = props;
  const formulas = table.fields.filter((f) => f.formula);
  const [choice, select] = useState("");
  const target =
    formulas.find((f) => f.id === (field || choice)) ??
    formulas.find((f) => record.formula_errors?.[f.id]) ??
    formulas[0];
  if (!target || (field && target.id !== field)) return null;
  return (
    <section className="formula-trace" aria-label="Formula troubleshooting">
      {!field && (
        <label>
          Saved formula
          <select value={target.id} onChange={(e) => select(e.target.value)}>
            {formulas.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Inspection
        {...props}
        key={JSON.stringify([
          table.id,
          table.version,
          target.id,
          record.id,
          record.revision,
          record.variable_revisions,
          record.formula_revisions,
          table.fields.map((f) => f.id),
        ])}
        field={target.id}
      />
    </section>
  );
}
function Inspection({
  table,
  record,
  field,
  token,
  onUnauthorized,
}: Props & { field: string }) {
  const [report, show] = useState<FormulaTrace>();
  const [loading, wait] = useState(false);
  const [issue, fail] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function inspect() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    show(undefined);
    wait(true);
    fail("");
    try {
      const trace = await traceFormula(
        table.workspace_id,
        table.id,
        record.id,
        field,
        token,
        AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      );
      if (!controller.signal.aborted) show(trace);
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) return onUnauthorized();
      fail(
        e instanceof ApiError && [403, 404].includes(e.status)
          ? "This formula or record is no longer available."
          : "Could not inspect the formula. Try again.",
      );
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  return (
    <>
      <div className="panel-actions">
        <button
          type="button"
          className="quiet"
          disabled={loading}
          onClick={() => void inspect()}
        >
          {loading
            ? "Inspecting…"
            : report
              ? "Refresh calculation"
              : "Inspect saved formula"}
        </button>
        {report && (
          <button
            type="button"
            className="quiet"
            onClick={() => show(undefined)}
          >
            Hide steps
          </button>
        )}
      </div>
      {issue && (
        <p role="alert" className="data-error">
          {issue}
        </p>
      )}
      {report && (
        <>
          <p role="status">
            Saved record {report.record_id.slice(0, 8)} · revision{" "}
            {report.revision}. Unsaved edits are excluded. Only evaluated steps
            appear.
          </p>
          {report.revision !== record.revision && (
            <p className="data-error">
              This record changed. Reload it before comparing values.
            </p>
          )}
          {report.formulas.map((f, i) => (
            <details key={f.field_id} open={i === 0 || !!f.error}>
              <summary>
                {f.name} · v{f.version} {result(f)}
              </summary>
              {f.error && <p>{help[f.error] ?? "Check this calculation."}</p>}
              <ol tabIndex={0} aria-label={f.name + " calculation steps"}>
                {f.steps.map((step, j) => (
                  <li key={j}>
                    <div>
                      <code>{step.expression}</code>
                      {result(step)}
                    </div>
                    {step.variable_version && (
                      <small>Variable revision {step.variable_version}</small>
                    )}
                  </li>
                ))}
              </ol>
            </details>
          ))}
          {report.truncated && (
            <p>
              Showing the first 512 steps. Inspect an upstream formula for more
              detail.
            </p>
          )}
        </>
      )}
    </>
  );
}

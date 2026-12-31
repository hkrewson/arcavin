import { FormulaInspector } from "./FormulaInspector";
import "./formula.css";
import { ExpressionEditor } from "./ExpressionEditor";
import { DependencyExplorer } from "./DependencyExplorer";
import { useRef, useState, useEffect } from "react";
import { ApiError, listVariables, previewFormula } from "@arcavin/api-client";
import type {
  ManagedTable,
  RecordView,
  VariableView,
  FormulaPreview,
} from "@arcavin/api-client";
function label(scope: string | undefined, name: string) {
  return `${scope ? "$" + scope + "." : ""}{${name.replaceAll("\\", "\\\\").replaceAll("{", "\\{").replaceAll("}", "\\}")}}`;
}
export function FormulaPanel({
  datasetScope,
  target,
  table,
  records,
  token,
  canSchema,
  canGlobal,
  busy,
  command,
  onUnauthorized,
}: {
  datasetScope?: boolean;
  target?: { id: string; position?: number; name?: string };
  table: ManagedTable;
  records: RecordView[];
  token: string;
  canSchema: boolean;
  canGlobal: boolean;
  busy: boolean;
  command: (
    suffix: string,
    method: string,
    body: Record<string, unknown>,
  ) => Promise<boolean>;
  onUnauthorized: () => void;
}) {
  const [vars, setVars] = useState<VariableView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const details = useRef<HTMLDetailsElement>(null);
  const [position, setPosition] = useState<number>();
  useEffect(() => {
    if (!target || !details.current) return;
    selectField(target.id);
    setPosition(target.position);
    if (target.name) setName(target.name);
    details.current.open = true;
    details.current.scrollIntoView({ block: "nearest" });
    details.current.querySelector<HTMLInputElement>("#formula-name")?.focus();
  }, [target]);
  const [field, setField] = useState("");
  const [name, setName] = useState("");
  const [expression, setExpression] = useState("");

  const [sample, setSample] = useState(records[0]?.id ?? "");
  const [live, setLive] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ key: string; data: FormulaPreview }>();
  const sampleRow = records.find((r) => r.id === sample);
  const previewKey = JSON.stringify([
    table.id,
    table.version,
    field,
    expression,
    sample,
    sampleRow?.revision,
  ]);
  const preview = result?.key === previewKey ? result.data : null;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [variable, setVariable] = useState("");
  const [varName, setVarName] = useState("");
  const [scope, setScope] = useState<"table" | "dataset" | "global">(
    datasetScope ? "dataset" : "table",
  );
  const [kind, setKind] = useState<"decimal" | "text" | "boolean">("decimal");
  const [value, setValue] = useState("");
  const [isNull, setIsNull] = useState(false);

  const active = useRef(true);
  const draft = useRef(0);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  function failure(cause: unknown) {
    if (!active.current) return;
    if (cause instanceof ApiError && cause.status === 401) onUnauthorized();
    else
      setError(
        cause instanceof ApiError
          ? cause.message
          : "Could not load formula information. Try again.",
      );
  }
  async function load() {
    setWorking(true);
    setError("");
    try {
      const v = await listVariables(table.workspace_id, table.id, token);
      if (active.current) {
        setVars(v);
        setLoaded(true);
      }
    } catch (e) {
      failure(e);
    } finally {
      if (active.current) setWorking(false);
    }
  }
  function changed(text: string) {
    setExpression(text);
    setResult(undefined);
  }
  function selectField(id: string) {
    setField(id);
    const f = table.fields.find((f) => f.id === id);
    setName(f?.name ?? "");
    changed(f?.formula?.expression ?? "");
  }
  useEffect(() => {
    const generation = ++draft.current;
    setChecking(false);
    setResult(undefined);
    if (
      live &&
      loaded &&
      expanded &&
      expression.trim() &&
      (!sample || sampleRow)
    ) {
      timer.current = setTimeout(() => {
        if (draft.current === generation) void validate();
      }, 500);
    }
    return () => {
      clearTimeout(timer.current);
      draft.current++;
    };
  }, [live, loaded, expanded, previewKey]);
  async function validate() {
    if (!expression.trim() || busy || working) return;
    clearTimeout(timer.current);
    const generation = ++draft.current;
    setResult(undefined);
    setChecking(true);
    setError("");
    try {
      const result = await previewFormula(
        table.workspace_id,
        table.id,
        { expression, field_id: field || null, record_id: sample || null },
        token,
      );
      if (active.current && draft.current === generation)
        setResult({ key: previewKey, data: result });
    } catch (e) {
      if (draft.current === generation) failure(e);
    } finally {
      if (active.current && draft.current === generation) setChecking(false);
    }
  }
  function selectVariable(id: string) {
    setVariable(id);
    const v = vars.find((v) => v.id === id);
    setVarName(v?.name ?? "");
    setScope(v?.scope ?? "table");
    setKind(v?.kind ?? "decimal");
    setValue(v?.value === null ? "" : String(v?.value ?? ""));
    setIsNull(v?.value === null);
  }
  const references = [
    ...table.fields.map((f) => ({
      text: label(undefined, f.name),
      kind: f.kind,
      numeric:
        (f.kind === "lookup" &&
          !!f.related &&
          !f.related.spec.children &&
          ["decimal", "currency", "percent", "rating"].includes(
            f.related.source_kind ?? "",
          )) ||
        [
          "count",
          "rollup",
          "decimal",
          "formula",
          "currency",
          "percent",
          "rating",
        ].includes(f.kind),
    })),
    ...vars.map((v) => ({
      text: label(v.scope, v.name),
      kind: v.kind,
      numeric: v.kind === "decimal",
    })),
  ];
  const selectedVariable = vars.find((v) => v.id === variable);
  const mayEditVariable =
    canSchema &&
    (!selectedVariable || selectedVariable.scope === "table" || canGlobal);
  return (
    <details
      ref={details}
      className="formula-panel"
      onToggle={(e) => {
        setExpanded(e.currentTarget.open);
        if (e.currentTarget.open && !loaded && !working) void load();
      }}
    >
      <summary>Formulas &amp; variables</summary>
      <p className="formula-intro">
        Calculated by Arcavin. Formulas use numeric fields and shared variables.
        The grid receives live updates. Reload open editors to load changes from
        other sessions.
      </p>
      {error && (
        <p role="alert" className="data-error">
          {error}
        </p>
      )}
      {!loaded ? (
        <p role="status">
          {working ? (
            "Loading references…"
          ) : (
            <button className="quiet" onClick={() => void load()}>
              Retry loading references
            </button>
          )}
        </p>
      ) : (
        <>
          <div className="formula-columns">
            <section aria-labelledby="formula-editor-title">
              <h3 id="formula-editor-title">Formula field</h3>
              <label htmlFor="formula-field">Definition</label>
              <select
                id="formula-field"
                value={field}
                disabled={busy || working}
                onChange={(e) => {
                  setPosition(undefined);
                  selectField(e.target.value);
                }}
              >
                <option value="">New formula</option>
                {table.fields
                  .filter((f) => f.kind === "formula")
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </select>
              <label htmlFor="formula-name">Formula name</label>
              <input
                id="formula-name"
                value={name}
                maxLength={120}
                disabled={!canSchema || busy || working}
                onChange={(e) => setName(e.target.value)}
              />
              <ExpressionEditor
                key={field}
                value={expression}
                change={changed}
                validate={() => {
                  if (!checking) void validate();
                }}
                references={references}
                disabled={busy || working}
              >
                <div className="sample-bar">
                  <label htmlFor="formula-sample">Preview record</label>
                  <label className="live-preview">
                    <input
                      type="checkbox"
                      checked={live}
                      onChange={(e) => setLive(e.target.checked)}
                    />
                    Live preview
                  </label>
                </div>

                <select
                  id="formula-sample"
                  value={sample}
                  onChange={(e) => {
                    setSample(e.target.value);
                  }}
                  disabled={busy || working}
                >
                  <option value="">Validate without a record</option>
                  {records.map((r, i) => (
                    <option key={r.id} value={r.id}>
                      Record {i + 1} · {r.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
                <div className="formula-actions">
                  <button
                    className="quiet"
                    disabled={!expression.trim() || busy || working || checking}
                    onClick={() => void validate()}
                  >
                    {checking ? "Checking…" : "Preview formula"}
                  </button>
                  {canSchema && (
                    <button
                      className="primary"
                      disabled={
                        !name.trim() || !preview?.valid || busy || working
                      }
                      onClick={() =>
                        void command("/formulas", "PUT", {
                          name,
                          expression,
                          field_id: field || null,
                          position,
                          expected_version: table.version,
                        })
                      }
                    >
                      Save formula
                    </button>
                  )}
                  <button
                    className="quiet"
                    disabled={busy || working}
                    onClick={() => selectField(field)}
                  >
                    Reset draft
                  </button>
                </div>
                {preview && (
                  <div
                    className={preview.valid ? "formula-preview" : "data-error"}
                    role={preview.valid ? "status" : "alert"}
                  >
                    {preview.valid ? (
                      <>
                        <strong>
                          {preview.sampled
                            ? preview.error
                              ? `Calculation error: ${preview.error.replaceAll("_", " ")}`
                              : preview.value === null
                                ? "No value (null)"
                                : `Preview: ${preview.value}`
                            : "Formula is valid."}
                        </strong>
                        <p>
                          {preview.formula?.field_dependencies.length ?? 0}{" "}
                          field references ·{" "}
                          {preview.formula?.variable_dependencies.length ?? 0}{" "}
                          variable references
                        </p>
                        <div className="preview-inputs">
                          {preview.formula?.field_dependencies.map((id) => {
                            const f = table.fields.find(
                              (item) => item.id === id,
                            );
                            return (
                              f && (
                                <code key={id}>
                                  {label(undefined, f.name)}
                                  {sampleRow
                                    ? " = " +
                                      String(sampleRow.values[id] ?? "No value")
                                    : ""}
                                </code>
                              )
                            );
                          })}
                          {preview.formula?.variable_dependencies.map((id) => {
                            const v = vars.find((item) => item.id === id);
                            return (
                              v && (
                                <code key={id}>
                                  {label(v.scope, v.name)} ={" "}
                                  {String(v.value ?? "No value")}
                                </code>
                              )
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <>
                        <strong>{preview.diagnostic?.message}</strong>
                        <p>The active formula has not changed.</p>
                      </>
                    )}
                  </div>
                )}
              </ExpressionEditor>
              {field && sampleRow && (
                <FormulaInspector
                  table={table}
                  record={sampleRow}
                  field={field}
                  token={token}
                  onUnauthorized={onUnauthorized}
                />
              )}
              {!canSchema && (
                <p className="permission-note">
                  You can preview formulas. Saving requires schema permission.
                </p>
              )}
            </section>
            <section aria-labelledby="variables-title">
              <h3 id="variables-title">Scoped variables</h3>
              <p className="formula-intro">
                Table, dataset, and workspace-global values are shared with
                readers in their scope.
              </p>
              <ul className="variable-list">
                {vars.map((v) => (
                  <li key={v.id}>
                    <code>{label(v.scope, v.name)}</code>
                    <span>
                      {v.value === null ? "No value" : String(v.value)}
                    </span>
                    <small>
                      {v.kind} · revision {v.version}
                    </small>
                  </li>
                ))}
              </ul>
              {vars.length === 0 && <p>No variables yet.</p>}
              {canSchema && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void command(
                      variable ? `/variables/${variable}` : "/variables",
                      variable ? "PATCH" : "POST",
                      variable
                        ? {
                            name: varName,
                            value: isNull
                              ? null
                              : kind === "boolean"
                                ? value === "true"
                                : value,
                            expected_version: selectedVariable?.version,
                          }
                        : {
                            name: varName,
                            scope,
                            kind,
                            value: isNull
                              ? null
                              : kind === "boolean"
                                ? value === "true"
                                : value,
                          },
                    );
                  }}
                >
                  <fieldset disabled={busy || working}>
                    <label htmlFor="variable-choice">Edit variable</label>
                    <select
                      id="variable-choice"
                      value={variable}
                      onChange={(e) => selectVariable(e.target.value)}
                    >
                      <option value="">New variable</option>
                      {vars.map((v) => (
                        <option key={v.id} value={v.id}>
                          {label(v.scope, v.name)}
                        </option>
                      ))}
                    </select>
                    <label htmlFor="variable-name">Variable name</label>
                    <input
                      id="variable-name"
                      required
                      maxLength={120}
                      value={varName}
                      onChange={(e) => setVarName(e.target.value)}
                      disabled={!mayEditVariable}
                    />
                    <div className="variable-options">
                      <div>
                        <label htmlFor="variable-scope">Scope</label>
                        <select
                          id="variable-scope"
                          disabled={!!variable}
                          value={scope}
                          onChange={(e) =>
                            setScope(e.target.value as typeof scope)
                          }
                        >
                          <option value="table">Table</option>
                          {canGlobal && (
                            <>
                              <option value="dataset">Dataset</option>
                              <option value="global">Workspace global</option>
                            </>
                          )}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="variable-type">Value type</label>
                        <select
                          id="variable-type"
                          disabled={!!variable}
                          value={kind}
                          onChange={(e) => {
                            setKind(e.target.value as typeof kind);
                            setValue(
                              e.target.value === "boolean" ? "false" : "",
                            );
                          }}
                        >
                          <option value="decimal">Decimal</option>
                          <option value="text">Text</option>
                          <option value="boolean">Boolean</option>
                        </select>
                      </div>
                    </div>
                    <label htmlFor="variable-value">Variable value</label>
                    {kind === "boolean" ? (
                      <select
                        id="variable-value"
                        value={value || "false"}
                        disabled={isNull || !mayEditVariable}
                        onChange={(e) => setValue(e.target.value)}
                      >
                        <option value="false">False</option>
                        <option value="true">True</option>
                      </select>
                    ) : (
                      <input
                        id="variable-value"
                        value={value}
                        disabled={isNull || !mayEditVariable}
                        inputMode={kind === "decimal" ? "decimal" : undefined}
                        maxLength={kind === "text" ? 10000 : 100}
                        onChange={(e) => setValue(e.target.value)}
                      />
                    )}
                    <label className="null-toggle">
                      <input
                        type="checkbox"
                        checked={isNull}
                        disabled={!mayEditVariable}
                        onChange={(e) => setIsNull(e.target.checked)}
                      />{" "}
                      No variable value
                    </label>
                    <button className="primary" disabled={!mayEditVariable}>
                      {variable ? "Save variable" : "Create variable"}
                    </button>
                  </fieldset>
                </form>
              )}
              <DependencyExplorer
                key={field}
                table={table}
                field={field}
                variables={vars}
              />
            </section>
          </div>
        </>
      )}
    </details>
  );
}

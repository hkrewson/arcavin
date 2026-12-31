import { copyValues } from "./RecordEntry";
import { RecordHistory } from "./RecordHistory";
import { Button, Overlay } from "@arcavin/themes/react";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  batchRecords,
  exportRecords,
  type BatchChange,
  type ManagedTable,
  type RecordView,
} from "@arcavin/api-client";
import { message, useCommands } from "../relationships/common";
import {
  downloadCsv,
  parse,
  parseCsv,
  parseTsv,
  writable,
  ruleIssue,
  uniqueKey,
} from "./csv";
import "./batch.css";

export type Mode =
  | "Add multiple records"
  | "Duplicate selected"
  | "Import CSV"
  | "Edit selected"
  | "Delete selected";
type Props = {
  table: ManagedTable;
  token: string;
  selected: RecordView[];
  write: boolean;
  disabled: boolean;
  clear: () => void;
  done: (notice: string) => void;
  unauthorized: () => void;
};
export function BatchTools(props: Props) {
  const { selected, table, disabled, write, token } = props;
  const [mode, setMode] = useState<Mode>();
  const [transfers, showTransfers] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const editable = write && table.fields.some(writable);
  async function download() {
    setWorking(true);
    setError("");
    try {
      const { fields, records } = await exportRecords(
        table.workspace_id,
        table.id,
        token,
        selected.map((r) => r.id),
      );
      downloadCsv(table.name, fields, records);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) props.unauthorized();
      else
        setError(
          e instanceof ApiError && e.status === 400
            ? "Export exceeds 1,000 records or 8 MiB. Use a smaller saved view."
            : e instanceof Error
              ? e.message
              : "Export failed.",
        );
    } finally {
      setWorking(false);
    }
  }
  return (
    <>
      <div
        className={selected.length ? "batch-tools record-bulk" : "batch-tools"}
      >
        <RecordHistory {...props} disabled={disabled || working} />
        {selected.length > 0 && (
          <>
            <strong>{selected.length} selected</strong>
            <button className="quiet" disabled={disabled} onClick={props.clear}>
              Clear selection
            </button>
            {editable && (
              <button
                className="quiet"
                disabled={disabled}
                onClick={() => setMode("Edit selected")}
              >
                Edit selected
              </button>
            )}
            {write && !table.mirror && !table.restricted && editable && (
              <button
                className="quiet"
                disabled={disabled}
                onClick={() => setMode("Duplicate selected")}
              >
                Duplicate selected
              </button>
            )}
            {write && !table.mirror && !table.restricted && (
              <button
                className="quiet"
                disabled={disabled}
                onClick={() => setMode("Delete selected")}
              >
                Delete selected
              </button>
            )}
          </>
        )}
        {selected.length ? (
          <button
            className="quiet"
            disabled={disabled || working || !table.fields.length}
            onClick={download}
          >
            {working ? "Exporting…" : "Export selected CSV"}
          </button>
        ) : (
          <Button
            kind="quiet"
            aria-haspopup="dialog"
            disabled={disabled || working || !table.fields.length}
            onClick={() => showTransfers(true)}
          >
            {working ? "Exporting…" : "CSV"}
          </Button>
        )}
        {transfers && (
          <Overlay title="CSV transfers" close={() => showTransfers(false)}>
            <p>{table.name}</p>
            <div className="csv-actions">
              {editable && !table.mirror && (
                <Button
                  disabled={disabled}
                  onClick={() => {
                    showTransfers(false);
                    setMode("Import CSV");
                  }}
                >
                  Import CSV
                </Button>
              )}
              <Button
                disabled={disabled || working || !table.fields.length}
                onClick={() => {
                  showTransfers(false);
                  void download();
                }}
              >
                Export CSV
              </Button>
            </div>
          </Overlay>
        )}
      </div>
      {error && (
        <p role="alert" className="data-error">
          {error}
        </p>
      )}
      {mode && (
        <BatchDialog {...props} mode={mode} close={() => setMode(undefined)} />
      )}
    </>
  );
}

export function BatchDialog({
  table,
  token,
  selected,
  mode,
  close,
  clear,
  done,
  unauthorized,
}: Props & { mode: Mode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const command = useCommands();
  const [targets] = useState(() =>
    selected.map((r) => ({ id: r.id, expected_revision: r.revision })),
  );
  const [file, setFile] = useState<ReturnType<typeof parseCsv>>();
  const [mapping, setMapping] = useState<string[]>([]);
  const [field, setField] = useState("");
  const [value, setValue] = useState("");
  const [empty, setEmpty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fields = table.fields.filter(writable);
  const current = fields.find((f) => f.id === field);
  const pasting = mode === "Add multiple records",
    duplicating = mode === "Duplicate selected",
    importing = pasting || mode === "Import CSV",
    deleting = mode === "Delete selected";
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  async function read(input?: File) {
    setFile(undefined);
    setError("");
    if (!input) return;
    setBusy(true);
    try {
      if (input.size > 256 * 1024) throw Error("Use a CSV of 256 KiB or less.");
      const csv = parseCsv(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await input.arrayBuffer(),
        ),
      );
      setMapping(
        csv.headers.map(
          (h) =>
            fields.find((f) => f.name.toLowerCase() === h.toLowerCase())?.id ??
            "",
        ),
      );
      setFile(csv);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the CSV.");
    } finally {
      setBusy(false);
    }
  }
  function prepare(): BatchChange {
    if (duplicating)
      return {
        operation: "create",
        rows: selected.map((row) => copyValues(fields, row)),
      };
    if (deleting) return { operation: "delete", targets };
    if (!importing) {
      if (!current) throw Error("Choose a field.");
      if (!empty && !value) throw Error("Enter a value or choose Clear field.");
      const problem = ruleIssue(current, empty ? null : value);
      if (problem) throw Error(problem);
      if (!empty && current.validation?.unique && targets.length > 1)
        throw Error("Each record needs a unique value.");
      return {
        operation: "update",
        targets,
        values: { [field]: empty ? null : parse(current!, value) },
      };
    }
    if (!file || !mapping.some(Boolean)) throw Error("Map at least one field.");
    const used = mapping.filter(Boolean);
    if (new Set(used).size !== used.length)
      throw Error("Map each destination field only once.");
    for (const f of fields)
      if (
        f.validation?.required &&
        f.default_value == null &&
        !used.includes(f.id)
      )
        throw Error("Map the required field " + f.name + ".");
    const seen = new Set<string>();
    const rows = file.rows.map((row, i) => {
      const values: Record<string, unknown> = {};
      mapping.forEach((id, j) => {
        if (!id) return;
        const f = fields.find((x) => x.id === id)!;
        const raw = row[j];
        try {
          values[id] =
            raw == null || (raw === "" && f.kind !== "text")
              ? null
              : parse(f, raw);
          const problem = ruleIssue(f, values[id]);
          if (problem) throw Error(problem);
          const unique = uniqueKey(f, values[id]);
          if (unique !== undefined) {
            const key = f.id + ":" + unique;
            if (seen.has(key)) throw Error("This value must be unique.");
            seen.add(key);
          }
        } catch (e) {
          throw Error(
            "CSV row " +
              (i + 2) +
              " · " +
              f.name +
              " — " +
              (e instanceof SyntaxError
                ? "Use a JSON list of options."
                : (e as Error).message),
          );
        }
      });
      return values;
    });
    return { operation: "create", rows };
  }
  let change: BatchChange | undefined,
    issue = "";
  try {
    change = prepare();
    if (new Blob([JSON.stringify(change)]).size > 256 * 1024 - 160) {
      issue =
        "The mapped request exceeds 256 KiB. Import fewer records or fields.";
      change = undefined;
    }
  } catch (e) {
    issue = (e as Error).message;
  }
  async function submit() {
    if (!change || busy) return;
    const body = { expected_version: table.version, change };
    setBusy(true);
    setError("");
    try {
      const result = await command(body, (request_id) =>
        batchRecords(table.workspace_id, table.id, token, {
          ...body,
          request_id,
        }),
      );
      clear();
      close();
      done(
        result.ids.length +
          (result.ids.length === 1 ? " record " : " records ") +
          (duplicating
            ? "duplicated"
            : pasting
              ? "added"
              : importing
                ? "imported"
                : deleting
                  ? "deleted"
                  : "updated") +
          ".",
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) unauthorized();
      else
        setError(
          e instanceof ApiError && [400, 403, 404, 409].includes(e.status)
            ? "No changes saved. " + message(e)
            : message(e),
        );
    } finally {
      setBusy(false);
    }
  }
  const count = importing ? (file?.rows.length ?? 0) : targets.length;
  return (
    <dialog
      className="batch-dialog"
      ref={ref}
      aria-labelledby="batch-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onChange={(event) => {
          if (!(event.target instanceof HTMLTextAreaElement)) setError("");
        }}
      >
        <h2 id="batch-title">{mode}</h2>
        <p>
          {table.name} · {count} {count === 1 ? "record" : "records"}
        </p>
        <fieldset disabled={busy}>
          {importing ? (
            <>
              {pasting ? (
                <label>
                  Paste tab-separated rows without headers
                  <textarea
                    rows={5}
                    onChange={(e) => {
                      try {
                        const rows = parseTsv(e.target.value);
                        if (!rows.length)
                          throw Error("Paste at least one row.");
                        const headers = rows[0]!.map(
                          (_, i) => "Column " + (i + 1),
                        );
                        setFile({ rows, headers });
                        setMapping(headers.map((_, i) => fields[i]?.id ?? ""));
                        setError("");
                      } catch (err) {
                        setFile(undefined);
                        setError((err as Error).message);
                      }
                    }}
                  />
                </label>
              ) : (
                <>
                  <label>
                    CSV file
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={(e) => void read(e.target.files?.[0])}
                    />
                  </label>
                  <p>
                    Append up to 200 records. Use UTF-8, comma separators and a
                    header row. Blank cells become null. Quoted empty text stays
                    empty.
                  </p>
                </>
              )}
              {file && (
                <>
                  <h3>Match columns</h3>
                  <div className="batch-mapping">
                    {file.headers.map((h, i) => (
                      <label key={i}>
                        {h}
                        <select
                          aria-label={"Map " + h}
                          value={mapping[i]}
                          onChange={(e) =>
                            setMapping(
                              mapping.map((v, j) =>
                                i === j ? e.target.value : v,
                              ),
                            )
                          }
                        >
                          <option value="">Skip column</option>
                          {fields.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name} · {f.kind}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  <h3>Preview · first {Math.min(5, count)} records</h3>
                  <div
                    className="batch-preview"
                    role="region"
                    tabIndex={0}
                    aria-label="CSV preview"
                  >
                    <table>
                      <thead>
                        <tr>
                          {file.headers.map((h, i) => (
                            <th key={i}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {file.rows.slice(0, 5).map((row, i) => (
                          <tr key={i}>
                            {row.map((v, j) => (
                              <td key={j}>{v ?? "—"}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          ) : duplicating ? (
            <p>
              Create copies of the selected records using their writable values.
              Attachments and relationships are excluded.
            </p>
          ) : deleting ? (
            <p>
              Delete these records permanently? Linked records or changes since
              selection will block the entire deletion.
            </p>
          ) : (
            <>
              <label>
                Field to update
                <select
                  value={field}
                  onChange={(e) => {
                    setField(e.target.value);
                    setValue("");
                  }}
                >
                  <option value="">Choose a field</option>
                  {fields.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} · {f.kind}
                    </option>
                  ))}
                </select>
              </label>
              {current && (
                <>
                  <label className="batch-clear">
                    <input
                      type="checkbox"
                      checked={empty}
                      onChange={(e) => setEmpty(e.target.checked)}
                    />
                    Clear field
                  </label>
                  {!empty && (
                    <label>
                      New value
                      {[
                        "checkbox",
                        "single_select",
                        "collaborator",
                        "rating",
                      ].includes(current.kind) ? (
                        <select
                          value={value}
                          onChange={(e) => setValue(e.target.value)}
                        >
                          <option value="">Choose a value</option>
                          {(current.kind === "checkbox"
                            ? ["true", "false"]
                            : current.kind === "rating"
                              ? ["1", "2", "3", "4", "5"]
                              : current.kind === "collaborator"
                                ? Object.keys(current.collaborators ?? {})
                                : current.options
                          ).map((v) => (
                            <option key={v} value={v}>
                              {current.collaborators?.[v] ?? v}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={current.kind === "date" ? "date" : "text"}
                          value={value}
                          placeholder={
                            current.kind === "multi_select"
                              ? '["Option"]'
                              : undefined
                          }
                          onChange={(e) => setValue(e.target.value)}
                        />
                      )}
                    </label>
                  )}
                </>
              )}
            </>
          )}
          {(error || (issue && (file || current || duplicating))) && (
            <p className="data-error" role="alert">
              {error || issue}
            </p>
          )}
          <footer>
            <button type="button" className="quiet" onClick={close}>
              Cancel
            </button>
            <button
              className={deleting ? "danger" : "primary"}
              disabled={!change || !count}
            >
              {deleting
                ? "Confirm deletion"
                : duplicating
                  ? "Create copies"
                  : pasting
                    ? "Add records"
                    : importing
                      ? "Import records"
                      : "Apply to selected"}
            </button>
          </footer>
        </fieldset>
      </form>
    </dialog>
  );
}

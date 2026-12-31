import { seedValue, filterIssue } from "./contextDefaults";
import { ruleIssue } from "./csv";
import { useState, useId } from "react";
import type { FieldView, RecordView, Layout } from "@arcavin/api-client";
import {
  type CellValue,
  Choices,
  formatted,
  fileValue,
  Download,
  FileInput,
} from "./FieldValues";
export type CellValues = Record<string, CellValue>;
export function RecordEditor({
  defaults,
  prefill,
  deleting = false,
  onCancel,
  onAnother,
  layout,
  groupSeed,
  contextLabel,
  fields,
  record,
  busy,
  canWrite,
  canDelete = true,
  onSave,
  onDelete,
  onClose,
  onReload,
  saveDisabled = false,
  directEntry = false,
  children,
}: {
  prefill?: CellValues;
  deleting?: boolean;
  onCancel?: () => void;
  onAnother?: (values: CellValues) => void;
  defaults?: CellValues;
  layout?: Layout;
  groupSeed?: string;
  contextLabel?: string;
  fields: FieldView[];
  record: RecordView | null;
  busy: boolean;
  canWrite: boolean;
  canDelete?: boolean;
  onSave: (values: CellValues) => void;
  onDelete: () => void;
  onClose?: () => void;
  onReload?: () => void;
  saveDisabled?: boolean;
  directEntry?: boolean;
  children?: React.ReactNode;
}) {
  const uid = useId();
  const [values, setValues] = useState<CellValues>(() =>
    Object.fromEntries(
      fields
        .filter((f) => f.kind !== "formula" && !f.source_column && !f.read_only)
        .map((f) => [
          f.id,
          (record
            ? (record.values[f.id] ?? null)
            : seedValue(
                f,
                prefill && Object.hasOwn(prefill, f.id) ? prefill : defaults,
              )) as CellValue,
        ]),
    ),
  );
  const [pending, setPending] = useState(0);
  const [initial, setInitial] = useState(values);
  const [revision, setRevision] = useState(record?.revision);
  // Only interface forms advance the baseline after an explicit conflict review.
  if (directEntry && record && revision !== record.revision) {
    const latest = Object.fromEntries(
      Object.keys(initial).map((id) => [
        id,
        (record.values[id] ?? null) as CellValue,
      ]),
    );
    setRevision(record.revision);
    setValues(
      Object.fromEntries(
        Object.keys(initial).map((id) => [
          id,
          values[id] === initial[id] ? latest[id]! : values[id]!,
        ]),
      ),
    );
    setInitial(latest);
  }
  const dirty =
    (!!prefill && Object.keys(prefill).length > 0) ||
    pending > 0 ||
    Object.entries(values).some(([key, value]) => value !== initial[key]);
  const [confirmDelete, setConfirmDelete] = useState(deleting);

  const changes = Object.entries(values).filter(
    ([id, v]) => !record || v !== (record.values[id] ?? null),
  );
  const issues = canWrite
    ? fields.flatMap((f) => {
        if (!Object.hasOwn(values, f.id)) return [];
        const issue =
          ruleIssue(f, values[f.id]) ??
          (!record ? filterIssue(f, values[f.id], layout) : undefined);
        return issue ? [f.name + " · " + issue] : [];
      })
    : [];
  const origins = record
    ? []
    : fields.flatMap((f) => {
        if (!Object.hasOwn(initial, f.id)) return [];
        const scoped = !!defaults && Object.hasOwn(defaults, f.id);
        if (!scoped && f.default_value == null) return [];
        const origin = scoped
          ? groupSeed === f.id
            ? (contextLabel ?? "Selected group")
            : "View filter"
          : "Field default";
        const replaced =
          scoped &&
          f.default_value != null &&
          JSON.stringify(f.default_value) !== JSON.stringify(initial[f.id]);
        const changed =
          JSON.stringify(values[f.id]) !== JSON.stringify(initial[f.id]);
        return [
          <div key={f.id}>
            <strong>{f.name}</strong> · {origin}
            {replaced ? " overrides field default" : ""}
            {changed ? " · edited" : ""}
            {changed && (
              <button
                type="button"
                className="quiet"
                disabled={busy}
                onClick={() => change(f.id, initial[f.id]!)}
              >
                Restore {f.name}
              </button>
            )}
          </div>,
        ];
      });
  function change(id: string, value: CellValue) {
    setValues((v) => ({ ...v, [id]: value }));
  }
  return (
    <aside
      tabIndex={-1}
      data-dirty={dirty}
      className="record-editor"
      aria-labelledby={uid + "-record-title"}
    >
      <div className="panel-heading">
        <h3 id={uid + "-record-title"}>
          {record ? "Record details" : "New record"}
        </h3>
        {dirty && <small className="draft-label">Unsaved</small>}
        {onClose && (
          <button
            type="button"
            className="quiet"
            onClick={onClose}
            disabled={busy}
          >
            Close
          </button>
        )}
      </div>
      {record && (
        <p className="record-meta">
          Revision {record.revision}{" "}
          <span title={record.id}>{record.id.slice(0, 8)}</span>
        </p>
      )}
      {record?.source && (
        <p className="permission-note">
          {record.source.present
            ? "Present in source"
            : "Absent from latest snapshot · retained locally"}
          . Last seen {new Date(record.source.last_seen_at).toLocaleString()}.
        </p>
      )}
      {!canWrite && (
        <p className="permission-note">
          You have read-only access to this table.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || saveDisabled || busy || issues.length) return;
          if (!record || changes.length) {
            const another =
              (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
                "name",
              ) === "another";
            (another && onAnother ? onAnother : onSave)(
              Object.fromEntries(changes),
            );
          }
        }}
      >
        {origins.length > 0 && (
          <section className="default-origins" aria-label="Starting values">
            <strong>Starting values</strong>
            {origins}
          </section>
        )}
        {issues.length > 0 && (
          <div role="status" className="data-error">
            {issues.map((issue) => (
              <p key={issue}>{issue}</p>
            ))}
          </div>
        )}
        <fieldset disabled={busy}>
          {fields.map((field) => {
            const existing = record?.values[field.id];
            const rules = field.validation;
            const hint =
              rules &&
              [
                rules.required && "Required",
                rules.unique && "Unique",
                rules.minimum != null && "Min " + rules.minimum,
                rules.maximum != null && "Max " + rules.maximum,
              ]
                .filter(Boolean)
                .join(" · ");
            const enabled =
              (!!onCancel && field.kind === "text") ||
              directEntry ||
              !!rules?.required;
            const control = uid + "-cell-" + field.id;
            if (field.kind === "attachment")
              return (
                <div
                  data-record-field={field.id}
                  tabIndex={-1}
                  key={field.id}
                  className="record-field"
                >
                  {canWrite && !field.read_only ? (
                    <>
                      <label htmlFor={control}>
                        {field.name}
                        {field.description && (
                          <span
                            title={field.description}
                            aria-label={field.description}
                          >
                            {" "}
                            ⓘ
                          </span>
                        )}
                        {hint && " · " + hint}
                      </label>
                      <FileInput
                        id={control}
                        value={values[field.id]}
                        change={(v) => change(field.id, v)}
                        pending={(n) => setPending((p) => p + n)}
                      />
                    </>
                  ) : (
                    <>
                      <span>
                        {field.name}
                        {field.description && (
                          <span
                            title={field.description}
                            aria-label={field.description}
                          >
                            {" "}
                            ⓘ
                          </span>
                        )}
                      </span>
                      {fileValue(existing) ? (
                        <Download file={existing} />
                      ) : (
                        <output>No value</output>
                      )}
                    </>
                  )}
                </div>
              );
            if (field.kind === "multi_select" && !field.read_only && canWrite) {
              const selected = values[field.id];
              const list = Array.isArray(selected) ? selected : [];
              return (
                <fieldset
                  className="record-field multi-options"
                  data-record-field={field.id}
                  tabIndex={-1}
                  key={field.id}
                >
                  <legend>
                    {field.name}
                    {field.description && (
                      <span
                        title={field.description}
                        aria-label={field.description}
                      >
                        {" "}
                        ⓘ
                      </span>
                    )}
                    {hint && " · " + hint}
                  </legend>
                  {field.options.map((o) => (
                    <label key={o}>
                      <input
                        type="checkbox"
                        checked={list.includes(o)}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...list, o]
                            : list.filter((x) => x !== o);
                          change(field.id, next.length ? next : null);
                        }}
                      />
                      {o}
                    </label>
                  ))}
                </fieldset>
              );
            }
            if (
              field.kind === "formula" ||
              field.source_column ||
              field.read_only ||
              !canWrite
            )
              return (
                <div
                  className="record-field computed-field"
                  data-record-field={field.id}
                  tabIndex={-1}
                  key={field.id}
                >
                  <span className="computed-label">
                    {field.name}
                    {field.description && (
                      <span
                        title={field.description}
                        aria-label={field.description}
                      >
                        {" "}
                        ⓘ
                      </span>
                    )}
                    <span className="field-kind">
                      {field.source_column
                        ? "Source · read only"
                        : field.kind === "formula"
                          ? "Formula · read only"
                          : "Read only"}
                    </span>
                  </span>
                  <output>
                    {record?.formula_errors?.[field.id]
                      ? `Error: ${record.formula_errors?.[field.id]?.replaceAll("_", " ")}`
                      : record?.values[field.id] === null
                        ? "No value"
                        : formatted(field, existing ?? "Calculated when saved")}
                  </output>
                </div>
              );
            const value = values[field.id];
            return (
              <div
                className="record-field"
                data-record-field={field.id}
                tabIndex={-1}
                key={field.id}
              >
                <label htmlFor={`${uid}-cell-${field.id}`}>
                  {field.name}
                  {field.description && (
                    <span
                      title={field.description}
                      aria-label={field.description}
                    >
                      {" "}
                      ⓘ
                    </span>
                  )}
                  <span className="field-kind">
                    {field.kind === "currency"
                      ? field.options[0]
                      : field.kind === "percent"
                        ? "Percentage · 15 means 15%"
                        : field.kind.replace("_", " ")}
                    {hint && " · " + hint}
                  </span>
                </label>
                {field.kind === "checkbox" ? (
                  <select
                    id={`${uid}-cell-${field.id}`}
                    disabled={!enabled && value === null}
                    value={String(value ?? (enabled ? "" : false))}
                    onChange={(e) =>
                      change(field.id, e.target.value === "true")
                    }
                  >
                    {enabled && (
                      <option disabled value="">
                        Choose an option
                      </option>
                    )}
                    <option value="false">Unchecked</option>
                    <option value="true">Checked</option>
                  </select>
                ) : ["single_select", "collaborator", "rating"].includes(
                    field.kind,
                  ) ? (
                  <select
                    id={`${uid}-cell-${field.id}`}
                    disabled={!enabled && value === null}
                    required={!directEntry || value !== null}
                    value={String(value ?? "")}
                    onChange={(e) => change(field.id, e.target.value)}
                  >
                    <option value="" disabled>
                      Choose an option
                    </option>
                    {field.kind === "collaborator" &&
                      value &&
                      !field.collaborators?.[String(value)] && (
                        <option value={String(value)} disabled>
                          Former member
                        </option>
                      )}
                    <Choices field={field} />
                  </select>
                ) : (
                  <input
                    id={`${uid}-cell-${field.id}`}
                    disabled={!enabled && value === null}
                    value={String(value ?? "")}
                    type={field.kind === "date" ? "date" : "text"}
                    required={
                      field.kind !== "text" && (!directEntry || value !== null)
                    }
                    inputMode={
                      ["decimal", "currency", "percent"].includes(field.kind)
                        ? "decimal"
                        : undefined
                    }
                    maxLength={field.kind === "text" ? 10000 : 100}
                    onChange={(e) => change(field.id, e.target.value)}
                  />
                )}
                {!rules?.required && (
                  <label className="null-toggle">
                    <input
                      type="checkbox"
                      checked={value === null}
                      onChange={(e) =>
                        change(
                          field.id,
                          e.target.checked
                            ? null
                            : field.kind === "checkbox"
                              ? false
                              : field.kind === "rating"
                                ? "1"
                                : field.kind === "single_select"
                                  ? (field.options[0] ?? "")
                                  : "",
                        )
                      }
                    />{" "}
                    No value
                  </label>
                )}
              </div>
            );
          })}
          {fields.length === 0 && (
            <p>This record will contain only its generated ID.</p>
          )}
          {canWrite &&
            (!record ||
              fields.some(
                (f) => f.kind !== "formula" && !f.source_column && !f.read_only,
              )) && (
              <button
                className="primary"
                type="submit"
                disabled={
                  saveDisabled ||
                  issues.length > 0 ||
                  pending > 0 ||
                  (!!record && !changes.length)
                }
              >
                {busy ? "Saving…" : record ? "Save record" : "Create record"}
              </button>
            )}
          {onAnother && (
            <button
              type="submit"
              className="quiet"
              name="another"
              disabled={busy || saveDisabled || !!issues.length || pending > 0}
            >
              Save and add another
            </button>
          )}
          {onCancel && (
            <button className="quiet" type="button" onClick={onCancel}>
              Cancel
            </button>
          )}
        </fieldset>
      </form>
      {record && (
        <div className="record-actions">
          {onReload && (
            <button className="quiet" disabled={busy} onClick={onReload}>
              Reload latest record
            </button>
          )}
          {canWrite &&
            canDelete &&
            !record.source &&
            (confirmDelete ? (
              <div className="delete-confirm">
                <p>Delete this record? This cannot be undone.</p>
                <button className="danger" disabled={busy} onClick={onDelete}>
                  Confirm delete
                </button>
                <button
                  className="quiet"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                >
                  Keep record
                </button>
              </div>
            ) : (
              <button
                className="danger"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                Delete record
              </button>
            ))}
        </div>
      )}
      {children}
    </aside>
  );
}

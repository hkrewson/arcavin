import { ConnectForm } from "../relationships/ConnectForm";
import { TypePicker, Settings, swatches } from "./FieldSetup";
import { parse, ruleIssue } from "./csv";
import {
  ApiError,
  managedCommand,
  type FieldRules,
  type FieldView,
} from "@arcavin/api-client";
import type { FieldShortcut } from "../ViewMenu";
import { FieldDefault } from "./FieldDefault";
import { FieldValidation } from "./FieldValidation";
import { Icon } from "@arcavin/themes/react";
import {
  isRelated,
  RelatedFieldEditor,
  relatedDescription,
} from "./RelatedFieldEditor";
import type { RelatedSpec } from "@arcavin/api-client";
import { useState, useLayoutEffect, useRef } from "react";
import type { FieldKind, ManagedTable } from "@arcavin/api-client";

export type SchemaCommand = (
  path: string,
  method: string,
  input: Record<string, unknown>,
) => Promise<boolean>;
export type FieldAction = {
  path?: string;
  back?: "fields" | "manage";
  mode:
    | "fields"
    | "manage"
    | "duplicate"
    | "description"
    | "delete"
    | "menu"
    | "edit"
    | "add"
    | "validation"
    | "default";
  index: number;
  anchor: DOMRect;
};
import { fieldTypes } from "./FieldKinds";
export { fieldTypes } from "./FieldKinds";
export function SchemaPanel({
  table,
  busy,
  command,
}: {
  table: ManagedTable;
  busy: boolean;
  command: SchemaCommand;
}) {
  const [name, setName] = useState(table.name);
  return (
    <details className="schema-panel">
      <summary>Rename table</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void command("", "PATCH", { name, expected_version: table.version });
        }}
      >
        <label>
          Table name
          <input
            value={name}
            required
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button disabled={busy} className="quiet">
          Save table name
        </button>
      </form>
    </details>
  );
}

export function FieldDialog({
  owner,
  pinned,
  pin,
  hide,
  shortcut,
  unauthorized,
  token,
  action,
  table,
  busy,
  canSchema,
  change,
  close,
  command,
  formula,
  fitWidth,
  resetWidth,
  error,
}: {
  owner: boolean;
  pinned: boolean;
  pin?: () => void;
  hide?: () => void;
  shortcut: FieldShortcut;
  unauthorized: () => void;
  token: string;
  action: FieldAction;
  table: ManagedTable;
  busy: boolean;
  canSchema: boolean;
  change: (action: FieldAction) => void;
  close: () => void;
  command: SchemaCommand;
  formula: (id: string, position?: number, name?: string) => void;
  fitWidth: () => void;
  resetWidth: () => void;
  error: string;
}) {
  const { mode, index, anchor } = action;
  const original = mode === "add" ? undefined : table.fields[index];
  const duplicate = mode === "duplicate";
  const field = duplicate ? undefined : original;
  const [position, placeField] = useState(index);
  const [copy, setCopy] = useState(false);
  const [description, describe] = useState(original?.description ?? "");
  const [showDesc, expand] = useState(!!description);
  const initialDefault =
    original?.default_value == null
      ? ""
      : Array.isArray(original.default_value)
        ? JSON.stringify(original.default_value)
        : String(original.default_value);
  const [def, setDef] = useState(initialDefault);
  const [rules, setRules] = useState<FieldRules>(
    original?.validation ?? { required: false, unique: false },
  );
  const [issue, fail] = useState("");
  const [colors, color] = useState<string[]>(original?.option_colors ?? []);
  const [paste, bulk] = useState(false);
  const [name, setName] = useState(
    duplicate ? original!.name + " copy" : (original?.name ?? ""),
  );
  const [connecting, connect] = useState(false);
  const [kind, setKind] = useState<FieldKind>(
    original?.kind ?? (action.path ? "linked_record" : "text"),
  );
  const [code, setCode] = useState(
    original?.kind === "currency" ? original.options[0] : "USD",
  );
  const [options, setOptions] = useState(
    original?.kind === "currency" ? "" : (original?.options.join("\n") ?? ""),
  );
  const [related, setRelated] = useState<RelatedSpec | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const menu = mode === "menu";
  const dependent =
    field &&
    table.fields.some((f) => f.formula?.field_dependencies.includes(field.id));
  const locked =
    copy ||
    field?.default_value != null ||
    !!field?.validation ||
    !!field?.source_column ||
    !!field?.related ||
    dependent ||
    field?.kind === "formula";
  const label =
    mode === "description"
      ? "Edit description"
      : mode === "delete"
        ? "Delete field"
        : duplicate
          ? "Duplicate field"
          : mode === "default"
            ? "Field default"
            : mode === "validation"
              ? "Field validation"
              : field
                ? mode === "edit"
                  ? "Edit field"
                  : field.name
                : "Add a field";
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLElement>(
      menu
        ? canSchema
          ? "fieldset > button:not(:disabled)"
          : "button[data-fit]"
        : "form input, form textarea, form select",
    )?.focus();
    function place() {
      if (!menu) return;
      el.style.left =
        Math.max(
          8,
          Math.min(anchor.left, window.innerWidth - el.offsetWidth - 8),
        ) + "px";
      el.style.top =
        Math.max(
          8,
          Math.min(anchor.bottom + 4, window.innerHeight - el.offsetHeight - 8),
        ) + "px";
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      el.close();
    };
  }, [anchor, menu]);
  async function save(body: Record<string, unknown>) {
    setSubmitted(true);
    fail("");
    if (
      await command(
        field ? "/fields/" + field.id : "/fields",
        field ? "PATCH" : "POST",
        { name, expected_version: table.version, ...body },
      )
    )
      close();
  }
  function openFormula() {
    close();
    formula(field?.id ?? "", field ? undefined : index, name);
  }
  const choices = options
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const select = kind === "single_select" || kind === "multi_select";
  const writable =
    !field?.source_column &&
    !field?.read_only &&
    !isRelated(kind) &&
    kind !== "formula";
  const sample: FieldView = {
    ...original,
    id: original?.id ?? "",
    name,
    kind,
    version: original?.version ?? 1,
    options: choices,
    validation: rules,
  };
  const [checked, confirm] = useState("");
  const [checking, check] = useState(false);
  const converting =
    field &&
    (kind !== field.kind ||
      JSON.stringify(
        kind === "currency" ? [code] : select ? choices : field.options,
      ) !== JSON.stringify(field.options));
  const signature = JSON.stringify([
    kind,
    name,
    options,
    code,
    def,
    rules,
    description,
    position,
  ]);
  const preview = !!converting && signature !== checked;
  const changed =
    field &&
    (converting ||
      position !== index ||
      description !== (field.description ?? "") ||
      name !== field.name ||
      initialDefault !== def ||
      JSON.stringify(rules) !==
        JSON.stringify(
          field.validation ?? { required: false, unique: false },
        ) ||
      JSON.stringify(colors) !== JSON.stringify(field.option_colors ?? []));
  async function submit() {
    if (connecting && isRelated(kind)) return;
    const body: Record<string, unknown> = {
      description,
      kind,
      ...(field && position !== index ? { position } : {}),
      options: kind === "currency" ? [code] : select ? choices : [],
      option_colors: select
        ? choices.map((_, i) => colors[i] ?? swatches[i % swatches.length])
        : [],
      ...(!field && isRelated(kind) ? { related } : {}),
      ...(!field ? { position: index + Number(duplicate) } : {}),
      ...(duplicate && copy ? { copy_values_from: original!.id } : {}),
    };
    if (writable) {
      try {
        const value = def
          ? parse(sample, def)
          : original?.default_value === "" && kind === "text"
            ? ""
            : null;
        if (value != null) {
          if (rules.unique)
            throw Error("A unique field cannot have a default.");
          const error = ruleIssue(sample, value);
          if (error) throw Error(error);
        }
        if (
          (field?.default_value ?? null) !== value ||
          field?.validation ||
          rules.unique ||
          rules.required ||
          rules.minimum ||
          rules.maximum
        )
          body.settings = { rules, default_value: value };
      } catch (e) {
        fail((e as Error).message);
        return;
      }
    }
    if (preview && field) {
      check(true);
      fail("");
      try {
        await managedCommand(
          table.workspace_id,
          table.id,
          "/fields/" + field.id,
          "PATCH",
          {
            ...body,
            request_id: crypto.randomUUID(),
            name,
            expected_version: table.version,
            preview: true,
          },
          token,
        );
        confirm(signature);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) unauthorized();
        else
          fail(
            "Could not apply this conversion. Check the existing values, field settings and dependencies. No changes were saved.",
          );
      } finally {
        check(false);
      }
      return;
    }
    void save(body);
  }
  const descriptionBox = (
    <label>
      Description
      <textarea
        maxLength={280}
        rows={3}
        value={description}
        onChange={(e) => describe(e.target.value)}
      />
    </label>
  );
  return (
    <dialog
      className={"field-dialog" + (menu ? " field-menu" : " fd-editor")}
      ref={dialog}
      aria-label={label}
      onKeyDown={(e) => {
        if (
          !menu ||
          busy ||
          !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)
        )
          return;
        e.preventDefault();
        const items = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>(
            "fieldset > button:not(:disabled)",
          ),
        );
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const last = items.length - 1;
        const next =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? last
              : e.key === "ArrowDown"
                ? (i + 1) % items.length
                : i <= 0
                  ? last
                  : i - 1;
        items[next]?.focus();
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <fieldset disabled={busy || checking}>
        <div className="field-heading">
          <strong>{label}</strong>
          <button
            className="dismiss"
            type="button"
            aria-label="Close field options"
            onClick={close}
          >
            ×
          </button>
        </div>
        {mode === "description" && field ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save({ description });
            }}
          >
            <p>{field.name}</p>
            {descriptionBox}
            <div className="field-actions">
              <button type="button" className="quiet" onClick={close}>
                Cancel
              </button>
              <button className="primary">Save description</button>
            </div>
          </form>
        ) : mode === "delete" && field ? (
          <>
            <p>
              Delete <strong>{field.name}</strong> and all its values from this
              table? This cannot be undone.
            </p>
            <p>
              {dependent
                ? "A formula depends on this field. Update the formula first."
                : "References in saved views, relationships, permissions, reports and other configurations can prevent deletion."}
            </p>
            <div className="field-actions">
              <button className="quiet" onClick={close}>
                Cancel
              </button>
              <button
                className="quiet fd-danger"
                disabled={!!dependent}
                onClick={async () => {
                  setSubmitted(true);
                  if (
                    await command("/fields/" + field.id + "/delete", "POST", {
                      expected_version: table.version,
                    })
                  )
                    close();
                }}
              >
                Delete field
              </button>
            </div>
          </>
        ) : mode === "default" && field ? (
          <FieldDefault
            table={table}
            field={field}
            command={command}
            close={close}
            error={error}
          />
        ) : mode === "validation" && field ? (
          <FieldValidation
            table={table}
            field={field}
            token={token}
            command={command}
            close={close}
            error={error}
            unauthorized={unauthorized}
          />
        ) : menu && field ? (
          <>
            <p>
              {fieldTypes[field.kind]}
              {field.source_column
                ? " · Source field"
                : field.read_only
                  ? " · Read only"
                  : ""}
            </p>
            {field.related && <p>{relatedDescription(field)}</p>}
            {canSchema && (
              <>
                <button
                  onClick={() =>
                    field.kind === "formula"
                      ? openFormula()
                      : change({ ...action, mode: "edit" })
                  }
                >
                  <Icon name="edit" />
                  {field.kind === "formula"
                    ? "Edit formula"
                    : field.source_column
                      ? "Rename field"
                      : "Edit field"}
                </button>
                <button
                  onClick={() => change({ ...action, mode: "description" })}
                >
                  ⓘ {field.description ? "Edit description" : "Add description"}
                </button>
                {!field.related && field.kind !== "formula" && (
                  <button
                    onClick={() => change({ ...action, mode: "duplicate" })}
                  >
                    <Icon name="layers" /> Duplicate field
                  </button>
                )}
                <hr />
                <button onClick={() => change({ ...action, mode: "add" })}>
                  <Icon name="plus" /> Insert left
                </button>
                <button
                  onClick={() =>
                    change({ ...action, mode: "add", index: index + 1 })
                  }
                >
                  <Icon name="plus" /> Insert right
                </button>
                <hr />
              </>
            )}
            {!field.related && field.kind !== "formula" && (
              <>
                {!["attachment", "multi_select"].includes(field.kind) && (
                  <>
                    <button onClick={() => shortcut(field, "Ascending")}>
                      <Icon name="sort" />
                      Sort ascending
                    </button>
                    <button onClick={() => shortcut(field, "Descending")}>
                      <Icon name="sort" />
                      Sort descending
                    </button>
                  </>
                )}
                <button onClick={() => shortcut(field, "Filter")}>
                  <Icon name="filter" />
                  Filter by this field
                </button>
                {!["attachment", "multi_select"].includes(field.kind) && (
                  <button onClick={() => shortcut(field, "Group")}>
                    <Icon name="group" />
                    Group by this field
                  </button>
                )}
                <hr />
              </>
            )}
            <button disabled={!pin} onClick={pin}>
              <Icon name="fields" />
              {pinned ? "Unpin field" : "Pin field"}
            </button>
            <button disabled={!hide} onClick={hide}>
              Hide field
            </button>
            <button
              data-fit
              onClick={() => {
                fitWidth();
                close();
              }}
            >
              <Icon name="fields" />
              Fit to visible values
            </button>
            <button
              onClick={() => {
                resetWidth();
                close();
              }}
            >
              <Icon name="reset" /> Reset column width
            </button>
            {owner && canSchema && writable && (
              <>
                <hr />
                <button
                  className="fd-danger"
                  onClick={() => change({ ...action, mode: "delete" })}
                >
                  Delete field
                </button>
              </>
            )}
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (kind === "formula") openFormula();
              else void submit();
            }}
          >
            <label>
              Field name
              <input
                autoFocus
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {kind !== "formula" &&
              (showDesc ? (
                descriptionBox
              ) : (
                <button
                  className="quiet"
                  type="button"
                  onClick={() => expand(true)}
                >
                  <Icon name="plus" />
                  Add description
                </button>
              ))}
            <TypePicker
              kind={kind}
              locked={!!locked}
              existing={!!original}
              set={(next) => {
                if (next === kind) return;
                connect(false);
                setKind(next);
                setRelated(null);
                setOptions("");
                color([]);
                setDef("");
                setRules({ required: false, unique: false });
                fail("");
              }}
            />
            {field?.related && (
              <p>
                {relatedDescription(field)}. This field can be renamed. Create a
                new field for a different relationship or calculation.
              </p>
            )}
            {!field &&
              isRelated(kind) &&
              (connecting ? (
                <ConnectForm
                  ws={table.workspace_id}
                  token={token}
                  initial={table.id}
                  field={{
                    kind,
                    name,
                    description,
                    position: index,
                    version: table.version,
                  }}
                  unauthorized={unauthorized}
                  busy={busy}
                  cancel={() => connect(false)}
                  save={async (plan) => {
                    setSubmitted(true);
                    if (await command("/relationships/connect", "POST", plan))
                      close();
                  }}
                />
              ) : (
                <>
                  <RelatedFieldEditor
                    initial={action.path}
                    key={kind}
                    token={token}
                    table={table}
                    kind={kind}
                    change={setRelated}
                  />
                  <button
                    className="quiet"
                    type="button"
                    onClick={() => {
                      connect(true);
                      setRelated(null);
                    }}
                  >
                    New relationship
                  </button>
                </>
              ))}
            {kind === "currency" && (
              <label>
                Currency code
                <input
                  disabled={locked}
                  required
                  pattern="[A-Z]{3}"
                  maxLength={3}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                />
                <small>
                  Three letters. Changing the code does not exchange amounts.
                </small>
              </label>
            )}
            {kind === "percent" && (
              <p>
                Enter 15 for 15%. In formulas, divide by 100 to get the
                fraction.
              </p>
            )}
            {kind === "rating" && <p>Choose one to five stars.</p>}
            {kind === "date" && <p>Calendar date without a time zone.</p>}
            {kind === "collaborator" && (
              <p>
                People who can see this field can see active workspace members’
                names and IDs. Assigning someone does not grant access.
              </p>
            )}
            {kind === "attachment" && (
              <p>
                One file per cell, up to 64 KiB. Anyone who can read this field
                can download its files.
              </p>
            )}
            {select && (
              <div className="fd-options">
                <strong>Options</strong>
                {paste ? (
                  <label>
                    Options · one per line
                    <textarea
                      rows={5}
                      disabled={locked}
                      value={options}
                      onChange={(e) => setOptions(e.target.value)}
                    />
                  </label>
                ) : (
                  options.split("\n").map((opt, i, arr) => (
                    <div key={i}>
                      <button
                        className="quiet"
                        type="button"
                        aria-label={"Change color for option " + (i + 1)}
                        onClick={() => {
                          const next = arr.map(
                            (_, n) =>
                              colors[n] ?? swatches[n % swatches.length]!,
                          );
                          next[i] =
                            swatches[
                              (swatches.indexOf(next[i]!) + 1) % swatches.length
                            ]!;
                          color(next);
                        }}
                      >
                        <i
                          style={{
                            background:
                              colors[i] ?? swatches[i % swatches.length],
                          }}
                        />
                      </button>
                      <input
                        aria-label={"Option " + (i + 1)}
                        maxLength={120}
                        disabled={locked}
                        value={opt}
                        onChange={(e) =>
                          setOptions(
                            arr
                              .map((o, j) => (j === i ? e.target.value : o))
                              .join("\n"),
                          )
                        }
                      />
                      <button
                        disabled={locked}
                        type="button"
                        className="quiet"
                        aria-label={"Remove option " + (i + 1)}
                        onClick={() => {
                          setOptions(arr.filter((_, j) => i !== j).join("\n"));
                          color(
                            arr
                              .map(
                                (_, n) =>
                                  colors[n] ?? swatches[n % swatches.length]!,
                              )
                              .filter((_, j) => i !== j),
                          );
                        }}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  ))
                )}
                {!locked && (
                  <div>
                    {!paste && (
                      <button
                        className="quiet"
                        type="button"
                        onClick={() => setOptions(options + "\n")}
                      >
                        <Icon name="plus" />
                        Add option
                      </button>
                    )}
                    <button
                      className="quiet"
                      type="button"
                      onClick={() => bulk(!paste)}
                    >
                      {paste ? "Edit options" : "Paste list"}
                    </button>
                  </div>
                )}
              </div>
            )}
            {writable && (
              <Settings
                field={sample}
                mirror={!!table.mirror}
                text={def}
                update={setDef}
                rules={rules}
                set={setRules}
              />
            )}
            {writable && field && (
              <div
                className="fd-advanced"
                title={
                  changed
                    ? "Save or cancel your changes before opening the advanced tools."
                    : undefined
                }
              >
                {!table.mirror && kind !== "attachment" && (
                  <button
                    type="button"
                    disabled={!!changed}
                    className="quiet"
                    onClick={() => change({ ...action, mode: "default" })}
                  >
                    Field default
                  </button>
                )}
                <button
                  type="button"
                  disabled={!!changed}
                  className="quiet"
                  onClick={() => change({ ...action, mode: "validation" })}
                >
                  Field validation
                </button>
              </div>
            )}
            {duplicate &&
              owner &&
              kind === original?.kind &&
              !["attachment", "formula"].includes(kind) && (
                <label className="fd-check">
                  <input
                    type="checkbox"
                    checked={copy}
                    onChange={(e) => setCopy(e.target.checked)}
                  />
                  Copy existing values
                </label>
              )}
            {field && table.fields.length > 1 && (
              <details>
                <summary>Shared field order</summary>
                <label>
                  Table position
                  <select
                    value={position}
                    onChange={(e) => placeField(Number(e.target.value))}
                  >
                    {table.fields.map((x, i) => (
                      <option key={x.id} value={i}>
                        {i + 1} · {x.name}
                      </option>
                    ))}
                  </select>
                </label>
              </details>
            )}
            {converting && !preview && (
              <p role="status">
                The conversion passed for all current records. Save to apply it.
              </p>
            )}
            {issue && (
              <p className="data-error" role="alert">
                {issue}
              </p>
            )}
            {field?.default_value != null ? (
              <p>Clear the field default before changing type or options.</p>
            ) : field?.validation ? (
              <p>
                Clear validation rules before changing the field type or
                options.
              </p>
            ) : field?.source_column ? (
              <p>
                The name and description are local. The source controls this
                type.
              </p>
            ) : dependent ? (
              <p>Update dependent formulas before changing this type.</p>
            ) : field && kind !== field.kind ? (
              <p>
                Check conversion tests all records before saving. Incompatible
                values or dependencies stop the change.
              </p>
            ) : !field ? (
              <p>New fields inherit table access.</p>
            ) : null}
            {!connecting && (
              <div className="field-actions">
                <button className="quiet" type="button" onClick={close}>
                  Cancel
                </button>
                <button
                  className="primary"
                  disabled={
                    (kind !== "formula" && !name.trim()) ||
                    (select &&
                      (!choices.length ||
                        new Set(choices).size !== choices.length)) ||
                    (!field && isRelated(kind) && !related)
                  }
                  type={kind === "formula" ? "button" : "submit"}
                  onClick={kind === "formula" ? openFormula : undefined}
                >
                  {kind === "formula"
                    ? "Open formula editor"
                    : preview
                      ? checking
                        ? "Checking…"
                        : "Check conversion"
                      : field
                        ? "Save field"
                        : "Add field"}
                </button>
              </div>
            )}
          </form>
        )}
        {submitted && error && (
          <p role="alert" className="data-error">
            {error} Check field dependencies, existing values and options.
          </p>
        )}
      </fieldset>
    </dialog>
  );
}

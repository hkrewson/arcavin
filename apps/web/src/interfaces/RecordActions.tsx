import { useState, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  ApiError,
  createInView,
  createRelatedRecord,
  updateInView,
  type RecordView,
  type FieldView,
  type ViewPage,
} from "@arcavin/api-client";
import { useCommands } from "../relationships/common";
import { RecordEditor, type CellValues } from "../tables/RecordEditor";
import { formatted } from "../tables/FieldValues";
import type { DraftSource } from "./Drafts";
import "./actions.css";

export function writable(field: FieldView) {
  return (
    !field.read_only &&
    !field.source_column &&
    field.kind !== "formula" &&
    !field.related
  );
}

type ActionProps = {
  source: DraftSource;
  fields: FieldView[];
  label: string;
  description: string;
  saved: () => void;
  disabled?: boolean;
} & (
  | {
      kind: "create";
      version: number;
      defaults: CellValues;
      layout: ViewPage["layout"];
      groupSeed?: string;
    }
  | { kind: "edit"; record: RecordView; refresh: () => void }
  | { kind: "child"; relationship: string; parent: string }
);

export function RecordAction(props: ActionProps) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return (
    <>
      <button
        ref={trigger}
        className={props.kind === "create" ? "primary" : "quiet"}
        disabled={props.disabled}
        aria-haspopup="dialog"
        onClick={() => {
          setNotice("");
          setOpen(true);
        }}
      >
        {props.label}
      </button>
      {notice && <span role="status">{notice}</span>}
      {open &&
        createPortal(
          <Form
            key={JSON.stringify(props.fields.map((f) => [f.id, f.version]))}
            action={props}
            close={close}
            success={() => {
              setNotice(
                props.kind === "edit"
                  ? "Record saved."
                  : props.kind === "child"
                    ? "Linked record created."
                    : "Record created.",
              );
              close();
              props.saved();
            }}
          />,
          trigger.current!.closest(".studio")!,
        )}
    </>
  );
}

function Form({
  action,
  close,
  success,
}: {
  action: ActionProps;
  close: () => void;
  success: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [snapshot] = useState(action);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [record, setRecord] = useState(
    action.kind === "edit" ? action.record : null,
  );
  const revision = record?.revision ?? 0;
  const [conflict, setConflict] = useState(false);
  const command = useCommands();
  const {
    source: { ws, token, view, unauthorized },
  } = snapshot;

  const newer =
    action.kind === "edit" && action.record.revision > revision
      ? action.record
      : null;
  const outdated =
    snapshot.kind === "create" &&
    action.kind === "create" &&
    action.version !== snapshot.version;
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node
      .querySelector<HTMLElement>(
        ".record-field :is(input,select,textarea):enabled",
      )
      ?.focus();
    return () => node.close();
  }, []);
  function cancel() {
    if (
      !busy &&
      (!dialog.current?.querySelector('[data-dirty="true"]') ||
        window.confirm("Discard unsaved record changes?"))
    )
      close();
  }
  async function save(values: CellValues) {
    if (busy || outdated || newer || conflict || action.disabled) return;
    setBusy(true);
    setError("");
    try {
      if (snapshot.kind === "edit") {
        await command(
          ["edit", view, snapshot.record.id, revision, values],
          (request_id) =>
            updateInView(ws, token, view, snapshot.record.id, {
              request_id,
              expected_revision: revision,
              values,
            }),
        );
      } else if (snapshot.kind === "create") {
        await command(
          ["create", view, snapshot.version, values],
          (request_id) =>
            createInView(ws, token, view, {
              request_id,
              expected_version: snapshot.version,
              values,
            }),
        );
      } else {
        await command(
          ["child", snapshot.relationship, snapshot.parent, values],
          (request_id) =>
            createRelatedRecord(
              ws,
              snapshot.relationship,
              { parent_record: snapshot.parent, request_id, values },
              token,
            ),
        );
      }
      success();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        unauthorized();
        return;
      }
      if (e instanceof ApiError && e.status === 409 && action.kind === "edit") {
        setConflict(true);
        action.refresh();
      } else
        setError(
          e instanceof ApiError && e.status === 400
            ? "Check your field values and the saved view filters."
            : e instanceof ApiError && [403, 404].includes(e.status)
              ? "Access or the record is no longer available."
              : e instanceof ApiError && e.status === 409
                ? "The source changed. Check the context before trying again."
                : "Save could not be confirmed. Retry unchanged to check the same request.",
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="if-form table-workspace"
      aria-label={snapshot.label}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <p className="if-context">{snapshot.description}</p>
      {error && <p role="alert">{error}</p>}
      {outdated && (
        <p role="alert">
          This view changed. Reopen the form to use its new defaults.
        </p>
      )}
      {conflict && !newer && (
        <p role="alert">
          This revision could not be saved. Your changes are still here.{" "}
          <button
            className="quiet"
            onClick={() => action.kind === "edit" && action.refresh()}
          >
            Check again
          </button>
        </p>
      )}
      {newer && (
        <section className="if-review">
          <h2>Review revision {newer.revision}</h2>
          <p role="alert">
            The record changed. Review the latest values before applying your
            edits.
          </p>
          {snapshot.fields.map((f) => (
            <p key={f.id}>
              <strong>{f.name}</strong> {formatted(f, newer.values[f.id])}
            </p>
          ))}
          <button
            className="quiet"
            onClick={() => {
              setRecord(newer);
              setConflict(false);
              setError("");
            }}
          >
            Keep my edits on revision {newer.revision}
          </button>
        </section>
      )}

      <RecordEditor
        directEntry
        record={record}
        fields={snapshot.fields}
        layout={snapshot.kind === "create" ? snapshot.layout : undefined}
        groupSeed={snapshot.kind === "create" ? snapshot.groupSeed : undefined}
        defaults={snapshot.kind === "create" ? snapshot.defaults : undefined}
        busy={busy}
        canWrite
        canDelete={false}
        onDelete={() => {}}
        onClose={cancel}
        onSave={save}
        saveDisabled={outdated || !!newer || conflict || action.disabled}
      />
    </dialog>
  );
}

export function ViewActions({
  source,
  view,
  fields,
  selected,
  refresh,
}: {
  source: DraftSource;
  view: ViewPage;
  fields: FieldView[];
  selected?: RecordView;
  refresh: () => void;
}) {
  const inputs = fields.filter(writable);
  if (!inputs.length) return null;
  const group = inputs.find((f) => f.id === view.layout.group);
  const defaults = Object.fromEntries(
    inputs
      .filter((f) => Object.hasOwn(view.defaults ?? {}, f.id))
      .map((f) => [f.id, view.defaults[f.id]]),
  ) as CellValues;
  const context = inputs
    .filter((f) => Object.hasOwn(defaults, f.id))
    .map((f) => f.name);
  const common = { source, fields: inputs, saved: refresh };
  return (
    <div className="if-tools">
      {view.can_create && (
        <RecordAction
          {...common}
          kind="create"
          label="Add record"
          layout={view.layout}
          defaults={defaults}
          version={view.version}
          description={
            context.length
              ? "View defaults · " + context.join(", ")
              : "New record in this saved view"
          }
        />
      )}
      {view.can_create &&
        group &&
        selected &&
        !Object.hasOwn(defaults, group.id) && (
          <RecordAction
            {...common}
            key={selected.id}
            kind="create"
            label="Add to group"
            layout={view.layout}
            groupSeed={group.id}
            defaults={{
              ...defaults,
              [group.id]: selected.values[group.id] as CellValues[string],
            }}
            version={view.version}
            description={
              group.name + " · " + formatted(group, selected.values[group.id])
            }
          />
        )}
      {selected && selected.source?.present !== false && (
        <RecordAction
          {...common}
          key={"edit" + selected.id}
          kind="edit"
          label="Edit record"
          description="Edit the selected record"
          record={selected}
          refresh={refresh}
        />
      )}
    </div>
  );
}

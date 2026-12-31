import { destinationEngine } from "./destinationEngine";
import { PlanReviews } from "./PlanReviews";
import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  destinationMapping,
  getTable,
  listTables,
  type TableView,
  type ManagedTable,
  type MappingView,
  type PublishField,
  type DestinationView,
} from "@arcavin/api-client";
import { useCommands, type Session } from "./common";

type Column = NonNullable<DestinationView["offer"]["columns"]>[number];
function accepts(kind: string, c: Column) {
  const numeric = ["decimal", "currency", "rating", "percent"].includes(kind);
  if (c.generated) return false;
  switch (c.data_type) {
    case "text":
      return (
        ["text", "single_select", "date", "uuid", "checkbox"].includes(kind) ||
        (!c.primary_key && numeric)
      );
    case "bool":
      return kind === "checkbox";
    case "date":
    case "uuid":
      return kind === c.data_type;
    case "numeric":
    case "int2":
    case "int4":
    case "int8":
      return numeric;
    default:
      return false;
  }
}
export function MappingEditor({
  item,
  session,
  onUnauthorized,
}: {
  item: DestinationView;
  session: Session;
  onUnauthorized: () => void;
}) {
  const {
    token,
    identity: { workspace_id: ws },
  } = session;
  const command = useCommands();
  const api = useMemo(
    () => destinationMapping(ws, item.id, token),
    [ws, item.id, token],
  );
  const [saved, setSaved] = useState<MappingView>();
  const [tables, setTables] = useState<TableView[]>([]);
  const [id, choose] = useState("");
  const [table, setTable] = useState<ManagedTable>();
  const [fields, setFields] = useState<PublishField[]>([]);
  const [insert, setInsert] = useState(item.allow_insert);
  const [update, setUpdate] = useState(item.allow_update);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remove, confirm] = useState(false);
  const columns = item.offer.columns ?? [];
  const ready =
    item.advertised &&
    item.online &&
    item.offer.verified &&
    (item.allow_insert || item.allow_update);
  function fail(e: unknown) {
    if (e instanceof ApiError) {
      if (e.status === 401) return onUnauthorized();
      if (e.status === 403 || e.status === 404) {
        setSaved(undefined);
        setTable(undefined);
        setTables([]);
        return setError("Access unavailable. Refresh destinations.");
      }
      if (e.status === 409)
        return setError(
          "Version or ownership conflict. Reopen the mapping and check whether another alias owns this target.",
        );
      if (e.status === 400)
        return setError(
          "Check required fields, duplicate or missing keys, null values and integer ranges. No mapping was saved.",
        );
    }
    setError("Unable to confirm mapping status. Close and reopen to refresh.");
  }
  useEffect(() => {
    let active = true;
    Promise.all([api.read(), listTables(ws, token)])
      .then(([value, all]) => {
        if (!active) return;
        setSaved(value);
        setTables(all);
        const m = value.definition;
        if (m) {
          choose(m.table_id);
          setFields(m.fields);
          setInsert(m.insert && item.allow_insert);
          setUpdate(m.update && item.allow_update);
        }
      })
      .catch((e) => {
        if (active) fail(e);
      });
    return () => {
      active = false;
    };
  }, [api]);
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    getTable(ws, id, token, abort.signal)
      .then((t) => {
        if (!abort.signal.aborted) setTable(t);
      })
      .catch((e) => {
        if (!abort.signal.aborted) fail(e);
      });
    return () => abort.abort();
  }, [id, ws, token]);
  function replace(c: Column, value?: PublishField) {
    setError("");
    setFields((old) => [
      ...old.filter((f) => f.column !== c.name),
      ...(value ? [value] : []),
    ]);
  }
  async function submit(clear: boolean) {
    if (!saved || (!clear && !table)) return;
    setBusy(true);
    setError("");
    try {
      const input = {
        expected_version: saved.version,
        remove: clear,
        definition: clear
          ? null
          : {
              table_id: id,
              table_version: table!.version,
              destination_version: item.version,
              fields,
              insert,
              update,
            },
      };
      const result = await command([ws, item.id, input], (request_id) =>
        api.save({ ...input, request_id }),
      );
      setSaved(result);
      confirm(false);
      if (clear) {
        setFields([]);
        choose("");
        setTable(undefined);
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  const previous = saved?.definition;
  const dirty = previous
    ? previous.table_id !== id ||
      previous.insert !== insert ||
      previous.update !== update ||
      JSON.stringify(previous.fields) !== JSON.stringify(fields)
    : !!id;
  const requiredMissing = columns.some(
    (c) =>
      (c.primary_key ||
        (insert && !c.nullable && !c.has_default && !c.generated)) &&
      !fields.some((f) => f.column === c.name),
  );
  const conflict =
    fields.some((f) =>
      f.owner === "warehouse" ? !update : f.owner === "insert_only" && !insert,
    ) ||
    (update && !fields.some((f) => f.owner === "warehouse"));
  const stale =
    saved?.definition &&
    (saved.definition.destination_version !== item.version ||
      (saved.definition.table_id === id &&
        table &&
        saved.definition.table_version !== table.version));
  const key = columns.filter((c) => c.primary_key);
  const unsupported =
    key.length !== 1 ||
    key[0]?.generated ||
    !["text", "uuid", "int2", "int4", "int8"].includes(key[0]?.data_type ?? "");
  const obsolete = fields.filter(
    (f) =>
      !columns.some(
        (c) =>
          c.name === f.column && c.data_type === f.target_type && !c.generated,
      ),
  );
  return (
    <section className="publish-map" aria-label="Field mapping">
      <h3>Field mapping</h3>
      <p>
        Match one warehouse record to one destination key. Unmapped columns stay
        under destination control. Validation reads current warehouse rows
        without publishing.
      </p>
      {error && <p role="alert">{error}</p>}
      {!saved ? (
        !error && <p role="status">Loading mapping…</p>
      ) : (
        <>
          <p role="status">
            {saved.definition
              ? "Saved version " +
                saved.version +
                " · " +
                saved.checked_rows +
                " warehouse rows checked"
              : "No mapping saved"}
          </p>
          {dirty && <p>Unsaved changes</p>}
          {stale && (
            <p role="alert">
              The table or destination changed. Review the fields and validate
              again.
            </p>
          )}
          {!ready ? (
            <p>
              Approve permissions on a verified destination to edit mappings.
            </p>
          ) : unsupported ? (
            <p>Requires one ordinary text, UUID or integer primary key.</p>
          ) : (
            <>
              <fieldset disabled={busy}>
                <div className="agent-actions">
                  <label>
                    Warehouse table
                    <select
                      value={id}
                      onChange={(e) => {
                        choose(e.target.value);
                        setTable(undefined);
                        setFields([]);
                        setError("");
                      }}
                    >
                      <option value="">Choose table</option>
                      {tables.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.dataset_name ? t.dataset_name + " / " : ""}
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={insert}
                      disabled={!item.allow_insert}
                      onChange={(e) => setInsert(e.target.checked)}
                    />{" "}
                    Map inserts
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={update}
                      disabled={!item.allow_update}
                      onChange={(e) => setUpdate(e.target.checked)}
                    />{" "}
                    Map updates
                  </label>
                </div>
                {table && (
                  <>
                    {obsolete.map((f) => (
                      <button
                        type="button"
                        key={f.column}
                        className="quiet"
                        onClick={() => setFields(fields.filter((x) => x !== f))}
                      >
                        Remove obsolete mapping · {f.column}
                      </button>
                    ))}
                    {columns.map((c) => {
                      const field = fields.find((f) => f.column === c.name);
                      const required =
                        c.primary_key ||
                        (insert &&
                          !c.nullable &&
                          !c.has_default &&
                          !c.generated);
                      const options = table.fields.filter((f) =>
                        accepts(f.kind, c),
                      );
                      const allowed = field?.field_id
                        ? options.some((f) => f.id === field.field_id)
                        : c.primary_key &&
                          ["uuid", "text"].includes(c.data_type);
                      return (
                        <div className="publish-line" key={c.name}>
                          <div>
                            <strong>{c.name}</strong>
                            <small>
                              {c.data_type}
                              {c.primary_key
                                ? " · Match key"
                                : required
                                  ? " · Required"
                                  : ""}
                            </small>
                          </div>
                          {c.generated || c.data_type === "unsupported" ? (
                            <span>
                              {c.generated ? "Generated" : "Unsupported type"}
                            </span>
                          ) : (
                            <>
                              <select
                                aria-label={"Warehouse field for " + c.name}
                                value={
                                  field ? (field.field_id ?? "record") : ""
                                }
                                onChange={(e) => {
                                  const v = e.target.value;
                                  replace(
                                    c,
                                    v
                                      ? {
                                          column: c.name,
                                          field_id: v === "record" ? null : v,
                                          target_type: c.data_type,
                                          owner: c.primary_key
                                            ? "match"
                                            : update
                                              ? "warehouse"
                                              : "insert_only",
                                          nulls: "reject",
                                        }
                                      : undefined,
                                  );
                                }}
                              >
                                <option value="">
                                  {required
                                    ? "Choose field"
                                    : "Destination managed"}
                                </option>
                                {field && !allowed && (
                                  <option
                                    disabled
                                    value={field.field_id ?? "record"}
                                  >
                                    Field unavailable
                                  </option>
                                )}
                                {c.primary_key &&
                                  ["uuid", "text"].includes(c.data_type) && (
                                    <option value="record">
                                      Record ID · uuid
                                    </option>
                                  )}
                                {options.map((f) => (
                                  <option key={f.id} value={f.id}>
                                    {f.name} · {f.kind}
                                  </option>
                                ))}
                              </select>
                              {field && !c.primary_key && (
                                <>
                                  <select
                                    aria-label={"Ownership for " + c.name}
                                    value={field.owner}
                                    onChange={(e) =>
                                      replace(c, {
                                        ...field,
                                        owner: e.target
                                          .value as PublishField["owner"],
                                        nulls: "reject",
                                      })
                                    }
                                  >
                                    <option
                                      value="insert_only"
                                      disabled={!insert}
                                    >
                                      Insert only
                                    </option>
                                    <option
                                      value="warehouse"
                                      disabled={!update}
                                    >
                                      Warehouse owned
                                    </option>
                                  </select>
                                  <select
                                    aria-label={"Null policy for " + c.name}
                                    value={field.nulls}
                                    onChange={(e) =>
                                      replace(c, {
                                        ...field,
                                        nulls: e.target
                                          .value as PublishField["nulls"],
                                      })
                                    }
                                  >
                                    <option value="reject">Reject null</option>
                                    <option
                                      value="clear"
                                      disabled={!c.nullable}
                                    >
                                      Set null
                                    </option>
                                    <option
                                      value="preserve"
                                      disabled={
                                        field.owner !== "warehouse" ||
                                        (insert &&
                                          !c.nullable &&
                                          !c.has_default)
                                      }
                                    >
                                      Keep existing
                                    </option>
                                  </select>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                    <p>
                      Insert only leaves existing values untouched. Warehouse
                      owned includes updates. Keep existing omits a null field
                      on insert and skips it on update.
                    </p>
                    {requiredMissing ? (
                      <p>Map the match key and all required insert columns.</p>
                    ) : conflict ? (
                      <p>
                        Align field ownership with the selected operations.
                        Updates need a warehouse-owned column.
                      </p>
                    ) : fields.length < 2 || fields.length > 64 ? (
                      <p>Choose a key and 1 to 63 additional columns.</p>
                    ) : null}
                    <button
                      className="primary"
                      disabled={
                        requiredMissing ||
                        conflict ||
                        !!obsolete.length ||
                        !(insert || update) ||
                        fields.length < 2 ||
                        fields.length > 64
                      }
                      onClick={() => void submit(false)}
                    >
                      Validate and save
                    </button>
                  </>
                )}
              </fieldset>
            </>
          )}
          <PlanReviews
            destinationVersion={item.version}
            target={item.offer.pilot ? destinationEngine(item.offer.connector)+" · "+item.offer.alias+" · "+item.offer.table.schema+"."+item.offer.table.table : undefined}
            key={saved.version}
            api={api}
            version={saved.version}
            enabled={!!(saved.definition && table && ready && !stale && !dirty && !busy && !remove)}
            onUnauthorized={onUnauthorized}
          />
          {saved.definition && (
            <div className="agent-actions">
              {remove ? (
                <>
                  <button
                    className="agent-danger"
                    disabled={busy}
                    onClick={() => void submit(true)}
                  >
                    Confirm release
                  </button>
                  <button className="quiet" onClick={() => confirm(false)}>
                    Cancel release
                  </button>
                </>
              ) : (
                <button
                  className="quiet"
                  disabled={busy}
                  onClick={() => confirm(true)}
                >
                  Release mapping
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

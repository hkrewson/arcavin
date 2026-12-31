import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  editCatalog,
  listArchive,
  managedCommand,
  exportRecords,
  type ArchivedItem,
  type CatalogEdit,
  type TableSetup,
  type TableView,
  type DatasetView,
} from "@arcavin/api-client";
import { message, useCommands } from "./relationships/common";
import { downloadCsv, parseCsv } from "./tables/csv";
import type { CatalogRequest } from "./Navigation";
import "./catalog-tools.css";

export type Tool = {
  kind:
    | "Relationships"
    | "Blank table"
    | "Duplicate existing"
    | "Duplicate table"
    | "Import CSV"
    | "Connect to a source"
    | "Edit description"
    | "Archive table"
    | "Archive dataset"
    | "Archive"
    | "Export CSV"
    | "Manage access"
    | "Manage variables"
    | "Sync settings"
    | "View source";
  id: string;
  folder?: boolean;
};
export type Dispatch = (r: Tool | CatalogRequest) => void;
export const choices = [
  "Blank table",
  "Duplicate existing",
  "Import CSV",
  "Connect to a source",
] as const;
export function Actions({
  table,
  edit,
  schema,
  access,
  favorite,
}: {
  table: TableView;
  edit: Dispatch;
  schema: boolean;
  access: boolean;
  favorite: () => void;
}) {
  const id = table.id;
  function action(kind: Parameters<Dispatch>[0]["kind"]) {
    return <button onClick={() => edit({ kind, id })}>{kind}</button>;
  }
  return (
    <>
      <button onClick={favorite}>
        {table.favorite ? "Remove from favorites" : "Add to favorites"}
      </button>
      {schema && (
        <>
          {action("Rename table")}
          {action("Edit description")}
          {action("Duplicate table")}
          {action("Move table")}
        </>
      )}
      {action("Relationships")}
      {action("Export CSV")}
      {access && action("Manage access")}
      {schema && table.mirrored && (
        <>
          {action("Sync settings")}
          {action("View source")}
        </>
      )}
      {schema && (
        <div className="archive-action">{action("Archive table")}</div>
      )}
    </>
  );
}

function preview(text: string) {
  try {
    const { headers, rows } = parseCsv(text.replace(/^\uFEFF/, ""));
    if (
      rows.length > 200 ||
      headers.length > 100 ||
      rows.some((r) => r.length !== headers.length)
    )
      throw Error(
        "Use up to 200 rows with the same columns as the header, up to 100 fields.",
      );
    const kinds = headers.map((_, i) => {
      const cells = rows.map((r) => r[i]).filter(Boolean) as string[];
      if (
        cells.length &&
        cells.every((c) => /^-?(0|[1-9]\d*)(\.\d+)?$/.test(c))
      )
        return "decimal";
      if (cells.length && cells.every((c) => /^\d{4}-\d\d-\d\d$/.test(c)))
        return "date";
      return "text";
    });
    return { headers, rows, kinds };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
export function CatalogDialog({
  write,
  tool,
  ws,
  token,
  tables,
  folders,
  close,
  done,
  unauthorized,
}: {
  write: boolean;
  tool: Tool;
  ws: string;
  token: string;
  tables: TableView[];
  folders: DatasetView[];
  close: () => void;
  done: (open?: string) => void;
  unauthorized: () => void;
}) {
  const { kind, id, folder } = tool;
  const table = tables.find((t) => t.id === id);
  const item = folder ? folders.find((d) => d.id === id) : table;
  const duplicate = kind.startsWith("Duplicate"),
    csv = kind === "Import CSV",
    creating = duplicate || csv || kind === "Blank table";
  const archive = kind === "Archive",
    describe = kind === "Edit description",
    exporting = kind === "Export CSV";
  const [source, pick] = useState(table?.id || "");
  const original = tables.find((t) => t.id === source);
  const [name, setName] = useState(
    duplicate && table ? table.name + " copy" : "",
  );
  const [dataset, move] = useState(
    creating ? table?.dataset_id || id || ws : "",
  );
  const [description, describeAs] = useState(item?.description || "");
  const [text, paste] = useState("");
  const [parsed, parse] = useState<ReturnType<typeof preview>>();
  function read(value: string) {
    paste(value);
    parse(value ? preview(value) : undefined);
  }
  const [entries, list] = useState<ArchivedItem[]>();
  const [purge, remove] = useState<ArchivedItem>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const command = useCommands();
  function handle(e: unknown) {
    if (e instanceof ApiError && e.status === 401) unauthorized();
    else fail(message(e));
  }
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (archive) listArchive(ws, token).then(list).catch(handle);
    return () => dialog.close();
  }, []);
  const count = tables.filter((t) => t.dataset_id === id).length;
  const title = purge
    ? "Delete permanently"
    : creating
      ? duplicate
        ? "Duplicate table"
        : csv
          ? kind
          : "New table"
      : kind;
  const submit = purge
    ? "Delete permanently"
    : creating
      ? duplicate
        ? "Duplicate table"
        : csv
          ? "Import table"
          : "Create table"
      : describe
        ? "Save"
        : kind;
  async function run(form: FormData, restore?: ArchivedItem) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      if (exporting && table) {
        const result = await exportRecords(ws, id, token);
        downloadCsv(table.name, result.fields, result.records);
        close();
        return;
      }
      if (creating) {
        let setup: TableSetup = { mode: "blank" };
        if (duplicate) {
          if (!original) return;
          setup = {
            mode: "duplicate",
            source,
            version: original.version,
            records: form.has("records"),
            views: form.has("views"),
            settings: form.has("settings"),
          };
        } else if (csv) {
          if (!parsed?.headers) return;
          setup = {
            mode: "import",
            names: parsed.headers,
            kinds: parsed.kinds as ("text" | "decimal" | "date")[],
            rows: parsed.rows,
          };
        }
        const body = { name: name.trim(), dataset_id: dataset, setup };
        const created = await command(body, (request_id) =>
          managedCommand(
            ws,
            undefined,
            "",
            "POST",
            { ...body, request_id },
            token,
          ),
        );
        done(created.id);
        return;
      }
      const target = restore || purge || item;
      if (!target) return;
      const change: CatalogEdit["change"] = restore
        ? { action: "restore" }
        : purge
          ? { action: "purge", confirmation: name }
          : describe
            ? { action: "describe", description: description.trim() }
            : { action: "archive", destination: dataset || null };
      const body = {
        change,
        id: target.id,
        expected_version: target.version ?? 1,
        dataset: !!(restore?.dataset || purge?.dataset || folder),
      };
      await command(body, (request_id) =>
        editCatalog(ws, { ...body, request_id }, token),
      );
      done();
    } catch (e) {
      handle(e);
    } finally {
      wait(false);
    }
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="tool-title"
      className="catalog-tool"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!archive || purge) void run(new FormData(e.currentTarget));
        }}
      >
        <header>
          <h2 id="tool-title">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={close}
          >
            ×
          </button>
        </header>
        <fieldset disabled={busy}>
          {creating && (
            <>
              {duplicate && !table && (
                <label>
                  Copy from
                  <select
                    required
                    value={source}
                    onChange={(e) => {
                      pick(e.target.value);
                      setName(
                        tables.find((t) => t.id === e.target.value)!.name +
                          " copy",
                      );
                    }}
                  >
                    <option disabled value="">
                      Choose a table
                    </option>
                    {tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.dataset_name} / {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                New table name
                <input
                  autoFocus
                  required
                  value={name}
                  placeholder="Table name"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                Dataset
                <select
                  aria-label="Dataset"
                  value={dataset}
                  onChange={(e) => move(e.target.value)}
                >
                  {folders.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
              {duplicate ? (
                <>
                  <p>
                    Stored fields become local fields. Formulas, relationships
                    and sync settings stay with the original.
                  </p>
                  <label>
                    <input type="checkbox" name="settings" defaultChecked />{" "}
                    Field settings
                  </label>
                  <label>
                    <input disabled={!write} type="checkbox" name="views" />{" "}
                    Shared views and my personal views (up to 100)
                  </label>
                  <label>
                    <input disabled={!write} type="checkbox" name="records" />{" "}
                    Records (up to 1,000)
                  </label>
                </>
              ) : csv ? (
                <>
                  <label>
                    CSV file
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          if (f.size > 1000000) {
                            read("");
                            fail("Choose a CSV under 1 MB.");
                            return;
                          }
                          try {
                            read(await f.text());
                            fail("");
                            if (!name) setName(f.name.replace(/\.csv$/i, ""));
                          } catch {
                            fail("Unable to read this file.");
                          }
                        }
                      }}
                    />
                  </label>
                  <label>
                    Paste CSV
                    <textarea
                      rows={3}
                      value={text}
                      onChange={(e) => read(e.target.value)}
                      placeholder="Include column names and up to 200 records"
                    />
                  </label>
                  {parsed?.error && <p role="alert">{parsed.error}</p>}
                  {parsed?.headers && (
                    <>
                      <p>
                        {parsed.rows.length} records · Preview of first record
                      </p>
                      {parsed.headers.map((h, i) => (
                        <div className="csv-field" key={h}>
                          <strong>{h}</strong>
                          <span>{parsed.rows[0]?.[i]}</span>
                          <select
                            aria-label={h + " type"}
                            value={parsed.kinds[i]}
                            onChange={(e) => {
                              const kinds = [...parsed.kinds];
                              kinds[i] = e.target
                                .value as (typeof kinds)[number];
                              parse({ ...parsed, kinds });
                            }}
                          >
                            <option value="text">Text</option>
                            <option value="decimal">Number</option>
                            <option value="date">Date</option>
                          </select>
                        </div>
                      ))}
                    </>
                  )}
                </>
              ) : (
                <p>Start with a Name field and an empty grid.</p>
              )}
            </>
          )}
          {describe && (
            <label>
              {item?.name}
              <textarea
                autoFocus
                rows={4}
                maxLength={280}
                value={description}
                onChange={(e) => describeAs(e.target.value)}
                placeholder="Add a description"
              />
            </label>
          )}
          {exporting && (
            <p>
              Download records from {item?.name} across all views as a CSV file.
            </p>
          )}
          {!archive && !creating && !describe && !exporting && (
            <>
              <p>
                Hide <strong>{item?.name}</strong> from navigation. Access,
                direct links and scheduled runs stay active. Restore it from
                Settings → Archive.
              </p>
              {dataset && (
                <p>
                  Readers keep their access and can see the new dataset’s
                  variables. Formulas using the current dataset’s variables
                  block this move.
                </p>
              )}
              {!!folder && count > 0 && (
                <label>
                  {count} {count === 1 ? "table" : "tables"}
                  <select
                    value={dataset}
                    onChange={(e) => move(e.target.value)}
                  >
                    <option value="">Archive with this dataset</option>
                    {folders
                      .filter((d) => d.id !== id)
                      .map((d) => (
                        <option value={d.id} key={d.id}>
                          Move to {d.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </>
          )}
          {archive &&
            (purge ? (
              <>
                <p>
                  This permanently removes {purge.name} and its data. This
                  cannot be undone.
                </p>
                <label>
                  Type {purge.name} to confirm
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <>
                {!entries && !error && <p>Loading…</p>}
                {entries?.length === 0 && (
                  <p>No archived tables or datasets.</p>
                )}
                {entries?.map((d) => (
                  <div className="archive-row" key={d.id}>
                    <span>
                      <strong>{d.name}</strong>
                      <br />
                      {d.dataset
                        ? "Dataset · " + d.items + " tables"
                        : d.parent}
                    </span>
                    <button
                      type="button"
                      onClick={() => void run(new FormData(), d)}
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      disabled={!write || !!d.items}
                      title={
                        d.items
                          ? "Restore and empty the dataset first"
                          : undefined
                      }
                      onClick={() => {
                        fail("");
                        remove(d);
                      }}
                    >
                      Delete…
                    </button>
                  </div>
                ))}
              </>
            ))}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {(!archive || purge) && (
          <footer>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (purge) {
                  remove(undefined);
                  setName("");
                  fail("");
                } else close();
              }}
            >
              Cancel
            </button>
            <button
              className="primary"
              disabled={
                busy ||
                (creating && !name.trim()) ||
                (csv && !parsed?.headers) ||
                (!!purge && name !== purge.name)
              }
            >
              {busy ? "Working…" : submit}
            </button>
          </footer>
        )}
      </form>
    </dialog>
  );
}

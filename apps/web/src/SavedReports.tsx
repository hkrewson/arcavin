import { useState } from "react";
import {
  type SavedReport,
  type GroupRequest,
  type ReportChange,
  type ViewPage,
} from "@arcavin/api-client";
import type { ReportStyle } from "./ReportChart";
import "./saved-reports.css";

export type Selection = Pick<SavedReport, "id" | "version">;
export function SavedReports({
  library,
  owner,
  disabled,
  selected,
  load,
  grouping,
  style,
  submit,
}: {
  library: NonNullable<ViewPage["reports"]>;
  owner: boolean;
  disabled: boolean;
  selected?: Selection;
  load: (r?: SavedReport) => void;
  grouping?: GroupRequest;
  style?: ReportStyle;
  submit: (change: ReportChange, version: number) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [share, setShare] = useState(false);
  const current = library.items.find((r) => r.id === selected?.id);
  const editable = current && (!current.shared || owner);
  const stale = current && current.version !== selected?.version;
  const preferred = library.items.find((r) => r.id === library.preferred);
  const config = grouping && { ...grouping, chart: style };
  return (
    <fieldset
      className="saved-reports"
      disabled={disabled}
      aria-label="Report library"
    >
      <label>
        Saved reports
        <select
          value={current?.id ?? ""}
          onChange={(e) =>
            load(library.items.find((r) => r.id === e.target.value))
          }
        >
          <option value="">New report</option>
          {library.items.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} · {r.shared ? "Shared" : "Private"}
              {!r.config ? " · Needs repair" : ""}
              {r === preferred ? " · My default" : ""}
            </option>
          ))}
        </select>
      </label>
      {stale && (
        <span role="status">This report changed. Reload or save a copy.</span>
      )}
      {current && !current.config && (
        <span role="status">
          A field or relationship is unavailable. Choose a new grouping to
          repair this report.
        </span>
      )}
      {current?.config && (
        <button type="button" className="quiet" onClick={() => load(current)}>
          Reload report
        </button>
      )}
      {current?.config && current !== preferred && (
        <button
          className="quiet"
          onClick={() =>
            submit({ operation: "prefer", id: current.id }, library.version)
          }
        >
          Use as my default
        </button>
      )}
      {preferred && (
        <button
          className="quiet"
          title={preferred.name}
          onClick={() =>
            submit({ operation: "prefer", id: null }, library.version)
          }
        >
          Clear my default
        </button>
      )}
      {editable && !stale && (
        <>
          {config && (
            <button
              onClick={() =>
                submit(
                  {
                    operation: "save",
                    id: current.id,
                    shared: current.shared,
                    name: current.name,
                    config,
                  },
                  current.version,
                )
              }
            >
              {current.config ? "Update report" : "Repair report"}
            </button>
          )}
          <button
            className="quiet"
            onClick={() => {
              if (
                window.confirm(
                  "Delete " +
                    (current.shared ? "shared " : "") +
                    "report “" +
                    current.name +
                    "”?",
                )
              )
                void submit(
                  {
                    operation: "delete",
                    id: current.id,
                    shared: current.shared,
                  },
                  current.version,
                );
            }}
          >
            Delete report
          </button>
        </>
      )}
      {config && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              name.trim() &&
              (await submit(
                {
                  operation: "save",
                  name: name.trim(),
                  shared: owner && share,
                  config,
                },
                0,
              ))
            ) {
              setName("");
              setShare(false);
            }
          }}
        >
          <label>
            Report name
            <input
              maxLength={120}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name this report"
            />
          </label>
          {owner && (
            <label>
              <input
                type="checkbox"
                checked={share}
                onChange={(e) => setShare(e.target.checked)}
              />{" "}
              Share with view readers
            </label>
          )}
          <button disabled={!name.trim()}>
            {current ? "Save a copy" : "Save report"}
          </button>
        </form>
      )}
    </fieldset>
  );
}

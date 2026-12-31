import { useState } from "react";
import {
  ApiError,
  createOccurrence,
  updateOccurrence,
} from "@arcavin/api-client";
import type { Occurrence, TableView } from "@arcavin/api-client";
import { message, useCommands } from "./common";
import type { Session } from "./common";
export function OccurrenceEditor({
  session,
  occurrence,
  tables,
  suggestedX,
  onSaved,
  onClose,
  onUnauthorized,
}: {
  session: Session;
  occurrence?: Occurrence;
  tables: TableView[];
  suggestedX: number;
  onSaved: (id: string) => void;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const [base] = useState(occurrence),
    [name, setName] = useState(occurrence?.name ?? ""),
    [table, setTable] = useState(occurrence?.table_id ?? ""),
    [x, setX] = useState(occurrence?.x ?? suggestedX),
    [y, setY] = useState(occurrence?.y ?? 40),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const command = useCommands();
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const body = { name, x, y };
    try {
      const result = base
        ? await command(
            ["occurrence", base.id, base.version, body],
            (request_id) =>
              updateOccurrence(
                session.identity.workspace_id,
                base.id,
                { ...body, request_id, expected_version: base.version },
                session.token,
              ),
          )
        : await command(["occurrence", table, body], (request_id) =>
            createOccurrence(
              session.identity.workspace_id,
              { ...body, request_id, table_id: table },
              session.token,
            ),
          );
      onSaved(result.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="studio-panel" onSubmit={save}>
      <div className="panel-heading">
        <h3>{base ? "Edit occurrence" : "Add table occurrence"}</h3>
        <button
          type="button"
          className="quiet"
          disabled={busy}
          onClick={onClose}
        >
          Cancel
        </button>
      </div>
      <p>
        An occurrence gives a table a name and position in this graph. Its
        records are shared.
      </p>
      <fieldset disabled={busy}>
        <label>
          Occurrence name
          <input
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {!base && (
          <label>
            Occurrence table
            <select
              required
              value={table}
              onChange={(e) => setTable(e.target.value)}
            >
              <option value="">Choose a table</option>
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="coordinate-fields">
          <label>
            Horizontal position
            <input
              type="number"
              required
              min={-100000}
              max={100000}
              value={x}
              onChange={(e) => setX(Number(e.target.value))}
            />
          </label>
          <label>
            Vertical position
            <input
              type="number"
              required
              min={-100000}
              max={100000}
              value={y}
              onChange={(e) => setY(Number(e.target.value))}
            />
          </label>
        </div>
        <button className="primary">
          {base ? "Save occurrence" : "Add occurrence"}
        </button>
      </fieldset>
      {error && (
        <p className="data-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

import { destinationEngine } from "./destinationEngine";
import { MappingEditor } from "./PublishMapping";
import { useEffect, useState } from "react";
import {
  ApiError,
  listDestinations,
  configureDestination,
  type DestinationView,
} from "@arcavin/api-client";
import type { Session } from "./common";

function Destination({
  session,
  onUnauthorized,
  item,
  save,
  busy,
}: {
  session: Session;
  onUnauthorized: () => void;
  item: DestinationView;
  save: (insert: boolean, update: boolean) => void;
  busy: boolean;
}) {
  const [mapping, toggle] = useState(false);
  const [insert, setInsert] = useState(item.allow_insert);
  const [update, setUpdate] = useState(item.allow_update);
  const { offer } = item;
  const available = item.advertised && item.online && offer.verified;
  const approved = item.allow_insert || item.allow_update;
  const changed = insert !== item.allow_insert || update !== item.allow_update;
  const status = !item.advertised
    ? "Missing from agent"
    : !item.online
      ? "Agent offline"
      : !offer.verified
        ? "Verification required"
        : approved
          ? "Approved"
          : "Awaiting approval";
  return (
    <article className="studio-panel destination" aria-label={offer.alias}>
      <div className="source-tools">
        <h3>{offer.alias}</h3>
        <strong>{status}</strong>
      </div>
      <p>
        {item.agent_name} · {destinationEngine(item.offer.connector)} ·{" "}
        <strong>
          {offer.table.schema}.{offer.table.table}
        </strong>
      </p>
      <details>
        <summary>Target fingerprint</summary>
        <code>{offer.target_digest}</code>
      </details>
      {!available && (
        <p>
          {!item.advertised
            ? "Check the local configuration or agent enrollment."
            : !item.online
              ? "Wait for a recent poll before approving."
              : "Check the agent’s password file, TLS certificate and exact table privileges."}
        </p>
      )}
      <p>
        Saved permissions ·{" "}
        {[item.allow_insert ? "Insert" : "", item.allow_update ? "Update" : ""]
          .filter(Boolean)
          .join(", ") || "None"}
      </p>
      <div className="agent-actions">
        <label>
          <input
            type="checkbox"
            checked={insert}
            disabled={busy || !available || !offer.insert}
            onChange={(e) => setInsert(e.target.checked)}
          />{" "}
          Insert{!offer.insert ? " (blocked by agent)" : ""}
        </label>
        <label>
          <input
            type="checkbox"
            checked={update}
            disabled={busy || !available || !offer.update}
            onChange={(e) => setUpdate(e.target.checked)}
          />{" "}
          Update{!offer.update ? " (blocked by agent)" : ""}
        </label>
        <button
          className="primary"
          disabled={busy || !available || !changed || !(insert || update)}
          onClick={() => save(insert, update)}
        >
          Save permissions
        </button>
        {approved && (
          <button
            className="agent-danger"
            disabled={busy}
            onClick={() => save(false, false)}
          >
            Revoke all
          </button>
        )}
        <button
          className="quiet"
          aria-expanded={mapping}
          onClick={() => toggle(!mapping)}
        >
          {mapping ? "Close mapping" : "Field mapping"}
        </button>
      </div>
      {mapping && (
        <MappingEditor
          session={session}
          item={item}
          onUnauthorized={onUnauthorized}
        />
      )}
    </article>
  );
}

export function Destinations({
  session,
  onUnauthorized,
}: {
  session: Session;
  onUnauthorized: () => void;
}) {
  const {
    token,
    identity: { workspace_id: ws },
  } = session;
  const [items, setItems] = useState<DestinationView[]>();
  const [epoch, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function load() {
      try {
        const data = await listDestinations(ws, token);
        if (stopped) return;
        setItems(data);
        setError("");
      } catch (e) {
        if (stopped) return;
        setItems(undefined);
        if (e instanceof ApiError && e.status === 401) return onUnauthorized();
        setError(
          e instanceof ApiError && e.status === 403
            ? "Full owner access is required."
            : "Destination status unavailable. Retrying…",
        );
      }
      if (!stopped) timer = window.setTimeout(load, 10000);
    }
    void load();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [token, ws, epoch]);
  async function save(item: DestinationView, insert: boolean, update: boolean) {
    setBusy(true);
    setNotice("");
    try {
      await configureDestination(ws, item.id, token, {
        expected_version: item.version,
        allow_insert: insert,
        allow_update: update,
      });
      setNotice(
        item.offer.alias +
          (insert || update
            ? " · Permissions saved."
            : " · Permissions revoked."),
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onUnauthorized();
      setNotice(
        e instanceof ApiError && e.status === 409
          ? "Destination changed. Review its latest settings."
          : "Could not confirm the change. Check your access and the agent status.",
      );
    } finally {
      setItems(undefined);
      setBusy(false);
      refresh((n) => n + 1);
    }
  }
  return (
    <section aria-label="Destination permissions">
      <h2>Destinations</h2>
      <p>
        Review agent-verified destination tables. Permissions apply only to the
        listed table. Publishing is unavailable in this release.
      </p>
      {notice && <p role="status">{notice}</p>}
      {error ? (
        <p role="alert">{error}</p>
      ) : !items ? (
        <p role="status">Loading destinations…</p>
      ) : items.length === 0 ? (
        <div className="studio-panel">
          <h3>No destinations registered</h3>
          <p>
            Set <code>ARCAVIN_DESTINATIONS_FILE</code> on an enrolled agent and
            restart it. Keep passwords and certificate files on that host. New
            destinations require approval here.
          </p>
        </div>
      ) : (
        items.map((item) => (
          <Destination
            key={item.id + "/" + item.version}
            item={item}
            session={session}
            onUnauthorized={onUnauthorized}
            busy={busy}
            save={(insert, update) => void save(item, insert, update)}
          />
        ))
      )}
    </section>
  );
}

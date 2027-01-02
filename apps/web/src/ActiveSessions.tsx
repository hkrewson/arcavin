import { useState } from "react";
import { studioRequest, type ActiveAccess } from "@arcavin/api-client";

export function ActiveSessions({ token }: { token: string }) {
  const [items, setItems] = useState<ActiveAccess[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function refresh(item?: ActiveAccess) {
    if (
      item &&
      !window.confirm(
        `Revoke ${item.label} for ${item.person}? This ends access immediately.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      if (item) await studioRequest("access", token, { id: item.id });
      setItems(await studioRequest<ActiveAccess[]>("access", token));
    } catch {
      setError(
        "Could not confirm active access. Refresh to check the current list.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="password-change"
      onToggle={(e) => {
        if (e.currentTarget.open) void refresh();
      }}
    >
      <summary>Sessions and API tokens</summary>
      <p>Last use updates every five minutes.</p>
      <button type="button" disabled={busy} onClick={() => void refresh()}>
        Refresh list
      </button>
      {error && <p role="alert">{error}</p>}
      <ul className="access-list">
        {items.map((item) => (
          <li key={item.id}>
            <strong>
              {item.person} · {item.browser ? "Browser session" : item.label}
              {item.current ? " (this browser)" : ""}
            </strong>
            <div>Created {new Date(item.created_at).toLocaleString()}</div>
            <div>
              Last used{" "}
              {item.last_used_at
                ? new Date(item.last_used_at).toLocaleString()
                : "unknown"}
            </div>
            <div>Expires {new Date(item.expires_at).toLocaleString()}</div>
            {!item.current && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void refresh(item)}
              >
                Revoke {item.browser ? "session" : "token"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

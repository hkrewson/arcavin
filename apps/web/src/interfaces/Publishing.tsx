import { useEffect, useState, useRef } from "react";
import {
  ApiError,
  interfaceDrafts,
  type PublicationChange,
  type Publishing,
  type InterfaceVersion,
} from "@arcavin/api-client";
import type { DraftSource } from "./Drafts";
import "./publishing.css";

type Props = {
  source: DraftSource;
  draft: InterfaceVersion;
  blocked: boolean;
  refresh: () => void;
};
type Action = PublicationChange["change"];
export function PublishingPanel({ source, draft, blocked, refresh }: Props) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Publishing>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const retry = useRef<PublicationChange | undefined>(undefined);
  const api = interfaceDrafts(source.ws, source.token, source.view);
  const head = data?.history[0];
  const live = head?.version;
  const changed = (items: Publishing["people"], ids: string[]) =>
    items.some((i) => i.selected !== ids.includes(i.id));
  const dirty =
    !!data && (changed(data.people, people) || changed(data.groups, groups));
  const total = people.length + groups.length;
  useEffect(() => {
    if (!busy && !dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);
  async function run(action?: Action) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (action) {
        const expected_revision = head?.revision ?? 0;
        if (
          !retry.current ||
          retry.current.expected_revision !== expected_revision ||
          JSON.stringify(retry.current.change) !== JSON.stringify(action)
        )
          retry.current = {
            request_id: crypto.randomUUID(),
            expected_revision,
            change: action,
          };
        const result = await api.publish(draft.id, retry.current);
        retry.current = undefined;
        setNotice(
          result.version
            ? "Published version " + result.version + "."
            : "Interface unpublished.",
        );
        refresh();
      }
      const next = await api.publishing(draft.id);
      setData(next);
      setGroups(next.groups.filter((x) => x.selected).map((x) => x.id));
      setPeople(next.people.filter((x) => x.selected).map((x) => x.id));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        source.unauthorized();
        return;
      }
      setError(
        e instanceof ApiError && e.status === 409
          ? "Another session changed the publication or draft. Reload to review the latest version."
          : "Could not verify publishing settings. Check access and reload before making further changes.",
      );
    } finally {
      setBusy(false);
    }
  }
  function toggle(group: boolean, id: string) {
    const update = (ids: string[]) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    if (group) setGroups(update);
    else setPeople(update);
  }
  function close() {
    if (dirty && !window.confirm("Discard audience changes?")) return;
    setOpen(false);
    setData(undefined);
    setSearch("");
    setError("");
    setNotice("");
  }
  return (
    <section
      className="publication"
      aria-label="Publishing"
      data-dirty={dirty}
      aria-busy={busy}
    >
      <div className="if-tools">
        <button
          className="quiet"
          disabled={busy}
          aria-expanded={open}
          onClick={() => {
            if (open) close();
            else {
              setOpen(true);
              void run();
            }
          }}
        >
          {open ? "Close publishing" : "Manage publication"}
        </button>
        {open && (
          <strong>
            {live
              ? "Live · v" + live
              : data
                ? "Private"
                : "Checking publication…"}
          </strong>
        )}
        {open && (
          <span>
            {draft.name} · Saved v{draft.version}
          </span>
        )}
        {open && (
          <button
            className="quiet"
            disabled={busy}
            onClick={() => {
              if (
                !dirty ||
                window.confirm("Discard audience changes and reload?")
              )
                void run();
            }}
          >
            Reload publication
          </button>
        )}
      </div>
      {open && (
        <>
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {data && (
            <fieldset disabled={busy || !!error} className="release-editor">
              <legend>Audience</legend>
              <p>
                People can open this layout only with access to its source view
                and referenced fields. Group membership is checked each time.
              </p>
              {(!!draft.layout?.panels?.length ||
                !!draft.layout?.summaries?.length) && (
                <p>
                  Viewers can export chart groups and summaries as CSV. Removing
                  access prevents future downloads. Copies already downloaded
                  remain with the viewer.
                </p>
              )}
              <div className="if-tools">
                <input
                  type="search"
                  aria-label="Find people and groups"
                  placeholder="Find people and groups"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <span>
                  {people.length} {people.length === 1 ? "person" : "people"} ·{" "}
                  {groups.length} {groups.length === 1 ? "group" : "groups"}{" "}
                  selected
                </span>
              </div>
              <div className="audience-grid">
                {(["people", "groups"] as const).map((type) => {
                  const rows = data[type].filter((r) =>
                    r.name.toLowerCase().includes(search.trim().toLowerCase()),
                  );
                  return (
                    <div key={type}>
                      <strong>{type === "groups" ? "Groups" : "People"}</strong>
                      <div>
                        {rows.length === 0 && <small>No matches</small>}
                        {rows.map((r) => (
                          <label key={r.id}>
                            <input
                              type="checkbox"
                              checked={(type === "groups"
                                ? groups
                                : people
                              ).includes(r.id)}
                              onChange={() => toggle(type === "groups", r.id)}
                            />
                            {r.name}
                            {type === "people" && (
                              <small>{r.id.slice(0, 8)}</small>
                            )}
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              {blocked && (
                <p>
                  Save or discard draft changes before publishing a new version.
                </p>
              )}
              {data.latest !== draft.version && (
                <p>Reload the draft to publish its latest version.</p>
              )}
              <div className="if-tools">
                {live !== draft.version && (
                  <button
                    className="primary"
                    disabled={
                      blocked ||
                      !draft.layout ||
                      data.latest !== draft.version ||
                      !total ||
                      total > 500
                    }
                    onClick={() =>
                      void run({
                        action: "publish",
                        version: draft.version,
                        people,
                        groups,
                      })
                    }
                  >
                    Publish version {draft.version}
                  </button>
                )}
                {!!live && (
                  <>
                    <button
                      className="quiet"
                      disabled={!dirty || !total || total > 500}
                      onClick={() =>
                        void run({ action: "audience", people, groups })
                      }
                    >
                      Save audience
                    </button>
                    <button
                      className="quiet"
                      onClick={() => {
                        if (
                          window.confirm(
                            "Unpublish this interface and clear its audience? The private draft and version history will remain.",
                          )
                        )
                          void run({ action: "unpublish" });
                      }}
                    >
                      Unpublish
                    </button>
                  </>
                )}
              </div>
              {!total && <small>Select at least one person or group.</small>}
              {total > 500 && (
                <small>Select up to 500 people and groups.</small>
              )}
              {!!head && (
                <>
                  <strong>Publication history</strong>
                  <small>
                    Rollback keeps the current audience and leaves your private
                    draft unchanged.
                  </small>
                  <ol>
                    {data.history.map((r) => (
                      <li key={r.revision} className="if-tools">
                        <b>
                          #{r.revision} ·{" "}
                          {
                            (
                              {
                                publish: "Published",
                                unpublish: "Unpublished",
                                audience: "Audience updated",
                                rollback: "Rolled back",
                              } as Record<string, string>
                            )[r.operation]
                          }
                          {r.version ? " · v" + r.version : ""}
                        </b>
                        <span>{new Date(r.released_at).toLocaleString()}</span>
                        {!!live &&
                          r.operation === "publish" &&
                          r.version != null &&
                          r.version !== live && (
                            <button
                              className="quiet"
                              disabled={dirty}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    "Replace the live layout with version " +
                                      r.version +
                                      " for the current audience?",
                                  )
                                )
                                  void run({
                                    action: "rollback",
                                    version: r.version!,
                                  });
                              }}
                            >
                              Roll back to v{r.version}
                            </button>
                          )}
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </fieldset>
          )}
        </>
      )}
    </section>
  );
}

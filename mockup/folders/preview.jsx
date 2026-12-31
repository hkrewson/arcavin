import arcavinMark from "../../apps/web/public/favicon.svg?inline";
import { Grid } from "./Grid";
import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { resolveTheme, themeVariables } from "@arcavin/themes";
import { Icon } from "@arcavin/themes/react";
import "./style.css";

const theme = resolveTheme("arcavin-classic");
const series = [
  ["A field guide to rivers", "Mira Holt", "Nature", 3, 694, 2026],
  ["Along the coast", "Jon Bell", "Travel", 2, 456, 2025],
  ["Atlas of small cities", "Nora Lane", "Architecture", 4, 1024, 2024],
  ["Before the frost", "Ellis Reid", "Fiction", 2, 528, 2026],
  ["Common ground", "Ari Cole", "History", 3, 840, 2023],
  ["Drawn from life", "Leah Ames", "Art", 2, 312, 2025],
  ["Gardens in winter", "Amal Kaur", "Nature", 5, 1180, 2024],
  ["Letters from afar", "Emil Park", "Essays", 3, 602, 2026],
  ["Mapping the sky", "Ruth Chen", "Science", 2, 460, 2025],
  ["Orchard notes", "Cleo Hill", "Essays", 4, 744, 2024],
  ["The last crossing", "Isa Gray", "Fiction", 3, 916, 2026],
  ["Working with clay", "Theo Finn", "Art", 2, 328, 2023],
];
const volumes = series.flatMap(([title, author, , count, pages, year]) =>
  Array.from({ length: count }, (_, i) => [
    title,
    i + 1,
    author,
    Math.floor(pages / count) + (i < pages % count ? 1 : 0),
    year,
  ]),
);
const seed = {
  "Book series": [
    ["Title", "Author", "Category", "Volumes", "Pages", "Year"],
    series,
  ],
  "Book volumes": [["Series", "Volume", "Author", "Pages", "Year"], volumes],
  "Reading list": [
    ["Title", "Author", "Progress"],
    series
      .slice(1, 6)
      .map(([title, author], i) => [
        title,
        author,
        ["Reading", "Finished", "Planned", "Reading", "Planned"][i],
      ]),
  ],
};

const icons = {
  Overview: "grid",

  Interfaces: "fields",
  Relationships: "map",
  Sources: "client",
  Synchronization: "reset",
  Automations: "date",
  Profile: "owner",
  "Personal preferences": "palette",
  Settings: "palette",
};
const destinations = Object.keys(icons);
const settings = ["People", "System"];
const keywords = {
  People: "access members permissions roles",
  System: "connection server status storage",
  Sources: "database agents",
  Profile: "account name favorites",
  "Personal preferences": "appearance dark theme compact density",
  Automations: "rules history",
};
const where = () => {
  try {
    const route = decodeURIComponent(location.hash.slice(1));
    return route === "Appearance" ? "Personal preferences" : route;
  } catch {
    return "Overview";
  }
};
const go = (name) => {
  location.hash = encodeURIComponent(name);
};
const glyph = (name) => <Icon name={icons[name] || "table"} />;
function Action({ label, icon, ...props }) {
  return (
    <button title={label} aria-label={label} {...props}>
      <Icon name={icon} />
    </button>
  );
}
function Modal({ title, close, children, drawer = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    el.querySelector("input")?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={drawer ? "drawer" : ""}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        {drawer ? null : (
          <header>
            <h2>{title}</h2>
            <Action label="Close" icon="close" onClick={close} />
          </header>
        )}
        {children}
      </div>
    </dialog>
  );
}
function Finder({ items, close }) {
  const [q, set] = useState("");
  const results = items.filter((x) =>
    [x.title, x.meta, x.alias]
      .join(" ")
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  );
  return (
    <Modal title="Go to" close={close}>
      <input
        type="search"
        placeholder="Find a table, dataset, view or page"
        aria-label="Search workspace"
        value={q}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") results[0]?.run();
        }}
      />
      {results.map((x, i) => (
        <button key={i} className="link" onClick={x.run}>
          <Icon name={x.icon} />
          {x.title}
          <span className="meta">{x.meta}</span>
        </button>
      ))}
      {!results.length && <p>No matches</p>}
    </Modal>
  );
}
function NameForm({ title, initial = "", taken, save, close, children }) {
  const [value, set] = useState(initial);
  const clean = value.trim();
  const duplicate = taken.some((n) => n.toLowerCase() === clean.toLowerCase());
  return (
    <Modal title={title} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (clean && !duplicate) save(clean);
        }}
      >
        <label>
          Name
          <input
            required
            maxLength={40}
            value={value}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        {duplicate && <p role="alert">That name is in use.</p>}
        {children}
        <button className="primary" disabled={!clean || duplicate}>
          {initial ? "Save changes" : title}
        </button>
      </form>
    </Modal>
  );
}
const base = { title: "All records" };
const initialViews = {
  "Book series": [
    base,
    { title: "By category", group: 2 },
    {
      title: "Recent releases",
      filter: 5,
      value: "2026",
      sort: 4,
      descending: true,
    },
    { title: "Most pages", sort: 4, descending: true, hidden: [1] },
  ],
  "Book volumes": [
    base,
    { title: "By series", group: 0 },
    { title: "First volumes", filter: 1, value: "1" },
  ],
  "Reading list": [
    base,
    { title: "In progress", filter: 2, value: "Reading" },
    { title: "By progress", group: 2 },
  ],
};
function Automations({ rules, update, history, log }) {
  const [draft, edit] = useState(null);
  const progress = ["Planned", "Reading", "Finished"];
  return (
    <>
      <header className="split">
        <h2>Rules</h2>
        <button
          className="primary"
          onClick={() => edit({ name: "", progress: "Reading" })}
        >
          <Icon name="plus" />
          New rule
        </button>
      </header>
      {rules.map((rule, i) => (
        <section key={i} className="rule">
          <div>
            <strong>{rule.name}</strong>
            <p>Reading list · Progress is {rule.progress} · Count matches</p>
          </div>
          <div className="actions">
            <button
              onClick={() => edit({ ...rule, index: i })}
              aria-label={"Edit " + rule.name}
            >
              Edit
            </button>
            <button
              className="outline"
              aria-label={"Run now · " + rule.name}
              onClick={() => {
                const count = seed["Reading list"][1].filter(
                  (r) => r[2] === rule.progress,
                ).length;
                log([
                  {
                    name: rule.name,
                    progress: rule.progress,
                    count,
                    time: new Date().toLocaleTimeString(),
                  },
                  ...history,
                ]);
              }}
            >
              Run now
            </button>
          </div>
        </section>
      ))}
      <h2>Run history</h2>
      <div role="status">
        {history.length ? (
          history.map((run, i) => (
            <div className="rule" key={history.length - i}>
              <div>
                {run.name}
                <p>
                  {run.time} · {run.progress}
                </p>
              </div>
              <strong>
                {run.count} {run.count === 1 ? "match" : "matches"}
              </strong>
            </div>
          ))
        ) : (
          <p>No runs yet. Run a rule to count matching sample records.</p>
        )}
      </div>
      {draft && (
        <Modal
          title={draft.index === undefined ? "New rule" : "Edit rule"}
          close={() => edit(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const next = rules.slice();
              next[draft.index ?? rules.length] = {
                name: draft.name.trim(),
                progress: draft.progress,
              };
              update(next);
              edit(null);
            }}
          >
            <label>
              Rule name
              <input
                required
                maxLength={60}
                value={draft.name}
                onChange={(e) => edit({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Reading list progress
              <select
                value={draft.progress}
                onChange={(e) => edit({ ...draft, progress: e.target.value })}
              >
                {progress.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <p>Run manually to count matching records.</p>
            <button disabled={!draft.name.trim()} className="primary">
              Save rule
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
function UserMenu({ name, link, signOut, page }) {
  const [expanded, setExpanded] = useState(false);
  const root = useRef(null),
    trigger = useRef(null);
  useEffect(() => {
    setExpanded(false);
  }, [page]);
  useEffect(() => {
    if (!expanded) return;
    const outside = (e) => {
      if (root.current && !root.current.contains(e.target)) setExpanded(false);
    };
    const escape = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setExpanded(false);
        trigger.current.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [expanded]);
  return (
    <div className="account" ref={root}>
      <button
        ref={trigger}
        className="link"
        aria-label={name + ", user menu"}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <Icon name="owner" />
        <span>{name}</span>
        <Icon name={expanded ? "down" : "right"} size={15} />
      </button>
      {expanded && (
        <div
          role="group"
          aria-label="User menu"
          className="account-options"
          onClick={() => setExpanded(false)}
        >
          {link("Profile")}
          {link("Personal preferences")}
          <button className="link" onClick={signOut}>
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M10 4H4v16h6M9 12h12m-5-5 5 5-5 5" />
            </svg>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function App({ signOut }) {
  const [data, setData] = useState(seed),
    [views, setViews] = useState(initialViews),
    [selected, pick] = useState({});
  const [tables, setTables] = useState(Object.keys(seed));
  const [datasets, setFolders] = useState(["Book catalog", "Personal"]);
  const [parents, move] = useState({
    "Book series": "Book catalog",
    "Book volumes": "Book catalog",
    "Reading list": "Personal",
  });
  const dataset = (n) => parents[n];
  const [current, setCurrent] = useState(where() || tables[0]),
    [dark, setDark] = useState(true);
  const [collapsed, collapse] = useState(false),
    [overlay, show] = useState(""),
    [target, aim] = useState("");
  const close = () => show("");
  function action(key, n) {
    aim(n);
    show(key);
  }
  const reserved = [
    ...tables,
    ...datasets,
    ...settings,
    ...destinations,
    "Favorites",
    "Appearance",
    "Saved views",
    ...Object.getOwnPropertyNames(Object.prototype),
  ];
  const mirrored = (n) => tables.slice(0, 2).includes(n);
  const icon = (n) => (mirrored(n) ? "client" : icons[n] || "table");
  const index = (n) => selected[n] || 0;
  const choose = (n, i) => pick({ ...selected, [n]: i });
  const goView = (n, i) => {
    choose(n, i);
    open(n);
  };
  const saved = tables.flatMap((n) =>
    views[n].slice(1).map((v, i) => ({
      title: v.title,
      meta: n,
      alias: "views " + dataset(n),
      icon: "layers",
      run: () => goView(n, i + 1),
    })),
  );
  const items = [
    ...tables.map((n) => ({
      title: n,
      meta: dataset(n),
      alias: "table",
      icon: icon(n),
      run: () => open(n),
    })),
    ...saved,
    ...datasets.map((n) => ({
      title: n,
      meta: "Dataset",
      icon: "layers",
      run: () => open(n),
    })),
    ...[...destinations, ...settings].map((n) => ({
      title: n,
      meta: "Page",
      alias: keywords[n],
      icon: icons[n] || "palette",
      run: () => open(n),
    })),
  ];
  const [favorites, star] = useState([]),
    [hidden, hide] = useState([]),
    [compact, density] = useState(true);
  const [name, rename] = useState("Local owner");
  const [role, setRole] = useState("Viewer");
  const [rules, update] = useState([
    { name: "Books in progress", progress: "Reading" },
  ]);
  const [history, log] = useState([]);
  const pane = settings.includes(current) ? current : "People";
  const heading = useRef(null);

  const page = settings.includes(current)
    ? "Settings"
    : [...destinations, ...tables, ...datasets].includes(current)
      ? current
      : "Overview";
  const isTable = tables.includes(page),
    fav = favorites.includes(page);
  function open(n) {
    if (tables.includes(n)) hide((old) => old.filter((f) => f !== dataset(n)));
    show("");

    go(n);
    if (n === page) requestAnimationFrame(() => heading.current?.focus());
  }
  useEffect(() => {
    const change = () => {
      setCurrent(where() || tables[0]);

      show("");
      if (!settings.includes(where()) || page !== "Settings")
        requestAnimationFrame(() => heading.current?.focus());
    };
    const keys = (e) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog")
      ) {
        e.preventDefault();
        show("find");
      }
    };
    const resize = () => show((old) => (old === "nav" ? "" : old));
    window.addEventListener("hashchange", change);
    window.addEventListener("keydown", keys);
    const mq = matchMedia("(max-width:800px)");
    mq.addEventListener("change", resize);
    return () => {
      window.removeEventListener("hashchange", change);
      window.removeEventListener("keydown", keys);
      mq.removeEventListener("change", resize);
    };
  }, [page]);
  useEffect(() => {
    document.title = page + " · Arcavin preview";
  }, [page]);
  function link(n, extra = "", active = true) {
    return (
      <button
        key={n}
        className="link"
        aria-current={active && page === n ? "page" : undefined}
        onClick={() => open(n)}
      >
        <Icon name={icon(n)} />
        {n}
        {extra && <span className="meta">{extra}</span>}
      </button>
    );
  }
  const toggle = (n) =>
    star(
      favorites.includes(n)
        ? favorites.filter((t) => t !== n)
        : favorites.concat(n),
    );
  function more(title, kind, n) {
    return (
      <button
        className="more"
        aria-label={title + " options"}
        title={title + " options"}
        onClick={() => action(kind, n)}
      >
        •••
      </button>
    );
  }
  function group(label, names) {
    const shut = hidden.includes(label);
    return (
      <div key={label}>
        <div className="navrow">
          <button
            className="group"
            aria-expanded={!shut}
            onClick={() =>
              hide(
                shut ? hidden.filter((x) => x !== label) : [...hidden, label],
              )
            }
          >
            <Icon name={shut ? "right" : "down"} size={14} />
            {label}
          </button>
          {label !== "Favorites" && more(label, "folder", label)}
        </div>
        {!shut &&
          names.map((n) => (
            <div key={n} className="navrow">
              {link(n, "", label !== "Favorites")}
              {more(n, "table", n)}
            </div>
          ))}
        {!shut && !names.length && (
          <button className="addrow" onClick={() => action("New table", label)}>
            <Icon name="plus" />
            New table
          </button>
        )}
      </div>
    );
  }
  function nav(mobile) {
    return (
      <nav aria-label="Workspace">
        <div className="nav-scroll">
          <header>
            <button className="brand" onClick={() => open("Overview")}>
              <img src={arcavinMark} width="26" height="26" alt="" />Arcavin
            </button>
            <Action
              icon={mobile ? "close" : "left"}
              label={mobile ? "Close navigation" : "Collapse navigation"}
              onClick={() => (mobile ? show("") : collapse(true))}
            />
          </header>
          <button className="find" onClick={() => show("find")}>
            <Icon name="search" />
            Go to…
            <kbd>{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
          </button>
          {destinations.slice(0, 3).map((n) => link(n))}
          <section className="tree">
            {favorites.length > 0 && group("Favorites", favorites)}
            <div className="foldertitle">
              Datasets
              <Action
                label="New dataset"
                icon="plus"
                onClick={() => action("New dataset", "")}
              />
            </div>
            {datasets.map((d) =>
              group(
                d,
                tables.filter((t) => dataset(t) === d),
              ),
            )}
          </section>
          <section>{destinations.slice(3, 6).map((n) => link(n))}</section>
          <section>{link("Settings")}</section>
        </div>
        <UserMenu
          key={mobile ? "drawer" : "desktop"}
          name={name}
          page={page}
          link={link}
          signOut={signOut}
        />
      </nav>
    );
  }
  const pref = (
    <>
      <label>
        <input type="checkbox" checked={dark} onChange={() => setDark(!dark)} />{" "}
        Dark appearance
      </label>
      <label>
        <input
          type="checkbox"
          checked={compact}
          onChange={() => density(!compact)}
        />{" "}
        Compact rows
      </label>
    </>
  );
  const pages = {
    ...Object.fromEntries(
      datasets.map((d) => [
        d,
        tables
          .filter((n) => dataset(n) === d)
          .map((n) => link(n, data[n][1].length + " records")),
      ]),
    ),
    Overview: (
      <>
        <h2>Datasets</h2>
        {tables.map((n) => link(n, dataset(n)))}
        <h2>Saved views</h2>
        {saved.map((v, i) => (
          <button className="link" key={i} onClick={v.run}>
            <Icon name="layers" />
            {v.title}
            <span className="meta">{v.meta}</span>
          </button>
        ))}
      </>
    ),
    Interfaces: (
      <>
        <h2>Catalog summary</h2>
        {link(tables[0], series.length + " series")}
        {link(tables[1], volumes.length + " volumes")}
      </>
    ),
    Relationships: (
      <>
        <h2>Book catalog</h2>
        <p>One series can have many volumes.</p>
        {link(tables[0], "Parent")}
        {link(tables[1], "Child")}
      </>
    ),
    Sources: (
      <>
        <h2>Book catalog</h2>
        <p>SQLite · Read only</p>
        {link("Synchronization", "Every 15 min")}
        {tables.slice(0, 2).map((n) => link(n))}
      </>
    ),
    Synchronization: (
      <>
        <h2>Book series + Book volumes</h2>
        <p>Every 15 minutes · Incremental</p>
        <dl>
          <dt>Last publication</dt>
          <dd>10:15 AM</dd>
          <dt>Next refresh</dt>
          <dd>10:30 AM</dd>
        </dl>
        {tables.slice(0, 2).map((n) => link(n, "Published"))}
        <details>
          <summary>Run history</summary>
          {["10:15", "10:00", "9:45"].map((time) => (
            <p key={time}>{time} AM · Scheduled · Published</p>
          ))}
        </details>
      </>
    ),
    Automations: (
      <Automations rules={rules} update={update} history={history} log={log} />
    ),
    Profile: (
      <>
        <header className="split">
          <h2>{name}</h2>
          <button className="outline" onClick={() => show("name")}>
            Edit name
          </button>
        </header>
        <dl>
          <dt>Username</dt>
          <dd>local.owner</dd>
          <dt>Workspace role</dt>
          <dd>Owner</dd>
        </dl>
        <h2>Favorite tables</h2>
        {tables.map((n) => (
          <label key={n}>
            <input
              type="checkbox"
              checked={favorites.includes(n)}
              onChange={() =>
                star(
                  favorites.includes(n)
                    ? favorites.filter((t) => t !== n)
                    : [...favorites, n],
                )
              }
            />
            {n}
          </label>
        ))}
        {overlay === "name" && (
          <Modal title="Edit profile" close={() => show("")}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const value = new FormData(e.target).get("display").trim();
                if (value) {
                  rename(value);
                  show("");
                }
              }}
            >
              <label>
                Display name
                <input
                  name="display"
                  required
                  pattern=".*\S.*"
                  defaultValue={name}
                  maxLength={40}
                />
              </label>
              <button className="primary">Save name</button>
            </form>
          </Modal>
        )}
      </>
    ),
    "Personal preferences": (
      <>
        <h2>Appearance</h2>
        {pref}
      </>
    ),
    Settings: (
      <>
        <div className="tabs" role="group" aria-label="Settings sections">
          {settings.map((n) => (
            <button key={n} aria-pressed={pane === n} onClick={() => go(n)}>
              {n}
            </button>
          ))}
        </div>
        {pane === "People" ? (
          <>
            <h2>People and permissions</h2>
            <div className="rule">
              <strong>{name} (you)</strong>Owner
            </div>
            <label className="split">
              Sam Reed
              <select
                aria-label="Role for Sam Reed"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                <option>Viewer</option>
                <option>Editor</option>
              </select>
            </label>
            <p role="status">
              Sam can {role === "Viewer" ? "view" : "view and edit"} records in
              shared tables.
            </p>
          </>
        ) : (
          <>
            <h2>Workspace connection</h2>
            <dl>
              <dt>Studio</dt>
              <dd>Local preview</dd>
              <dt>Server</dt>
              <dd>Offline sample</dd>
              <dt>Storage</dt>
              <dd>Browser memory</dd>
            </dl>
          </>
        )}
      </>
    ),
  };
  return (
    <div
      className={"shell" + (collapsed ? " collapsed" : "")}
      style={{
        ...themeVariables(
          theme,
          dark ? "dark" : "light",
          compact ? "compact" : "standard",
        ),
        colorScheme: dark ? "dark" : "light",
      }}
    >
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          heading.current.focus();
        }}
      >
        Skip to content
      </a>
      <aside>{nav(false)}</aside>
      <main id="main">
        <div className="bar">
          <Action
            label="Open navigation"
            className="toggle"
            icon="menu"
            onClick={() =>
              matchMedia("(max-width:800px)").matches
                ? show("nav")
                : collapse(false)
            }
          />
          <button onClick={() => open("Overview")}>Workspace</button>
          <Icon name="right" size={14} />
          {isTable ? (
            <>
              <button onClick={() => open(dataset(page))}>
                {dataset(page)}
              </button>
              <Icon name="right" size={14} />
              <span>{page}</span>
            </>
          ) : (
            <span>{page}</span>
          )}
          <Action
            className="theme"
            label={dark ? "Switch to light" : "Switch to dark"}
            icon={dark ? "sun" : "moon"}
            onClick={() => setDark(!dark)}
          />
        </div>
        <article>
          <header>
            <h1 tabIndex={-1} ref={heading}>
              {page}
            </h1>
            {datasets.includes(page) && (
              <button
                className="outline"
                onClick={() => action("New table", page)}
              >
                <Icon name="plus" />
                New table
              </button>
            )}
            {isTable && (
              <>
                <button
                  className="star"
                  aria-label="Favorite table"
                  aria-pressed={fav}
                  onClick={() =>
                    star(
                      fav
                        ? favorites.filter((n) => n !== page)
                        : favorites.concat(page),
                    )
                  }
                >
                  {fav ? "★" : "☆"}
                </button>
                {mirrored(page) && (
                  <button
                    className="sync"
                    onClick={() => open("Synchronization")}
                  >
                    <Icon name="reset" />
                    Synced 10:15 AM
                  </button>
                )}
                {more(page, "table", page)}
              </>
            )}
          </header>
          {isTable ? (
            <>
              <Grid
                key={page}
                name={page}
                source={data[page]}
                views={views[page]}
                index={index(page)}
                choose={(i) => choose(page, i)}
                mirrored={mirrored(page)}
                Modal={Modal}
                create={() => action("New view", page)}
                update={(patch) =>
                  setViews({
                    ...views,
                    [page]: views[page].map((v, i) =>
                      i === index(page) ? { ...v, ...patch } : v,
                    ),
                  })
                }
              />
            </>
          ) : (
            <div className={"list" + (page === "Settings" ? " settings" : "")}>
              {pages[page]}
              {[
                "Settings",
                "Profile",
                "Personal preferences",
                "Automations",
              ].includes(page) && (
                <p className="note">Local preview · Changes reset on reload.</p>
              )}
            </div>
          )}
        </article>
      </main>
      {overlay === "nav" && (
        <Modal title="Navigation" drawer close={() => show("")}>
          {nav(true)}
        </Modal>
      )}
      {overlay === "find" && <Finder items={items} close={close} />}
      {overlay === "folder" && (
        <Modal title={target} close={close}>
          <button className="link" onClick={() => open(target)}>
            Open dataset
          </button>
          <button className="link" onClick={() => show("New table")}>
            New table
          </button>
          <button className="link" onClick={() => show("Rename dataset")}>
            Rename dataset
          </button>
        </Modal>
      )}
      {overlay === "table" && (
        <Modal title={target} close={close}>
          <button
            className="link"
            onClick={() => {
              toggle(target);
              close();
            }}
          >
            {favorites.includes(target)
              ? "Remove from favorites"
              : "Add to favorites"}
          </button>
          <button className="link" onClick={() => show("New view")}>
            New view
          </button>
          <button className="link" onClick={() => show("Rename table")}>
            Rename table
          </button>
          <button className="link" onClick={() => show("Move table")}>
            Move to dataset
          </button>
          {mirrored(target) && (
            <button className="link" onClick={() => open("Synchronization")}>
              Sync settings and run history
            </button>
          )}
        </Modal>
      )}
      {overlay === "Move table" && (
        <Modal title={"Move " + target + " to"} close={close}>
          {datasets.map((d) => (
            <button
              className="link"
              key={d}
              disabled={dataset(target) === d}
              onClick={() => {
                move({ ...parents, [target]: d });
                hide(hidden.filter((f) => f !== d));
                open(target);
              }}
            >
              {d}
            </button>
          ))}
        </Modal>
      )}
      {overlay === "New view" && (
        <NameForm
          title={overlay}
          taken={views[target].map((v) => v.title)}
          close={close}
          save={(title) => {
            setViews({
              ...views,
              [target]: [
                ...views[target],
                { ...views[target][index(target)], title },
              ],
            });
            goView(target, views[target].length);
          }}
        >
          <p>
            Starts with the settings from “{views[target][index(target)].title}
            ”.
          </p>
        </NameForm>
      )}
      {["New dataset", "New table", "Rename dataset", "Rename table"].includes(
        overlay,
      ) && (
        <NameForm
          title={overlay}
          initial={overlay.startsWith("Rename") ? target : ""}
          taken={reserved}
          close={close}
          save={(n) => {
            const replace = (x) => (x === target ? n : x);
            const rekey = (obj) =>
              Object.fromEntries(
                Object.entries(obj).map(([k, v]) => [replace(k), v]),
              );
            if (overlay === "New dataset") setFolders([...datasets, n]);
            if (overlay === "New table") {
              setTables([...tables, n]);
              setData({ ...data, [n]: [["Name", "Notes"], []] });
              setViews({ ...views, [n]: [base] });
              move({ ...parents, [n]: target });
              hide(hidden.filter((f) => f !== target));
            }
            if (overlay === "Rename dataset") {
              setFolders(datasets.map(replace));
              move(
                Object.fromEntries(tables.map((t) => [t, replace(dataset(t))])),
              );
              hide(hidden.filter((f) => f !== target));
            }
            if (overlay === "Rename table") {
              setTables(tables.map(replace));
              setData(rekey(data));
              setViews(rekey(views));
              move(rekey(parents));
              pick(rekey(selected));
              star(favorites.map(replace));
            }
            open(n);
          }}
        />
      )}
    </div>
  );
}
function Preview() {
  const [signedIn, setSignedIn] = useState(true);
  if (signedIn)
    return (
      <App
        signOut={() => {
          document.title = "Signed out · Arcavin preview";
          setSignedIn(false);
        }}
      />
    );
  return (
    <div className="shell" style={themeVariables(theme, "light", "standard")}>
      <main className="signed-out">
        <h1>Signed out of the preview</h1>
        <p>Sample changes have been cleared. Your live session is unchanged.</p>
        <button
          autoFocus
          className="primary"
          onClick={() => {
            history.replaceState(null, "", "#Overview");
            setSignedIn(true);
          }}
        >
          Open a fresh preview
        </button>
      </main>
    </div>
  );
}
createRoot(document.querySelector("#root")).render(<Preview />);

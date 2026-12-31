import { Brand } from "../Brand";
import "@arcavin/themes/styles.css";
import { themeChoices, type Density, type Appearance } from "@arcavin/themes";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ThemeScope,
  useThemeVariables,
  Button,
  Choice,
  Field,
  Icon,
  Overlay,
  Actions,
  Tool,
  Status,
  paths,
  type SymbolName,
} from "@arcavin/themes/react";
import "./gallery.css";

const tones = {
  "In progress": "info",
  "In review": "warn",
  Planning: "secondary",
  Complete: "success",
} as const;
type Stage = keyof typeof tones;
const leads = ["Mia Chen", "Eli Park", "Nora Davis", "Jon Bell", "Ava Reed"];
type Project = {
  name: string;
  stage: Stage;
  lead: string;
  budget: number;
  progress: number;
};
const projects: Project[] = [
  {
    name: "Spring collection",
    stage: "In progress",
    lead: "Mia Chen",
    budget: 12400,
    progress: 65,
  },
  {
    name: "Wayfinding system",
    stage: "In review",
    lead: "Eli Park",
    budget: 8500,
    progress: 90,
  },
  {
    name: "Annual report",
    stage: "In progress",
    lead: "Nora Davis",
    budget: 6200,
    progress: 45,
  },
  {
    name: "Packaging refresh",
    stage: "Planning",
    lead: "Jon Bell",
    budget: 9600,
    progress: 10,
  },
  {
    name: "Identity guidelines",
    stage: "Complete",
    lead: "Ava Reed",
    budget: 4200,
    progress: 100,
  },
];
const blank: Project = {
  name: "",
  stage: "Planning",
  lead: "Mia Chen",
  budget: 0,
  progress: 0,
};
const nav = {
  Grid: "table",
  Buttons: "pointer",
  Inputs: "input",
  Overlays: "layers",
  Feedback: "stage",
  Colors: "palette",
  Typography: "text",
  Spacing: "fields",
  Icons: "grid",
} as const;
const densities = ["Compact", "Standard", "Comfortable"] as const;
const themes = ["Light", "Dark", "System"] as const;
const colorNames = [
  "accent",
  "ink",
  "muted",
  "line",
  "canvas",
  "success",
  "info",
  "warn",
  "danger",
  "secondary",
];
function Foundations() {
  const values = useThemeVariables();
  return (
    <>
      <section id="Colors" className="full">
        <h2>Colors</h2>
        <div className="palette">
          {colorNames.map((n) => (
            <div key={n}>
              <div style={{ background: "var(--" + n + ")" }} />
              {n}
              <code>{values["--" + n]}</code>
            </div>
          ))}
        </div>
      </section>
      <section id="Typography">
        <h2>Typography</h2>
        <div className="box stack">
          {["title", "section", "body", "small", "caption"].map((s, i) => (
            <div key={s} className="row">
              <span
                style={{
                  fontSize: "var(--" + s + ")",
                  fontWeight: i < 2 ? 650 : 400,
                }}
              >
                Project overview
              </span>
              <code>
                {s} · {values["--" + s]}
              </code>
            </div>
          ))}
        </div>
      </section>
      <section id="Spacing">
        <h2>Spacing</h2>
        <div className="box stack">
          {[1, 2, 3, 4, 5, 6, 8].map((n) => (
            <div key={n} className="line">
              <code>space-{n}</code>
              <i style={{ width: "var(--space-" + n + ")" }} />
              {values["--space-" + n]}
            </div>
          ))}
        </div>
      </section>
      <section id="Icons" className="full">
        <h2>Icons</h2>
        <div className="box symbols">
          {(Object.keys(paths) as SymbolName[]).map((k) => (
            <span key={k}>
              <Icon name={k} size={20} />
              {k}
            </span>
          ))}
        </div>
      </section>
    </>
  );
}
function Gallery() {
  const [palette, setPalette] = useState("arcavin-classic");
  const [theme, setTheme] = useState<(typeof themes)[number]>("Light"),
    [density, setDensity] = useState<(typeof densities)[number]>("Compact");
  const [rows, setRows] = useState(projects),
    [selected, select] = useState<number[]>([1]);
  const [editor, edit] = useState<number | null>(null),
    [confirm, ask] = useState(false);
  const [name, setName] = useState("Northline Studio"),
    [busy, setBusy] = useState(false),
    [message, notify] = useState("Ready for changes");
  const [section, setSection] = useState("Grid");
  const [stale, setStale] = useState(true);
  const [invalid, setInvalid] = useState(false);
  const draft = rows[editor ?? -1] ?? blank;
  const open = (i: number) => {
    setInvalid(false);
    edit(i);
  };
  function save() {
    setBusy(true);
    notify("Saving changes…");
    setTimeout(() => {
      setBusy(false);
      notify("Changes saved in this demo");
    }, 850);
  }
  useEffect(() => {
    const track = () => {
      const elements = Object.keys(nav).map(
        (id) => document.getElementById(id)!,
      );
      setSection(
        elements.filter((el) => el.getBoundingClientRect().top < 140).at(-1)
          ?.id ?? "Grid",
      );
    };
    window.addEventListener("scroll", track);
    return () => window.removeEventListener("scroll", track);
  }, []);
  return (
    <ThemeScope
      className="gallery"
      id={palette}
      appearance={theme.toLowerCase() as Appearance}
      density={density.toLowerCase() as Density}
    >
      <aside>
        <div className="brand">
          <Brand />
        </div>
        <nav aria-label="Gallery">
          {Object.entries(nav).map(([id, icon], i) => (
            <div key={id}>
              {(i === 0 || i === 5) && (
                <h3>{i ? "Foundations" : "Components"}</h3>
              )}
              <a
                href={"#" + id}
                onClick={() => setSection(id)}
                aria-current={section === id ? "location" : undefined}
              >
                <Icon name={icon} />
                {id === "Grid" ? "Data grid" : id}
              </a>
            </div>
          ))}
        </nav>
        <Button kind="quiet" icon="reset" onClick={() => ask(true)}>
          Reset examples
        </Button>
      </aside>
      <main>
        <header className="row">
          <div className="line">
            <span className="prefix">Studio</span>
            <Icon name="right" />
            <strong>Design system</strong>
          </div>
          <div className="line theme-controls">
            <select
              aria-label="Theme"
              value={palette}
              onChange={(e) => setPalette(e.target.value)}
            >
              {themeChoices.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <Choice
              label="Appearance"
              values={themes}
              value={theme}
              change={setTheme}
              icons={{ Light: "sun", Dark: "moon" }}
            />
          </div>
        </header>
        <div className="sheet">
          <section id="Grid" className="full">
            <div className="row heading">
              <div>
                <h1>Data grid</h1>
                <p>
                  Compare row heights or open a project to edit the sample data.
                </p>
              </div>
              <Choice
                label="Row density"
                values={densities}
                value={density}
                change={setDensity}
              />
            </div>
            <div className="box gridbox">
              <div className="row tools">
                <div className="line">
                  <Icon name="table" />
                  <strong>Projects</strong>
                  <small>{rows.length}</small>
                </div>
                <Button
                  icon="plus"
                  kind="primary"
                  onClick={() => open(rows.length)}
                >
                  New record
                </Button>
              </div>
              <div
                className="scroll"
                tabIndex={0}
                role="region"
                aria-label="Project preview"
              >
                <table className="r-table">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="Select all"
                          checked={selected.length === rows.length}
                          ref={(el) => {
                            if (el)
                              el.indeterminate =
                                selected.length > 0 &&
                                selected.length < rows.length;
                          }}
                          onChange={(e) =>
                            select(
                              e.target.checked ? rows.map((_, i) => i) : [],
                            )
                          }
                        />
                      </th>
                      {(
                        ["text", "stage", "owner", "money", "percent"] as const
                      ).map((k, i) => (
                        <th key={k}>
                          <Icon name={k} size={15} />
                          {
                            ["Project", "Status", "Lead", "Budget", "Progress"][
                              i
                            ]
                          }
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i} data-selected={selected.includes(i)}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selected.includes(i)}
                            aria-label={"Select " + r.name}
                            onChange={(e) =>
                              select(
                                e.target.checked
                                  ? [...selected, i]
                                  : selected.filter((x) => x !== i),
                              )
                            }
                          />
                        </td>
                        <td>
                          <button className="project" onClick={() => open(i)}>
                            {r.name}
                          </button>
                        </td>
                        <td>
                          <Status tone={tones[r.stage]}>{r.stage}</Status>
                        </td>
                        <td>
                          <span
                            className="initial"
                            data-tone={
                              [
                                "success",
                                "info",
                                "warn",
                                "secondary",
                                "danger",
                              ][leads.indexOf(r.lead)]
                            }
                          >
                            {r.lead.split(" ").map((w) => w[0])}
                          </span>
                          {r.lead}
                        </td>
                        <td>${r.budget.toLocaleString("en-US")}</td>
                        <td>
                          <span className="meter">
                            <i style={{ width: r.progress + "%" }} />
                          </span>
                          {r.progress}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="row summary">
                <span aria-live="polite">{selected.length} selected</span>
                <span>
                  Total budget{" "}
                  <strong>
                    $
                    {rows
                      .reduce((n, r) => n + r.budget, 0)
                      .toLocaleString("en-US")}
                  </strong>
                </span>
              </div>
            </div>
          </section>
          <section id="Buttons">
            <h2>Buttons & menus</h2>
            <div className="box stack">
              <div className="line">
                <Button
                  kind="primary"
                  icon="plus"
                  onClick={() => open(rows.length)}
                >
                  New record
                </Button>
                <Button
                  disabled={busy || !name.trim()}
                  aria-busy={busy}
                  onClick={save}
                >
                  {busy ? "Saving…" : "Save"}
                </Button>
                <Actions
                  label="More"
                  items={{
                    "Edit first project": () => open(0),
                    "Clear selection": () => select([]),
                    "Reset examples": () => ask(true),
                  }}
                />
              </div>
              <div className="line">
                <Button kind="danger" onClick={() => ask(true)}>
                  Reset
                </Button>
                <Button disabled>Disabled</Button>
                <Tool
                  icon="edit"
                  label="Edit first project"
                  action={() => open(0)}
                />
              </div>
              <p role="status">{message}</p>
            </div>
          </section>
          <section id="Inputs">
            <h2>Inputs</h2>
            <div className="box stack">
              <Field
                label="Workspace name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                error={!name.trim() ? "Enter a workspace name." : undefined}
              />
              <Field
                label="Source ID · read only"
                readOnly
                value="source_024"
              />
            </div>
          </section>
          <section id="Overlays">
            <h2>Overlays</h2>
            <div className="box stack">
              <p>
                Use a drawer for detailed edits and a dialog to confirm a reset.
              </p>
              <div className="line">
                <Button onClick={() => open(0)} icon="edit">
                  Record drawer
                </Button>
                <Button onClick={() => ask(true)}>Reset dialog</Button>
              </div>
            </div>
          </section>
          <section id="Feedback">
            <h2>Feedback</h2>
            <div className="box stack">
              <div className="line">
                <Status tone="success">Saved</Status>
                <Status tone="info">Pending</Status>
                <Status tone="danger">Failed</Status>
              </div>
              <div className="row" role="status">
                <Status tone={stale ? "warn" : "success"}>
                  {stale ? "Stale data" : "Up to date"}
                </Status>
                <Button icon="reset" onClick={() => setStale(!stale)}>
                  {stale ? "Retry" : "Simulate outage"}
                </Button>
              </div>
            </div>
          </section>
          <Foundations />
          <footer className="full">
            Local examples · Changes reset on reload
          </footer>
        </div>
      </main>
      {confirm && (
        <Overlay title="Reset examples?" close={() => ask(false)}>
          <p>Restore the sample projects and discard local edits.</p>
          <div className="line end">
            <Button onClick={() => ask(false)}>Cancel</Button>
            <Button
              kind="danger"
              onClick={() => {
                setRows(projects);
                select([1]);
                setName("Northline Studio");
                setStale(true);
                notify("Ready for changes");
                ask(false);
              }}
            >
              Reset data
            </Button>
          </div>
        </Overlay>
      )}
      {editor !== null && (
        <Overlay
          drawer
          title={rows[editor] ? "Edit project" : "New project"}
          close={() => edit(null)}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget),
                project = String(d.get("name")).trim();
              if (!project) {
                setInvalid(true);
                return;
              }
              const next = [...rows];
              next[editor] = {
                name: project,
                stage: d.get("stage") as Stage,
                lead: String(d.get("lead")),
                budget: Number(d.get("budget")),
                progress: Number(d.get("progress")),
              };
              setRows(next);
              edit(null);
            }}
          >
            <Field
              label="Project"
              name="name"
              defaultValue={draft.name}
              maxLength={48}
              error={invalid ? "Enter a project name." : undefined}
              onChange={() => setInvalid(false)}
            />
            <label className="r-field">
              Status
              <select name="stage" defaultValue={draft.stage}>
                {Object.keys(tones).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label className="r-field">
              Lead
              <select name="lead" defaultValue={draft.lead}>
                {leads.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <Field
              label="Budget ($)"
              name="budget"
              type="number"
              required
              min={0}
              max={9999999}
              defaultValue={draft.budget}
            />
            <Field
              label="Progress (%)"
              name="progress"
              type="number"
              required
              min={0}
              max={100}
              defaultValue={draft.progress}
            />
            <div className="line end">
              <Button onClick={() => edit(null)}>Cancel</Button>
              <Button type="submit" kind="primary">
                Save project
              </Button>
            </div>
          </form>
        </Overlay>
      )}
    </ThemeScope>
  );
}
createRoot(document.getElementById("root")!).render(<Gallery />);

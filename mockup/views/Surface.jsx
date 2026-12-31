import React from "react";
import { Icon } from "@arcavin/themes/react";
const colors = [
  "#174f55",
  "#9d492b",
  "#343f67",
  "#594759",
  "#3c5435",
  "#803833",
];
function Cover({ b, i }) {
  return (
    <div className="cover" style={{ background: colors[i % 6] }}>
      <strong>{b.Title}</strong>
      <svg aria-hidden="true" viewBox="0 0 160 90">
        <circle
          fill="#ffe2a1"
          cx={35 + ((i * 19) % 90)}
          cy={28 + (i % 4) * 5}
          r={20 + (i % 5) * 2}
        />
        {Array.from({ length: 9 }, (_, j) => (
          <path
            key={j}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            d={`M0 ${45 + j * 5} Q40 ${i % 2 ? 5 + j * 6 : 80 + j * 3} 80 ${45 + j * 5} T160 ${45 + j * 5}`}
          />
        ))}
      </svg>
      <span>{b.Author}</span>
    </div>
  );
}
export function Surface({ view, rows, visible, books, inspect }) {
  if (!rows.length)
    return (
      <p className="empty">
        No matching records. Try another filter or search.
      </p>
    );
  const group = view.type === "Board" ? view.lane : view.group;
  const groups = group
    ? Object.entries(Object.groupBy(rows, (b) => b[group]))
    : [["", rows]];
  const card = (b) => (
    <button key={b.Title} onClick={() => inspect(b)} className="card">
      {view.type === "Gallery" ? (
        <Cover b={b} i={books.indexOf(b)} />
      ) : (
        <strong>{b.Title}</strong>
      )}
      <span>
        {visible
          .filter(
            (k) =>
              k !== "Title" &&
              !(view.type === "Gallery" && k === "Author") &&
              !(view.type === "Board" && k === group),
          )
          .map((k) => b[k])
          .join(" · ")}
      </span>
    </button>
  );
  const days = Array.from({ length: 30 }, (_, i) => i + 1);
  switch (view.type) {
    case "Gallery":
      return (
        <div
          className="gallery"
          style={{
            "--size": { Small: 140, Medium: 184, Large: 240 }[view.size] + "px",
          }}
        >
          {rows.map(card)}
        </div>
      );
    case "Board":
      return (
        <div className="board">
          {groups.map(([name, list]) => (
            <div key={name}>
              <header>
                {name}
                <span className="meta">{list.length}</span>
              </header>
              {list.map(card)}
            </div>
          ))}
        </div>
      );
    case "Calendar":
      return (
        <>
          <h2>June 2026 · {view.date}</h2>
          <div className="scroll">
            <div className="calendar">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
                <strong key={d}>{d}</strong>
              ))}
              {days.map((d) => (
                <div key={d}>
                  {d}
                  {rows
                    .filter((b) => Number(b[view.date].slice(-2)) === d)
                    .map((b) => (
                      <button key={b.Title} onClick={() => inspect(b)}>
                        {b.Title}
                      </button>
                    ))}
                </div>
              ))}
            </div>
          </div>
        </>
      );
    case "Timeline":
      return (
        <>
          <h2>June 2026</h2>
          <div className="scroll">
            <div className="timeline">
              <strong>Title</strong>
              {days.map((d) => (
                <span key={d}>{d}</span>
              ))}
              {rows.map((b, i) => (
                <React.Fragment key={b.Title}>
                  <button
                    style={{ gridRow: i + 2, gridColumn: 1 }}
                    onClick={() => inspect(b)}
                  >
                    {b.Title}
                  </button>
                  <button
                    className="range"
                    aria-label={b.Title + " " + b.Start + " to " + b.Finish}
                    style={{
                      gridRow: i + 2,
                      gridColumn:
                        Number(b.Start.slice(-2)) +
                        1 +
                        " / " +
                        (Number(b.Finish.slice(-2)) + 2),
                    }}
                    onClick={() => inspect(b)}
                  >
                    {Number(b.Start.slice(-2))} – {Number(b.Finish.slice(-2))}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
        </>
      );
    default:
      return (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {visible.map((k) => (
                  <th key={k}>
                    <header>
                      <Icon
                        name={
                          typeof books[0][k] === "number"
                            ? "number"
                            : ["Start", "Finish"].includes(k)
                              ? "date"
                              : "text"
                        }
                      />
                      {k}
                    </header>
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map(([name, list]) => (
              <tbody key={name}>
                {group && (
                  <tr>
                    <th colSpan={visible.length}>
                      {name} · {list.length}
                    </th>
                  </tr>
                )}
                {list.map((b) => (
                  <tr key={b.Title} onClick={() => inspect(b)}>
                    {visible.map((k) => (
                      <td key={k}>
                        {k === "Title" ? (
                          <button>{b[k]}</button>
                        ) : k === "Status" ? (
                          <span className="status" data-state={b.Status}>
                            {b.Status}
                          </span>
                        ) : (
                          b[k]
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      );
  }
}

import React, { useState, useRef, useEffect } from "react";
import { Icon } from "@arcavin/themes/react";

export function Grid({
  name,
  source,
  views,
  index,
  choose,
  update,
  create,
  Modal,
  mirrored,
}) {
  const [headers, records] = source;
  const view = views[index];
  const {
    sort = -1,
    descending = false,
    group = -1,
    filter = -1,
    value = "",
    hidden = [],
  } = view;
  const [q, search] = useState(""),
    [panel, show] = useState(""),
    [detail, inspect] = useState(null);
  const tabs = useRef(null);
  const [width, setWidth] = useState(900);
  React.useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    );
    observer.observe(tabs.current.parentElement);
    return () => observer.disconnect();
  }, []);
  const capacity =
    width < 305
      ? 1
      : width < 480
        ? 2
        : width < 640
          ? 3
          : Math.floor((width - 150) / 120);
  const overflow = views.length > capacity;
  const visible = (i) =>
    !overflow || i === index || i < capacity - (index >= capacity ? 1 : 0);
  useEffect(() => {
    tabs.current
      .querySelector("[aria-selected=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    search("");
    show("");
  }, [index]);
  const columns = headers.map((_, i) => i).filter((i) => !hidden.includes(i));
  const matches = records.filter(
    (row) =>
      (filter < 0 || String(row[filter]) === value) &&
      columns.some((i) =>
        String(row[i]).toLowerCase().includes(q.trim().toLowerCase()),
      ),
  );
  const compare = (a, b, i) =>
    String(a[i]).localeCompare(String(b[i]), undefined, { numeric: true });
  matches.sort(
    (a, b) =>
      (group >= 0 && compare(a, b, group)) ||
      (sort >= 0 ? compare(a, b, sort) * (descending ? -1 : 1) : 0),
  );
  const options = headers.map((h, i) => (
    <option key={h} value={i}>
      {h}
    </option>
  ));
  const values = (i) => [...new Set(records.map((r) => String(r[i])))].sort();
  const tools = {
    Filter: ["filter", filter >= 0 ? value : null],
    Sort: ["sort", sort >= 0 ? headers[sort] : null],
    Group: ["group", group >= 0 ? headers[group] : null],
    Fields: ["fields", hidden.length ? columns.length + " shown" : null],
  };
  return (
    <>
      <div className="strip">
        <div
          className="tabs"
          role="tablist"
          aria-label="Table views"
          ref={tabs}
          onKeyDown={(e) => {
            const next = {
              ArrowRight: (index + 1) % views.length,
              ArrowLeft: (index + views.length - 1) % views.length,
              Home: 0,
              End: views.length - 1,
            }[e.key];
            if (typeof next === "number") {
              e.preventDefault();
              choose(next);
              requestAnimationFrame(() =>
                tabs.current?.children[next]?.focus(),
              );
            }
          }}
        >
          {views.map((v, i) => (
            <button
              hidden={!visible(i)}
              title={v.title}
              id={"tab" + i}
              key={v.title}
              role="tab"
              aria-controls="grid"
              tabIndex={index === i ? 0 : -1}
              aria-selected={index === i}
              onClick={() => choose(i)}
            >
              {v.title}
            </button>
          ))}
        </div>
        {overflow && (
          <label className="switchview" title="All views">
            <Icon name="down" size={16} />
            <select
              aria-label="All views"
              value={index}
              onChange={(e) => choose(+e.target.value)}
            >
              {views.map((v, i) => (
                <option key={v.title} value={i}>
                  {v.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="newview" onClick={create}>
          <Icon name="plus" size={16} />
          New view
        </button>
      </div>
      <div role="tabpanel" id="grid" aria-labelledby={"tab" + index}>
        <div className="controls">
          {Object.entries(tools).map(([k, [icon, info]]) => (
            <button
              key={k}
              aria-expanded={panel === k}
              className={info ? "applied" : ""}
              onClick={() => show(panel === k ? "" : k)}
            >
              <Icon name={icon} size={16} />
              {k}
              {info && (
                <span>
                  {info}
                  {k === "Sort" ? (descending ? " ↓" : " ↑") : ""}
                </span>
              )}
            </button>
          ))}
          <label className="search">
            <Icon name="search" size={16} />
            <input
              type="search"
              value={q}
              onChange={(e) => search(e.target.value)}
              placeholder="Find records"
              aria-label="Find records"
            />
          </label>
        </div>
        {panel && (
          <div
            className="editline"
            onKeyDown={(e) => {
              if (e.key === "Escape") show("");
            }}
          >
            {panel === "Filter" && (
              <>
                <select
                  aria-label="Filter field"
                  value={filter}
                  onChange={(e) => {
                    const i = +e.target.value;
                    update({ filter: i, value: i < 0 ? "" : values(i)[0] });
                  }}
                >
                  <option value={-1}>No filter</option>
                  {options}
                </select>
                {filter >= 0 && (
                  <>
                    is
                    <select
                      aria-label="Filter value"
                      value={value}
                      onChange={(e) => update({ value: e.target.value })}
                    >
                      {values(filter).map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </>
                )}
              </>
            )}
            {panel === "Sort" && (
              <>
                <select
                  aria-label="Sort field"
                  value={sort}
                  onChange={(e) => update({ sort: +e.target.value })}
                >
                  <option value={-1}>No sorting</option>
                  {options}
                </select>
                {sort >= 0 && (
                  <select
                    aria-label="Direction"
                    value={+descending}
                    onChange={(e) => update({ descending: !!+e.target.value })}
                  >
                    <option value={0}>Ascending</option>
                    <option value={1}>Descending</option>
                  </select>
                )}
              </>
            )}
            {panel === "Group" && (
              <select
                aria-label="Group by"
                value={group}
                onChange={(e) => update({ group: +e.target.value })}
              >
                <option value={-1}>No grouping</option>
                {options}
              </select>
            )}
            {panel === "Fields" &&
              headers.map((h, i) => (
                <label key={h}>
                  <input
                    type="checkbox"
                    disabled={!i}
                    checked={!hidden.includes(i)}
                    onChange={() =>
                      update({
                        hidden: hidden.includes(i)
                          ? hidden.filter((x) => x !== i)
                          : [...hidden, i],
                      })
                    }
                  />
                  {h}
                </label>
              ))}
            <button onClick={() => show("")}>Done</button>
          </div>
        )}
        <div
          className="scroll"
          tabIndex={0}
          role="region"
          aria-label={name + " records"}
        >
          <table>
            <thead>
              <tr>
                <th className="ordinal">#</th>
                {columns.map((i) => (
                  <th
                    key={i}
                    aria-sort={
                      sort === i
                        ? descending
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                  >
                    <button
                      onClick={() =>
                        update({
                          sort: i,
                          descending: sort === i ? !descending : false,
                        })
                      }
                    >
                      <Icon
                        size={15}
                        name={
                          typeof records[0]?.[i] === "number"
                            ? "number"
                            : "text"
                        }
                      />
                      {headers[i]}
                      {sort === i ? (
                        descending ? (
                          "↓"
                        ) : (
                          "↑"
                        )
                      ) : (
                        <Icon name="down" size={13} />
                      )}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matches.map((r, j) => (
                <React.Fragment key={r.join("|")}>
                  {group >= 0 && (!j || matches[j - 1][group] !== r[group]) && (
                    <tr className="grouphead">
                      <th colSpan={columns.length + 1}>{r[group]}</th>
                    </tr>
                  )}
                  <tr onClick={() => inspect(r)}>
                    <td className="ordinal">{j + 1}</td>
                    {columns.map((i) => (
                      <td key={i}>
                        {i ? (
                          r[i]
                        ) : (
                          <button onClick={() => inspect(r)}>{r[i]}</button>
                        )}
                      </td>
                    ))}
                  </tr>
                </React.Fragment>
              ))}
            </tbody>
          </table>
          {!matches.length && (
            <p className="empty">
              {records.length ? "No matching records" : "No records yet"}
              {records.length > 0 && (
                <button
                  onClick={() => {
                    search("");
                    update({ filter: -1 });
                  }}
                >
                  Clear search and filter
                </button>
              )}
            </p>
          )}
        </div>
        <div className="foot" role="status">
          {matches.length} {matches.length === 1 ? "record" : "records"} ·{" "}
          {columns.length} fields {mirrored && " · Read-only source fields"}
        </div>
      </div>
      {detail && (
        <Modal title={detail[0]} close={() => inspect(null)}>
          <dl>
            {headers.slice(1).map((h, i) => (
              <React.Fragment key={h}>
                <dt>{h}</dt>
                <dd>{detail[i + 1]}</dd>
              </React.Fragment>
            ))}
          </dl>
        </Modal>
      )}
    </>
  );
}

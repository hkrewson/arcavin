import { flushSync } from "react-dom";
import { useState, useRef, useEffect } from "react";

const functions = [
  ["IF", "condition, yes, no", "Zero or blank selects the last argument."],
  ["COALESCE", "value, …", "First nonblank value, including zero."],
  ["ISBLANK", "value", "1 for blank, 0 otherwise."],
  [
    "ROUND",
    "value, places",
    "Round ties away from zero. Places must be an integer from −18 to 18.",
  ],
  ["ABS", "value", "Distance from zero."],
  ["CEIL", "value", "Round up to an integer."],
  ["FLOOR", "value", "Round down to an integer."],
  ["MOD", "value, divisor", "Remainder with the sign of the first argument."],
  ["SUM", "value, …", "Add nonblank values."],
  ["AVERAGE", "value, …", "Mean of nonblank values."],
  ["MIN", "value, …", "Smallest nonblank value."],
  ["MAX", "value, …", "Largest nonblank value."],
  ["COUNT", "value, …", "Number of nonblank arguments."],
] as const;
const calls = functions.map(([name, args, help]) => ({
  text: name + "()",
  kind: args,
  help,
}));
type Choice = { text: string; kind: string; help?: string };

// Scan references before words so a space or escaped brace in a label stays in the same token.
function prefix(text: string) {
  return (
    text.match(
      /(?:\$(?:[a-z]+\.)?)?\{(?:\\.|[^{}\\])*?$|\$[a-z]*\.?$|[a-z]+$/i,
    )?.[0] ?? ""
  );
}
export function ExpressionEditor({
  value,
  change,
  validate,
  children,
  disabled,
  references,
}: {
  value: string;
  change: (value: string) => void;
  validate: () => void;
  children: React.ReactNode;
  disabled: boolean;
  references: (Choice & { numeric: boolean })[];
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [scope, setScope] = useState("");
  const [search, setSearch] = useState("");
  const matches = references.filter(
    (r) =>
      r.text.startsWith(scope) &&
      r.text.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const [range, setRange] = useState<{ start: number; end: number }>();
  const [index, setIndex] = useState(0);
  const [fn, setFn] = useState(3);
  const query = range ? value.slice(range.start, range.end).toLowerCase() : "";
  const choices =
    range && !disabled
      ? [...calls, ...references.filter((r) => r.numeric)].filter((c) => {
          const key = c.text.toLowerCase();
          if (query.startsWith("{"))
            return key.startsWith("{") && key.slice(1).includes(query.slice(1));
          if (query.startsWith("$"))
            return (
              key.startsWith("$") &&
              (key.startsWith(query) || key.includes(query.slice(1)))
            );
          return (
            !query ||
            key.startsWith(query) ||
            key.replace(/^[^{]*\{/, "").includes(query)
          );
        })
      : [];
  // Rank a prefix ahead of a match in the middle of a longer name.
  choices.sort(
    (a, b) =>
      Number(b.text.toLowerCase().startsWith(query)) -
      Number(a.text.toLowerCase().startsWith(query)),
  );
  const selected = choices[index];
  useEffect(() => {
    if (selected)
      document
        .getElementById("completion-" + index)
        ?.scrollIntoView({ block: "nearest" });
  }, [index, query, !!selected]);
  function suggest(area: HTMLTextAreaElement, force = false) {
    const end = area.selectionStart;
    const match = prefix(area.value.slice(0, end));
    setIndex(0);
    setRange(
      (force || match) && end === area.selectionEnd
        ? { start: end - match.length, end }
        : undefined,
    );
  }
  function insert(text: string, call = false, complete = false) {
    const area = editor.current;
    if (!area) return;
    const start = complete && range ? range.start : area.selectionStart;
    let end = area.selectionEnd;
    if (complete) {
      const tail = value.slice(end);
      if (call) {
        end += tail.match(/^[a-z]+/i)?.[0].length ?? 0;
        if (value[end] === "(") text = text.slice(0, -2);
      } else if (query.includes("{")) {
        end += tail.match(/^(?:\\.|[^{}\\])*\}/)?.[0].length ?? 0;
      }
    }
    const pos =
      start + text.length + (call ? (text.endsWith("()") ? -1 : 1) : 0);
    flushSync(() => change(value.slice(0, start) + text + value.slice(end)));
    setRange(undefined);
    area.focus();

    area.setSelectionRange(pos, pos);
  }
  function choose(item: Choice) {
    if (item.help) setFn(calls.indexOf(item as (typeof calls)[number]));
    insert(item.text, !!item.help, true);
  }
  return (
    <>
      <label htmlFor="formula-expression">Expression</label>
      <div className="expression-box">
        <textarea
          ref={editor}
          id="formula-expression"
          value={value}
          maxLength={4096}
          disabled={disabled}
          aria-describedby="formula-hint"
          aria-autocomplete="list"
          aria-controls={selected ? "completions" : undefined}
          aria-activedescendant={selected ? "completion-" + index : undefined}
          placeholder="IF({Quantity} > 0, {Cost} / {Quantity}, 0)"
          onChange={(e) => {
            change(e.target.value);
            suggest(e.currentTarget);
          }}
          onClick={() => setRange(undefined)}
          onBlur={() => setRange(undefined)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              setRange(undefined);
              validate();
              return;
            }
            if (e.ctrlKey && e.code === "Space") {
              e.preventDefault();
              suggest(e.currentTarget, true);
              return;
            }
            if (!selected) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setIndex(
                (index + (e.key === "ArrowDown" ? 1 : -1) + choices.length) %
                  choices.length,
              );
            } else if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
              e.preventDefault();
              choose(selected);
            } else if (
              ["Escape", "ArrowLeft", "ArrowRight", "Home", "End"].includes(
                e.key,
              )
            )
              setRange(undefined);
          }}
        />
        {selected && (
          <div
            className="completions"
            id="completions"
            role="listbox"
            aria-label="Suggestions"
          >
            {choices.map((c, i) => (
              <div
                role="option"
                key={c.text}
                id={"completion-" + i}
                aria-selected={index === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(c)}
              >
                <code>{c.text}</code>
                <span>{c.kind}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <p id="formula-hint" className="formula-intro">
        Type {"{"} for fields, $ for variables or a function name. Ctrl+Space
        shows all. Use ↑ ↓ and Enter to insert, Esc to dismiss. Ctrl or ⌘ +
        Enter previews.
      </p>
      {children}
      <div className="reference-picker">
        <label htmlFor="insert-function">Function</label>
        <div className="function-picker">
          <select
            id="insert-function"
            value={fn}
            onChange={(e) => setFn(Number(e.target.value))}
          >
            {functions.map(([name, args], i) => (
              <option key={name} value={i}>
                {name}({args})
              </option>
            ))}
          </select>
          <button
            type="button"
            className="quiet"
            disabled={disabled}
            onClick={() => insert(calls[fn]!.text, true)}
          >
            Insert {functions[fn]![0]}
          </button>
        </div>
        <p className="formula-intro">{calls[fn]!.help}</p>
        <label htmlFor="reference-search">Insert a field or variable</label>
        <input
          id="reference-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search references"
        />
        <div
          className="reference-scope"
          role="group"
          aria-label="Reference scope"
        >
          {Object.entries({
            "": "All",
            "{": "Fields",
            "$table.": "Table",
            "$dataset.": "Dataset",
            "$global.": "Global",
          }).map(([key, title]) => (
            <button
              key={key}
              type="button"
              aria-pressed={scope === key}
              onClick={() => setScope(key)}
            >
              {title}
            </button>
          ))}
        </div>
        <div className="reference-buttons">
          {!matches.length && <span>No matching references</span>}
          {matches.map((r) => (
            <button
              type="button"
              className="reference-token"
              key={r.text}
              disabled={!r.numeric || disabled}
              title={r.kind}
              onClick={() => insert(r.text)}
            >
              {r.text}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

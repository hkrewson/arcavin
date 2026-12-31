import type { FieldView, SummaryBlock, SummaryResult } from "@arcavin/api-client";
import { move } from "./layout";
import "./summaries.css";

type Kind = SummaryBlock["kind"];
const titles: Record<Kind, string> = {
  count: "Record count",
  sum: "Sum",
  average: "Average",
  minimum: "Minimum",
  maximum: "Maximum",
  bars: "Bar chart",
};
const kinds = Object.keys(titles) as Kind[];
function choices(fields: FieldView[], kind: Kind) {
  if (kind === "count") return [];
  return fields.filter((f) =>
    (kind === "bars"
      ? ["text", "single_select", "checkbox", "rating", "date"]
      : ["decimal", "currency", "percent", "rating", "formula"]
    ).includes(f.kind),
  );
}

export function SummaryPicker({
  blocks,
  fields,
  change,
}: {
  blocks: SummaryBlock[];
  fields: FieldView[];
  change: (blocks: SummaryBlock[]) => void;
}) {
  const save = change;
  return (
    <section className="pb-editor" aria-label="Summary blocks">
      <strong>View summaries</strong>
      <small>Across all matching records, including other pages.</small>
      {blocks.map((block, index) => {
        const options = choices(fields, block.kind);
        const update = (next: SummaryBlock) =>
          save(blocks.map((b, i) => (i === index ? next : b)));
        return (
          <div className="pb-field summary-option" key={index}>
            <div className="pb-row">
              <strong>Block {index + 1}</strong>
              <button
                aria-label={`Move block ${index + 1} up`}
                disabled={!index}
                onClick={() => save(move(blocks, index, index - 1))}
              >
                ↑
              </button>
              <button
                aria-label={`Move block ${index + 1} down`}
                disabled={index === blocks.length - 1}
                onClick={() => save(move(blocks, index, index + 1))}
              >
                ↓
              </button>
            </div>
            <select
              aria-label={`Block ${index + 1} type`}
              value={block.kind}
              onChange={(e) => {
                const kind = e.target.value as Kind;
                const list = choices(fields, kind);
                const field = list.find((f) => f.id === block.field) ?? list[0];
                update(field ? { kind, field: field.id } : { kind });
              }}
            >
              {kinds.map((k) => (
                <option
                  key={k}
                  value={k}
                  disabled={k !== "count" && !choices(fields, k).length}
                >
                  {titles[k]}
                </option>
              ))}
            </select>
            {block.kind !== "count" && (
              <select
                aria-label={`Block ${index + 1} field`}
                value={block.field ?? ""}
                onChange={(e) => update({ ...block, field: e.target.value })}
              >
                {options.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                    {f.kind === "formula" ? " · Formula" : ""}
                  </option>
                ))}
              </select>
            )}
            <button
              className="quiet"
              aria-label={`Remove block ${index + 1}`}
              onClick={() => save(blocks.filter((_, i) => i !== index))}
            >
              Remove
            </button>
          </div>
        );
      })}
      <button
        className="quiet"
        disabled={blocks.length >= 8}
        onClick={() => save([...blocks, { kind: "count" }])}
      >
        Add summary
      </button>
    </section>
  );
}

function Bars({ result }: { result: SummaryResult }) {
  const bars = result.bars.map((b) => ({
    label: b.label ?? "(Blank)",
    count: b.count,
  }));
  if (result.other) bars.push({ label: "Other groups", count: result.other });
  if (!bars.length) return <p>No matching records</p>;
  const max = Math.max(...bars.map((b) => b.count));
  return (
    <ul className="summary-bars">
      {bars.map((b, i) => (
        <li key={i}>
          <span>{b.label || "(Empty text)"}</span>
          <b>{b.count.toLocaleString()}</b>
          <div aria-hidden="true">
            <div style={{ width: (b.count / max) * 100 + "%" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Summaries({
  fields,
  blocks,
  results,
}: {
  fields: FieldView[];
  blocks: SummaryBlock[];
  results: SummaryResult[];
}) {
  return (
    <section aria-label="View summaries" className="summary-grid">
      {results.map((result, i) => {
        const block = blocks[i]!;
        const field = fields.find((f) => f.id === block.field);
        const chart = block.kind === "bars";
        const value = result.value;
        return (
          <article key={i} data-chart={chart}>
            <h3>
              {titles[block.kind]}
              {field && " · " + field.name}
            </h3>
            {chart ? (
              <Bars result={result} />
            ) : (
              <strong>
                {result.overflow
                  ? "Overflow"
                  : value == null
                    ? "—"
                    : (field?.kind === "currency"
                        ? field.options[0] + " "
                        : "") +
                      value +
                      (field?.kind === "percent" ? "%" : "")}
              </strong>
            )}
            <small>
              {field?.kind === "formula" && "Formula · "}
              {result.included === result.records
                ? "All " + result.records
                : result.included + " of " + result.records}{" "}
              matching records
              {result.calculation_pending &&
                " · Calculated live while the cache updates"}
              {result.errors > 0 && " · " + result.errors + " errors excluded"}
            </small>
          </article>
        );
      })}
    </section>
  );
}

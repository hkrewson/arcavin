import type { ViewPage } from "@arcavin/api-client";
import "./report-freshness.css";

type Report = NonNullable<ViewPage["grouped"]>;

function timestamp(value?: string | null) {
  return value ? (
    <time dateTime={value} title={value}>
      {new Date(value).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "medium",
      })}
    </time>
  ) : (
    "Unavailable"
  );
}

export function publicationLabel(report: Report) {
  if (report.paired_publication === true) return "Published together";
  if (report.paired_publication === false)
    return "Awaiting first paired publication";
  return "These mirrors refresh independently.";
}

export function ReportFreshness({ report }: { report: Report }) {
  const mirrors = report.mirrors;
  if (!mirrors?.length) return null;
  return (
    <section className="report-freshness" aria-label="Mirror publications">
      {mirrors.map((m) => (
        <div key={m.parent ? "parent" : "base"}>
          <strong>
            {m.parent ? "Parent" : "Base"} · {m.name}
          </strong>
          <span>Published {timestamp(m.published_at)}</span>
          <span>Captured {timestamp(m.captured_at)}</span>
        </div>
      ))}
      {mirrors.length > 1 && <small>{publicationLabel(report)}</small>}
    </section>
  );
}

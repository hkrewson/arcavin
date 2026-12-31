import type { FieldView, SaveInterface } from "@arcavin/api-client";

export type Layout = SaveInterface["layout"];
export type PageLayout = NonNullable<Layout["page"]>;
export type Section = PageLayout["sections"][number];

function pageLayout(
  page: Layout["page"],
  ids: Set<string>,
): PageLayout | undefined {
  if (!page || !Array.isArray(page.sections) || !page.sections.length) return;
  const remaining = new Set(ids);
  const sections: Section[] = [];
  for (const section of page.sections.slice(0, 16)) {
    if (
      !section ||
      !Array.isArray(section.fields) ||
      typeof section.heading !== "string"
    )
      continue;
    sections.push({
      heading: Array.from(section.heading.replace(/[\p{Cc}]/gu, ""))
        .slice(0, 80)
        .join(""),
      columns: section.columns === 2 ? 2 : 1,
      fields: section.fields.filter((id) => remaining.delete(id)),
    });
  }
  if (!sections.length) return;
  const paths = new Set<string>();
  const collections = Array.isArray(page.collections)
    ? page.collections
        .filter((link) => {
          if (
            !link ||
            typeof link.relationship_id !== "string" ||
            typeof link.children !== "boolean"
          )
            return false;
          const id = link.relationship_id + ":" + link.children;
          if (paths.has(id)) return false;
          paths.add(id);
          return true;
        })
        .slice(0, 8)
        .map(({ relationship_id, children }) => ({ relationship_id, children }))
    : [];
  return {
    position:
      page.position === "left" || page.position === "below"
        ? page.position
        : "right",
    sections,
    ...(collections.length ? { collections } : {}),
  };
}

// Resolve stored references against the current visible projection.
export function resolveLayout(value: unknown, fields: FieldView[]): Layout {
  const ids = new Set(fields.map((f) => f.id));
  const input =
    value && typeof value === "object" ? (value as Partial<Layout>) : {};
  const title =
    input.title && ids.has(input.title) ? input.title : (fields[0]?.id ?? "");
  const details = Array.isArray(input.details) ? input.details : [...ids];
  const page = pageLayout(input.page, ids);
  const visual = input.visual;
  const kind = (id: string) => fields.find((f) => f.id === id)?.kind;
  const valid =
    visual &&
    ((visual.kind === "gallery" &&
      (visual.cover == null || kind(visual.cover) === "attachment")) ||
      (visual.kind === "board" &&
        ["single_select", "checkbox"].includes(kind(visual.lane) ?? "")) ||
      (visual.kind === "calendar" && kind(visual.date) === "date") ||
      (visual.kind === "timeline" &&
        kind(visual.start) === "date" &&
        (visual.finish == null ||
          (visual.finish !== visual.start && kind(visual.finish) === "date"))));
  return {
    title,
    ...(valid ? { visual } : {}),
    ...(Array.isArray(input.panels) && input.panels.length
      ? {
          panels: input.panels
            .filter(
              (p) =>
                p?.config?.chart &&
                typeof p.config.chart.title === "string" &&
                typeof p.config.group_by === "string" &&
                typeof p.wide === "boolean",
            )
            .slice(0, 6),
        }
      : {}),
    details: [...new Set(details.filter((id) => id !== title && ids.has(id)))],
    mode: input.mode === "list" ? "list" : "cards",
    ...(Array.isArray(input.summaries) && input.summaries.length
      ? {
          summaries: input.summaries
            .filter(
              (b) => b && (b.kind === "count" || (b.field && ids.has(b.field))),
            )
            .slice(0, 8),
        }
      : {}),
    ...(page ? { page } : {}),
  };
}

export function move<T>(items: T[], from: number, to: number) {
  const result = items.slice();
  if (from >= 0 && to >= 0 && from < items.length && to < items.length) {
    result.splice(to, 0, result.splice(from, 1)[0]!);
  }
  return result;
}

import { Fragment, useEffect, useRef, useState } from "react";
import type { FieldView, RecordView } from "@arcavin/api-client";
import { fileValue, formatted } from "./tables/FieldValues";
import { galleryImage } from "./galleryImage";
import "./gallery.css";

export type GalleryOptions = {
  title?: string;
  cover?: string;
  details?: string[];
  large?: boolean;
  fit?: boolean;
};

function Cover({ value, fit }: { value: unknown; fit: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  const file = fileValue(value) ? value : null;
  const data = file?.data;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const box = host.current!;
    setFailed(false);
    if (!data) return;
    let active = true;
    let generation = 0;
    async function draw(encoded: string, version: number) {
      try {
        const image = galleryImage(encoded);
        if (!image) throw Error();
        const bitmap = await createImageBitmap(image);
        try {
          if (!active || generation !== version) return;
          const canvas = document.createElement("canvas");
          const scale = Math.min(
            1,
            800 / Math.max(bitmap.width, bitmap.height),
          );
          canvas.width = Math.max(1, Math.round(bitmap.width * scale));
          canvas.height = Math.max(1, Math.round(bitmap.height * scale));
          canvas
            .getContext("2d")!
            .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          canvas.setAttribute("aria-hidden", "true");
          box.replaceChildren(canvas);
        } finally {
          bitmap.close();
        }
      } catch {
        if (active && generation === version) {
          observer.disconnect();
          setFailed(true);
        }
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!active) return;
        generation++;
        if (entries.at(-1)?.isIntersecting) void draw(data, generation);
        else box.replaceChildren();
      },
      { rootMargin: "360px" },
    );
    observer.observe(box);
    return () => {
      active = false;
      observer.disconnect();
      box.replaceChildren();
    };
  }, [data]);
  return (
    <span className="gallery-cover" data-fit={fit}>
      <span className="gallery-image" ref={host} />
      {!data || failed ? (
        <span className="gallery-empty">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="28"
            height="28"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <rect x="2" y="4" width="20" height="16" rx="3" />
            <circle cx="8" cy="10" r="2" />
            <path d="m3 18 5-4 3 2 5-6 6 7" />
          </svg>
          {file ? "Preview unavailable" : "No image"}
        </span>
      ) : null}
      {file && <span className="nav-sr">{file.name}</span>}
    </span>
  );
}

export function GalleryView({
  group,
  options,
  embedded,
  change,
  fields,
  rows,
  activeRecord,
  disabled,
  open,
}: {
  group: FieldView | undefined;
  options: GalleryOptions;
  embedded?: boolean;
  change?: (next: GalleryOptions) => void;
  fields: FieldView[];
  rows: RecordView[];
  activeRecord?: string;
  disabled: boolean;
  open: (row: RecordView, field?: string, trigger?: HTMLElement) => void;
}) {
  const covers = fields.filter((f) => f.kind === "attachment");
  const cover =
    options.cover === undefined
      ? covers[0]
      : covers.find((f) => f.id === options.cover);
  const titles = embedded ? fields : fields.filter((f) => f !== cover);
  const title =
    titles.find((f) => f.id === options.title) ??
    titles.find((f) => f.kind === "text") ??
    titles[0];
  const choices = titles.filter((f) => f !== title);
  const details = options.details
    ? choices.filter((f) => options.details!.includes(f.id))
    : choices.filter((f) => f.kind !== "attachment").slice(0, 3);
  const update = (patch: GalleryOptions) => change?.({ ...options, ...patch });
  const option = (f: FieldView) => (
    <option key={f.id} value={f.id}>
      {f.name}
    </option>
  );
  return (
    <section className="gallery" aria-label="Record gallery">
      {!embedded && (
        <div className="gallery-tools">
          {!!covers.length && (
            <label>
              Cover
              <select
                disabled={disabled}
                value={cover?.id ?? ""}
                onChange={(e) => update({ cover: e.target.value })}
              >
                <option value="">None</option>
                {covers.map(option)}
              </select>
            </label>
          )}
          {!!titles.length && (
            <label>
              Card title
              <select
                disabled={disabled}
                value={title?.id}
                onChange={(e) => update({ title: e.target.value })}
              >
                {titles.map(option)}
              </select>
            </label>
          )}
          <label>
            Card size
            <select
              disabled={disabled}
              value={options.large ? "large" : "regular"}
              onChange={(e) => update({ large: e.target.value === "large" })}
            >
              <option value="regular">Regular</option>
              <option value="large">Large</option>
            </select>
          </label>
          {cover && (
            <label>
              <input
                type="checkbox"
                disabled={disabled}
                checked={!!options.fit}
                onChange={(e) => update({ fit: e.target.checked })}
              />
              Fit image
            </label>
          )}
          <button
            className="quiet"
            disabled={disabled}
            onClick={() => change?.({})}
          >
            Reset cards
          </button>
        </div>
      )}
      {!embedded && !!choices.length && (
        <details className="gallery-details">
          <summary>Card details · {details.length}</summary>
          <fieldset disabled={disabled}>
            <legend>Select up to six fields</legend>
            {choices.map((f) => {
              const checked = details.includes(f);
              return (
                <label key={f.id}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && details.length >= 6}
                    onChange={() =>
                      update({
                        details: checked
                          ? details.filter((d) => d !== f).map((d) => d.id)
                          : [...details.map((d) => d.id), f.id],
                      })
                    }
                  />
                  {f.name}
                </label>
              );
            })}
          </fieldset>
        </details>
      )}
      {!rows.length && <p>No records match this view.</p>}
      <div className="gallery-list" data-large={!!options.large}>
        {rows.map((row, index) => {
          const heading = title && formatted(title, row.values[title.id]);
          const name =
            heading?.trim() && heading !== "—"
              ? heading
              : "Record " + row.id.slice(0, 8);
          return (
            <Fragment key={row.id}>
              {group &&
                (index === 0 ||
                  JSON.stringify(row.values[group.id]) !==
                    JSON.stringify(rows[index - 1]!.values[group.id])) && (
                  <h2>{formatted(group, row.values[group.id])}</h2>
                )}
              <button
                type="button"
                className="gallery-card"
                aria-pressed={
                  activeRecord === undefined
                    ? undefined
                    : activeRecord === row.id
                }
                disabled={disabled}
                onClick={(e) => open(row, undefined, e.currentTarget)}
              >
                {cover && (
                  <Cover
                    key={cover.id}
                    value={row.values[cover.id]}
                    fit={!!options.fit}
                  />
                )}
                <span className="gallery-copy">
                  <strong>{name}</strong>
                  {details.map((f) => (
                    <span key={f.id}>
                      <small>{f.name}</small>
                      <span>{formatted(f, row.values[f.id])}</span>
                    </span>
                  ))}
                </span>
              </button>
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}

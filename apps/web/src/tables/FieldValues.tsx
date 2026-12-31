import { useState, useRef } from "react";
import type { FieldView } from "@arcavin/api-client";
type Attachment = { name: string; data: string };
export type CellValue = string | boolean | null | string[] | Attachment;
export function fileValue(v: unknown): v is Attachment {
  return (
    !!v &&
    typeof v === "object" &&
    "name" in v &&
    typeof v.name === "string" &&
    "data" in v &&
    typeof v.data === "string"
  );
}
export function formatted(f: FieldView, v: unknown) {
  if (v == null) return "—";
  if (
    f.related &&
    typeof v === "object" &&
    "items" in v &&
    Array.isArray(v.items) &&
    "total" in v &&
    typeof v.total === "number"
  ) {
    if (!v.total) return f.kind === "linked_record" ? "No links" : "No value";
    const remaining = v.total - v.items.length;
    return (
      v.items
        .map((item) =>
          item == null
            ? "—"
            : typeof item === "object"
              ? item.label || item.id.slice(0, 8)
              : String(item),
        )
        .join(" · ") + (remaining > 0 ? " +" + remaining : "")
    );
  }
  switch (f.kind) {
    case "checkbox":
      return v === true || v === "true" ? "Checked" : "Unchecked";
    case "currency":
      return f.options[0] + " " + String(v);
    case "percent":
      return String(v) + "%";
    case "rating":
      return "★".repeat(Number(v)) + "☆".repeat(5 - Number(v));
    case "multi_select":
      return Array.isArray(v) ? v.join(" · ") : "—";
    case "collaborator":
      return f.collaborators?.[String(v)] ?? "Former member";
    case "attachment":
      return fileValue(v) ? v.name : "—";
    default:
      return String(v);
  }
}
export function Choices({ field: f }: { field: FieldView }) {
  if (f.kind === "rating")
    return (
      <>
        {[1, 2, 3, 4, 5].map((n) => (
          <option key={n} value={n}>
            {n} · {"★".repeat(n)}
          </option>
        ))}
      </>
    );
  if (f.kind === "collaborator") {
    const people = Object.entries(f.collaborators ?? {}).sort((a, b) =>
      a[1].localeCompare(b[1]),
    );
    return (
      <>
        {people.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
            {people.some(([other, name]) => other !== id && name === label)
              ? " · " + id.slice(0, 8)
              : ""}
          </option>
        ))}
      </>
    );
  }
  return (
    <>
      {f.options.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </>
  );
}
export function Download({ file }: { file: Attachment }) {
  return (
    <button
      type="button"
      className="quiet file-download"
      onClick={() => {
        const url = URL.createObjectURL(
          new Blob([Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))], {
            type: "application/octet-stream",
          }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }}
    >
      Download {file.name}
    </button>
  );
}
export function FileInput({
  id,
  value,
  change,
  pending,
}: {
  id: string;
  value: unknown;
  change: (v: CellValue) => void;
  pending: (n: number) => void;
}) {
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  return (
    <>
      {fileValue(value) && (
        <>
          <Download file={value} />
          <button
            type="button"
            className="quiet"
            disabled={reading}
            onClick={() => {
              change(null);
              if (input.current) input.current.value = "";
            }}
          >
            Remove file
          </button>
        </>
      )}
      <input
        id={id}
        ref={input}
        type="file"
        disabled={reading}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setError("");
          setReading(true);
          pending(1);
          try {
            if (file.size > 65536) throw Error("Choose a file up to 64 KiB.");
            if (
              new TextEncoder().encode(file.name).length > 255 ||
              /[\\/]/.test(file.name)
            )
              throw Error("Choose a shorter, plain file name.");
            let binary = "";
            for (const byte of new Uint8Array(await file.arrayBuffer()))
              binary += String.fromCharCode(byte);
            change({ name: file.name, data: btoa(binary) });
          } catch (err) {
            setError(
              err instanceof Error ? err.message : "Unable to read file.",
            );
            if (input.current) input.current.value = "";
          } finally {
            setReading(false);
            pending(-1);
          }
        }}
      />
      <small>One file up to 64 KiB. Save the record to apply changes.</small>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

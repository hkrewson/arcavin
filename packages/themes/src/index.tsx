import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

export const paths = {
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1",
  moon: "M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z",
  pointer: "M4 3l6 17 2-7 7-2zM13 13l7 7",
  input: "M3 6h18v12H3zM7 10v4",
  layers: "M2 9l10-6 10 6-10 6zM2 15l10 6 10-6",
  palette:
    "M12 3a9 9 0 0 0 0 18c4 0-1-6 4-6 8 0 5-12-4-12ZM7 12h.5M10 8h.5M15 8h.5",
  table: "M3 4h18v16H3zM3 9h18M3 14h18M10 9v11",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  plus: "M12 4v16M4 12h16",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  left: "M15 6l-6 6 6 6",
  filter: "M3 6h18M6 12h12M10 18h4",
  sort: "M7 4v16m-4-4 4 4 4-4M17 20V4m-4 4 4-4 4 4",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  fields: "M3 4h18v16H3zM9 4v16M15 4v16",
  group: "M3 4h18v6H3zM3 14h18v6H3z",
  map: "M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4",
  text: "M4 7V4h16v3M12 4v16M8 20h8",
  client:
    "M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-3 3M14 11a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l3-3",
  owner: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  stage: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 11l3 3 3-3",
  date: "M3 5h18v16H3zM3 10h18M8 3v4M16 3v4",
  money: "M12 2v20M18 7c-1-4-12-4-12 1s12 3 12 8-11 5-12 1",
  percent:
    "M5 19 19 5M9 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M19 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  number: "M4 9h16M4 15h16M10 4 7 20M17 4l-3 16",
  reset: "M3 11a9 9 0 1 1 2 7M3 4v7h7",
  close: "M6 6l12 12M18 6 6 18",
  menu: "M3 5h18M3 12h18M3 19h18",
  edit: "M4 16 16 4l4 4L8 20H4zM14 6l4 4",
  open: "M5 19 19 5M6 5h13v13",
};
export type SymbolName = keyof typeof paths;
export function Icon({ name, size }: { name: SymbolName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size ?? "var(--icon-size, 17px)"}
      height={size ?? "var(--icon-size, 17px)"}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="var(--icon-stroke, 1.7)"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Button({
  kind = "default",
  icon,
  children,
  className = "",
  ...props
}: ComponentProps<"button"> & {
  kind?: "quiet" | "primary" | "default" | "danger";
  icon?: SymbolName;
}) {
  return (
    <button
      type="button"
      className={"r-btn " + className}
      data-kind={kind}
      {...props}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}
export function Choice<T extends string>({
  label,
  values,
  value,
  change,
  icons,
}: {
  label: string;
  values: readonly T[];
  value: T;
  change: (v: T) => void;
  icons?: Partial<Record<T, SymbolName>>;
}) {
  return (
    <div role="group" aria-label={label} className="r-choice">
      {values.map((v) => {
        const icon = icons?.[v];
        return (
          <button
            key={v}
            type="button"
            aria-pressed={v === value}
            onClick={() => change(v)}
          >
            {icon && <Icon name={icon} />}
            {v}
          </button>
        );
      })}
    </div>
  );
}
export function Status({
  tone,
  children,
}: {
  tone: "success" | "info" | "warn" | "danger" | "secondary";
  children: ReactNode;
}) {
  return (
    <span className="r-status" data-tone={tone}>
      {children}
    </span>
  );
}
export function Field({
  label,
  error,
  ...props
}: ComponentProps<"input"> & { label: string; error?: string }) {
  const id = useId();
  return (
    <label className="r-field">
      {label}
      <input
        {...props}
        aria-invalid={!!error}
        aria-describedby={error ? id : undefined}
      />
      {error && (
        <small id={id} role="alert">
          {error}
        </small>
      )}
    </label>
  );
}
export function Overlay({
  title,
  drawer = false,
  close,
  children,
}: {
  title: string;
  drawer?: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="r-dialog"
      data-drawer={drawer}
      aria-labelledby={id}
      onCancel={close}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <strong id={id} style={{ fontSize: "var(--section)" }}>
          {title}
        </strong>
        <Button kind="quiet" icon="close" aria-label="Close" onClick={close} />
      </div>
      {children}
    </dialog>
  );
}
export function Tool({
  label,
  icon,
  action,
}: {
  label: string;
  icon: SymbolName;
  action: () => void;
}) {
  const [open, set] = useState(false);
  return (
    <span
      className="r-tip"
      onMouseEnter={() => set(true)}
      onMouseLeave={() => set(false)}
      onFocus={() => set(true)}
      onBlur={() => set(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape") set(false);
      }}
    >
      <Button
        icon={icon}
        aria-label={label}
        onClick={() => {
          set(false);
          action();
        }}
      />
      {open && <span role="tooltip">{label}</span>}
    </span>
  );
}
export function Actions({
  label,
  items,
}: {
  label: string;
  items: Record<string, () => void>;
}) {
  const [open, set] = useState(false),
    trigger = useRef<HTMLButtonElement>(null);
  const parent = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (!parent.current?.contains(e.target as Node)) set(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  return (
    <div
      ref={parent}
      style={{ position: "relative" }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) set(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          set(false);
          trigger.current?.focus();
        }
      }}
    >
      <Button aria-expanded={open} ref={trigger} onClick={() => set(!open)}>
        {label}
        <Icon name="down" />
      </Button>
      {open && (
        <div className="r-actions">
          {Object.entries(items).map(([name, action]) => (
            <Button
              key={name}
              kind="quiet"
              onClick={() => {
                set(false);
                trigger.current?.focus();
                action();
              }}
            >
              {name}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export { ThemeScope, useThemeVariables } from "./ThemeScope.js";
export { ThemeControls } from "./ThemeControls.js";

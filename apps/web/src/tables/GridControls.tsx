import { useState } from "react";
import { Button, Overlay } from "@arcavin/themes/react";
import type { Density } from "@arcavin/themes";
import type { Controller } from "../appearance/useAppearance";

const shortcuts = [
  ["Arrows", "Move between cells"],
  ["Home / End", "First or last field in this row"],
  ["Ctrl or ⌘ + Home / End", "First or last cell on this page"],
  ["Page Up / Down", "Move by one screen of rows"],
  ["Enter / F2", "Edit the focused cell"],
  ["Tab / Shift + Tab", "Next or previous cell"],
  ["Enter / Shift + Enter", "Save and move down or up"],
  ["Escape", "Cancel the edit or close the field menu"],
  ["Alt + ↓", "Open field options"],
  ["Space", "Toggle a checkbox"],
  ["Shift + Space", "Select or deselect the row"],
  ["Delete / Backspace", "Clear an editable value"],
  ["Ctrl or ⌘ + C / V", "Copy cells or preview a paste"],
];
export function GridControls({
  appearance: m,
  view = false,
}: {
  appearance: Controller;
  view?: boolean;
}) {
  const [help, show] = useState(false);
  const shared = m.scope !== "personal" && m.dirty;
  return (
    <div className="grid-controls">
      <select
        aria-label="Grid density"
        title={
          shared
            ? "Finish previewing defaults before changing personal density"
            : "Preview personal row density"
        }
        value={m.active.density}
        disabled={!m.preferences || m.pending || shared || !!m.failure}
        onChange={(e) => {
          const density = e.target.value as Density;
          if (m.scope !== "personal") m.switchScope("personal");
          m.change({
            ...((m.scope === "personal"
              ? m.values
              : m.preferences?.personal.values) ?? {}),
            density,
          });
        }}
      >
        <option value="compact">Compact</option>
        <option value="standard">Standard</option>
        <option value="comfortable">Comfortable</option>
      </select>
      <Button kind="quiet" onClick={() => show(true)}>
        Shortcuts
      </Button>
      {help && (
        <Overlay title="Grid shortcuts" close={() => show(false)}>
          <dl className="grid-help">
            <div>
              <dt>Shift + arrows</dt>
              <dd>
                Extend a range, or drag across cells. Shift-click to choose the
                opposite corner.
              </dd>
            </div>
            <div>
              <dt>Ctrl or ⌘ + C</dt>
              <dd>
                Copy selected cells in display order. Escape clears the range.
              </dd>
            </div>
            <div>
              <dt>Ctrl or ⌘ + V</dt>
              <dd>
                Preview a paste from one cell or into a matching range. Fill down repeats the top row. Fill right repeats the first column.
              </dd>
            </div>
            <div>
              <dt>Ctrl or ⌘ + F</dt>
              <dd>
                Find on this page from a grid cell. Enter moves forward, Shift +
                Enter moves back and Escape closes Find.
              </dd>
            </div>
            {(view
              ? [
                  ...shortcuts.slice(0, 4),
                  shortcuts[5]!,
                  ["Enter / F2", "Open record details"],
                  ["Escape", "Close record details"],
                ]
              : shortcuts
            ).map(([key, action]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
          {!view && (
            <p>
              Type to replace text or numbers. Double-click a cell to edit its
              existing value. Attachments and multiple selections open in record
              details.
            </p>
          )}
        </Overlay>
      )}
    </div>
  );
}

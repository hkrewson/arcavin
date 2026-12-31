# Theme builder · P2.5-02D

Open [User menu → Personal preferences](appearance.md). Select a starting theme and choose **Create theme**. Give it a name and choose a parent under **Based on**. Built-ins stay protected. To change an existing personal definition, select its card and choose **Edit theme**.

[Desktop builder](evidence/p2.5-02d/builder.png) · [Phone preview](evidence/p2.5-02d/phone.png)

## Customize and preview

- Switch between **Light** and **Dark** in the preview to edit each palette. Pick a swatch or enter a six-digit color such as `#1857ac`. Each reset arrow removes one override so future parent edits flow through.
- **Typography**, **Layout** and **Effects & icons** apply to both palettes. The sample shows text, status labels, row height, corners, spacing, icons and shadows. Check sidebar width in Studio after saving the definition.
- Both palettes must pass [theme validation](theme-engine.md). An invalid edit displays the base theme and blocks saving and export. Correct the value or reset it. The server also validates dependent themes on save.
- **Save theme** stores a definition and selects it for preview. **Save changes** keeps a pending selection across sessions. **Revert** discards the pending preference. It leaves saved definitions and edits intact. Updating a theme changes it for existing users and descendants on their next load.
- If another session updated the theme first, export the draft before reloading. Import it as a separate copy to review your work.

## Share or move a theme

Under **My appearance**, creation and import make personal themes. Owners can choose **Workspace defaults** to create or import shared themes. Publishing and updating shared definitions require confirmation. Installation defaults use built-ins only. A personal copy of a shared theme takes a snapshot to keep the scopes independent.

**Export** downloads the selected theme. **Export draft** downloads a valid draft without saving. Each file is a [version 1 JSON definition](theme-engine.md#version-1-document) with both resolved palettes and all tokens. It includes the theme name, ID and optional author. It excludes account preferences, records and credentials. A compatible project can load the file without any parent definitions.

**Import** accepts one JSON file up to 64 KiB. It validates the document locally and opens a draft with a fresh ID. Review it before saving. A sparse file such as [Forest](examples/forest.json) needs its parent available locally. A full export sets every value explicitly. Reset individual values to inherit from a new base.

## Reuse and verification

The [portable package](../packages/themes/README.md#visual-editing-and-portable-files) provides the editor controls, validation and serialization helpers. Studio supplies the dialog, account permissions, file handling and [storage](appearance-api.md). This phase uses migration 19.

Run `npm run test:themes`, `npm run test:theme-package`, `npm run check` and `npm run test:browser`. With a disposable development database, `npm run test:accounts:browser` includes the [builder walkthrough](../scripts/builder-browser.mjs) for creation, contrast checks, resets, editing, conflicts, download, import, mobile accessibility checks and shared publication.

# Studio design system · P2.5-02

The [interactive gallery](../apps/web/gallery.html) demonstrates shared React components using local sample records. Run `npm run dev` and open `/gallery.html` on the development server. For an offline copy, run `npm run gallery` and open `mockup/studio/dist/gallery.html`. The generated copy is ignored by version control. Rebuild after changing the gallery. The regular production entry remains separate.

[Light desktop](evidence/p2.5-02/light-1440.png) · [Dark desktop](evidence/p2.5-02/dark-1440.png) · [Light phone](evidence/p2.5-02/light-390.png) · [Dark phone](evidence/p2.5-02/dark-390.png)

## Reviewing the choices

Start with the same records in Compact and Standard. Check how many fit, which rows are selected, and whether names, currency and progress are easy to scan. Switch to Dark without losing the selection. Edit a project, verify its budget total, then use Reset examples. Try submitting an unnamed project and dismissing the drawer with Escape. Clear the workspace name to expose the validation state. Save and Retry simulate local state transitions. Reloading clears all edits.

| Foundation | Initial decision |
|---|---|
| Color | Forest green actions, neutral surfaces, mint selection. In dark mode use a lighter accent and dark text on primary buttons. Use explicit status labels alongside color. |
| Type | System fonts. Titles 26 px, section headings 18 px, body 14 px, controls and data 13 px, captions 12 px. Use tabular numerals for amounts. |
| Spacing | Use 4, 8, 12, 16, 20, 24 and 32 px steps. Controls have a 7 px radius and panels 12 px. |
| Grid | Compact defaults to 36 px, Standard to 44 px and Comfortable to 52 px. At widths up to 790 px the minimum is 42 px. These are row heights, not guarantees about every touch target. |
| Icons | Use the shared 24-unit outline paths at 17 px for actions and 15 px in grid headings. Supply visible labels or an accessible name on the control. |

## Adoption

Import controls from [design](../packages/themes/src/index.tsx). Import `@arcavin/themes/styles.css` once for [component styles](../packages/themes/src/components.css) and [theme styles](../packages/themes/src/tokens.css). Wrap the containing element in [ThemeScope](theme-engine.md). The engine supplies the validated CSS variables, color scheme and density. Keep native dialogs inside that tree. Studio manages signed-in preferences through [User menu → Personal preferences](appearance.md).

- Use Button for an action, Choice for mutually exclusive settings, Actions for a small disclosure of commands and Tool for a labeled icon with a tooltip.
- Use Field for labeled text or numeric entry. Preserve the entered value after a failed submission. Pair read-only styling with an explanation of the restriction.
- Use Overlay for a focused confirmation or a detailed record drawer. Keep repeated edits in the grid. Restore focus on dismissal.
- Use Status for labeled feedback. Keep the last published data and time visible during retries. Reuse the table styles with existing grid behavior and authorized data paths.
- During P2.5-03 check existing global styles against the scoped tokens. During P2.5-04 verify clipboard, keyboard, saved-view access and inline editing again.

## Verification

Run `npm run test:gallery` with the browser prerequisites in [development](development.md). It rebuilds the offline file and refreshes both themes at 1440 and 390 px. It checks local-only requests, row heights, selection, menus, dialogs, keyboard focus restoration, tooltip dismissal, validation and feedback. Sampled token pairs must reach 4.5:1 for text. These checks cover the gallery. Screen-reader testing, device testing, zoom and full application accessibility remain part of P2.5-08.

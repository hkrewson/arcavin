# Responsive Studio · P2.5-08

## Navigation and editing

Studio updates the page title and focuses the main content when you switch sections. Use **Skip to content** at the start of the page. **Skip record grid** appears on keyboard focus above a table or saved view and moves to the page controls. Within a grid, Home and End move to the first and last data cells.

When the grid itself has at least 640 pixels of space, the first visible field stays beside the row numbers during horizontal scrolling. Resizing the first table field beyond 250 pixels releases it. At 420 pixels or less, the row controls and trailing field button scroll with the data to leave room for editing.

Record drawers use the available width.

| Window width | Drawer behavior |
|---|---|
| Up to 800 pixels | Full screen with the background inactive |
| 801–1100 pixels | Side drawer with the background inactive |
| Over 1100 pixels | Side drawer with space reserved beside the grid |

In short windows, the drawer heading scrolls with the fields. Resizing across a breakpoint keeps the draft open. Touch inputs use larger text, and keyboard controls retain a visible focus indicator in forced colors.

## Performance checks

Studio loads the table editor, saved views, relationships, sources, workspace catalog and user directory on demand. Existing tabs can request an older section file after an upgrade. If a section fails to load, Studio offers a manual reload so you can save work first.

Run `npm run test:performance` to build Studio and exercise a production bundle in five fresh browser contexts. The harness serves local files and synthetic API responses in memory. It measures the first grid layout with 100 records and 16 fields, inserts 12 characters into an active editor and cancels the draft. JavaScript sizes are computed with gzip on the requested files. They describe compressed asset sizes, independent of the web server's compression settings.

Run `npm run test:browser` for the main suite and `npm run test:responsive` for targeted Chromium, Firefox and WebKit checks. The latter accepts optional executable paths in `ARCAVIN_CHROMIUM_PATH`, `ARCAVIN_FIREFOX_PATH` and `ARCAVIN_WEBKIT_PATH`. Use browser builds compatible with the installed test runner.

Automated viewport and accessibility checks do not cover physical phone keyboards, screen reader announcements or all forms of zoom. For a manual pass, edit a record with the on-screen keyboard open, rotate the device, then save or cancel. With a screen reader, check that section names and the active record are announced. At 200% zoom, verify that the field menu and close controls remain reachable.

## Local results

The main browser suite passed 44 checks. The targeted suite passed nine checks per engine across Chromium, Firefox and WebKit. Grid widths ranged from 320 to 1440 pixels. The resize test moves an active editor across both drawer breakpoints and verifies its draft and focus.

| Measurement | [P2.5-07](evidence/p2.5-08/before.json) | [P2.5-08](evidence/p2.5-08/after.json) |
|---|---:|---:|
| Entry JavaScript, gzip bytes | 132,216 | 88,862 |
| All JavaScript requested through grid display, gzip bytes | 132,216 | 119,278 |
| Median time to first grid layout | 97 ms | 94 ms |
| Median time for 12 character insertions | 24 ms | 4 ms |

These local measurements exclude real network and database latency. The small difference in first layout time may be run-to-run variation. The editor keeps the draft in the input to avoid rendering the entire grid on every keystroke.

View the [narrow grid](evidence/p2.5-08/grid-320.png), [full-screen drawer](evidence/p2.5-08/drawer-768.png), [landscape drawer](evidence/p2.5-08/drawer-932.png) and [desktop grid](evidence/p2.5-08/grid-1440.png).

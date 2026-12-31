# User menu → Personal preferences · P2.5-02C

Select your name in the sidebar and choose **Personal preferences**. The [appearance API](appearance-api.md) stores personal choices on the current workspace membership. A fresh session retrieves those settings. The standalone [component gallery](studio-design-system.md) remains a separate local example.

[Saved appearance](evidence/p2.5-02c/appearance.png) · [Desktop preview](evidence/p2.5-02c/preview.png) · [Phone comparison](evidence/p2.5-02c/phone.png)

## Try a theme

1. Choose Light, Dark or System. System responds to changes in the device color scheme.
2. Pick a theme card. The four built-ins appear alongside permitted custom themes. Each miniature shows the chosen mode. A check mark identifies the selected theme.
3. Choose Compact, Standard or Comfortable. The sample grid shows how the rows look. The displayed height is the base height. Small screens and cell contents can require more space.
4. Open a table or saved view to see the changes with your records. The preview bar stays visible. Record edits are real and independent of appearance changes.
5. Choose **Compare saved** to temporarily display the previous values for the selected scope. **Show preview** returns to the draft. Use **Appearance** on the preview bar to return to the layer being edited. Under **Review changes**, expand the list to compare individual token values, including color codes, typography and row height.
6. Choose **Revert** to discard the draft or **Save changes** to persist it. Reloading or signing out discards an unsaved preview. No theme preference is written to browser storage.

If you change only how a value is inherited, the visual result can stay the same. The comparison identifies inherited choices. Use the link below each setting to remove just that override. **Reset to defaults** clears all overrides for the selected scope once saved.

Use the [theme builder](theme-builder.md) to customize a theme or transfer one between compatible projects.

## Defaults and recovery

Workspace owners can open **Settings → Defaults** to edit workspace or installation defaults. The sample grid previews that layer independently of personal overrides. Shared saves require confirmation. Once saved, Studio resumes the current account's effective settings. A personal override takes priority over a workspace default, which takes priority over the installation default. Installation theme selection is limited to built-ins. Workspace defaults can also use shared themes.

If a competing save changes the same layer, Studio keeps the draft visible and blocks resubmission. Use **Discard and reload** to fetch current preferences before reapplying a change. If the catalog is unavailable, Studio uses Classic and offers a retry in Settings.

## Verification

Run `npm run test:browser` and `npm run check`. With a disposable development database and current migration 19 binaries, run `npm run test:accounts:browser`. The [browser walkthrough](../scripts/appearance-browser.mjs) exercises real session preferences, navigation, comparison, reset, owner confirmation, simulated conflict recovery, and desktop and phone layouts. The member walkthrough verifies that inherited choices are available without owner controls.

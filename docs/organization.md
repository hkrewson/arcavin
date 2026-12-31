# Workspace organization · P2-06

Open **Overview** after signing in. The catalog shows the current workspace, its datasets and the tables you can open. Search by table or dataset name, or filter for favorites, local tables or source mirrors. Click a table to open its grid. The sidebar groups tables into dataset folders and puts favorites first. Use **Refresh** in Overview to pick up changes from another session.

[Desktop catalog](evidence/p2-06/1440.png) · [Mobile catalog](evidence/p2-06/390.png)

## Studio navigation

[Desktop workspace](evidence/navigation/grid-1440.png) · [Search](evidence/navigation/search.png) · [User menu](evidence/navigation/account.png) · [Phone grid](evidence/navigation/grid-320.png) · [Phone navigation](evidence/navigation/menu-phone.png)

Use **Go to…** or press **⌘K** on macOS or **Ctrl+K** elsewhere. Enter part of a table, dataset, saved view or page name. Use the arrow keys to choose a result, Enter to open it or Escape to dismiss search. The star filters results to favorites. Results include tables in collapsed datasets and pages available to your account. Use the grid’s **Find** control for values inside a table.

Expand a dataset in the sidebar or use **Favorites** to open a table from any page. Manage favorites in **Overview** or **Profile**. Collapse the sidebar for more grid space. The menu button restores it. Select your name at the bottom for **Profile**, **Personal preferences** and **Sign out**. API token sessions offer **Disconnect**.

The path above the grid shows the workspace, dataset and table. Select the workspace to open the full catalog, or select the dataset to open a filtered catalog. Choose **All datasets** to clear that filter. Use the sidebar to switch tables. Choose **+** next to **Datasets** to create a folder. Type the folder name and press Enter to save or Escape to cancel. The **+** beside a folder starts table creation. Open the **•••** menu or right-click a folder or table for management actions. The table header offers the same table actions. Click its title to rename it or **ⓘ** to edit its description. Studio shows the actions available to your account. Empty folders remain visible to workspace managers.

Studio remembers the selected table while you visit another section in the same session. Returning fetches current permissions and data. Reloading the browser or switching accounts clears that selection. If the selected table becomes unavailable, choose another authorized table. Open a [saved view](saved-views.md) from the view selector or pinned shortcuts above its table, **Overview → Saved views** or **Go to…**.

On signed-in screens up to 800 pixels wide, **Open navigation** opens a drawer. Select a destination or press Escape to return to the menu button. The grid stays mounted when the drawer opens.

Run `npm run test:browser` for navigation, access loss and keyboard checks. The [catalog walkthrough](../scripts/organization-browser.mjs) runs with `npm run test:managed:browser` against disposable records and checks desktop and phone layouts.

## Organize a workspace

- **Workspace settings** opens **Settings → Workspace**, where an owner can rename the current workspace. Each session is scoped to one workspace.
- **New dataset** creates an empty group. Renaming the default dataset preserves its identity and its role as the default for new tables.
- **New table** opens the new grid in the chosen dataset. Table names are unique across the workspace.
- **Rename** changes a table's display name. Its ID stays the same.
- **Move** changes the table's dataset. Records, source configuration, saved views, relationships, permissions and favorites stay with the table.
- **Star** saves a personal favorite on the server. Losing read access hides the table, including its favorite. Restoring read access makes the preference visible again.

Workspace management requires an owner with workspace management scope and an unrestricted token. Creating or moving tables also requires table read and schema scopes. Other readers see dataset names only for tables they can read. A shared view alone does not add its table to the catalog. Open shared views from Overview or search.

## Create a table

Choose **+** beside the destination dataset. For a local table, check the selected dataset and enter a unique name.

- **Blank table** opens an empty grid with a text field named **Name**.
- **Duplicate existing** copies stored fields to a new local table. Include field settings, up to 1,000 records or up to 100 shared and personal views you can copy. Each copied record receives a new ID. Source fields become local. Formulas, related fields, access rules and sync configuration stay with the original. A view that requires an omitted field blocks the copy. Clear the views option to proceed without it.
- **Import CSV** accepts a file or pasted text with a header and up to 200 rows and 100 columns. Verify the suggested text, number or date type against the first record. The server creates the table and records in one transaction. An invalid value rolls the entire import back.
- **Connect to a source** opens **Sources → Import tables**. The selected folder is the initial destination for single and batch imports. Check its mapping and schedule before starting the import.

Choose **Manage variables** on a populated folder to open the variable editor through a table in that dataset. **Manage access** opens workspace **People** in a signed-in browser session. A dataset groups tables and supplies variables. Access grants apply to the resources you select there.

## Archive and restore

Select **Archive table** or **Archive dataset**. For a populated dataset, keep tables inside the archived folder or move the active tables to another dataset. The default dataset stays available. Archiving hides items from the catalog and view lists. It preserves data, reserves names and keeps access, direct API reads and scheduled operations active.

Open **Settings → Archive** to restore an item. Restore the parent first to see tables archived separately. To delete permanently, choose **Delete…** and type the exact name. This requires full owner scopes. Empty a dataset and resolve dependencies before deleting it. Mirrors, saved views, calculated and related fields, and dependent resources can prevent deletion.

## Before a move

Drag a table onto a dataset or choose **Move table**. Review the destination in the confirmation dialog.

A dataset groups tables and provides shared variables. It does not grant table access. Existing readers can see the destination dataset's variables through the moved table. Review those values before confirming. Global and table variables retain their scope. See [variables and datasets](formulas.md#variables-and-datasets).

If any formula references a dataset variable, the dialog lists the affected formulas. Replace those references first. A matching name in the destination cannot substitute for the original variable ID. The server repeats this check under the same lock used for formula changes. A move increments the table revision and schedules recalculation. A stale revision returns a conflict.

## API and deployment

Routes are relative to `/api/v1/workspaces/{workspace}`.

| Route | Behavior |
|---|---|
| GET /tables | Returns authorized table summaries with dataset ID, dataset name, mirror status and the caller's favorite flag. |
| GET /datasets | Lists active datasets with descriptions and revisions for workspace managers. |
| POST /tables | Optional `setup.mode` selects `blank`, `duplicate` or `import`. Omitting setup preserves creation without fields. |
| GET /catalog/archive | Lists archived tables and datasets, including revisions and dataset table counts. |
| POST /catalog/archive | Supply `request_id`, `id`, `dataset` (boolean), `expected_version` and a `change` with action `describe`, `archive`, `restore` or `purge`. |
| PATCH /datasets/{dataset} | Rename using `request_id`, `expected_version` and `name`. |
| PUT /tables/{table}/dataset | Move using `request_id`, the table's `expected_version` and the destination `dataset_id`. |
| PUT /tables/{table}/favorite | Set a personal preference using `request_id` and boolean `favorite`. Requires workspace and table read access. |

Use a new request UUID for each change. Reuse it only to retry the same payload. Dataset and table revisions are independent. Migration 16 adds dataset revisions and per-principal preferences. Back up and rehearse the migration on a restore before deploying. Migration 57 adds descriptions, archive state and guarded permanent deletion. Cross-workspace transfers and workspace provisioning in Studio remain outside this release.

Run `npm run test:formula` for transactional coverage and `npm run test:formula:browser` for the integrated catalog, navigation and permissions checks.

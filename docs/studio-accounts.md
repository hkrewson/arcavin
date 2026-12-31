# Studio accounts

Studio checks for an existing session before showing the workspace. On the [sign-in screen](evidence/login/login-1440.png), enter your username and password and choose **Sign in to Studio**. The [phone layout](evidence/login/login-390.png) uses the same controls. After sign-in, select your name at the bottom of the sidebar. **Profile** shows your access level, expiry and favorite tables. **Personal preferences** opens [appearance and grid density](appearance.md). **Sign out** ends the browser session.

In **Profile → Edit name**, change the display name without changing your login username. Studio sends the current name and proposed name to `POST /api/v1/auth/profile` using the signed-in browser session. Only the current account can be updated. If someone changed the name in another session, choose **Refresh access** and review it before saving again.

Expired sessions return to the sign-in screen.

## First owner and recovery

On a fresh homelab site, `ops/homelab/lab.sh init` provisions the workspace once. A temporary bootstrap credential is revoked before the server starts. The deployment account receives a single-use code in `.local/lab-main/access/owner.code`. No visitor can register the first owner without this code. The explicit `init --token` mode is for integration fixtures.

To start on an existing token-based installation or to recover access, run the following from the deployment directory with the correct site and release environment. Use the site's wrapper if one is installed.

```sh
ops/homelab/lab.sh owner-code
```

This requires the migration identity and exactly one active human owner. A new code replaces the previous one. Read the private file through a trusted channel. Never put a secret in a URL, issue, log or command argument. Use **Set up or recover** on the sign-in screen within 30 minutes. Choose a username on first use. For a reset, use the existing username. Claiming the code preserves the workspace and principal, revokes every previous session and API token for that person and starts a fresh session. Generating the owner code alone leaves the current credentials active until the claim succeeds. Clear the clipboard after use.

Usernames are case-insensitive, 3–64 ASCII letters, digits, dots, underscores or hyphens, beginning with a letter or digit. Use a unique password of 15–256 characters. Surrounding spaces do not count towards the minimum. A password manager can fill the login form. Use **Profile → Change password** to replace a known password and revoke existing credentials. Use **Sign out** to end the current browser session. A legacy token connection stays in page memory and Disconnect clears that page only.

## People and permissions

Sign in as owner with a browser session. Under **Settings → People**, create a viewer or editor and share the username and one-time code privately. The recipient sets a password through the same setup screen. The directory shows users awaiting setup, active users and suspended users. Codes cannot be retrieved again in Studio. Use **Reset access** for an expired invitation or forgotten password.

| Action | Effect |
| --- | --- |
| Grant a table | No access by default. A viewer can receive read access. An editor can also receive record editing access. Source-owned fields and schema restrictions still apply. |
| Change role | Revokes credentials and removes direct table write grants. Group membership and field and view rules remain and can apply again on promotion. |
| Suspend | Blocks sign-in and invalidates codes, sessions and API tokens. Enabling permits the existing password again. |
| Reset access | Immediately removes the old password, revokes sessions and tokens, and replaces any unclaimed code. |
| Revoke sessions and tokens | Ends access on all devices. The password and any pending setup code remain usable. |

After restoring a site, old passwords, setup codes, sessions and bearer tokens are invalid. Follow the recovery runbook, issue an owner code, claim the account and reset other human accounts individually. Reconcile service credentials separately.

## Boundaries and extension points

- The accounts table is keyed by principal. Service principals have no password flow. Membership determines role. The policy crate intersects role, grant, workspace and credential scopes on the server. Browser login uses the existing locked actor checks and never grants table rights by itself.
- Passwords use Argon2id with a fresh 16-byte salt and the pinned library defaults (19 MiB, two passes, one lane). Four simultaneous hashing tasks are permitted per server. Database counters allow ten attempts per normalized username bucket per five minutes. Successful login resets the bucket. The finite buckets can collide. Unknown users also incur hashing work. These controls do not replace edge traffic limits.
- The session secret is random, opaque and stored as a digest. The host-only secure HTTP-only cookie uses SameSite Strict, a seven-day maximum lifetime and a server-side 12-hour inactivity limit. Activity timestamps are coalesced over five minutes. Background API traffic counts as activity. An open tab can therefore stay active until the absolute deadline.
- Browser requests require same-origin Fetch Metadata and a custom header. Login, claim and session resume send X-Arcavin-Studio with value resume. The returned session_id is a nonsecret header value needed for subsequent cookie requests, preventing a stale tab from acting under a different session. Studio runs at the same HTTPS origin as the API. No cross-origin credential sharing is enabled. Explicit bearer headers take precedence on shared endpoints. Account administration requires a browser session.
- See [Groups and access rules](access-control.md) for personal exceptions, field permissions and saved views. Multiple human owners, email recovery and multifactor login remain outside this release.
- Run `npm run test:accounts:browser` against a rebuilt development API image and running development database. It creates an isolated database, tests cookie handling and account administration, and exercises a real browser. Run `npm run test:homelab` with rebuilt images to rehearse recovery.

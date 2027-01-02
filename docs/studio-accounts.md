# Studio accounts

Studio checks for an existing session before showing the workspace. On the [sign-in screen](evidence/login/login-1440.png), enter your username and password and choose **Sign in to Studio**, then verify your second factor. The [phone layout](evidence/login/login-390.png) uses the same controls. After sign-in, select your name at the bottom of the sidebar. **Profile** shows your access level, expiry and favorite tables. **Personal preferences** opens [appearance and grid density](appearance.md). **Sign out** ends the browser session.

In **Profile → Edit name**, change the display name without changing your login username. Studio sends the current name and proposed name to `POST /api/v1/auth/profile` using the signed-in browser session. Only the current account can be updated. If someone changed the name in another session, choose **Refresh access** and review it before saving again.

Expired sessions return to the sign-in screen.

## Required two-step sign-in

Every human account needs a password and one second factor. After the upgrade, existing browser sessions end. Users enroll at their next password sign-in. New and reset accounts enroll during setup. The initial response is a five-minute challenge with no session cookie. Starting again replaces the previous challenge.

1. Save the eight single-use recovery codes in a secure location separate from the device. Confirm that you saved them.
2. Choose **Create passkey** and complete device verification, or enter the displayed setup key into an authenticator app using time-based codes. For the app, enter the six-digit code and choose **Verify code**. A session starts only after verification.
3. On subsequent sign-ins, use **Use passkey** or enter a fresh authenticator code. If your device is lost, enter one recovery code after your password. Consumed codes cannot be reused. Ask the owner for **Reset access** to replace a lost factor or replenish codes. The owner can use the operator procedure below.

Only one method is enrolled at a time. Reset replaces the factor and all recovery codes on successful setup. A cancelled owner recovery leaves the old credentials usable until the new setup completes. Treat setup codes as full account recovery credentials.

Under **Profile → Sessions and API tokens**, review creation time, last use and expiry. Browser expiry shows the earlier of the idle and absolute deadlines. Choose **Revoke session** or **Revoke token** to end another credential. Use **Sign out** for the current browser. Owners can review and revoke access across the workspace. Members see only their own credentials. Background schedule grants are excluded. API clients still authenticate with bearer tokens independently of interactive sign-in. Review those tokens separately before any change to public access.

### Deployment preparation

Before migration 61, confirm operator access and a current backup. Set `ARCAVIN_STUDIO_ORIGIN` to Studio’s exact HTTPS origin with a DNS hostname, including any nondefault port and no trailing slash. Passkeys are tied to the configured hostname. The homelab template defaults to `https://localhost:9443` for local rehearsal. Verify the hostname before enrolling. Use a current browser with WebAuthn JSON support. The development fixture uses `http://localhost:5173` and a public test key.

New sites generate a private 32-byte binary key with `lab.sh prepare`. For an existing site, create it once as the deployment user in the protected site directory before starting the upgraded API. Do not overwrite an existing key.

```sh
(umask 077 && set -C && openssl rand 32 > "${SITE:?}/mfa.key")
```

Mount it read-only in the API container alone and set `ARCAVIN_MFA_KEY_FILE` to the container path. Keep a protected copy separate from database backups. Do not use the development fixture in production. Losing this key requires recovery for authenticator users. A restore quarantines factors, challenges and recovery codes along with previous account credentials. Rehearse operator recovery before opening access.

### SEC-04 verification

Run `npm run test:migrations` and `npm run test:accounts:browser` with a rebuilt API, admin and worker and the development database. The disposable tests cover migration sign-out, authenticator replay, challenge expiry, single-use recovery, owner replacement, login limits, cookie protections, session timeouts, individual revocation and member isolation. Chromium uses a virtual authenticator for passkey registration and sign-in. A physical device and the deployment hostname still need a rollout check.

TOTP secrets use AES-256-GCM bound to the account ID. PostgreSQL holds the encrypted seed, last accepted time step, recovery code digests and server-side challenge state. Passkey verification uses the configured origin and requires user verification. Account locks serialize proof consumption. The server accepts one adjacent 30-second step in either direction and rejects previously accepted or earlier steps.

## First owner and recovery

For suspected compromise, follow [emergency owner containment](incident-response.md#suspected-owner-compromise) before issuing a replacement code.

On a fresh homelab site, `ops/homelab/lab.sh init` provisions the workspace once. A temporary bootstrap credential is revoked before the server starts. The deployment account receives a single-use code in `.local/lab-main/access/owner.code`. No visitor can register the first owner without this code. The explicit `init --token` mode is for integration fixtures.

To start on an existing token-based installation or to recover access, run the following from the deployment directory with the correct site and release environment. Use the site's wrapper if one is installed.

```sh
ops/homelab/lab.sh owner-code
```

This requires the migration identity and exactly one active human owner. A new code replaces the previous one. Read the private file through a trusted channel. Never put a secret in a URL, issue, log or command argument. Use **Set up or recover** on the sign-in screen within 30 minutes. Choose a username on first use. For a reset, use the existing username. Claiming the code preserves the workspace and principal, revokes every previous session and API token for that person and starts a fresh session. Generating the owner code alone leaves the current credentials active until the claim succeeds. Clear the clipboard after use.

Usernames are case-insensitive, 3–64 ASCII letters, digits, dots, underscores or hyphens, beginning with a letter or digit. Use a unique password of 15–256 characters. Surrounding spaces do not count towards the minimum. A password manager can fill the login form. Use **Profile → Change password** to replace a known password and revoke existing credentials. Use **Sign out** to end the current browser session. Development builds retain an in-memory API token option for disposable fixtures. Production Studio omits that option.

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
- See [Groups and access rules](access-control.md) for personal exceptions, field permissions and saved views. Multiple human owners and email recovery remain outside this release.
- Run `npm run test:accounts:browser` against a rebuilt development API image and running development database. It creates an isolated database, tests cookie handling and account administration, and exercises a real browser. Run `npm run test:homelab` with rebuilt images to rehearse recovery.

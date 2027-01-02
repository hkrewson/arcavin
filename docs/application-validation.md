# SEC-07 · Isolated application testing

## Reproduce

Use a disposable checkout with Node 24, Docker Compose, OpenSSL and an available loopback port 19447. Run as a non-root user. Use local candidate images from one checkout.

```sh
npm run build:homelab
npx playwright install chromium
npm run test:application
```

The [launcher](../scripts/ci/application.sh) creates a random Compose project, PostgreSQL volume, credentials, MFA key and one-day TLS certificate. It migrates a fresh database, creates a one-time setup code and starts the packaged API and Studio. Only Studio publishes a port, on loopback. The runner prints the three Docker image IDs and tears down the project and local site on exit. After an interrupted run verify cleanup for the specific validation project before retrying.

The [browser test](../scripts/application-checks.mjs) uses Chromium with an ephemeral virtual authenticator. It trusts the generated certificate public key for that process and restricts page requests to the fixture origin. It reports the failing phase and check count without capturing browser traces, response bodies or credentials.

## Checks

- Check Studio readiness, content policy, transport, referrer and MIME handling headers.
- Confirm no session before enrollment or after the password step alone. Complete passkey enrollment with a synthetic owner.
- Verify session cookie attributes and authentication response caching. Confirm a separate signed-out context receives HTTP 401 for identity while the owner is active.
- Update the owner profile and verify persistence after reload. Sign out, reload, sign in with the password and passkey and check that the session cookie changed. Sign out again and confirm session removal.

## Local evidence on 2027-01-02

The original 23 checks passed. The expanded suite added separate-browser identity and menu checks, session renewal and authentication response caching. All 27 checks passed twice with the same local images and fresh sites. Cleanup was verified for all three runs. No failures requiring application changes were observed in these flows.

Local Docker image IDs are recorded below. These identify the tested builds only.

```
database sha256:c0623175b51d3ed37ab6c2aa08f8121a29a92c8601bf0ef88417c36c2e8f659a
server sha256:3fd888b818589f0b20fe9fc44fec33eeae4a4cb5cdf732d203362d15f7b2aa87
studio sha256:3a235394cb5b780488b4298fb7e85bb82c8f3bc599c7ac0fb7472a11f71db8dd
```

The workspace integration job runs the same test with the server and Studio images loaded from the CI build. Check the SEC-07 result and image IDs in that job before release. Rerun after changes to authentication, packaging or proxy configuration.

This covers a local browser and synthetic data. Physical authenticators, external TLS and routing, live infrastructure and independent review remain separate validation steps. See [authorization checks](authorization-verification.md) for the permission matrix and the [dashboard](security-dashboard.html) for remaining work.

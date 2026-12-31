import assert from "node:assert/strict";
import { readFileSync, unlinkSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";

export async function accounts({ db, base, admin, sql, owner, me, request }) {
  const path = "/workspaces/" + me.workspace_id;
  const password = randomUUID(),
    username = "alex";
  function issue() {
    const name = randomUUID() + ".code";
    admin("owner-code", "/bootstrap/" + name);
    const file = ".local/" + name;
    try {
      assert.equal(statSync(file).mode & 0o777, 0o600);
      return readFileSync(file, "utf8").trim();
    } finally {
      unlinkSync(file);
    }
  }
  async function call(
    route,
    session,
    body,
    status = 200,
    site = "same-origin",
    method = body ? "POST" : "GET",
  ) {
    const r = await fetch(base + "/api/v1" + route, {
      method,
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": site,
        "x-arcavin-studio": session?.key ?? "resume",
        ...(session ? { Cookie: session.cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(
      r.status,
      status,
      route + " expected " + status + " got " + r.status,
    );
    assert.equal(r.headers.get("cache-control"), "no-store");
    if (r.status === 204) return;
    const d = await r.json();
    if (!d.session_id || !r.headers.has("set-cookie")) return d;
    const cookie = r.headers.get("set-cookie");
    for (const term of [
      "__Host-arcavin=avs_",
      "Secure",
      "HttpOnly",
      "SameSite=Strict",
      "Path=/",
    ])
      assert(cookie.includes(term));
    return { key: d.session_id, cookie: cookie.split(";")[0] };
  }
  const code = issue(),
    claim = { username, password, code };
  await call("/auth/claim", null, claim, 403, "same-site");
  await call("/auth/claim", null, { ...claim, password: "short" }, 400);
  const a = await call("/auth/claim", null, claim);
  await call("/auth/claim", null, claim, 401);
  await request("/me", owner, 401);
  await call(
    path + "/principals",
    a,
    { display_name: "Extra owner", kind: "human", role: "owner" },
    403,
  );
  await request("/me", a.cookie.split("=")[1], 401);
  await call("/me", a, null, 403, "cross-site");
  await call("/me", { ...a, key: randomUUID() }, null, 401);
  assert.equal((await call("/me", a)).principal_id, me.principal_id);
  assert.equal(
    (await call("/auth/session", { ...a, key: "resume" })).session_id,
    a.key,
  );
  const editName = { expected_name: username, display_name: "Alex Smith" };
  await call("/auth/profile", a, editName, 403, "cross-site");
  await call("/auth/profile", a, { ...editName, display_name: "  " }, 400);
  await call(
    "/auth/profile",
    a,
    { ...editName, principal_id: randomUUID() },
    400,
  );
  await call("/auth/profile", a, editName, 204);
  assert.equal((await call("/me", a)).display_name, editName.display_name);
  await call("/auth/profile", a, editName, 409);
  await call(
    "/auth/profile",
    a,
    { expected_name: editName.display_name, display_name: username },
    204,
  );
  const manage = (body, status) => call("/auth/users", a, body, status);
  await manage({ operation: "suspend", id: me.principal_id }, 403);
  await manage({ operation: "invite", username: "dev", role: "owner" }, 403);
  const invite = await manage({
    operation: "invite",
    username: "dev",
    role: "viewer",
  });
  const id = (await call("/auth/users", a)).find(
    (u) => u.username === "dev",
  ).id;
  const b = await call("/auth/claim", null, {
    username: "dev",
    password,
    code: invite.code,
  });
  await (
    await import("./appearance-checks.mjs")
  ).appearanceChecks(call, a, b, { username: "dev", password });
  await call("/auth/users", b, null, 403);
  await call(
    "/auth/users",
    b,
    { operation: "reset", id: me.principal_id },
    403,
  );
  const table = await call(
    path + "/tables",
    a,
    { request_id: randomUUID(), name: "Inventory" },
    201,
  );
  assert.equal((await call(path + "/tables", b)).length, 0);
  const acl = path + "/tables/" + table.id + "/grants/" + id;
  await call(acl, a, { actions: ["table_write"] }, 403, "same-origin", "PUT");
  await call(acl, a, { actions: ["table_read"] }, 204, "same-origin", "PUT");
  assert.equal((await call(path + "/tables", b)).length, 1);
  await manage({ operation: "set_role", id, role: "editor" });
  await call("/me", b, null, 401);
  await manage({ operation: "suspend", id });
  await call("/auth/login", null, { username: "dev", password }, 401);
  await manage({ operation: "enable", id });
  const reset = await manage({ operation: "reset", id });
  await call("/auth/login", null, { username: "dev", password }, 401);
  const c = await call("/auth/claim", null, {
    username: "dev",
    password: randomUUID(),
    code: reset.code,
  });
  await manage({ operation: "sign_out", id });
  await call("/me", c, null, 401);
  const d = await call("/auth/login", null, { username: "ALEX", password });
  await call("/auth/logout", d, {}, 204);
  await call("/me", d, null, 401);
  const next = randomUUID();
  const fresh = await call("/auth/password", a, {
    current: password,
    password: next,
  });
  await call("/me", a, null, 401);
  await call("/auth/login", null, { username, password }, 401);
  sql(
    "UPDATE metadata.access_tokens SET session_seen=now()-interval '13 hours' WHERE session_seen IS NOT NULL",
  );
  await call("/me", fresh, null, 401);
  const recovery = issue();
  sql(
    "UPDATE metadata.accounts SET code_until=now()-interval '1 second' WHERE code_hash IS NOT NULL",
  );
  await call("/auth/claim", null, { ...claim, code: recovery }, 401);
  const recovered = await call("/auth/claim", null, {
    ...claim,
    code: issue(),
  });
  await call("/me", recovered);
  sql(
    "UPDATE metadata.login_limits SET attempts=10,until_at=now()+interval '5 minutes'",
  );
  await call("/auth/login", null, { username, password }, 401);
  sql("UPDATE metadata.login_limits SET until_at=now()-interval '1 second'");
  const allowed = await call("/auth/login", null, { username, password });
  const rules = path + "/automations";
  const rule = await call(rules, allowed, {
    request_id: randomUUID(),
    expected_version: 0,
    definition: {
      name: "Inventory review",
      enabled: true,
      trigger: "manual",
      conditions: [],
      table_id: table.id,
    },
  });
  const runs = rules + "/" + rule.id + "/runs";
  await call(runs, allowed, {
    request_id: randomUUID(),
    expected_version: rule.version,
  });
  await call("/auth/logout", allowed, {}, 204);
  await (await import("./automation-checks.mjs")).automationTick(db);
  assert.equal((await call(runs, recovered))[0].reason, "no_match");
  assert.equal((await call(rules, recovered))[0].credential, "owner");
  if (process.argv.includes("--account-browser")) {
    const resource = path + "/tables/" + table.id;
    const added = await call(
      resource + "/fields",
      recovered,
      {
        request_id: randomUUID(),
        expected_version: table.version,
        name: "Product",
        kind: "text",
      },
      201,
    );
    await call(
      resource + "/records",
      recovered,
      {
        request_id: randomUUID(),
        values: { [added.fields[0].id]: "Standard" },
      },
      201,
    );
    await (await import("./account-browser.mjs")).browserChecks(base, issue());
  }
  assert.equal(
    sql(
      "SELECT count(*) FROM metadata.accounts WHERE password_hash LIKE '$argon2id$%'",
    ),
    process.argv.includes("--account-browser") ? "3" : "2",
  );
  assert(
    !sql("SELECT data::text FROM metadata.audit_events").includes(password),
  );
  console.log(
    "Account setup, cookie boundaries, role and table access, reset, revocation, expiration and recovery passed.",
  );
}

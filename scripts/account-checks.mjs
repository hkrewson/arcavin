import { fixtureFetch, readCredential } from "./fixture-io.mjs";
import assert from "node:assert/strict";
import { unlinkSync } from "node:fs";
import { randomUUID, createHmac } from "node:crypto";

function otp(secret, offset = 0) {
  const bits = [...secret]
    .map((c) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        .indexOf(c)
        .toString(2)
        .padStart(5, "0"),
    )
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const h = createHmac("sha1", key).update(counter).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1000000).padStart(
    6,
    "0",
  );
}

export async function accounts({ db, container, base, admin, sql, owner, me, request }) {
  const path = "/workspaces/" + me.workspace_id;
  const password = randomUUID(),
    username = "alex";
  function issue() {
    const name = randomUUID() + ".code";
    admin("owner-code", "/bootstrap/" + name);
    const file = ".local/" + name;
    try {
      return readCredential(file, "avc");
    } finally {
      unlinkSync(file);
    }
  }
  const factors = new Map();
  async function call(
    route,
    session,
    body,
    status = 200,
    site = "same-origin",
    method = body ? "POST" : "GET",
  ) {
    if (
      status === 200 &&
      ["/auth/claim", "/auth/login"].includes(route) &&
      !body.proof
    ) {
      const step = await call(route, null, body, 202);
      const user = body.username.toLowerCase();
      if (step.enroll) {
        assert.equal(step.recovery.length, 8);
        const code = otp(step.secret);
        factors.set(user, {
          code,
          recovery: step.recovery,
          secret: step.secret,
        });
        body = { ...body, proof: { code } };
      } else {
        assert(!step.secret && !step.recovery.length);
        const factor = factors.get(user);
        const code = factor.recovery.shift();
        factor.used = code;
        body = { ...body, proof: { code } };
      }
    }
    const r = await fixtureFetch(base + "/api/v1" + route, {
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
    if (status === 202 || status >= 400) assert(!r.headers.has("set-cookie"));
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
  const login = { username, password };
  await call("/auth/login", null, login, 202);
  await call(
    "/auth/login",
    null,
    { ...login, proof: { code: factors.get(username).code } },
    401,
  );
  sql("UPDATE metadata.accounts SET challenge_until=now()-interval '1 second'");
  await call(
    "/auth/login",
    null,
    { ...login, proof: { code: factors.get(username).recovery[0] } },
    401,
  );
  const nextStep = otp(factors.get(username).secret, 1);
  await call("/auth/login", null, login, 202);
  const extra = await call("/auth/login", null, {
    ...login,
    proof: { code: nextStep },
  });
  await call("/auth/login", null, { ...login, proof: { code: nextStep } }, 401);
  sql(
    "UPDATE metadata.access_tokens SET created_at=now()-interval '8 days',expires_at=now()-interval '1 second' WHERE id='" +
      extra.key +
      "'",
  );
  await call("/me", extra, null, 401);
  const token = await call(
    path + "/tokens",
    a,
    {
      principal_id: me.principal_id,
      label: "Test token",
      scopes: ["workspace_read"],
      expires_in_hours: 1,
    },
    201,
  );
  await request("/me", token.token);
  if (process.argv.includes("--incident"))
    return (await import("./incident-checks.mjs")).ownerIncident({
      db, container, path, call, a, sql, issue, claim, request, token, factors, me,
    });
  const list = await call("/auth/access", a);
  assert(list.some((v) => v.current && v.browser && v.expires_at));
  assert(list.some((v) => v.id === token.id && v.last_used_at));
  await call("/auth/access", a, { id: a.key }, 403);
  await call("/auth/access", a, { id: token.id }, 204);
  await request("/me", token.token, 401);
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
  assert(!(await call("/auth/access", b)).some((v) => v.id === a.key));
  await call("/auth/access", b, { id: a.key }, 403);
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
  await call("/auth/login", null, login, 202);
  await call(
    "/auth/login",
    null,
    { ...login, proof: { code: factors.get(username).used } },
    401,
  );
  await call("/auth/access", a, { id: d.key }, 204);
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
  await call("/auth/login", null, login, 202);
  await call("/auth/login", null, { ...login, proof: { credential: {} } }, 401);
  sql(
    "UPDATE metadata.login_limits SET attempts=0,until_at=now()+interval '5 minutes'",
  );
  await call("/auth/login", null, { username, password: next }, 401);
  for (let n = 0; n < 10; n++)
    await call(
      "/auth/login",
      null,
      { ...login, proof: { code: "invalid" } },
      401,
    );
  await call("/auth/login", null, login, 401);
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
    await (await import("./account-browser.mjs")).browserChecks(base, issue(), otp);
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

import assert from "node:assert/strict";
import forest from "../docs/examples/forest.json" with { type: "json" };
import defaults from "../contracts/themes-v1.json" with { type: "json" };

export async function appearanceChecks(call, owner, viewer, credentials) {
  const list = "/themes",
    me = "/me/appearance",
    ws = "/appearance/workspace",
    install = "/appearance/installation";
  const save = (scope, session, expected_version, values, status = 200) =>
    call(
      scope,
      session,
      { expected_version, values },
      status,
      "same-origin",
      "PUT",
    );
  const patch = (session, definition, expected_version, status = 200) =>
    call(
      list + "/" + definition.id,
      session,
      { expected_version, definition },
      status,
      "same-origin",
      "PATCH",
    );
  const remove = (session, id, version, status = 204) =>
    call(
      list + "/" + id + "?expected_version=" + version,
      session,
      null,
      status,
      "same-origin",
      "DELETE",
    );
  const shared = { ...forest, id: "shared-forest" };
  assert.deepEqual(
    (await call(list, viewer)).map((t) => t.definition),
    defaults,
  );
  assert.deepEqual((await call(me, viewer)).effective, {
    theme_id: "arcavin-classic",
    mode: "system",
    density: "compact",
  });
  await call(list, viewer, shared, 403);
  await call(list, owner, shared, 403, "cross-site");
  await save(ws, viewer, 0, {}, 403);
  await save(install, viewer, 0, {}, 403);
  await save(install, owner, 0, {
    theme_id: "arcavin-graphite",
    density: "comfortable",
  });
  const published = await call(list, owner, shared);
  await save(
    install,
    owner,
    (await call(me, owner)).installation.version,
    { theme_id: shared.id },
    400,
  );
  assert.equal(
    (await call(list + "/" + shared.id, viewer)).version,
    published.version,
  );
  await save(ws, owner, 0, { theme_id: shared.id, mode: "dark" });
  await patch(viewer, shared, published.version, 403);
  await remove(viewer, shared.id, published.version, 403);
  await remove(owner, shared.id, published.version, 409);
  await call(list + "/validate", viewer, forest);
  for (const invalid of [
    { id: "validate" },
    { css: "display:none" },
    { tokens: { layout: { radius: -1 } } },
    { light: { accent: "url(example)" } },
    { dark: { ink: "#1b2623" } },
    { extends: "absent" },
    { schemaVersion: 2 },
    { extends: shared.id },
  ]) {
    await call(list + "/validate", viewer, { ...forest, ...invalid }, 400);
    await call(list, viewer, { ...forest, ...invalid }, 400);
  }
  const created = await call(list, viewer, forest);
  const isolated = await call(list, owner, {
    ...forest,
    name: "Owner's own theme",
  });
  assert.equal(
    (await call(list + "/forest", viewer)).definition.name,
    forest.name,
  );
  await remove(owner, "forest", isolated.version);
  await call(list, viewer, forest, 409);
  await call(list + "/forest", owner, null, 404);
  assert.deepEqual(await call(list + "/forest/history", owner), [isolated]);
  const child = await call(list, viewer, {
    ...forest,
    id: "child",
    extends: "forest",
  });
  await patch(viewer, { ...forest, extends: "child" }, created.version, 400);
  await remove(viewer, "forest", created.version, 409);
  await remove(viewer, "child", child.version);
  const updated = await patch(
    viewer,
    { ...forest, name: "Updated" },
    created.version,
  );
  await patch(viewer, forest, created.version, 409);
  assert.deepEqual(
    (await call(list + "/forest/history", viewer))[0].definition,
    forest,
  );
  const restored = await patch(viewer, forest, updated.version);
  assert.deepEqual(restored.definition, forest);
  await save(
    ws,
    owner,
    (await call(me, owner)).workspace.version,
    { theme_id: "forest" },
    400,
  );
  await save(me, viewer, 0, { mode: "unsupported" }, 400);
  const saved = await save(me, viewer, 0, { theme_id: "forest" });
  assert.deepEqual(saved.effective, {
    theme_id: "forest",
    mode: "dark",
    density: "comfortable",
  });
  await save(me, viewer, 0, {}, 409);
  await remove(viewer, "forest", restored.version, 409);
  const other = await call("/auth/login", null, credentials);
  assert.deepEqual(await call(me, other), saved);
  assert.equal((await call(me, owner)).effective.theme_id, shared.id);
  const cleared = await save(me, other, saved.personal.version, {});
  assert.deepEqual(cleared.effective, {
    theme_id: shared.id,
    mode: "dark",
    density: "comfortable",
  });
  await remove(viewer, "forest", restored.version);
  await call(list + "/forest", viewer, null, 404);
  const race = await Promise.allSettled([
    save(me, viewer, cleared.personal.version, { mode: "light" }),
    save(me, other, cleared.personal.version, { mode: "dark" }),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.match(
    race.find((r) => r.status === "rejected").reason.message,
    /got 409/,
  );
  console.log(
    "Theme privacy, validation, history, defaults, inheritance, concurrency and second-session preferences passed.",
  );
}

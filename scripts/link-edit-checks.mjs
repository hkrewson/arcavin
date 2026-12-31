import assert from "node:assert/strict";

export async function linkEditChecks({
  root,
  request,
  owner,
  view,
  cmd,
  rec,
  del,
  query,
  c,
  parent,
  secondParent,
  platform,
  rel,
}) {
  const target = (r) => ({ id: r.id, expected_revision: r.revision });
  for (const relation of [platform, rel]) {
    const base = root + "/relationships/" + relation.id;
    const candidates = (text, token = owner, status = 200) =>
      request(base + "/candidates", token, status, "POST", {
        record_id: parent.id,
        direction: "children",
        query: text,
      });
    const run = (body, status = 200, token = owner) =>
      request(base + "/links/batch", token, status, "POST", body);
    const rows = await Promise.all(
      ["Garden", "Library"].map((name) =>
        rec(c, { [c.fields[1].id]: "Candidates " + name }),
      ),
    );
    rows.sort((a, b) => a.id.localeCompare(b.id));
    const body = cmd({
      parent: target(parent),
      children: rows.map(target),
      linked: true,
    });
    await candidates("Candidates", view.token, 403);
    await run(body, 403, view.token);
    assert.equal((await candidates("cANDIDATES")).records.length, 2);
    assert.equal((await candidates(rows[0].id)).records[0].id, rows[0].id);
    await run(
      cmd({ ...body, children: [body.children[0], body.children[0]] }),
      400,
    );
    await run(
      cmd({
        ...body,
        children: [
          body.children[0],
          { ...body.children[1], expected_revision: 99 },
        ],
      }),
      409,
    );
    assert.equal((await candidates("Candidates")).records.length, 2);
    const result = await run(body);
    assert.deepEqual(
      result.ids,
      rows.map((r) => r.id),
    );
    assert.deepEqual(await run(body), result);
    assert.equal((await candidates("Candidates")).records.length, 0);
    const revision = relation.kind === "native" ? 2 : 1;
    const children = body.children.map((r) => ({
      ...r,
      expected_revision: revision,
    }));
    await run(
      cmd({ parent: target(secondParent), children, linked: true }),
      409,
    );
    for (const row of rows)
      assert.equal(
        (await query(relation, row, "parent")).records[0].id,
        parent.id,
      );
    await run(cmd({ parent: target(parent), children, linked: false }));
    assert.equal((await candidates("Candidates")).records.length, 2);
    for (const row of rows)
      await del(c, { ...row, revision: relation.kind === "native" ? 3 : 1 });
  }
  console.log(
    "Candidate search, endpoint permissions, atomic native and platform edits, retries and parent conflicts passed.",
  );
}

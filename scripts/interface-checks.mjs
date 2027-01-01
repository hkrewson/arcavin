import { fixtureFetch } from "./fixture-io.mjs";
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

export async function checkInterfaces(url, token, owner, table) {
  const headers = {
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
  };
  const post = (body) =>
    fixtureFetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  const title = table.fields.find((f) => f.name === "Project").id;
  const hidden = table.fields.find((f) => f.name === "Monthly budget").id;
  const payload = {
    request_id: randomUUID(),
    name: "Research",
    expected_version: 0,
    layout: { mode: "cards", title, details: [] },
  };
  const section = { heading: "Overview", fields: [title], columns: 1 };
  const block = (sections) => ({
    ...payload.layout,
    page: { position: "right", sections },
  });
  for (const layout of [
    block([{ ...section, fields: [hidden] }]),
    block([section, section]),
    block([]),
    block([{ ...section, columns: 3 }]),
    block([{ ...section, heading: "a".repeat(81) }]),
    { ...payload.layout, title: hidden },
    { ...payload.layout, details: [title] },
    { ...payload.layout, details: [hidden] },
    { ...payload.layout, mode: "unknown" },
  ]) {
    expect((await post({ ...payload, layout })).status).toBe(400);
  }
  const first = await post(payload);
  expect(first.status).toBe(200);
  const receipt = await first.json();
  expect(receipt.version).toBe(1);
  expect(await (await post(payload)).json()).toEqual(receipt);
  expect((await post({ ...payload, name: "Different" })).status).toBe(409);
  expect(
    (await post({ ...payload, name: " research ", request_id: randomUUID() }))
      .status,
  ).toBe(409);
  const other = { ...headers, Authorization: "Bearer " + owner };
  const history = url + "/" + receipt.id;
  expect(await (await fixtureFetch(url, { headers: other })).json()).toEqual([]);
  expect(await (await fixtureFetch(history, { headers: other })).json()).toEqual([]);
  const update = {
    ...payload,
    id: receipt.id,
    expected_version: 1,
    request_id: randomUUID(),
  };
  expect(
    (
      await fixtureFetch(url, {
        method: "POST",
        headers: other,
        body: JSON.stringify(update),
      })
    ).status,
  ).toBe(409);
  const race = await Promise.all([
    post(update),
    post({ ...update, request_id: randomUUID(), name: "Alternate" }),
  ]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    (await (await fixtureFetch(history, { headers })).json()).map(
      (row) => row.version,
    ),
  ).toEqual([2, 1]);
  expect(
    (await (await fixtureFetch(history + "?before=2", { headers })).json()).map(
      (row) => row.version,
    ),
  ).toEqual([1]);
  return async () => {
    for (const path of [url, history])
      expect([403, 404]).toContain((await fixtureFetch(path, { headers })).status);
    expect([403, 404]).toContain((await post(payload)).status);
  };
}

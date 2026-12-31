import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "theme-consumer-"));
try {
  const archive = JSON.parse(
    execFileSync("npm", [
      "pack",
      "./packages/themes/dist",
      "--pack-destination",
      dir,
      "--json",
    ]),
  )[0].filename;
  writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
  execFileSync(
    "npm",
    [
      "install",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "./" + archive,
    ],
    { cwd: dir },
  );
  copyFileSync("docs/examples/forest.json", join(dir, "forest.json"));
  writeFileSync(
    join(dir, "test.mjs"),
    `
 import assert from 'node:assert/strict'
 import {resolveTheme,themeVariables} from '@arcavin/themes'
 import forest from './forest.json' with {type:'json'}
 assert.throws(()=>import.meta.resolve('react'))
 assert.equal(themeVariables(resolveTheme('forest',[forest]),'light','compact')['--row'],'38px')
 `,
  );
  execFileSync(process.execPath, ["test.mjs"], { cwd: dir });
  // Exercise the compiled React entry against the host's peer dependency.
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { resolveTheme } = await import("../packages/themes/dist/theme.js");
  const { ThemeScope, Button, ThemeControls } =
    await import("../packages/themes/dist/index.js");
  const markup = renderToStaticMarkup(
    createElement(
      ThemeScope,
      { id: "arcavin-indigo" },
      createElement(Button, null, "Save"),
      createElement(ThemeControls, {
        value: { schemaVersion: 1, id: "demo", name: "Demo" },
        base: resolveTheme("arcavin-indigo"),
        mode: "light",
        onChange: () => {},
      }),
    ),
  );
  if (
    !markup.includes("--accent:#4945be") ||
    !markup.includes("Save") ||
    !markup.includes("Accent picker")
  )
    throw Error("Compiled React entry did not render");
  console.log(
    "Independent archive installation, framework-free resolution and compiled React rendering passed.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}

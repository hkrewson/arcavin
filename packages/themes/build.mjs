import { copyFile, readFile, writeFile } from "node:fs/promises";
const pkg = JSON.parse(await readFile("package.json", "utf8"));
delete pkg.scripts;
pkg.exports = {
  ".": "./theme.js",
  "./react": "./index.js",
  "./styles.css": "./components.css",
};
for (const file of ["components.css", "tokens.css"])
  await copyFile("src/" + file, "dist/" + file);
await copyFile("README.md", "dist/README.md");
await writeFile("dist/package.json", JSON.stringify(pkg, null, 2));

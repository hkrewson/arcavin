import { build } from "vite";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
await build({ root: process.cwd(), base: "./" });
const html = readFileSync("dist/index.html", "utf8");
const inline = html
  .replace(
    /<link rel="stylesheet" crossorigin href="(.+?)">/,
    (_, url) => "<style>" + readFileSync("dist/" + url, "utf8") + "</style>",
  )
  .replace(
    /<script type="module" crossorigin src="(.+?)"><\/script>/,
    (_, url) =>
      '<script type="module">' +
      readFileSync("dist/" + url, "utf8").replaceAll("</script", "<\\/script") +
      "</script>",
  );
writeFileSync("dist/preview.html", inline);

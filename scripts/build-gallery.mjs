// Render the same component source as the development entry, with no server dependency.
import { build } from "vite";
import { mkdir, writeFile, readFile } from "node:fs/promises";
const result = await build({
  configFile: false,
  esbuild: { jsx: "automatic" },
  build: {
    write: false,
    lib: {
      entry: "apps/web/src/gallery/main.tsx",
      formats: ["iife"],
      name: "StudioGallery",
    },
    minify: true,
  },
  define: { "process.env.NODE_ENV": '"production"' },
});
const { output } = Array.isArray(result) ? result[0] : result;
let js = output.find((item) => item.type === "chunk").code;
const css = output.find((item) => item.fileName.endsWith(".css")).source;
let html = await readFile("apps/web/gallery.html", "utf8");
for (const file of ["arcavin-dark.svg", "arcavin-light.svg", "favicon.svg", "apple-touch-icon.png"]) {
  const type = file.endsWith(".svg") ? "image/svg+xml" : "image/png";
  const bytes = await readFile("apps/web/public/" + file);
  const embedded = "data:" + type + ";base64," + bytes.toString("base64");
  html = html.replaceAll("/" + file, embedded);
  js = js.replaceAll("/" + file, embedded);
}
const entry = '<script type="module" src="/src/gallery/main.tsx"></script>';
if (html.split(entry).length !== 2) throw Error("Expected one gallery entry point");
await mkdir("mockup/studio/dist", { recursive: true });
await writeFile(
  "mockup/studio/dist/gallery.html",
  html
    .replace("</head>", () => "<style>" + css + "</style></head>")
    .replace(
      entry,
      () =>
        "<script>" + js.replaceAll(/<\/script/gi, "<\\/script") + "</script>",
    ),
);

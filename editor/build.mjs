import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const editor = fileURLToPath(new URL(".", import.meta.url));
const site = join(editor, "..");
const serve = process.argv.includes("--serve");

const define = (value, fallback) => JSON.stringify(value ?? fallback);
const options = {
  absWorkingDir: editor,
  entryPoints: { app: "src/app/app.ts" },
  outdir: join(site, "admin"),
  bundle: true,
  minify: !serve,
  format: "iife",
  target: "es2022",
  charset: "utf8",
  legalComments: "none",
  define: {
    __CLIENT_ID__: define(process.env.CLIENT_ID, "Iv23liwgXV58xNXPFnAe"),
    __BLOG_BRANCH__: define(process.env.BLOG_BRANCH, "gh-pages"),
    __DRAFTS_BRANCH__: define(process.env.DRAFTS_BRANCH, "main"),
  },
};

if (!serve) {
  await esbuild.build(options);
} else {
  // Serves the site's files as they are, which is enough to work on the editor without Jekyll.
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif" };
  const port = Number(process.env.PORT ?? 4400);
  createServer(async (request, response) => {
    let path = normalize(decodeURIComponent(new URL(request.url, "http://localhost").pathname));
    if (/[\\/]$/.test(path)) path = join(path, "index.html");
    try {
      let content;
      if (path === normalize("/admin/app.js") || path === normalize("/admin/app.css")) {
        const { outputFiles } = await esbuild.build({ ...options, write: false });
        content = outputFiles.find((file) => file.path.endsWith(extname(path))).contents;
      } else {
        content = await readFile(join(site, path));
        if (path.startsWith(normalize("/admin/"))) {
          content = content.toString().replace(/^---\r?\n[\s\S]*?---\r?\n/, "").replaceAll("{{ site.github.build_revision }}", process.env.REVISION ?? "dev");
        }
      }
      response.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream", "Cache-Control": "no-store" }).end(content);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "EISDIR") console.error(error.message);
      response.writeHead(404).end();
    }
  }).listen(port, () => console.log(`http://localhost:${port}/admin/`));
}

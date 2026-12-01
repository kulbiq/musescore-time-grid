// A static file server on a free local port: each request path is looked up in the folders given,
// in order. Pages read over http, not file://, so they may fetch the test recordings.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

export async function serve(...folders) {
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
    for (const folder of folders) {
      try {
        const body = readFileSync(join(folder, path));
        res.setHeader("Content-Type", TYPES[extname(path)] || "application/octet-stream");
        return res.end(body);
      } catch {}
    }
    res.statusCode = 404;
    res.end();
  }).listen(0, "127.0.0.1");
  await new Promise(r => server.on("listening", r));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

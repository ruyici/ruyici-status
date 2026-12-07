import {createReadStream, statSync} from "node:fs";
import {createServer} from "node:http";
import {extname, resolve, sep} from "node:path";
import {fileURLToPath} from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const snapshot = resolve(process.argv[2] || "");
const port = Number.parseInt(process.argv[3] || "8000", 10);
const files = new Set(["latest.json", "incidents.json", "history.json"]);
const types = new Map([
  [".html", "text/html; charset=utf-8"], [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"], [".json", "application/json; charset=utf-8"],
]);

if (!process.argv[2] || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("Usage: node scripts/serve-live.mjs SNAPSHOT_DIR [PORT]");
  process.exit(2);
}

for (const name of files) {
  const details = statSync(resolve(snapshot, name));
  if (!details.isFile()) throw new Error(`Missing snapshot file: ${name}`);
}

function inside(base, path) {
  return path === base || path.startsWith(`${base}${sep}`);
}

createServer((request, response) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }
  const dataMatch = pathname.match(/^\/data\/(latest|incidents|history)\.json$/);
  const base = dataMatch ? snapshot : root;
  const relative = dataMatch ? `${dataMatch[1]}.json` : pathname === "/" ? "index.html" : pathname.slice(1);
  const path = resolve(base, relative);
  if (!inside(base, path)) {
    response.writeHead(403).end("Forbidden");
    return;
  }
  let details;
  try {
    details = statSync(path);
  } catch {
    response.writeHead(404).end("Not found");
    return;
  }
  if (!details.isFile()) {
    response.writeHead(404).end("Not found");
    return;
  }
  response.writeHead(200, {
    "Content-Type": types.get(extname(path)) || "application/octet-stream",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(path).pipe(response);
}).listen(port, "127.0.0.1", () => {
  console.log(`Dashboard: http://127.0.0.1:${port}`);
  console.log(`Snapshot: ${snapshot}`);
});

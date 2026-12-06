#!/usr/bin/env node
/* Tiny static server. No dependencies, no build step. Serves only the app files. */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = import.meta.dirname;
const PORT = Number(process.env.PORT || 8901);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json" };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://local");
  if (url.pathname === "/favicon.ico") { res.writeHead(204).end(); return; }

  const rel = url.pathname === "/" ? "/index.html" : url.pathname;
  const file = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ""));

  if (!file.startsWith(ROOT)) { res.writeHead(403).end("forbidden"); return; }

  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
});

server.listen(PORT, () => console.log(`PROCEDURE EPISODE on http://localhost:${PORT}`));

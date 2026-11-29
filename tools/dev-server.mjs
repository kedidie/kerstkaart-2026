#!/usr/bin/env node
/**
 * Minimal local dev server (no dependencies, Node 18+).
 *
 *   node tools/dev-server.mjs            → http://localhost:8080
 *   node tools/dev-server.mjs 3000       → other port
 *
 * - Serves the project folder statically (like GitHub Pages).
 * - Accepts POST /__save?file=<path> from the tool pages so a compiled
 *   .mind target or generated .glb model is written straight into the project.
 *   Only targets/*.mind, models/*.glb and assets/images/*.(png|svg) are allowed.
 * - Listens on 127.0.0.1 only. The camera works on http://localhost in desktop
 *   browsers; a phone needs HTTPS → test on GitHub Pages.
 */
import { createServer } from 'node:http';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.argv[2]) || 8080;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mind': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.md': 'text/markdown; charset=utf-8',
};

const SAVE_RULES = [/^targets\/[\w.-]+\.mind$/, /^models\/[\w.-]+\.glb$/, /^assets\/images\/[\w.-]+\.(png|svg|webp|jpg)$/];

function safePath(rel) {
  const p = normalize(join(ROOT, decodeURIComponent(rel)));
  return p === ROOT || p.startsWith(ROOT + sep) ? p : null;
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'POST' && url.pathname === '/__save') {
      const file = (url.searchParams.get('file') || '').replace(/\\/g, '/');
      if (!SAVE_RULES.some((r) => r.test(file))) {
        res.writeHead(400).end('Path not allowed');
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const buf = Buffer.concat(chunks);
      await writeFile(safePath(file), buf);
      console.log(`saved ${file} (${(buf.length / 1024).toFixed(1)} KB)`);
      res.writeHead(200, { 'content-type': 'text/plain' }).end(`OK ${file} ${buf.length} bytes`);
      return;
    }

    let p = safePath(url.pathname.slice(1));
    if (!p) {
      res.writeHead(403).end();
      return;
    }
    let s = await stat(p).catch(() => null);
    if (s?.isDirectory()) {
      p = join(p, 'index.html');
      s = await stat(p).catch(() => null);
    }
    if (!s) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(p).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(await readFile(p));
  } catch (err) {
    console.error(err);
    res.writeHead(500).end(String(err));
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Kerstkaart dev server: http://localhost:${PORT}/`);
  console.log(`  Target compiler:      http://localhost:${PORT}/tools/compile-target.html`);
  console.log(`  3D-scene generator:   http://localhost:${PORT}/tools/build-model.html`);
});

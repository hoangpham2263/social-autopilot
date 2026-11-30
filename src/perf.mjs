// Speed helpers of the local server: compressed + cached responses, small cached image thumbnails.
// Nothing here knows the app's data; src/server.mjs decides what is public, what needs a login and which roots are allowed.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, statSync, readFileSync, writeFileSync, renameSync, createReadStream, readdirSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, brotliCompressSync, constants as zc } from "node:zlib";

// ----- compression -----
const COMPRESSIBLE = /^(text\/|application\/(json|javascript)|image\/svg|image\/x-icon)/;
export const compressible = (type) => COMPRESSIBLE.test(String(type || ""));
// "br" when the client accepts it (browsers only say so over https), else "gzip", else "". Bodies under 1 KB are left alone.
export const pickEncoding = (acceptEncoding, size) => {
  if (size < 1024) return "";
  const a = String(acceptEncoding || "").toLowerCase();
  return /\bbr\b/.test(a) ? "br" : /\bgzip\b/.test(a) ? "gzip" : "";
};
export const compress = (buf, enc) => (enc === "br"
  ? brotliCompressSync(buf, { params: { [zc.BROTLI_PARAM_QUALITY]: 4, [zc.BROTLI_PARAM_SIZE_HINT]: buf.length } })
  : gzipSync(buf, { level: 5 }));

// One response with a body held in memory (JSON, HTML): compressed when the client accepts it and the type is text.
export function sendBody(res, status, type, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const enc = compressible(type) ? pickEncoding(res.req?.headers["accept-encoding"], buf.length) : "";
  const out = enc ? compress(buf, enc) : buf;
  res.writeHead(status, { "content-type": type, "content-length": out.length, vary: "Accept-Encoding", ...(enc ? { "content-encoding": enc } : {}), ...headers });
  res.end(res.req?.method === "HEAD" ? undefined : out);
}

// ----- files: ETag + Last-Modified, 304, compressed text assets kept in memory -----
const etagOf = (st, extra = "") => `W/"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}${extra}"`;
const notModified = (req, etag, st) => {
  const inm = req.headers["if-none-match"];
  if (inm) return inm.split(",").some((t) => t.trim() === etag || t.trim() === etag.replace(/^W\//, ""));
  const ims = Date.parse(req.headers["if-modified-since"] || "");
  return Number.isFinite(ims) && Math.floor(st.mtimeMs / 1000) <= Math.floor(ims / 1000);
};
const packed = new Map(); // path|encoding -> { key, buf }: compressed copy of a static text file, rebuilt when the file changes
export function sendStatic(req, res, file, type, cacheControl) {
  let st;
  try { st = statSync(file); if (!st.isFile()) throw new Error("not a file"); } catch { res.writeHead(404); return res.end(); }
  const etag = etagOf(st);
  const base = { "content-type": type, "cache-control": cacheControl, etag, "last-modified": new Date(st.mtimeMs).toUTCString(), vary: "Accept-Encoding" };
  if (notModified(req, etag, st)) { res.writeHead(304, base); return res.end(); }
  const enc = compressible(type) ? pickEncoding(req.headers["accept-encoding"], st.size) : "";
  if (enc) {
    const k = `${file}|${enc}`, key = etag;
    let hit = packed.get(k);
    if (!hit || hit.key !== key) { hit = { key, buf: compress(readFileSync(file), enc) }; packed.set(k, hit); }
    res.writeHead(200, { ...base, "content-encoding": enc, "content-length": hit.buf.length });
    return res.end(req.method === "HEAD" ? undefined : hit.buf);
  }
  res.writeHead(200, { ...base, "content-length": st.size });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
}

// ----- thumbnails -----
// sharp (libvips, prebuilt binaries for Windows/macOS/Linux) resizes an image in a few ms. It is an optional dependency in practice:
// when it cannot be loaded the server serves the original file, so the app still works (only slower).
let sharpP = null;
const loadSharp = () => (sharpP ||= import("sharp").then((m) => { const s = m.default || m; try { s.concurrency(2); s.cache({ files: 0, memory: 64 }); } catch {} return s; }).catch(() => null));
export const THUMB_WIDTHS = [160, 256, 512, 768, 1024];
export const thumbWidth = (w) => { const n = Number(w) || 256; return THUMB_WIDTHS.find((x) => x >= n) || THUMB_WIDTHS[THUMB_WIDTHS.length - 1]; };
const building = new Map(); // cache file -> promise, so one thumbnail is built once however many requests ask for it
const MIN_BYTES = 24 * 1024; // smaller than this: the original is already thumbnail-sized

// The cached thumbnail of an image: { file, etag } (built on the first request), or null when the original should be served.
export async function thumbOf(srcFile, width, cacheDir) {
  let st;
  try { st = statSync(srcFile); } catch { return null; }
  if (!st.isFile() || st.size < MIN_BYTES) return null;
  const sharp = await loadSharp();
  if (!sharp) return null;
  const key = createHash("sha1").update(`${srcFile}|${Math.round(st.mtimeMs)}|${st.size}|${width}`).digest("hex");
  const out = join(cacheDir, key.slice(0, 2), `${key}.webp`);
  if (!existsSync(out)) {
    if (!building.has(out)) {
      building.set(out, (async () => {
        mkdirSync(join(cacheDir, key.slice(0, 2)), { recursive: true });
        const tmp = `${out}.${process.pid}.${Date.now()}.tmp`;
        await sharp(srcFile, { failOn: "none", limitInputPixels: 268402689 }).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 72, effort: 3 }).toFile(tmp);
        renameSync(tmp, out);
      })().finally(() => building.delete(out)));
    }
    try { await building.get(out); } catch { return null; }
  }
  return { file: out, etag: `"t-${key.slice(0, 20)}"` };
}
export function sendThumb(req, res, thumb) {
  const st = statSync(thumb.file);
  const base = { "content-type": "image/webp", "cache-control": "private, no-cache", etag: thumb.etag, "last-modified": new Date(st.mtimeMs).toUTCString() };
  if ((req.headers["if-none-match"] || "").split(",").some((t) => t.trim() === thumb.etag)) { res.writeHead(304, base); return res.end(); }
  res.writeHead(200, { ...base, "content-length": st.size });
  if (req.method === "HEAD") return res.end();
  createReadStream(thumb.file).pipe(res);
}

// ----- fingerprint: the cheap "did the files change?" check behind the short result caches -----
// A list of files and folders -> one string of their sizes and modification times (missing ones count as "-"); folders list their children too.
export function fingerprint(paths, { depth = 0 } = {}) {
  const parts = [];
  const one = (p, d) => {
    let st;
    try { st = statSync(p); } catch { parts.push("-"); return; }
    parts.push(`${st.size}:${Math.round(st.mtimeMs)}`);
    if (d > 0 && st.isDirectory()) { let names = []; try { names = readdirSync(p); } catch {} for (const n of names) one(join(p, n), d - 1); }
  };
  for (const p of paths) one(p, depth);
  return parts.join("|");
}

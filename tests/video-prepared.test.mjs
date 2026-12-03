// Prepared notes: the fingerprint is only a fallback, the scan's rebuild() always rebuilds with the current standard and records which standard it used.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ws = mkdtempSync(join(tmpdir(), "sa-prep-"));
process.env.SA_WORKSPACE = ws;
const { prepared, rebuild, preparedInfo } = await import("../scripts/video-prepared.mjs");
test.after(() => rmSync(ws, { recursive: true, force: true }));

const scan = { updated: "2026-12-02T00:00:00Z", collections: [{ handle: "desks", title: "Desks" }], products: [{ key: "k1", url: "https://s.test/products/a", handle: "a", title: "Oak Desk", type: "Desk", collections: ["desks"] }] };
const bn = { default: "Warm.", collections: { desks: "Show the drawers." }, voice: "auto", voice_clause: "" };

test("fingerprint cache is the fallback; rebuild() ignores it and stamps the standard time", async () => {
  const a = prepared("b1", scan, bn);
  assert.equal(a.rebuilt, true); assert.ok(a.ranks && !('notes' in a), 'only the style ranks are stored: the notes are composed on demand');
  assert.equal(prepared("b1", scan, bn).rebuilt, false, "same inputs: cached");
  await new Promise((r) => setTimeout(r, 15));
  const b = rebuild("b1", scan, bn);
  assert.equal(b.rebuilt, true, "forced");
  assert.notEqual(b.at, a.at);
  const info = preparedInfo("b1"); assert.ok(info.at && info.std_at, "built-at and standard time recorded");
  assert.equal(preparedInfo("nobody"), null);
});

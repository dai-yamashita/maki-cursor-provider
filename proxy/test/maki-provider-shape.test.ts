import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const lua = readFileSync(new URL("../../lua/cursor/init.lua", import.meta.url), "utf8");
const manifest = readFileSync(new URL("../../plugin.toml", import.meta.url), "utf8");

test("the provider uses maki 0.7.2's top-level session_id headers", () => {
  assert.match(lua, /session_id\s*=\s*\{\s*headers\s*=\s*\{\s*"x-maki-session"\s*\}\s*\}/);
  assert.doesNotMatch(lua, /openai\s*=\s*\{[^}]*session_id/s);
  assert.doesNotMatch(lua, /session_id\s*=\s*\{\s*header\s*=/);
});

test("the manifest requires a maki release with session_id.headers", () => {
  const match = manifest.match(/min_maki_version\s*=\s*"(\d+)\.(\d+)\.(\d+)"/);
  assert.ok(match, "min_maki_version is missing");
  const [, major, minor, patch] = match.map(Number);
  const version = major * 1_000_000 + minor * 1_000 + patch;
  assert.ok(version >= 7002, `min_maki_version ${match[1]} is older than 0.7.2`);
});

test("the provider advertises the current Cursor/Grok Build surface", () => {
  assert.match(lua, /display_name\s*=\s*"Cursor \(Grok Build\)"/);
  assert.match(lua, /default_model\s*=\s*"auto"/);
  assert.match(lua, /prefixes\s*=\s*\{\s*"composer-2\.5"\s*\}/);
  assert.match(lua, /prefixes\s*=\s*\{\s*"auto"\s*\}/);
});

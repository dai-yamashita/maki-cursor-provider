import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  FALLBACK_CLIENT_VERSION,
  normalizeClientVersion,
  resetClientVersionCache,
  resolveClientVersion,
} from "../src/client-version.ts";

test("client versions keep the CLI prefix and reject anything else", () => {
  assert.equal(normalizeClientVersion("cli-2026.12.01-abc123"), "cli-2026.12.01-abc123");
  assert.equal(normalizeClientVersion("cli-2.0.7"), "cli-2.0.7");
  assert.equal(normalizeClientVersion("2026.12.01-abc123"), undefined);
  assert.equal(normalizeClientVersion("cli-"), undefined);
  assert.equal(normalizeClientVersion(""), undefined);
});

test("CURSOR_CLIENT_VERSION wins over installed versions", () => {
  resetClientVersionCache();
  assert.equal(
    resolveClientVersion({ CURSOR_CLIENT_VERSION: "cli-2099.01.01-test" } as NodeJS.ProcessEnv, []),
    "cli-2099.01.01-test",
  );
  resetClientVersionCache();
});

test("the newest installed cursor-agent version is used", () => {
  resetClientVersionCache();
  const dir = mkdtempSync(join(tmpdir(), "maki-cursor-version-"));
  try {
    mkdirSync(join(dir, "2026.10.16-old000"));
    mkdirSync(join(dir, "2026.12.01-new111"));
    mkdirSync(join(dir, "not-a-version"));
    assert.equal(resolveClientVersion({} as NodeJS.ProcessEnv, [dir]), "cli-2026.12.01-new111");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    resetClientVersionCache();
  }
});

test("an empty install falls back to the known-good version", () => {
  resetClientVersionCache();
  assert.equal(resolveClientVersion({} as NodeJS.ProcessEnv, []), FALLBACK_CLIENT_VERSION);
  resetClientVersionCache();
});

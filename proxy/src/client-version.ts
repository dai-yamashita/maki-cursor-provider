/**
 * Cursor's agent API gates some accounts on `x-cursor-client-version`. The
 * version is not part of the protocol, so keep it current the way the CLI does:
 * an explicit override, then the newest locally installed CLI, then a fallback.
 */
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const FALLBACK_CLIENT_VERSION = "cli-2026.11.05-86047df";

const CLIENT_VERSION_RE = /^cli-[0-9A-Za-z][0-9A-Za-z._-]*$/;
const VERSION_DIR_RE = /^\d{4}\.\d{2}\.\d{2}-[0-9A-Za-z]+$/;
const SEMVER_DIR_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z._-]+)?$/;

let cached: string | null = null;

export function normalizeClientVersion(value: string | undefined | null): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return CLIENT_VERSION_RE.test(trimmed) ? trimmed : undefined;
}

export function defaultVersionDirs(home = homedir()): string[] {
  return [
    join(home, ".local", "share", "cursor-agent", "versions"),
    join(home, ".grok", "versions"),
  ];
}

function versionFromDir(dir: string): string | undefined {
  try {
    const names = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => VERSION_DIR_RE.test(name) || SEMVER_DIR_RE.test(name))
      .sort()
      .reverse();
    for (const name of names) {
      const candidate = normalizeClientVersion(`cli-${name}`);
      if (candidate) return candidate;
    }
  } catch {
    // Missing directories are normal.
  }
  return undefined;
}

export function resolveClientVersion(
  env: NodeJS.ProcessEnv = process.env,
  dirs: readonly string[] = defaultVersionDirs(),
): string {
  if (cached) return cached;
  const fromEnv = normalizeClientVersion(env.CURSOR_CLIENT_VERSION);
  if (fromEnv) {
    cached = fromEnv;
    return cached;
  }
  for (const dir of dirs) {
    const found = versionFromDir(dir);
    if (found) {
      cached = found;
      return cached;
    }
  }
  cached = FALLBACK_CLIENT_VERSION;
  return cached;
}

/** @internal Test-only. */
export function resetClientVersionCache(): void {
  cached = null;
}

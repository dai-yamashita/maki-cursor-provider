/**
 * Resolve the Run stream origin for this account.
 *
 * Cursor's control plane (api2.cursor.sh) answers `GetServerConfig` with the
 * regional agent host (`agentn.us.api5.cursor.sh`, `agentn.global...`). Team
 * and region-routed accounts can be rejected silently by the wrong host, so
 * resolve it once per token and keep it for the process lifetime.
 */
import { createHash } from "node:crypto";
import { resolveClientVersion } from "./client-version.ts";
import { cursorApiBase, cursorHeaders } from "./cursor-http.ts";
import { proxyLog } from "./log.ts";

const SERVER_CONFIG_PATH = "/aiserver.v1.ServerConfigService/GetServerConfig";
const DEFAULT_TIMEOUT_MS = 15_000;

const resolved = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

export interface AgentUrlOptions {
  apiBase?: string;
  clientVersion?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Any authoritative https `*.cursor.sh` origin, or undefined. */
export function normalizeAgentRunOrigin(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== "https:") return undefined;
    if (parsed.username || parsed.password) return undefined;
    if (!/^([a-z0-9-]+\.)+cursor\.sh$/i.test(parsed.hostname)) return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function cacheKey(accessToken: string, apiBase: string): string {
  const tokenHash = createHash("sha256").update(accessToken).digest("hex").slice(0, 16);
  return `${tokenHash}|${apiBase}`;
}

export async function resolveAgentUrl(
  accessToken: string,
  options: AgentUrlOptions = {},
): Promise<string> {
  const apiBase = (options.apiBase ?? cursorApiBase()).replace(/\/+$/, "");
  const key = cacheKey(accessToken, apiBase);
  const cached = resolved.get(key);
  if (cached) return cached;
  const pending = inflight.get(key);
  if (pending) return pending;

  const promise = (async () => {
    const clientVersion = options.clientVersion ?? resolveClientVersion();
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const response = await fetchImpl(`${apiBase}${SERVER_CONFIG_PATH}`, {
        method: "POST",
        headers: cursorHeaders(accessToken, clientVersion),
        body: JSON.stringify({ telem_enabled: false }),
        signal: controller.signal,
        redirect: "manual",
      });
      if (!response.ok) {
        throw new Error(`GetServerConfig failed: HTTP ${response.status}`);
      }
      const body = (await response.json()) as {
        agentUrlConfig?: { agentnUrl?: unknown; agentUrl?: unknown };
      };
      const raw = body.agentUrlConfig?.agentnUrl ?? body.agentUrlConfig?.agentUrl;
      const origin = normalizeAgentRunOrigin(raw);
      if (!origin) {
        throw new Error(
          raw
            ? "GetServerConfig returned an invalid Cursor agent URL"
            : "GetServerConfig response missing agentUrlConfig.agentnUrl",
        );
      }
      resolved.set(key, origin);
      proxyLog(`agent url: ${origin}`);
      return origin;
    } finally {
      clearTimeout(timer);
      inflight.delete(key);
    }
  })();

  inflight.set(key, promise);
  return promise;
}

/**
 * Resolve the Run host, falling back to the control-plane origin when the
 * lookup fails. The old behaviour (Run on api2) still works for accounts that
 * are not region-routed, so a failed lookup must not take the proxy down.
 */
export async function resolveAgentUrlOr(
  accessToken: string,
  options: AgentUrlOptions = {},
): Promise<string> {
  const override = normalizeAgentRunOrigin(process.env.CURSOR_AGENT_URL);
  if (override) return override;
  try {
    return await resolveAgentUrl(accessToken, options);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    proxyLog(`agent url: ${message}; falling back to ${options.apiBase ?? cursorApiBase()}`);
    return options.apiBase ?? cursorApiBase();
  }
}

/** @internal Test-only. */
export function resetAgentUrlCache(): void {
  resolved.clear();
  inflight.clear();
}

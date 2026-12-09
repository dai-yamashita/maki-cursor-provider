import crypto from "node:crypto";

/** The Cursor control-plane origin: auth, catalogues and usage. */
export function cursorApiBase(): string {
  const configured = process.env.CURSOR_API_URL?.trim();
  return configured && configured.length > 0 ? configured : "https://api2.cursor.sh";
}

/**
 * Headers the current Cursor CLI sends. The same set works for the JSON
 * unary calls (GetServerConfig, AvailableModels, DashboardService).
 */
export function cursorHeaders(
  accessToken: string,
  clientVersion: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    authorization: `Bearer ${accessToken}`,
    "content-type": "application/json",
    accept: "application/json",
    "connect-protocol-version": "1",
    "x-cursor-client-type": "cli",
    "x-cursor-client-version": clientVersion,
    "x-cursor-client-app": "cli",
    "x-cursor-app-domain": "agent",
    "x-ghost-mode": "true",
    "x-request-id": crypto.randomUUID(),
    ...extra,
  };
}

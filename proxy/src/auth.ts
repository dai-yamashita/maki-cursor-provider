import { cursorApiBase } from "./cursor-http.ts";
import { generatePKCE } from "./pkce.ts";

const CURSOR_LOGIN_URL = process.env.CURSOR_LOGIN_URL ?? "https://cursor.com/loginDeepControl";
const CURSOR_OAUTH_CLIENT_ID =
  process.env.CURSOR_OAUTH_CLIENT_ID ?? "KbZUR41cY7W6zRSdpSUJ7I7mLYBKOCmB";

function pollUrl(): string {
  return `${cursorApiBase()}/auth/poll`;
}

function oauthTokenUrl(): string {
  return process.env.CURSOR_OAUTH_TOKEN_URL ?? `${cursorApiBase()}/oauth/token`;
}

const POLL_MAX_ATTEMPTS = 150;
const POLL_BASE_DELAY = 1000;
const POLL_MAX_DELAY = 10_000;
const POLL_BACKOFF_MULTIPLIER = 1.2;

export interface CursorAuthParams {
  verifier: string;
  challenge: string;
  uuid: string;
  loginUrl: string;
}

export interface CursorCredentials {
  access: string;
  refresh: string;
  expires: number;
}


export async function generateCursorAuthParams(): Promise<CursorAuthParams> {
  const { verifier, challenge } = await generatePKCE();
  const uuid = crypto.randomUUID();

  const params = new URLSearchParams({
    challenge,
    uuid,
    mode: "login",
    redirectTarget: "cli",
    surface: "grok-build",
    supportsSelectedTeamLogin: "true",
  });

  const loginUrl = `${CURSOR_LOGIN_URL}?${params.toString()}`;
  return { verifier, challenge, uuid, loginUrl };
}

export async function pollCursorAuth(
  uuid: string,
  verifier: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  let delay = POLL_BASE_DELAY;
  let consecutiveErrors = 0;

  for (let attempt = 0; attempt < POLL_MAX_ATTEMPTS; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, delay));

    try {
      const response = await fetch(
        `${pollUrl()}?uuid=${uuid}&verifier=${verifier}`,
      );

      if (response.status === 404) {
        consecutiveErrors = 0;
        delay = Math.min(delay * POLL_BACKOFF_MULTIPLIER, POLL_MAX_DELAY);
        continue;
      }

      if (response.ok) {
        const data = (await response.json()) as {
          accessToken: string;
          refreshToken: string;
        };
        return {
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        };
      }

      throw new Error(`Poll failed: ${response.status}`);
    } catch {
      consecutiveErrors++;
      if (consecutiveErrors >= 3) {
        throw new Error(
          "Too many consecutive errors during Cursor auth polling",
        );
      }
    }
  }

  throw new Error("Cursor authentication polling timeout");
}

export async function refreshCursorToken(
  refreshToken: string,
): Promise<CursorCredentials> {
  const response = await fetch(oauthTokenUrl(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-cursor-client-type": "cli",
    },
    body: JSON.stringify({
      grant_type: "refresh_token",
      client_id: CURSOR_OAUTH_CLIENT_ID,
      refresh_token: refreshToken,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    access_token?: unknown;
    refresh_token?: unknown;
    shouldLogout?: unknown;
    error?: unknown;
  };

  if (!response.ok) {
    throw new Error(
      `Cursor token refresh failed: HTTP ${response.status}` +
        (typeof data.error === "string" && data.error ? ` (${data.error})` : ""),
    );
  }
  if (data.shouldLogout === true) {
    throw new Error("Cursor ended the session; run `maki auth login cursor` again");
  }
  if (typeof data.access_token !== "string" || data.access_token === "") {
    throw new Error("Cursor token refresh returned no access token; run `maki auth login cursor` again");
  }

  // The browser-login response carries no new refresh token. Cursor's IDE
  // stores the new access token as both, so the next renewal uses it.
  return {
    access: data.access_token,
    refresh:
      typeof data.refresh_token === "string" && data.refresh_token !== ""
        ? data.refresh_token
        : data.access_token,
    expires: getTokenExpiry(data.access_token),
  };
}


/**
 * Extract JWT expiry with 5-minute safety margin.
 * Falls back to 1 hour from now if token can't be parsed.
 */
export function getTokenExpiry(token: string): number {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) {
      return Date.now() + 3600 * 1000;
    }
    const decoded = JSON.parse(
      atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")),
    );
    if (
      decoded &&
      typeof decoded === "object" &&
      typeof decoded.exp === "number"
    ) {
      return decoded.exp * 1000 - 5 * 60 * 1000;
    }
  } catch {
  }
  return Date.now() + 3600 * 1000;
}

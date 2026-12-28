import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import test from "node:test";
import { generateCursorAuthParams, refreshCursorToken } from "../src/auth.ts";

async function withServer(
  reply: (body: unknown, headers: http.IncomingHttpHeaders) => {
    status: number;
    body: unknown;
  },
  run: (url: string, seen: { body?: unknown; headers?: http.IncomingHttpHeaders }) => Promise<void>,
): Promise<void> {
  const seen: { body?: unknown; headers?: http.IncomingHttpHeaders } = {};
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      seen.body = raw ? JSON.parse(raw) : undefined;
      seen.headers = req.headers;
      const answer = reply(seen.body, req.headers);
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(JSON.stringify(answer.body));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const saved = process.env.CURSOR_OAUTH_TOKEN_URL;
  process.env.CURSOR_OAUTH_TOKEN_URL = `http://127.0.0.1:${port}/oauth/token`;
  try {
    await run(process.env.CURSOR_OAUTH_TOKEN_URL, seen);
  } finally {
    if (saved === undefined) delete process.env.CURSOR_OAUTH_TOKEN_URL;
    else process.env.CURSOR_OAUTH_TOKEN_URL = saved;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("the browser login URL asks for the Grok Build CLI surface", async () => {
  const params = await generateCursorAuthParams();
  const url = new URL(params.loginUrl);
  assert.equal(url.origin + url.pathname, "https://cursor.com/loginDeepControl");
  assert.equal(url.searchParams.get("mode"), "login");
  assert.equal(url.searchParams.get("redirectTarget"), "cli");
  assert.equal(url.searchParams.get("surface"), "grok-build");
  assert.equal(url.searchParams.get("supportsSelectedTeamLogin"), "true");
  assert.equal(url.searchParams.get("uuid"), params.uuid);
  assert.ok(params.challenge);
  assert.ok(params.verifier);
});

test("browser-login refresh uses the refresh_token grant and the CLI client id", async () => {
  await withServer(
    () => ({ status: 200, body: { access_token: "new-access" } }),
    async (_url, seen) => {
      const creds = await refreshCursorToken("old-refresh");
      assert.equal(creds.access, "new-access");
      assert.equal(creds.refresh, "new-access");
      assert.equal(typeof creds.expires, "number");
      assert.deepEqual(seen.body, {
        grant_type: "refresh_token",
        client_id: "KbZUR41cY7W6zRSdpSUJ7I7mLYBKOCmB",
        refresh_token: "old-refresh",
      });
      assert.equal(seen.headers?.["x-cursor-client-type"], "cli");
    },
  );
});

test("a refresh response can rotate the refresh token", async () => {
  await withServer(
    () => ({ status: 200, body: { access_token: "new-access", refresh_token: "new-refresh" } }),
    async () => {
      const creds = await refreshCursorToken("old-refresh");
      assert.equal(creds.refresh, "new-refresh");
    },
  );
});

test("shouldLogout and an empty access token fail with a re-login message", async () => {
  await withServer(
    () => ({ status: 200, body: { shouldLogout: true } }),
    async () => {
      await assert.rejects(refreshCursorToken("old-refresh"), /maki auth login cursor/);
    },
  );
  await withServer(
    () => ({ status: 200, body: { access_token: "" } }),
    async () => {
      await assert.rejects(refreshCursorToken("old-refresh"), /maki auth login cursor/);
    },
  );
});

test("an HTTP rejection reports the status", async () => {
  await withServer(
    () => ({ status: 401, body: { error: "unauthenticated" } }),
    async () => {
      await assert.rejects(refreshCursorToken("old-refresh"), /HTTP 401/);
    },
  );
});

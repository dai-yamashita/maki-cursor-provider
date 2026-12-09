import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeAgentRunOrigin,
  resetAgentUrlCache,
  resolveAgentUrl,
  resolveAgentUrlOr,
} from "../src/agent-url.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("normalizes only https Cursor agent origins", () => {
  assert.equal(
    normalizeAgentRunOrigin("https://agentn.global.api5.cursor.sh"),
    "https://agentn.global.api5.cursor.sh",
  );
  assert.equal(
    normalizeAgentRunOrigin("agentn.us.api5.cursor.sh"),
    "https://agentn.us.api5.cursor.sh",
  );
  assert.equal(normalizeAgentRunOrigin("http://agentn.global.api5.cursor.sh"), undefined);
  assert.equal(normalizeAgentRunOrigin("https://evil.example"), undefined);
  assert.equal(normalizeAgentRunOrigin("https://user:pass@agentn.global.api5.cursor.sh"), undefined);
  assert.equal(normalizeAgentRunOrigin(""), undefined);
  assert.equal(normalizeAgentRunOrigin(undefined), undefined);
});

test("GetServerConfig resolves agentnUrl once per token", async () => {
  resetAgentUrlCache();
  let calls = 0;
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    assert.equal(String(input), "https://api2.cursor.sh/aiserver.v1.ServerConfigService/GetServerConfig");
    assert.equal(new Headers(init?.headers).get("x-cursor-client-version"), "cli-test");
    assert.deepEqual(JSON.parse(String(init?.body)), { telem_enabled: false });
    return jsonResponse({
      agentUrlConfig: {
        agentUrl: "https://agentn.global.api5.cursor.sh",
        agentnUrl: "https://agentn.us.api5.cursor.sh",
      },
    });
  };
  const first = await resolveAgentUrl("token", {
    apiBase: "https://api2.cursor.sh",
    clientVersion: "cli-test",
    fetchImpl: fetchImpl as typeof fetch,
  });
  const second = await resolveAgentUrl("token", {
    apiBase: "https://api2.cursor.sh",
    clientVersion: "cli-test",
    fetchImpl: fetchImpl as typeof fetch,
  });
  assert.equal(first, "https://agentn.us.api5.cursor.sh");
  assert.equal(second, first);
  assert.equal(calls, 1);
  resetAgentUrlCache();
});

test("resolveAgentUrl fails closed and resolveAgentUrlOr falls back", async () => {
  resetAgentUrlCache();
  const saved = process.env.CURSOR_AGENT_URL;
  delete process.env.CURSOR_AGENT_URL;
  try {
    await assert.rejects(
      resolveAgentUrl("token", {
        apiBase: "https://api2.cursor.sh",
        fetchImpl: (async () => jsonResponse({ agentUrlConfig: {} })) as typeof fetch,
      }),
      /missing agentUrlConfig/,
    );
    resetAgentUrlCache();
    const fallback = await resolveAgentUrlOr("token", {
      apiBase: "https://api2.cursor.sh",
      fetchImpl: (async () => new Response("boom", { status: 500 })) as typeof fetch,
    });
    assert.equal(fallback, "https://api2.cursor.sh");
  } finally {
    if (saved === undefined) delete process.env.CURSOR_AGENT_URL;
    else process.env.CURSOR_AGENT_URL = saved;
    resetAgentUrlCache();
  }
});

test("CURSOR_AGENT_URL overrides discovery", async () => {
  resetAgentUrlCache();
  const saved = process.env.CURSOR_AGENT_URL;
  process.env.CURSOR_AGENT_URL = "https://agentn.eu.api5.cursor.sh";
  try {
    const url = await resolveAgentUrlOr("token", {
      apiBase: "https://api2.cursor.sh",
      fetchImpl: (async () => {
        throw new Error("must not be called");
      }) as typeof fetch,
    });
    assert.equal(url, "https://agentn.eu.api5.cursor.sh");
  } finally {
    if (saved === undefined) delete process.env.CURSOR_AGENT_URL;
    else process.env.CURSOR_AGENT_URL = saved;
    resetAgentUrlCache();
  }
});

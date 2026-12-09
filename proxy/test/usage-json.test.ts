import assert from "node:assert/strict";
import test from "node:test";
import {
  allowsModel,
  applyPlanInfo,
  decodeCurrentPeriodUsageJson,
  decodePlanInfoJson,
  fetchCurrentPeriodUsage,
  fetchPlanInfo,
} from "../src/usage.ts";

const RESET_MS = 1799027501000;

const RAW = {
  billingCycleStart: "1796349101000",
  billingCycleEnd: String(RESET_MS),
  planUsage: {
    remaining: 2000,
    limit: 2000,
    remainingBonus: false,
    autoPercentUsed: 0,
    apiPercentUsed: 0,
    totalPercentUsed: 0,
  },
  displayMessage: "You've used 0% of your included usage",
  namedModelSelectedDisplayMessage: "You've used 0% of your included API usage",
  autoBucketModels: ["default", "composer-2.5", "grok-4.7", ""],
};

test("GetCurrentPeriodUsage JSON decodes the Team plan shape", () => {
  const snapshot = decodeCurrentPeriodUsageJson(RAW);
  assert.ok(snapshot);
  if (!snapshot) return;
  assert.equal(snapshot.apiExhausted, false);
  assert.equal(snapshot.apiPercentUsed, 0);
  assert.equal(snapshot.autoPercentUsed, 0);
  assert.equal(snapshot.totalPercentUsed, 0);
  assert.equal(snapshot.limitCents, 2000);
  assert.equal(snapshot.totalSpendCents, 0);
  assert.equal(snapshot.remainingCents, 2000);
  assert.equal(snapshot.resetAt, new Date(RESET_MS).toISOString());
  assert.equal(snapshot.displayMessage, "You've used 0% of your included usage");
  assert.equal(snapshot.namedModelMessage, "You've used 0% of your included API usage");
  assert.equal(allowsModel(snapshot, "composer-2.5"), true);
  assert.equal(allowsModel(snapshot, "grok-4.7"), true);
  assert.equal(allowsModel(snapshot, "claude-opus-5"), false);
});

test("a full API pool blocks named models but not the auto bucket", () => {
  const snapshot = decodeCurrentPeriodUsageJson({
    ...RAW,
    planUsage: { ...RAW.planUsage, apiPercentUsed: 100, totalPercentUsed: 42 },
  });
  assert.ok(snapshot);
  if (!snapshot) return;
  assert.equal(snapshot.apiExhausted, true);
  assert.equal(allowsModel(snapshot, "grok-4.7"), true);
  assert.equal(allowsModel(snapshot, "glm-5p3"), false);
});

test("GetPlanInfo JSON distinguishes monthly and weekly plans", () => {
  const monthly = decodePlanInfoJson({
    planInfo: {
      planName: "Team",
      includedUsagePeriod: "INCLUDED_USAGE_PERIOD_MONTHLY",
      billingCycleEnd: String(RESET_MS),
    },
  });
  assert.deepEqual(monthly, {
    planName: "Team",
    includedUsagePeriod: "monthly",
    includedUsageResetsAt: new Date(RESET_MS).toISOString(),
    billingCycleEnd: new Date(RESET_MS).toISOString(),
  });

  const weekly = decodePlanInfoJson({
    planInfo: {
      planName: "Premium",
      includedUsagePeriod: "INCLUDED_USAGE_PERIOD_WEEKLY",
      includedUsageResetsAt: String(RESET_MS),
    },
  });
  assert.equal(weekly?.includedUsagePeriod, "weekly");
  assert.equal(weekly?.includedUsageResetsAt, new Date(RESET_MS).toISOString());
});

test("the plan period decides which percent gates the run", () => {
  const snapshot = decodeCurrentPeriodUsageJson({
    ...RAW,
    planUsage: { ...RAW.planUsage, apiPercentUsed: 10, totalPercentUsed: 100 },
  });
  assert.ok(snapshot);
  if (!snapshot) return;
  const weekly = applyPlanInfo(snapshot, {
    planName: "Premium",
    includedUsagePeriod: "weekly",
    includedUsageResetsAt: new Date(RESET_MS).toISOString(),
  });
  assert.equal(weekly.apiExhausted, true);
  assert.equal(weekly.resetAt, new Date(RESET_MS).toISOString());

  const monthly = applyPlanInfo(snapshot, {
    planName: "Team",
    includedUsagePeriod: "monthly",
  });
  assert.equal(monthly.apiExhausted, false);
});

test("the JSON fetchers post to DashboardService with CLI headers", async () => {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(input), init });
    const method = String(input).slice(String(input).lastIndexOf("/") + 1);
    return new Response(
      JSON.stringify(
        method === "GetPlanInfo"
          ? { planInfo: { planName: "Team", includedUsagePeriod: "INCLUDED_USAGE_PERIOD_MONTHLY" } }
          : RAW,
      ),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const usage = await fetchCurrentPeriodUsage("token", { fetchImpl });
  const plan = await fetchPlanInfo("token", { fetchImpl });
  assert.equal(usage?.limitCents, 2000);
  assert.equal(plan?.planName, "Team");
  assert.equal(seen.length, 2);
  assert.match(seen[0]!.url, /\/aiserver\.v1\.DashboardService\/GetCurrentPeriodUsage$/);
  assert.equal(new Headers(seen[0]!.init?.headers).get("x-cursor-client-type"), "cli");
  assert.equal(new Headers(seen[0]!.init?.headers).get("x-cursor-app-domain"), "agent");
  assert.equal(String(seen[0]!.init?.body), "{}");
});

/** Decodes `DashboardService/GetCurrentPeriodUsage` and turns it into the
 * check the proxy applies before forwarding a run: the included API spend and
 * remaining bonus credits gate the non-auto models Cursor exposes. */
import { resolveClientVersion } from "./client-version.ts";
import { cursorApiBase, cursorHeaders } from "./cursor-http.ts";
import { readMessage, type WireField } from "./proto-wire.ts";

export type IncludedUsagePeriod = "weekly" | "monthly";

export interface UsagePlanInfo {
  planName?: string;
  includedUsagePeriod?: IncludedUsagePeriod | null;
  includedUsageResetsAt?: string | null;
  billingCycleEnd?: string | null;
}

export interface UsageSnapshot {
  apiExhausted: boolean;
  apiPercentUsed: number | null;
  autoPercentUsed: number | null;
  totalPercentUsed: number | null;
  limitCents: number;
  totalSpendCents: number;
  remainingCents: number;
  remainingBonusCents: number;
  resetAt: string | null;
  displayMessage: string;
  namedModelMessage: string;
  autoBucketModels: ReadonlySet<string>;
  planName?: string;
  includedUsagePeriod?: IncludedUsagePeriod | null;
  includedUsageResetsAt?: string | null;
}

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH_DELIMITED = 2;

const decoder = new TextDecoder();

function readLargeVarint(data: Uint8Array): number {
  let value = 0;
  let factor = 1;
  let index = 0;
  while (index < data.length) {
    const byte = data[index]!;
    index += 1;
    value += (byte & 0x7f) * factor;
    if ((byte & 0x80) === 0) return value;
    factor *= 128;
  }
  throw new Error("truncated varint");
}

function varintValue(field: WireField): number | null {
  if (field.wire !== WIRE_VARINT || field.body.length === 0) return null;
  return readLargeVarint(field.body);
}

function doubleValue(field: WireField): number | null {
  if (field.wire !== WIRE_FIXED64 || field.body.length !== 8) return null;
  return new DataView(field.body.buffer, field.body.byteOffset, 8).getFloat64(0, true);
}

function stringValue(field: WireField): string {
  return field.wire === WIRE_LENGTH_DELIMITED ? decoder.decode(field.body) : "";
}

function isoFromMillis(millis: number | null): string | null {
  if (millis === null || !Number.isFinite(millis) || millis <= 0) return null;
  const date = new Date(millis);
  const time = date.getTime();
  if (Number.isNaN(time)) return null;
  return date.toISOString();
}

function firstVarint(fields: WireField[], ...candidates: number[]): number | null {
  for (const candidate of candidates) {
    for (const field of fields) {
      if (field.field !== candidate) continue;
      const value = varintValue(field);
      if (value !== null) return value;
    }
  }
  return null;
}

export function decodeCurrentPeriodUsage(payload: Uint8Array): UsageSnapshot | null {
  try {
    if (!(payload instanceof Uint8Array) || payload.length === 0) return null;
    const fields = readMessage(payload);
    const planFields: WireField[] = [];
    const autoBucketModels = new Set<string>();
    let billingCycleEnd: number | null = null;
    let displayMessage = "";
    let namedModelMessage = "";
    let recognized = false;
    for (const field of fields) {
      switch (field.field) {
        case 2:
          billingCycleEnd = varintValue(field);
          recognized = true;
          break;
        case 3:
          if (field.wire !== WIRE_LENGTH_DELIMITED) break;
          planFields.push(...readMessage(field.body));
          recognized = true;
          break;
        case 7:
          displayMessage = stringValue(field);
          recognized = true;
          break;
        case 11:
          recognized = true;
          break;
        case 12:
          namedModelMessage = stringValue(field);
          recognized = true;
          break;
        case 13: {
          const model = stringValue(field);
          if (model.length > 0) autoBucketModels.add(model);
          recognized = true;
          break;
        }
      }
    }
    if (!recognized) return null;
    const limitCents = firstVarint(planFields, 5) ?? 0;
    const totalSpendCents = firstVarint(planFields, 1) ?? 0;
    const remainingCents = firstVarint(planFields, 4) ?? 0;
    const remainingBonusCents = firstVarint(planFields, 6) ?? 0;
    let autoPercentUsed: number | null = null;
    let apiPercentUsed: number | null = null;
    let totalPercentUsed: number | null = null;
    for (const field of planFields) {
      if (field.field === 12) autoPercentUsed = doubleValue(field) ?? autoPercentUsed;
      else if (field.field === 13) apiPercentUsed = doubleValue(field) ?? apiPercentUsed;
      else if (field.field === 14) totalPercentUsed = doubleValue(field) ?? totalPercentUsed;
    }
    const apiExhausted =
      apiPercentUsed !== null
        ? apiPercentUsed >= 100
        : limitCents > 0 && remainingCents <= 0 && remainingBonusCents <= 0;
    return {
      apiExhausted,
      apiPercentUsed,
      autoPercentUsed,
      totalPercentUsed,
      limitCents,
      totalSpendCents,
      remainingCents,
      remainingBonusCents,
      resetAt: isoFromMillis(billingCycleEnd),
      displayMessage,
      namedModelMessage,
      autoBucketModels,
    };
  } catch {
    return null;
  }
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function timestampValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
    const date = Date.parse(value);
    if (!Number.isNaN(date)) return date;
  }
  return null;
}

/** Current `GetCurrentPeriodUsage` Connect JSON (Cursor 2026.12). */
export function decodeCurrentPeriodUsageJson(raw: unknown): UsageSnapshot | null {
  const root = recordValue(raw);
  const plan = recordValue(root?.planUsage);
  if (!root || !plan) return null;

  const limitCents = numberValue(plan.limit) ?? 0;
  const remainingCents = numberValue(plan.remaining) ?? 0;
  const remainingBonusRaw = numberValue(plan.remainingBonus);
  const remainingBonusCents = remainingBonusRaw ?? 0;
  const totalSpendCents =
    numberValue(plan.totalSpend) ??
    numberValue(plan.includedSpend) ??
    (limitCents > 0 ? Math.max(0, limitCents - remainingCents) : 0);
  const apiPercentUsed = numberValue(plan.apiPercentUsed);
  const autoPercentUsed = numberValue(plan.autoPercentUsed);
  const totalPercentUsed = numberValue(plan.totalPercentUsed);

  const autoBucketModels = new Set<string>();
  if (Array.isArray(root.autoBucketModels)) {
    for (const model of root.autoBucketModels) {
      if (typeof model === "string" && model.length > 0) autoBucketModels.add(model);
    }
  }

  const apiExhausted =
    apiPercentUsed !== null
      ? apiPercentUsed >= 100
      : limitCents > 0 && remainingCents <= 0 && remainingBonusCents <= 0;
  const resetAt = isoFromMillis(timestampValue(root.billingCycleEnd));

  return {
    apiExhausted,
    apiPercentUsed,
    autoPercentUsed,
    totalPercentUsed,
    limitCents,
    totalSpendCents,
    remainingCents,
    remainingBonusCents,
    resetAt,
    displayMessage: stringValueOf(root.displayMessage),
    namedModelMessage:
      stringValueOf(root.namedModelSelectedDisplayMessage) ||
      stringValueOf(root.namedModelMessage),
    autoBucketModels,
    planName: "",
    includedUsagePeriod: null,
    includedUsageResetsAt: null,
  };
}

function stringValueOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Current `GetPlanInfo` Connect JSON. */
export function decodePlanInfoJson(raw: unknown): UsagePlanInfo | null {
  const plan = recordValue(recordValue(raw)?.planInfo);
  if (!plan) return null;
  const rawPeriod = plan.includedUsagePeriod;
  let includedUsagePeriod: IncludedUsagePeriod | null = null;
  if (typeof rawPeriod === "string") {
    const upper = rawPeriod.toUpperCase();
    if (upper.endsWith("WEEKLY")) includedUsagePeriod = "weekly";
    else if (upper.endsWith("MONTHLY")) includedUsagePeriod = "monthly";
  } else if (typeof rawPeriod === "number") {
    if (rawPeriod === 2) includedUsagePeriod = "weekly";
    else if (rawPeriod === 1) includedUsagePeriod = "monthly";
  }
  return {
    planName: stringValueOf(plan.planName).trim(),
    includedUsagePeriod,
    includedUsageResetsAt: isoFromMillis(
      timestampValue(plan.includedUsageResetsAt) ?? timestampValue(plan.billingCycleEnd),
    ),
    billingCycleEnd: isoFromMillis(timestampValue(plan.billingCycleEnd)),
  };
}

/** Apply the plan period to the included-usage gate. */
export function applyPlanInfo(
  snapshot: UsageSnapshot,
  plan: UsagePlanInfo | null,
): UsageSnapshot {
  if (!plan) return snapshot;
  const next: UsageSnapshot = {
    ...snapshot,
    planName: plan.planName ?? snapshot.planName,
    includedUsagePeriod: plan.includedUsagePeriod ?? snapshot.includedUsagePeriod,
    includedUsageResetsAt: plan.includedUsageResetsAt ?? snapshot.includedUsageResetsAt,
  };
  const percent =
    plan.includedUsagePeriod === "weekly"
      ? snapshot.totalPercentUsed
      : plan.includedUsagePeriod === "monthly"
        ? snapshot.apiPercentUsed
        : null;
  if (percent !== null) next.apiExhausted = percent >= 100;
  if (plan.includedUsagePeriod === "weekly" && plan.includedUsageResetsAt) {
    next.resetAt = plan.includedUsageResetsAt;
  }
  return next;
}

async function postDashboardJson(
  accessToken: string,
  method: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const response = await fetchImpl(
      `${cursorApiBase().replace(/\/+$/, "")}/aiserver.v1.DashboardService/${method}`,
      {
        method: "POST",
        headers: cursorHeaders(accessToken, resolveClientVersion()),
        body: "{}",
        signal: controller.signal,
        redirect: "manual",
      },
    );
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCurrentPeriodUsage(
  accessToken: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<UsageSnapshot | null> {
  const raw = await postDashboardJson(
    accessToken,
    "GetCurrentPeriodUsage",
    options.fetchImpl ?? fetch,
    options.timeoutMs ?? 10_000,
  );
  return raw === null ? null : decodeCurrentPeriodUsageJson(raw);
}

export async function fetchPlanInfo(
  accessToken: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<UsagePlanInfo | null> {
  const raw = await postDashboardJson(
    accessToken,
    "GetPlanInfo",
    options.fetchImpl ?? fetch,
    options.timeoutMs ?? 10_000,
  );
  return raw === null ? null : decodePlanInfoJson(raw);
}

let current: UsageSnapshot | null = null;

export function setUsageSnapshot(snapshot: UsageSnapshot | null): void {
  current = snapshot;
}

export function getUsageSnapshot(): UsageSnapshot | null {
  return current;
}

export function resetUsageForTests(): void {
  current = null;
}

export function allowsModel(snapshot: UsageSnapshot, wireModelId: string): boolean {
  return snapshot.autoBucketModels.has(wireModelId);
}

function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function alternatives(snapshot: UsageSnapshot): string[] {
  const picks = ["cursor/auto"];
  let extras = 0;
  for (const model of snapshot.autoBucketModels) {
    if (extras >= 3) break;
    if (model === "default" || model === "auto" || model.length === 0) continue;
    picks.push(`cursor/${model}`);
    extras += 1;
  }
  return picks;
}

export function quotaMessage(pickerId: string, wireModelId: string, snapshot: UsageSnapshot): string {
  const percent =
    snapshot.includedUsagePeriod === "weekly"
      ? (snapshot.totalPercentUsed ?? snapshot.apiPercentUsed ?? 100)
      : (snapshot.apiPercentUsed ?? 100);
  const percentText = Number.isInteger(percent) ? `${percent}` : percent.toFixed(1);
  const reset = snapshot.resetAt ?? "an unknown date";
  const plan = snapshot.planName ? ` on the ${snapshot.planName} plan` : "";
  const period = snapshot.includedUsagePeriod ? ` (${snapshot.includedUsagePeriod} pool)` : "";
  const parts = [
    `Cursor included API usage is exhausted${plan}${period}: You've used ${percentText}% of your included API usage` +
      ` (limit ${dollars(snapshot.limitCents)}, remaining ${dollars(snapshot.remainingCents)}; resets ${reset}).`,
  ];
  const notices: string[] = [];
  if (snapshot.displayMessage.length > 0) notices.push(snapshot.displayMessage);
  if (snapshot.namedModelMessage.length > 0 && snapshot.namedModelMessage !== snapshot.displayMessage) {
    notices.push(snapshot.namedModelMessage);
  }
  if (notices.length > 0) {
    const report = notices.join(" ").trim();
    parts.push(`Cursor reports: ${/[.!?]$/.test(report) ? report : `${report}.`}`);
  }
  parts.push(`Model ${pickerId} (wire ${wireModelId}) is blocked.`);
  parts.push(`Switch to ${alternatives(snapshot).join(", ")}, or raise the Cursor usage limit.`);
  return parts.join(" ");
}

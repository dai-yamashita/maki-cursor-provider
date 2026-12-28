/**
 * Cursor model discovery via GetUsableModels.
 * Uses the H2 bridge for transport. Falls back to a hardcoded list
 * when discovery fails.
 */
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { z } from "zod";
import { resolveAgentUrlOr } from "./agent-url.ts";
import { fetchAvailableModels } from "./available-models.ts";
import {
  pickerRows,
  rememberAvailableModels,
  clearAvailableModels,
  type AvailableModel,
} from "./catalog.ts";
import { callCursorUnaryRpc } from "./proxy.ts";
import { proxyLog } from "./log.ts";
import {
  GetUsableModelsRequestSchema,
  GetUsableModelsResponseSchema,
} from "./proto/agent_pb.ts";

const GET_USABLE_MODELS_PATH = "/agent.v1.AgentService/GetUsableModels";

const DEFAULT_CONTEXT_WINDOW = 200_000;
const DEFAULT_MAX_TOKENS = 64_000;

const CursorModelDetailsSchema = z.object({
  modelId: z.string(),
  displayName: z.string().optional().catch(undefined),
  displayNameShort: z.string().optional().catch(undefined),
  displayModelId: z.string().optional().catch(undefined),
  aliases: z
    .array(z.unknown())
    .optional()
    .catch([])
    .transform((aliases) =>
      (aliases ?? []).filter(
        (alias: unknown): alias is string => typeof alias === "string",
      ),
    ),
  thinkingDetails: z.unknown().optional(),
});

type CursorModelDetails = z.infer<typeof CursorModelDetailsSchema>;

export interface CursorModel {
  id: string;
  name: string;
  reasoning: boolean;
  contextWindow: number;
  maxTokens: number;
}

const FALLBACK_MODELS: CursorModel[] = [
  // Cursor's first-party models
  { id: "composer-2.5", name: "Composer 2.5", reasoning: true, contextWindow: 200_000, maxTokens: 64_000 },
  { id: "grok-4.7", name: "Grok 4.7", reasoning: true, contextWindow: 256_000, maxTokens: 64_000 },
  { id: "grok-4.6", name: "Grok 4.6", reasoning: true, contextWindow: 256_000, maxTokens: 64_000 },
  { id: "grok-4.5", name: "Grok 4.5", reasoning: true, contextWindow: 256_000, maxTokens: 64_000 },
  // Claude models
  { id: "claude-opus-5", name: "Claude Opus 5", reasoning: true, contextWindow: 300_000, maxTokens: 128_000 },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", reasoning: true, contextWindow: 300_000, maxTokens: 128_000 },
  { id: "claude-fable-5", name: "Claude Fable 5", reasoning: true, contextWindow: 300_000, maxTokens: 128_000 },
  { id: "claude-sonnet-5", name: "Claude Sonnet 5", reasoning: true, contextWindow: 300_000, maxTokens: 64_000 },
  // GPT models
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", reasoning: true, contextWindow: 272_000, maxTokens: 128_000 },
  { id: "gpt-6.2-astra", name: "GPT-6.2 Astra", reasoning: true, contextWindow: 272_000, maxTokens: 128_000 },
  // Other models
  { id: "gemini-4-neon", name: "Gemini 4 Neon", reasoning: true, contextWindow: 300_000, maxTokens: 64_000 },
  { id: "gemini-3.1-pro", name: "Gemini 3.1 Pro", reasoning: true, contextWindow: 1_000_000, maxTokens: 64_000 },
  { id: "kimi-k3", name: "Kimi K3", reasoning: true, contextWindow: 1_048_576, maxTokens: 64_000 },
  { id: "glm-5p3", name: "GLM 5.3", reasoning: true, contextWindow: 1_000_000, maxTokens: 64_000 },
  { id: "deepseek-v41-flash-1017", name: "DeepSeek V4.1 Flash 1017", reasoning: false, contextWindow: 1_048_576, maxTokens: 64_000 },
];

/**
 * Pseudo-model for Cursor's server-side Auto routing. Always exposed
 * alongside discovered models; the proxy maps it to Run modelId "default".
 * Short-context picker ids are sent to Run as-is. Long-context ids
 * (`...-500k`, `...-1m`) are remapped onto the matching official slug.
 */
const AUTO_MODEL: CursorModel = {
  id: "auto",
  name: "Auto",
  reasoning: false,
  contextWindow: DEFAULT_CONTEXT_WINDOW,
  maxTokens: DEFAULT_MAX_TOKENS,
};

async function fetchCursorUsableModels(
  apiKey: string,
): Promise<CursorModel[] | null> {
  try {
    const requestPayload = create(GetUsableModelsRequestSchema, {});
    const requestBody = toBinary(GetUsableModelsRequestSchema, requestPayload);

    const response = await callCursorUnaryRpc({
      accessToken: apiKey,
      rpcPath: GET_USABLE_MODELS_PATH,
      requestBody,
      url: await resolveAgentUrlOr(apiKey),
    });

    if (response.timedOut || response.exitCode !== 0 || response.body.length === 0) {
      return null;
    }

    const decoded = decodeGetUsableModelsResponse(response.body);
    if (!decoded) return null;

    const models = normalizeCursorModels(decoded.models);
    return models.length > 0 ? models : null;
  } catch {
    return null;
  }
}

let cachedModels: CursorModel[] | null = null;

export async function getCursorModels(
  apiKey: string,
): Promise<CursorModel[]> {
  if (cachedModels) return cachedModels;
  const [discovered, available] = await Promise.all([
    apiKey ? fetchCursorUsableModels(apiKey) : Promise.resolve(null),
    apiKey ? fetchAvailableModels(apiKey) : Promise.resolve([]),
  ]);
  const hasCatalogue = available.length > 0;
  if (hasCatalogue) {
    rememberAvailableModels(available);
  } else {
    proxyLog("cursor catalogue: AvailableModels unavailable; keeping previous resolution");
  }
  const base = discovered && discovered.length > 0
    ? discovered
    : hasCatalogue
      ? []
      : FALLBACK_MODELS;
  const models = mergeAvailableModels(base, available);
  const merged = models.some((model) => model.id === AUTO_MODEL.id)
    ? models
    : [AUTO_MODEL, ...models];
  // A failed catalogue fetch must not be cached: the next list call retries.
  if (!hasCatalogue) return merged;
  cachedModels = merged;
  return cachedModels;
}

/**
 * Merge GetUsableModels ids with AvailableModels picker rows.
 * Picker windows win over the family default so a `-500k` / `-1m` row is not
 * rewritten to the short context.
 */
export function mergeAvailableModels(
  discovered: readonly CursorModel[],
  available: readonly AvailableModel[],
): CursorModel[] {
  const byId = new Map(discovered.map((model) => [model.id, { ...model }]));
  const picker = pickerRows(available);
  const pickerById = new Map(picker.map((row) => [row.id, row]));
  for (const row of picker) {
    const existing = byId.get(row.id);
    if (existing) {
      if (row.contextWindow) existing.contextWindow = row.contextWindow;
      continue;
    }
    byId.set(row.id, {
      id: row.id,
      name: row.name,
      reasoning: true,
      contextWindow: row.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
      maxTokens: DEFAULT_MAX_TOKENS,
    });
  }
  // GetUsableModels gives the runnable flat ids but no window; the catalogue
  // reports it per family. Apply the longest matching family only when the
  // picker did not already set a window for that id.
  const families = [...available]
    .filter((model) => model.contextWindow !== undefined)
    .sort((a, b) => b.name.length - a.name.length);
  for (const model of byId.values()) {
    if (pickerById.get(model.id)?.contextWindow) continue;
    if (hasLongContextSuffix(model.id)) continue;
    const family = families.find(
      (candidate) => model.id === candidate.name || model.id.startsWith(`${candidate.name}-`),
    );
    if (family?.contextWindow) model.contextWindow = family.contextWindow;
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function hasLongContextSuffix(id: string): boolean {
  return /-(?:\d+(?:\.\d+)?[km])$/i.test(id);
}

/** @internal Test-only. */
export function clearModelCache(): void {
  cachedModels = null;
  clearAvailableModels();
}

function decodeGetUsableModelsResponse(payload: Uint8Array): {
  models: readonly unknown[];
} | null {
  try {
    return fromBinary(GetUsableModelsResponseSchema, payload);
  } catch {
    const framedBody = decodeConnectUnaryBody(payload);
    if (!framedBody) return null;
    try {
      return fromBinary(GetUsableModelsResponseSchema, framedBody);
    } catch {
      return null;
    }
  }
}

function decodeConnectUnaryBody(payload: Uint8Array): Uint8Array | null {
  if (payload.length < 5) return null;

  let offset = 0;
  while (offset + 5 <= payload.length) {
    const flags = payload[offset]!;
    const view = new DataView(
      payload.buffer,
      payload.byteOffset + offset,
      payload.byteLength - offset,
    );
    const messageLength = view.getUint32(1, false);
    const frameEnd = offset + 5 + messageLength;
    if (frameEnd > payload.length) return null;

    // Compression flag
    if ((flags & 0b0000_0001) !== 0) return null;

    // End-of-stream flag — skip trailer frames
    if ((flags & 0b0000_0010) === 0) {
      return payload.subarray(offset + 5, frameEnd);
    }

    offset = frameEnd;
  }

  return null;
}

function normalizeCursorModels(
  models: readonly unknown[],
): CursorModel[] {
  if (models.length === 0) return [];

  const byId = new Map<string, CursorModel>();
  for (const model of models) {
    const normalized = normalizeSingleModel(model);
    if (normalized) byId.set(normalized.id, normalized);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function normalizeSingleModel(model: unknown): CursorModel | null {
  const parsed = CursorModelDetailsSchema.safeParse(model);
  if (!parsed.success) return null;

  const details = parsed.data;
  const id = details.modelId.trim();
  if (!id) return null;

  return {
    id,
    name: pickDisplayName(details, id),
    reasoning: Boolean(details.thinkingDetails),
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    maxTokens: DEFAULT_MAX_TOKENS,
  };
}

function pickDisplayName(model: CursorModelDetails, fallbackId: string): string {
  const candidates = [
    model.displayName,
    model.displayNameShort,
    model.displayModelId,
    ...model.aliases,
    fallbackId,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (trimmed) return trimmed;
  }
  return fallbackId;
}

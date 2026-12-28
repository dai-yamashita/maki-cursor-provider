/**
 * `aiserver.v1.AiService/AvailableModels`.
 *
 * Current Cursor clients ask for JSON with the long-context / model-parameter
 * flags. The protobuf decoder remains as a fallback for older servers.
 */
import { resolveClientVersion } from "./client-version.ts";
import { cursorApiBase, cursorHeaders } from "./cursor-http.ts";
import { callCursorUnaryRpc } from "./proxy.ts";
import type { AvailableModel, AvailableVariant, ModelParameter } from "./catalog.ts";

const AVAILABLE_MODELS_PATH = "/aiserver.v1.AiService/AvailableModels";

export async function fetchAvailableModels(apiKey: string): Promise<AvailableModel[]> {
  const fromJson = await fetchAvailableModelsJson(apiKey);
  if (fromJson.length > 0) return fromJson;
  try {
    const response = await callCursorUnaryRpc({
      accessToken: apiKey,
      rpcPath: AVAILABLE_MODELS_PATH,
      requestBody: availableModelsRequest(),
      timeoutMs: 15_000,
    });
    if (response.timedOut || response.exitCode !== 0 || response.body.length === 0) return [];
    return decodeAvailableModels(response.body);
  } catch {
    return [];
  }
}

export async function fetchAvailableModelsJson(apiKey: string): Promise<AvailableModel[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  timer.unref?.();
  try {
    const response = await fetch(
      `${cursorApiBase().replace(/\/+$/, "")}${AVAILABLE_MODELS_PATH}`,
      {
        method: "POST",
        headers: cursorHeaders(apiKey, resolveClientVersion()),
        body: JSON.stringify({
          includeLongContextModels: true,
          useModelParameters: true,
          useCloudAgentEffortModes: true,
        }),
        signal: controller.signal,
        redirect: "manual",
      },
    );
    if (!response.ok) return [];
    return decodeAvailableModelsJson(await response.json());
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

interface RawParameterValue {
  id?: unknown;
  value?: unknown;
}

interface RawVariant {
  displayName?: unknown;
  parameterValues?: unknown;
  isMaxMode?: unknown;
  isDefaultNonMaxConfig?: unknown;
  isDefaultMaxConfig?: unknown;
  legacySlug?: unknown;
  variantStringRepresentation?: unknown;
}

interface RawModel {
  name?: unknown;
  clientDisplayName?: unknown;
  displayName?: unknown;
  supportsAgent?: unknown;
  chatOnly?: unknown;
  contextTokenLimit?: unknown;
  contextTokenLimitForMaxMode?: unknown;
  legacySlugs?: unknown;
  variants?: unknown;
}

function stringOr(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function plainLabel(value: unknown): string {
  return stringOr(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeParameterValues(value: unknown): ModelParameter[] {
  if (!Array.isArray(value)) return [];
  const parameters: ModelParameter[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const parameter = item as RawParameterValue;
    if (typeof parameter.id !== "string" || parameter.id === "") continue;
    if (typeof parameter.value !== "string") continue;
    parameters.push({ id: parameter.id, value: parameter.value });
  }
  return parameters;
}

function variantPriority(variant: RawVariant, parameters: ModelParameter[]): number {
  if (variant.isDefaultNonMaxConfig === true) return 0;
  if (!parameters.some((parameter) => parameter.id === "fast" && parameter.value === "true")) return 1;
  return 2;
}

/** Current `AvailableModels` JSON (Cursor 2026.12). */
export function decodeAvailableModelsJson(raw: unknown): AvailableModel[] {
  const entries = (raw as { models?: unknown } | null)?.models;
  if (!Array.isArray(entries)) return [];
  const models: AvailableModel[] = [];
  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    const entry = item as RawModel;
    const name = stringOr(entry.name).trim();
    if (!name) continue;
    const displayName = plainLabel(entry.clientDisplayName) || plainLabel(entry.displayName) || name;
    const rawVariants = Array.isArray(entry.variants) ? entry.variants : [];
    const prepared = rawVariants
      .filter((variant): variant is RawVariant => Boolean(variant) && typeof variant === "object")
      .map((variant) => ({
        variant,
        parameters: decodeParameterValues(variant.parameterValues),
      }))
      .sort((a, b) => variantPriority(a.variant, a.parameters) - variantPriority(b.variant, b.parameters));
    const variants: AvailableVariant[] = prepared.map(({ variant, parameters }) => ({
      displayName: plainLabel(variant.displayName) || displayName,
      variant: stringOr(variant.variantStringRepresentation).trim(),
      legacy: stringOr(variant.legacySlug).trim(),
      parameters,
      maxMode: variant.isMaxMode === true,
      defaultMax: variant.isDefaultMaxConfig === true,
    }));
    models.push({
      name,
      displayName,
      supportsAgent: entry.supportsAgent !== false,
      chatOnly: entry.chatOnly === true,
      legacySlugs: Array.isArray(entry.legacySlugs)
        ? entry.legacySlugs.filter((slug): slug is string => typeof slug === "string" && slug !== "")
        : [],
      variants,
      ...(typeof entry.contextTokenLimit === "number" && Number.isFinite(entry.contextTokenLimit)
        ? { contextWindow: entry.contextTokenLimit }
        : {}),
      ...(typeof entry.contextTokenLimitForMaxMode === "number" &&
      Number.isFinite(entry.contextTokenLimitForMaxMode)
        ? { maxContextWindow: entry.contextTokenLimitForMaxMode }
        : {}),
    });
  }
  return models;
}

export function availableModelsRequest(): Uint8Array {
  return Buffer.concat([
    encodeBool(5, true),
    encodeBool(6, true),
    encodeBool(7, true),
    encodeBool(8, true),
    encodeBool(11, true),
  ]);
}

export function decodeAvailableModels(payload: Uint8Array): AvailableModel[] {
  const models: AvailableModel[] = [];
  for (const field of readFields(payload)) {
    if (field.number !== 2 || !field.bytes) continue;
    const model = decodeModel(field.bytes);
    if (model) models.push(model);
  }
  return models;
}

function decodeModel(payload: Uint8Array): AvailableModel | null {
  const model: AvailableModel = {
    name: "",
    displayName: "",
    supportsAgent: false,
    chatOnly: false,
    legacySlugs: [],
    variants: [],
  };
  let sawAgent = false;
  for (const field of readFields(payload)) {
    if (field.number === 1 && field.bytes) model.name = text(field.bytes);
    else if (field.number === 4 && field.bool !== undefined) model.chatOnly = field.bool;
    else if (field.number === 5 && field.bool !== undefined) {
      model.supportsAgent = field.bool;
      sawAgent = true;
    } else if (field.number === 15 && field.int !== undefined) model.contextWindow = field.int;
    else if (field.number === 16 && field.int !== undefined) model.maxContextWindow = field.int;
    else if (field.number === 17 && field.bytes) model.displayName = text(field.bytes);
    else if (field.number === 30 && field.bytes) {
      const variant = decodeVariant(field.bytes);
      if (variant) model.variants.push(variant);
    } else if (field.number === 36 && field.bytes) {
      const slug = text(field.bytes);
      if (slug) model.legacySlugs.push(slug);
    }
  }
  if (!sawAgent) model.supportsAgent = true;
  if (!model.name) return null;
  if (!model.displayName) model.displayName = model.name;
  return model;
}

function decodeVariant(payload: Uint8Array): AvailableVariant | null {
  const variant: AvailableVariant = {
    displayName: "",
    variant: "",
    legacy: "",
    parameters: [],
    maxMode: false,
  };
  for (const field of readFields(payload)) {
    if (field.number === 1 && field.bytes) {
      const parameter = decodeParameter(field.bytes);
      if (parameter) variant.parameters.push(parameter);
    } else if (field.number === 2 && field.bytes) variant.displayName = text(field.bytes);
    else if (field.number === 3 && field.bool !== undefined) variant.maxMode = field.bool;
    else if (field.number === 4 && field.bool !== undefined) variant.defaultMax = field.bool;
    else if (field.number === 9 && field.bytes) variant.variant = text(field.bytes);
    else if (field.number === 11 && field.bytes) variant.legacy = text(field.bytes);
  }
  if (!variant.legacy && !variant.variant) return null;
  return variant;
}

function decodeParameter(payload: Uint8Array): ModelParameter | null {
  let id = "";
  let value = "";
  for (const field of readFields(payload)) {
    if (field.number === 1 && field.bytes) id = text(field.bytes);
    else if (field.number === 2 && field.bytes) value = text(field.bytes);
  }
  if (!id) return null;
  return { id, value };
}

interface Field {
  number: number;
  bool?: boolean;
  int?: number;
  bytes?: Uint8Array;
}

function readFields(payload: Uint8Array): Field[] {
  const fields: Field[] = [];
  let offset = 0;
  while (offset < payload.length) {
    const tag = readVarint(payload, offset);
    offset = tag.next;
    const number = Number(tag.value >> 3n);
    const wire = Number(tag.value & 7n);
    if (wire === 0) {
      const body = readVarint(payload, offset);
      offset = body.next;
      fields.push({
        number,
        bool: body.value === 1n,
        int: Number(body.value),
      });
    } else if (wire === 2) {
      const length = readVarint(payload, offset);
      offset = length.next;
      const end = offset + Number(length.value);
      if (end > payload.length) break;
      fields.push({ number, bytes: payload.subarray(offset, end) });
      offset = end;
    } else if (wire === 5) {
      offset += 4;
    } else if (wire === 1) {
      offset += 8;
    } else {
      break;
    }
  }
  return fields;
}

function readVarint(payload: Uint8Array, offset: number): { value: bigint; next: number } {
  let value = 0n;
  let shift = 0n;
  let index = offset;
  while (index < payload.length) {
    const byte = payload[index]!;
    index += 1;
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, next: index };
    shift += 7n;
  }
  return { value, next: payload.length };
}

function encodeBool(field: number, value: boolean): Uint8Array {
  return Uint8Array.from([(field << 3) | 0, value ? 1 : 0]);
}

function text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

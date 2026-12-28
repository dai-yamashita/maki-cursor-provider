/**
 * Cursor publishes two catalogues.
 *
 * `GetUsableModels` is the flat id list (`glm-5.2-high`). The model picker in
 * the agent CLI, and the docs page after "show more models", read
 * `AvailableModels`. That response carries the current families (`glm-5p3-flash`,
 * display name "GLM 5.3 Flash") plus the legacy slugs for each effort.
 * Quota checks still use the family id. Grok Build Run accepts the picker
 * slug itself, including prefixed ids such as `cursor-grok-4.6-xhigh-fast`.
 */

export interface ModelParameter {
  id: string;
  value: string;
}

export interface AvailableVariant {
  displayName: string;
  /** `glm-5p3-flash[reasoning=high]` */
  variant: string;
  /** `glm-5p3-flash-high` */
  legacy: string;
  parameters: ModelParameter[];
  maxMode: boolean;
  /** True for the family's default long-context / max-mode variant. */
  defaultMax?: boolean;
}

export interface AvailableModel {
  name: string;
  displayName: string;
  supportsAgent: boolean;
  chatOnly: boolean;
  legacySlugs: string[];
  variants: AvailableVariant[];
  /** From AvailableModels' contextTokenLimit, when the server reports it. */
  contextWindow?: number;
  /** From AvailableModels' contextTokenLimitForMaxMode, when reported. */
  maxContextWindow?: number;
}

export interface ResolvedModel {
  modelId: string;
  parameters: ModelParameter[];
  maxMode: boolean;
}

/** Official Run payload for a picker id. Long-context ids are remapped. */
export interface RunSelection {
  modelId: string;
  parameters: ModelParameter[];
  maxMode: boolean;
}

const REASONING = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);

let resolvedByPickerId = new Map<string, ResolvedModel>();
let longContextRun = new Map<string, RunSelection>();

interface BaseModel {
  name: string;
  defaultParams: ModelParameter[];
  maxMode: boolean;
}

let baseModels = new Map<string, BaseModel>();

export function rememberAvailableModels(models: readonly AvailableModel[]): void {
  if (models.length === 0) return;
  const next = new Map<string, ResolvedModel>();
  const nextLong = new Map<string, RunSelection>();
  const bases = new Map<string, BaseModel>();
  for (const model of models) {
    if (!model.supportsAgent || model.chatOnly || model.name === "") continue;
    const fallback = shortVariants(model)[0] ?? model.variants[0];
    const fallbackParams = fallback?.parameters ?? [];
    const fallbackMax = fallback?.maxMode ?? false;
    bases.set(model.name, {
      name: model.name,
      defaultParams: fallbackParams,
      maxMode: fallbackMax,
    });
    remember(next, model.name, {
      modelId: model.name,
      parameters: fallbackParams,
      maxMode: fallbackMax,
    });
    for (const variant of model.variants) {
      const resolved = {
        modelId: model.name,
        parameters: variant.parameters,
        maxMode: variant.maxMode,
      };
      if (isLongVariant(model, variant)) {
        rememberLongVariant(next, nextLong, model, variant, resolved);
        continue;
      }
      if (variant.legacy) remember(next, variant.legacy, resolved);
      if (variant.variant) remember(next, variant.variant, resolved);
    }
    for (const context of longContexts(model)) {
      const variant = defaultLongVariant(model, context);
      if (!variant) continue;
      const id = longPickerId(model.name, context);
      remember(next, id, {
        modelId: model.name,
        parameters: variant.parameters,
        maxMode: variant.maxMode,
      });
      rememberRun(nextLong, id, {
        modelId: variant.legacy || model.name,
        parameters: variant.parameters,
        maxMode: variant.maxMode,
      });
    }
    for (const slug of model.legacySlugs) {
      if (next.has(slug)) continue;
      remember(next, slug, {
        modelId: model.name,
        parameters: parametersForLegacySlug(model.name, slug, fallbackParams),
        maxMode: fallbackMax,
      });
    }
  }
  resolvedByPickerId = next;
  longContextRun = nextLong;
  baseModels = bases;
}

export function clearAvailableModels(): void {
  resolvedByPickerId = new Map();
  longContextRun = new Map();
  baseModels = new Map();
}

/** Translate a picker id into the Run request the CLI would send. */
export function resolveCursorModel(pickerId: string): ResolvedModel | undefined {
  const exact = resolvedByPickerId.get(pickerId);
  if (exact) return exact;
  // proxy.ts owns 'auto'; it never maps onto a catalogue family.
  if (pickerId === "auto") return undefined;
  const base = longestBasePrefix(pickerId);
  if (!base) return undefined;
  return {
    modelId: base.name,
    parameters: parametersForLegacySlug(base.name, pickerId, base.defaultParams),
    maxMode: base.maxMode,
  };
}

/**
 * Translate a picker id into the Run request. Short-context ids stay on the
 * picker slug with empty parameters. Long-context ids (`...-500k`, `...-1m`)
 * are not official Cursor slugs, so they map onto the matching picker slug
 * plus that variant's parameters and maxMode.
 */
export function runSelectionFor(pickerId: string): RunSelection {
  if (pickerId === "auto") {
    return { modelId: "default", parameters: [], maxMode: false };
  }
  const long = longContextRun.get(pickerId);
  if (long) {
    return {
      modelId: long.modelId,
      parameters: long.parameters.map((parameter) => ({ ...parameter })),
      maxMode: long.maxMode,
    };
  }
  const stripped = withoutContextSuffix(pickerId);
  if (stripped !== pickerId) {
    const context = pickerId.slice(stripped.length + 1);
    return {
      modelId: stripped,
      parameters: [{ id: "context", value: context }],
      maxMode: true,
    };
  }
  const resolved = resolveCursorModel(pickerId);
  return {
    modelId: pickerId,
    parameters: [],
    maxMode: resolved?.maxMode ?? false,
  };
}

function familyBoundaryOk(pickerId: string, start: number, name: string): boolean {
  const end = start + name.length;
  if (end === pickerId.length) return true;
  return !/[a-z0-9]/.test(pickerId.charAt(end));
}

/** True when `name` is the picker id, a prefix, or an embedded family token. */
function slugContainsFamily(pickerId: string, name: string): boolean {
  if (pickerId.startsWith(name) && familyBoundaryOk(pickerId, 0, name)) return true;
  const token = `-${name}`;
  let from = 0;
  while (from < pickerId.length) {
    const at = pickerId.indexOf(token, from);
    if (at < 0) return false;
    if (familyBoundaryOk(pickerId, at + 1, name)) return true;
    from = at + 1;
  }
  return false;
}

function longestBasePrefix(pickerId: string): BaseModel | undefined {
  let best: BaseModel | undefined;
  for (const base of baseModels.values()) {
    if (!slugContainsFamily(pickerId, base.name)) continue;
    if (!best || base.name.length > best.name.length) best = base;
  }
  return best;
}

export function pickerRows(models: readonly AvailableModel[]): Array<{
  id: string;
  name: string;
  contextWindow?: number;
}> {
  const rows: Array<{ id: string; name: string; contextWindow?: number }> = [];
  const seen = new Set<string>();
  const add = (id: string, name: string, contextWindow?: number) => {
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    rows.push({ id: trimmed, name: name.trim() || trimmed, contextWindow });
  };
  for (const model of models) {
    if (!model.supportsAgent || model.chatOnly || model.name === "") continue;
    const shortWindow = windowForContext(model, shortContextOf(model)) ?? model.contextWindow;
    add(model.name, model.displayName || model.name, shortWindow);
    for (const variant of model.variants) {
      if (!variant.legacy || isLongVariant(model, variant)) continue;
      add(
        variant.legacy,
        variant.displayName || model.displayName || variant.legacy,
        windowForVariant(model, variant) ?? shortWindow,
      );
    }
    for (const slug of model.legacySlugs) {
      add(slug, labelForSlug(model, slug), shortWindow);
    }
    for (const variant of model.variants) {
      if (!variant.legacy || !isLongVariant(model, variant)) continue;
      const context = contextValue(variant);
      if (!context) continue;
      add(
        longPickerId(variant.legacy, context),
        withContextLabel(variant.displayName || model.displayName || variant.legacy, context),
        windowForVariant(model, variant),
      );
    }
    for (const context of longContexts(model)) {
      add(
        longPickerId(model.name, context),
        withContextLabel(model.displayName || model.name, context),
        windowForContext(model, context),
      );
    }
  }
  return rows;
}

function remember(map: Map<string, ResolvedModel>, id: string, resolved: ResolvedModel): void {
  const trimmed = id.trim();
  if (!trimmed || map.has(trimmed)) return;
  map.set(trimmed, resolved);
}

function labelForSlug(model: AvailableModel, slug: string): string {
  const variant = model.variants.find((item) => item.legacy === slug);
  if (variant?.displayName) return variant.displayName;
  if (slug === model.name) return model.displayName || slug;
  const suffix = suffixAfter(model.name, slug);
  if (!suffix) return model.displayName || slug;
  const extra = suffix.split("-").filter(Boolean).join(" ");
  return model.displayName ? `${model.displayName} ${extra}` : slug;
}

function parametersForLegacySlug(
  name: string,
  slug: string,
  defaults: readonly ModelParameter[],
): ModelParameter[] {
  const suffix = suffixAfter(name, withoutContextSuffix(slug));
  if (!suffix) return [...defaults];
  const params = new Map(defaults.map((item) => [item.id, item.value]));
  // Only touch parameters the family already declares; Cursor rejects unknown
  // ids (a synthesized `reasoning` alongside `reasoning_effort` fails).
  const reasoningKey = ["reasoning", "reasoning_effort", "effort"].find((id) => params.has(id));
  for (const token of suffix.split("-")) {
    if (token === "fast") {
      if (params.has("fast")) params.set("fast", "true");
    } else if (REASONING.has(token) && reasoningKey) {
      params.set(reasoningKey, token);
    }
  }
  return [...params].map(([id, value]) => ({ id, value }));
}

function suffixAfter(name: string, slug: string): string {
  const trimmed = withoutContextSuffix(slug);
  const prefix = `${name}-`;
  if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length);
  // Grok Build picker slugs can prefix the family, e.g. cursor-grok-4.6-xhigh-fast.
  const embedded = `-${name}-`;
  const at = trimmed.indexOf(embedded);
  return at >= 0 ? trimmed.slice(at + embedded.length) : "";
}

function rememberLongVariant(
  next: Map<string, ResolvedModel>,
  nextLong: Map<string, RunSelection>,
  model: AvailableModel,
  variant: AvailableVariant,
  resolved: ResolvedModel,
): void {
  const context = contextValue(variant);
  if (!context) return;
  const run = {
    modelId: variant.legacy || model.name,
    parameters: variant.parameters,
    maxMode: variant.maxMode,
  };
  if (variant.legacy) {
    const id = longPickerId(variant.legacy, context);
    remember(next, id, resolved);
    rememberRun(nextLong, id, run);
  }
  if (variant.variant) {
    remember(next, variant.variant, resolved);
    rememberRun(nextLong, variant.variant, run);
  }
}

function rememberRun(map: Map<string, RunSelection>, id: string, selection: RunSelection): void {
  const trimmed = id.trim();
  if (!trimmed || map.has(trimmed)) return;
  map.set(trimmed, selection);
}

function contextValue(variant: AvailableVariant): string | undefined {
  return variant.parameters.find((parameter) => parameter.id === "context")?.value;
}

function contextTokens(value: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)([km])$/i.exec(value.trim());
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return undefined;
  return match[2]!.toLowerCase() === "m" ? Math.round(amount * 1_000_000) : Math.round(amount * 1_000);
}

function contextValues(model: AvailableModel): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const variant of model.variants) {
    const value = contextValue(variant);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    values.push(value);
  }
  return values;
}

function shortContextOf(model: AvailableModel): string | undefined {
  const values = contextValues(model);
  if (values.length === 0) return undefined;
  return values.reduce((best, value) => {
    const bestTokens = contextTokens(best) ?? Number.POSITIVE_INFINITY;
    const nextTokens = contextTokens(value) ?? Number.POSITIVE_INFINITY;
    return nextTokens < bestTokens ? value : best;
  });
}

function longContexts(model: AvailableModel): string[] {
  const short = shortContextOf(model);
  if (!short || contextValues(model).length < 2) return [];
  return contextValues(model).filter((value) => value !== short);
}

function isLongVariant(model: AvailableModel, variant: AvailableVariant): boolean {
  const value = contextValue(variant);
  return Boolean(value && longContexts(model).includes(value));
}

function shortVariants(model: AvailableModel): AvailableVariant[] {
  return model.variants.filter((variant) => !isLongVariant(model, variant));
}

function defaultLongVariant(model: AvailableModel, context: string): AvailableVariant | undefined {
  const matches = model.variants.filter((variant) => contextValue(variant) === context);
  return matches.find((variant) => variant.defaultMax) ?? matches[0];
}

function longPickerId(base: string, context: string): string {
  return `${base}-${context}`;
}

function withoutContextSuffix(slug: string): string {
  return slug.replace(/-(?:\d+(?:\.\d+)?[km])$/i, "");
}

function windowForContext(model: AvailableModel, context: string | undefined): number | undefined {
  if (!context) return model.contextWindow;
  const tokens = contextTokens(context);
  if (tokens) return tokens;
  if (longContexts(model).includes(context) && model.maxContextWindow) return model.maxContextWindow;
  return model.contextWindow;
}

function windowForVariant(model: AvailableModel, variant: AvailableVariant): number | undefined {
  return windowForContext(model, contextValue(variant));
}

function contextLabel(value: string): string {
  const match = /^(\d+(?:\.\d+)?)([km])$/i.exec(value.trim());
  if (!match) return value.toUpperCase();
  return `${match[1]}${match[2]!.toUpperCase()}`;
}

function withContextLabel(name: string, context: string): string {
  const label = contextLabel(context);
  const haystack = name.toLowerCase();
  if (haystack.includes(label.toLowerCase()) || haystack.includes(context.toLowerCase())) return name;
  return name ? `${name} ${label}` : label;
}

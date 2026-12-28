import assert from "node:assert/strict";
import test from "node:test";
import { decodeAvailableModelsJson } from "../src/available-models.ts";
import {
  clearAvailableModels,
  pickerRows,
  rememberAvailableModels,
  resolveCursorModel,
  runSelectionFor,
} from "../src/catalog.ts";
import { mergeAvailableModels } from "../src/models.ts";

const RAW = {
  models: [
    {
      name: "grok-4.7",
      clientDisplayName: "Grok 4.7",
      supportsAgent: true,
      contextTokenLimit: 256000,
      variants: [
        {
          displayName: 'Grok 4.7 <span style="color: red;">Low Fast</span>',
          parameterValues: [
            { id: "context", value: "256k" },
            { id: "reasoning_effort", value: "low" },
            { id: "fast", value: "true" },
          ],
          isMaxMode: false,
        },
        {
          displayName: 'Grok 4.7 <span style="color: red;">Low</span>',
          parameterValues: [
            { id: "context", value: "256k" },
            { id: "reasoning_effort", value: "low" },
            { id: "fast", value: "false" },
          ],
          isMaxMode: false,
          isDefaultNonMaxConfig: true,
        },
      ],
      legacySlugs: ["grok-4.7-low-high"],
    },
    {
      name: "hidden",
      clientDisplayName: "Hidden",
      supportsAgent: false,
    },
  ],
};

test("AvailableModels JSON keeps variants, context and the non-fast default", () => {
  const models = decodeAvailableModelsJson(RAW);
  assert.equal(models.length, 2);
  const grok = models[0]!;
  assert.equal(grok.name, "grok-4.7");
  assert.equal(grok.displayName, "Grok 4.7");
  assert.equal(grok.contextWindow, 256000);
  assert.equal(grok.variants.length, 2);
  assert.equal(grok.variants[0]!.displayName, "Grok 4.7 Low");
  assert.deepEqual(grok.variants[0]!.parameters, [
    { id: "context", value: "256k" },
    { id: "reasoning_effort", value: "low" },
    { id: "fast", value: "false" },
  ]);
  assert.equal(grok.variants[1]!.displayName, "Grok 4.7 Low Fast");
});

test("picker rows expose the base model, legacy slugs, and context", () => {
  const rows = pickerRows(decodeAvailableModelsJson(RAW));
  assert.deepEqual(
    rows.map((row) => [row.id, row.contextWindow]),
    [
      ["grok-4.7", 256000],
      ["grok-4.7-low-high", 256000],
    ],
  );
});

test("the base resolution uses the non-fast default variant", () => {
  clearAvailableModels();
  rememberAvailableModels(decodeAvailableModelsJson(RAW));
  const base = resolveCursorModel("grok-4.7");
  assert.ok(base);
  assert.equal(base.modelId, "grok-4.7");
  assert.deepEqual(base.parameters, [
    { id: "context", value: "256k" },
    { id: "reasoning_effort", value: "low" },
    { id: "fast", value: "false" },
  ]);
  const high = resolveCursorModel("grok-4.7-high");
  assert.ok(high);
  assert.equal(high.parameters.find((parameter) => parameter.id === "reasoning_effort")?.value, "high");
  clearAvailableModels();
});

const GROK_46 = {
  models: [
    {
      name: "grok-4.6",
      clientDisplayName: "Grok 4.6",
      supportsAgent: true,
      contextTokenLimit: 256000,
      variants: [
        {
          displayName: "Grok 4.6",
          parameterValues: [
            { id: "effort", value: "high" },
            { id: "fast", value: "true" },
          ],
          isMaxMode: false,
          isDefaultNonMaxConfig: true,
          legacySlug: "cursor-grok-4.6-high-fast",
          variantStringRepresentation: "grok-4.6[effort=high,fast=true]",
        },
        {
          displayName: "Grok 4.6",
          parameterValues: [
            { id: "effort", value: "xhigh" },
            { id: "fast", value: "true" },
          ],
          isMaxMode: false,
          legacySlug: "cursor-grok-4.6-xhigh-fast",
          variantStringRepresentation: "grok-4.6[effort=xhigh,fast=true]",
        },
      ],
      legacySlugs: [
        "cursor-grok-4.6-high-fast",
        "cursor-grok-4.6-xhigh-fast",
      ],
    },
  ],
};

test("Grok Build JSON keeps cursor-prefixed picker slugs and their parameters", () => {
  const models = decodeAvailableModelsJson(GROK_46);
  assert.equal(models[0]!.variants[0]!.legacy, "cursor-grok-4.6-high-fast");
  assert.equal(models[0]!.variants[1]!.legacy, "cursor-grok-4.6-xhigh-fast");
  assert.equal(
    models[0]!.variants[1]!.variant,
    "grok-4.6[effort=xhigh,fast=true]",
  );
  const rows = pickerRows(models).map((row) => row.id);
  assert.ok(rows.includes("grok-4.6"));
  assert.ok(rows.includes("cursor-grok-4.6-xhigh-fast"));

  clearAvailableModels();
  rememberAvailableModels(models);
  assert.deepEqual(resolveCursorModel("cursor-grok-4.6-xhigh-fast"), {
    modelId: "grok-4.6",
    parameters: [
      { id: "effort", value: "xhigh" },
      { id: "fast", value: "true" },
    ],
    maxMode: false,
  });
  assert.deepEqual(resolveCursorModel("grok-4.6"), {
    modelId: "grok-4.6",
    parameters: [
      { id: "effort", value: "high" },
      { id: "fast", value: "true" },
    ],
    maxMode: false,
  });
  clearAvailableModels();
});

const GROK_47_LONG = {
  models: [
    {
      name: "grok-4.7",
      clientDisplayName: "Grok 4.7",
      supportsAgent: true,
      contextTokenLimit: 256000,
      contextTokenLimitForMaxMode: 500000,
      variants: [
        {
          displayName: "Grok 4.7 Extra High Fast",
          parameterValues: [
            { id: "context", value: "500k" },
            { id: "reasoning_effort", value: "xhigh" },
            { id: "fast", value: "true" },
          ],
          isMaxMode: true,
          legacySlug: "grok-4.7-xhigh-fast",
          variantStringRepresentation: "grok-4.7[context=500k,reasoning_effort=xhigh,fast=true]",
        },
        {
          displayName: "Grok 4.7 Extra High Fast",
          parameterValues: [
            { id: "context", value: "256k" },
            { id: "reasoning_effort", value: "xhigh" },
            { id: "fast", value: "true" },
          ],
          isMaxMode: false,
          legacySlug: "grok-4.7-xhigh-fast",
          variantStringRepresentation: "grok-4.7[context=256k,reasoning_effort=xhigh,fast=true]",
        },
        {
          displayName: "Grok 4.7 High Fast",
          parameterValues: [
            { id: "context", value: "500k" },
            { id: "reasoning_effort", value: "high" },
            { id: "fast", value: "true" },
          ],
          isMaxMode: true,
          isDefaultMaxConfig: true,
          legacySlug: "grok-4.7-high-fast",
          variantStringRepresentation: "grok-4.7[context=500k,reasoning_effort=high,fast=true]",
        },
        {
          displayName: "Grok 4.7 High Fast",
          parameterValues: [
            { id: "context", value: "256k" },
            { id: "reasoning_effort", value: "high" },
            { id: "fast", value: "true" },
          ],
          isMaxMode: false,
          isDefaultNonMaxConfig: true,
          legacySlug: "grok-4.7-high-fast",
          variantStringRepresentation: "grok-4.7[context=256k,reasoning_effort=high,fast=true]",
        },
        {
          displayName: "Grok 4.7 Low",
          parameterValues: [
            { id: "context", value: "256k" },
            { id: "reasoning_effort", value: "low" },
            { id: "fast", value: "false" },
          ],
          isMaxMode: false,
          legacySlug: "grok-4.7-low",
          variantStringRepresentation: "grok-4.7[context=256k,reasoning_effort=low,fast=false]",
        },
        {
          displayName: "Grok 4.7 Low",
          parameterValues: [
            { id: "context", value: "500k" },
            { id: "reasoning_effort", value: "low" },
            { id: "fast", value: "false" },
          ],
          isMaxMode: true,
          legacySlug: "grok-4.7-low",
          variantStringRepresentation: "grok-4.7[context=500k,reasoning_effort=low,fast=false]",
        },
      ],
      legacySlugs: ["grok-4.7-xhigh-fast", "grok-4.7-high-fast", "grok-4.7-low"],
    },
  ],
};

test("Grok 4.7 JSON exposes 500k picker rows without rewriting the 256k ids", () => {
  const models = decodeAvailableModelsJson(GROK_47_LONG);
  assert.equal(models[0]!.contextWindow, 256000);
  assert.equal(models[0]!.maxContextWindow, 500000);
  const rows = pickerRows(models);
  const byId = new Map(rows.map((row) => [row.id, row]));
  assert.equal(byId.get("grok-4.7")?.contextWindow, 256000);
  assert.equal(byId.get("grok-4.7-xhigh-fast")?.contextWindow, 256000);
  assert.equal(byId.get("grok-4.7-low")?.contextWindow, 256000);
  assert.equal(byId.get("grok-4.7-low-500k")?.contextWindow, 500000);
  assert.equal(byId.get("grok-4.7-xhigh-fast-500k")?.contextWindow, 500000);
  assert.equal(byId.get("grok-4.7-500k")?.contextWindow, 500000);
  assert.equal(byId.get("grok-4.7-xhigh-fast-500k")?.name, "Grok 4.7 Extra High Fast 500K");

  const merged = mergeAvailableModels(
    [
      {
        id: "grok-4.7-xhigh-fast",
        name: "Grok 4.7 Extra High Fast",
        reasoning: true,
        contextWindow: 200000,
        maxTokens: 64000,
      },
    ],
    models,
  );
  const mergedById = new Map(merged.map((row) => [row.id, row]));
  assert.equal(mergedById.get("grok-4.7-xhigh-fast")?.contextWindow, 256000);
  assert.equal(mergedById.get("grok-4.7-xhigh-fast-500k")?.contextWindow, 500000);
  assert.equal(mergedById.get("grok-4.7-500k")?.contextWindow, 500000);

  clearAvailableModels();
  rememberAvailableModels(models);
  assert.deepEqual(resolveCursorModel("grok-4.7-xhigh-fast"), {
    modelId: "grok-4.7",
    parameters: [
      { id: "context", value: "256k" },
      { id: "reasoning_effort", value: "xhigh" },
      { id: "fast", value: "true" },
    ],
    maxMode: false,
  });
  assert.deepEqual(resolveCursorModel("grok-4.7-xhigh-fast-500k"), {
    modelId: "grok-4.7",
    parameters: [
      { id: "context", value: "500k" },
      { id: "reasoning_effort", value: "xhigh" },
      { id: "fast", value: "true" },
    ],
    maxMode: true,
  });
  assert.deepEqual(resolveCursorModel("grok-4.7-500k"), {
    modelId: "grok-4.7",
    parameters: [
      { id: "context", value: "500k" },
      { id: "reasoning_effort", value: "high" },
      { id: "fast", value: "true" },
    ],
    maxMode: true,
  });
  assert.deepEqual(runSelectionFor("grok-4.7-xhigh-fast"), {
    modelId: "grok-4.7-xhigh-fast",
    parameters: [],
    maxMode: false,
  });
  assert.deepEqual(runSelectionFor("grok-4.7-xhigh-fast-500k"), {
    modelId: "grok-4.7-xhigh-fast",
    parameters: [
      { id: "context", value: "500k" },
      { id: "reasoning_effort", value: "xhigh" },
      { id: "fast", value: "true" },
    ],
    maxMode: true,
  });
  assert.equal(runSelectionFor("grok-4.7-xhigh-fast-500k").modelId.includes("500k"), false);
  clearAvailableModels();
});

const CLAUDE_OPUS_5 = {
  models: [
    {
      name: "claude-opus-5",
      clientDisplayName: "Claude Opus 5",
      supportsAgent: true,
      contextTokenLimit: 300000,
      contextTokenLimitForMaxMode: 1000000,
      variants: [
        {
          displayName: "Claude Opus 5 High Fast",
          parameterValues: [
            { id: "context", value: "300k" },
            { id: "effort", value: "high" },
            { id: "fast", value: "true" },
          ],
          isMaxMode: true,
          isDefaultNonMaxConfig: true,
          legacySlug: "claude-opus-5-high-fast",
          variantStringRepresentation: "claude-opus-5[context=300k,effort=high,fast=true]",
        },
        {
          displayName: "Claude Opus 5 High Fast",
          parameterValues: [
            { id: "context", value: "1m" },
            { id: "effort", value: "high" },
            { id: "fast", value: "true" },
          ],
          isMaxMode: true,
          isDefaultMaxConfig: true,
          legacySlug: "claude-opus-5-high-fast",
          variantStringRepresentation: "claude-opus-5[context=1m,effort=high,fast=true]",
        },
      ],
      legacySlugs: ["claude-opus-5-high-fast"],
    },
  ],
};

test("Claude 300k fast stays short-context even when the variant is maxMode", () => {
  const models = decodeAvailableModelsJson(CLAUDE_OPUS_5);
  const rows = pickerRows(models);
  const byId = new Map(rows.map((row) => [row.id, row]));
  assert.equal(byId.get("claude-opus-5-high-fast")?.contextWindow, 300000);
  assert.equal(byId.get("claude-opus-5-high-fast-1m")?.contextWindow, 1000000);
  assert.equal(byId.has("claude-opus-5-high-fast-300k"), false);
  assert.equal([...byId.keys()].filter((id) => id.endsWith("-1m")).length, 2);

  clearAvailableModels();
  rememberAvailableModels(models);
  assert.deepEqual(resolveCursorModel("claude-opus-5-high-fast"), {
    modelId: "claude-opus-5",
    parameters: [
      { id: "context", value: "300k" },
      { id: "effort", value: "high" },
      { id: "fast", value: "true" },
    ],
    maxMode: true,
  });
  assert.deepEqual(runSelectionFor("claude-opus-5-high-fast"), {
    modelId: "claude-opus-5-high-fast",
    parameters: [],
    maxMode: true,
  });
  assert.deepEqual(runSelectionFor("claude-opus-5-high-fast-1m"), {
    modelId: "claude-opus-5-high-fast",
    parameters: [
      { id: "context", value: "1m" },
      { id: "effort", value: "high" },
      { id: "fast", value: "true" },
    ],
    maxMode: true,
  });
  clearAvailableModels();
});

test("a cursor-prefixed slug still resolves when only the family slug list is present", () => {
  const models = decodeAvailableModelsJson({
    models: [
      {
        name: "grok-4.6",
        clientDisplayName: "Grok 4.6",
        supportsAgent: true,
        variants: [
          {
            displayName: "Grok 4.6",
            parameterValues: [
              { id: "effort", value: "high" },
              { id: "fast", value: "true" },
            ],
            isDefaultNonMaxConfig: true,
          },
        ],
        legacySlugs: ["cursor-grok-4.6-xhigh-fast"],
      },
    ],
  });
  clearAvailableModels();
  rememberAvailableModels(models);
  assert.deepEqual(resolveCursorModel("cursor-grok-4.6-xhigh-fast"), {
    modelId: "grok-4.6",
    parameters: [
      { id: "effort", value: "xhigh" },
      { id: "fast", value: "true" },
    ],
    maxMode: false,
  });
  clearAvailableModels();
});

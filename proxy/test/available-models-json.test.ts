import assert from "node:assert/strict";
import test from "node:test";
import { decodeAvailableModelsJson } from "../src/available-models.ts";
import {
  clearAvailableModels,
  pickerRows,
  rememberAvailableModels,
  resolveCursorModel,
} from "../src/catalog.ts";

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

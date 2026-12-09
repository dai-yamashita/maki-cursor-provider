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

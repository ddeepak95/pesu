import assert from "node:assert/strict";
import test from "node:test";
import { registryToDefinition } from "../src/lib/activityTypes/templates";
import {
  applyTemplateEdits,
  decodeTemplateEdits,
  templateAuthoringResponse,
} from "../src/lib/templates/authoring";
import { initialTrialExample } from "../src/lib/templates/trial";
import {
  fromEditorDefinition,
  toEditorDefinition,
} from "../src/components/Teacher/Templates/adapters";

const definition = registryToDefinition("learning");
const form = { name: "Socratic discussion", description: "", definition };

test("a narrow edit preserves the preview, other prompts, and action wiring", () => {
  const original = { ...definition, previewExample: initialTrialExample };
  const result = applyTemplateEdits(
    { ...form, definition: original },
    { conversationStart: { first_question: "Welcome!" } },
  );
  assert.deepEqual(result.definition, {
    ...original,
    conversationStart: {
      ...original.conversationStart,
      first_question: "Welcome!",
    },
  });
});

test("a preview-only request on a legacy definition uses the existing example defaults", () => {
  const { definition: revised } = applyTemplateEdits(form, {
    previewExample: { title: "A greenhouse investigation" },
  });
  assert.deepEqual(revised, {
    ...definition,
    previewExample: {
      ...initialTrialExample,
      title: "A greenhouse investigation",
    },
  });
  assert.deepEqual(
    fromEditorDefinition(toEditorDefinition(revised), revised).previewExample,
    revised.previewExample,
  );
});

test("invalid generated variables and unbalanced conditionals cannot be applied", () => {
  assert.throws(
    () => applyTemplateEdits(form, { systemPrompt: "Ask {{invented}}" }),
    /recognized variable/,
  );
  assert.throws(
    () => applyTemplateEdits(form, { evaluationPrompt: "{{#if rubric}}Grade" }),
    /if/,
  );
});

test("generated field edits preserve unrelated draft content and reject duplicate or unsupported fields", () => {
  const changes = {
    textFields: [
      {
        field: "previewExample.instructions",
        value: "Describe your evidence.",
      },
    ],
    previewRubric: null,
    feedbackFocusAreas: null,
  };
  const revised = applyTemplateEdits(form, decodeTemplateEdits(changes));
  assert.equal(
    revised.definition.previewExample?.instructions,
    "Describe your evidence.",
  );
  assert.deepEqual(
    revised.definition.previewExample?.rubric,
    initialTrialExample.rubric,
  );
  assert.throws(() =>
    decodeTemplateEdits({
      ...changes,
      textFields: [...changes.textFields, ...changes.textFields],
    }),
  );
  assert.equal(
    templateAuthoringResponse.safeParse({
      summary: "Changed",
      changes: {
        ...changes,
        textFields: [{ field: "ownerScope", value: "system" }],
      },
    }).success,
    false,
  );
});

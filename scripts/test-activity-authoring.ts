import assert from "node:assert/strict";
import test from "node:test";
import { applyQuestionChanges, authoringResponse, initialActivityResponse, questionsForAuthoring } from "../src/lib/activityAuthoring";

const content = {
  prompt: "What is one half of eight?", expected_answer: "Four", supporting_content: "",
  rubric: [{ item: "Correct answer", points: 2 }, { item: "Explains reasoning", points: 1 }],
};

test("new questions have distinct stable IDs and rubric-derived points", () => {
  const items = applyQuestionChanges([], [1, 2].map(() => ({ id: null, content })));
  assert.notEqual(items[0].id, items[1].id);
  assert.deepEqual(items.map(q => [q.order, q.total_points]), [[0, 3], [1, 3]]);
  const reordered = applyQuestionChanges(items, [
    { id: items[1].id, content: null },
    { id: items[0].id, content: { ...content, prompt: "Revised question" } },
  ]);
  assert.deepEqual(reordered[0], { ...items[1], order: 0 });
  assert.equal(reordered[1].id, items[0].id);
  assert.equal(items[0].prompt, content.prompt);
});

test("settings-only follow-ups preserve the existing questions", () => {
  const result = authoringResponse.parse({ summary: "Two attempts", changes: { settings: { maxAttempts: 2 } } });
  const items = applyQuestionChanges([], [{ id: null, content }]);
  assert.equal(applyQuestionChanges(items, result.changes?.questions), items);
});

test("additional AI instructions use editable context and hidden prompt overrides are rejected", () => {
  const response = (settings: object) => authoringResponse.safeParse({ summary: "Updated", changes: { settings } });
  assert.ok(response({ sharedContext: "Give one hint before revealing the answer.", sharedContextEnabled: true }).success);
  assert.ok(response({ tutor: { supportLanguage: "hi", speechMode: "on_demand" } }).success);
  for (const key of ["evaluationPrompt", "feedbackFocus", "dynamicGenerationPrompt"]) {
    assert.equal(response({ [key]: "override" }).success, false);
  }
  for (const key of ["systemPrompt", "firstGreeting", "subsequentGreeting", "wrapUpInstruction"]) {
    assert.equal(response({ tutor: { [key]: "override" } }).success, false);
  }
  assert.equal(authoringResponse.safeParse({ summary: "Updated", changes: {
    questions: [{ id: "existing", content: { supporting_content: "hidden" } }],
  } }).success, false);
});

test("successive rubric and wording edits preserve fields omitted by the model", () => {
  let items = applyQuestionChanges([], [{ id: null, content }]);
  const id = items[0].id;
  const rubric = [{ item: "Shows reasoning", points: 4 }];
  for (const changes of [
    { questions: [{ id, content: { rubric } }] },
    { settings: null, questions: [{ id, content: { prompt: "Explain half of eight.", expected_answer: null } }] },
  ]) {
    const result = authoringResponse.parse({ summary: "Updated", changes });
    items = applyQuestionChanges(items, result.changes?.questions);
  }
  assert.deepEqual(items[0], { ...content, prompt: "Explain half of eight.", rubric, total_points: 4, id, order: 0 });
  assert.equal(authoringResponse.safeParse({ summary: "Added", changes: {
    questions: [{ id: null, content: { rubric } }],
  } }).success, false);
});

test("invalid rubric points, unrecognized IDs and duplicate IDs are rejected", () => {
  const items = applyQuestionChanges([], [{ id: null, content }]);
  const existing = { id: items[0].id, content: null };
  assert.throws(() => applyQuestionChanges(items, [existing, existing]));
  assert.throws(() => applyQuestionChanges(items, [{ id: "unknown", content }]));
  assert.equal(authoringResponse.safeParse({ summary: "Invalid",
    changes: { settings: {}, questions: [{ id: null, content: { ...content, rubric: [{ item: "Reasoning", points: 0 }] } }] },
  }).success, false);
});

test("Magic Create replaces the empty editor row with complete generated questions", () => {
  const blank = { id: "starter", order: 0, prompt: "", expected_answer: "", supporting_content: "",
    rubric: [{ item: "", points: 0 }], total_points: 0 };
  assert.deepEqual(questionsForAuthoring([blank], "create"), []);
  const response = (questions?: unknown[]) => ({ summary: "Created", changes: { questions } });
  for (const edits of [undefined, [], [{ id: blank.id, content: null }]]) {
    assert.equal(initialActivityResponse.safeParse(response(edits)).success, false);
  }
  const fields = { prompt: content.prompt, expected_answer: content.expected_answer, rubric: content.rubric };
  const result = initialActivityResponse.parse(response([{ id: null, content: fields }]));
  const questions = applyQuestionChanges([blank], result.changes?.questions);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].prompt, content.prompt);
  assert.equal(questions[0].total_points, 3);
  assert.ok(initialActivityResponse.safeParse({ summary: "Which topic?", changes: null }).success);
  const partial = { ...blank, supporting_content: "Teacher notes" };
  assert.deepEqual(questionsForAuthoring([partial], "create"), [partial]);
  assert.deepEqual(questionsForAuthoring([blank], "edit"), [blank]);
});

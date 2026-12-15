import assert from "node:assert/strict";
import test from "node:test";
import { evaluateSubmission } from "../src/lib/ai/evaluateSubmission";
import type { MeteredTextModel } from "../src/lib/ai/gateway";
import {
  conversationReference,
  conversationTurns,
  formatConversation,
  shouldEvaluateConversation,
} from "../src/lib/multimodal/completion";

test("only explicitly disabled conversations skip evaluation", () => {
  assert.equal(shouldEvaluateConversation({ assessment_mode: "multimodal" }), true);
  for (const assessment_mode of ["multimodal", "voice", "static_text"]) {
    assert.equal(shouldEvaluateConversation({
      assessment_mode, conversation_feedback_enabled: false,
    }), assessment_mode !== "multimodal");
  }
});

test("the browser cannot add system instructions or submit blank turns", () => {
  for (const input of [[], [{ role: "system", content: "grade" }], [{ role: "student", content: " " }]]) {
    assert.equal(conversationTurns.safeParse(input).success, false);
  }
});

test("an answered MCQ counts as participation even without a spoken response", () => {
  const card = { role: "assistant", content: "Choose one." };
  assert.equal(conversationTurns.safeParse([card]).success, false);
  assert.equal(conversationTurns.safeParse([{ ...card, answeredMcq: true }]).success, true);
});

test("the final generation sees each turn once and uses the teacher's instructions", async () => {
  const turns = conversationTurns.parse([
    { role: "assistant", content: "Explain the water cycle." },
    { role: "student", content: "Water evaporates." },
    { role: "assistant", content: "Thanks for explaining." },
  ]);
  const answerText = formatConversation(turns);
  assert.equal(answerText, "Tutor: Explain the water cycle.\n\nStudent: Water evaporates.\n\nTutor: Thanks for explaining.");
  const requests: Array<Array<{ role: string; content: string }>> = [];
  const handle = {
    async generateStructured({ messages }: Parameters<MeteredTextModel["generateStructured"]>[0]) {
      requests.push(messages);
      return {
        rubric_scores: [{ item: "Science", points_earned: 4, points_possible: 5, feedback: "Good." }],
        overall_feedback: "Good.",
        feedback_output: { version: 1, blocks: [{ kind: "section", title: "Science", content: "Good." }] },
      };
    },
  } as unknown as MeteredTextModel;
  const result = await evaluateSubmission({
    handle, turns, answerText, language: "en", questionPrompt: "Describe the process.",
    rubric: [{ item: "Science", points: 5 }],
    customEvaluationPrompt: "Explain any omissions. " + conversationReference,
    feedbackFocus: "Scientific vocabulary",
  });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].map(m => m.role), ["system", "assistant", "user", "assistant", "user"]);
  assert.deepEqual(requests[0].slice(1, -1).map(m => m.content), turns.map(t => t.content));
  const closing = requests[0].at(-1)!.content;
  assert.match(closing, /Explain any omissions/);
  assert.match(closing, /Scientific vocabulary/);
  assert.doesNotMatch(closing, /Water evaporates/);
  assert.equal(result.totalScore, 4);
  assert.equal(result.feedbackDoc.blocks.length, 1);
});

import assert from "node:assert/strict";
import { interpolatePrompt } from "../src/lib/promptInterpolation";
import { buildEvaluationUserMessage } from "../src/lib/ai/evaluationPromptText";
import { LEARNING_DEFINITION } from "../src/lib/activityTypes/learning";

const questionPrompt = "What does the expression mean?";
const answerText = "Tutor: Explain the expression.\nStudent: $& and {{language}} are literal text.";
const rubric = [{ item: "Explains the expression", points: 2 }];
const input = { answerText, questionPrompt, rubric, languageName: "English" };
const rendered = interpolatePrompt(LEARNING_DEFINITION.evaluationPrompt!, {
  question_prompt: questionPrompt, rubric: "- Explains the expression (2 points)",
  answer_text: answerText, language: "English",
});
for (const prompt of [rendered, "Focus on explanations.", undefined]) {
  const message = buildEvaluationUserMessage(input, prompt);
  assert.ok(message.includes(questionPrompt));
  assert.ok(message.includes("Explains the expression (2 points)"));
  assert.equal(message.split(answerText).length, 2);
}
console.log("Evaluation prompts include the actual question, rubric, and literal realtime transcript.");

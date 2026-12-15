import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import WebSocket, { WebSocketServer } from "ws";
import { matchingNarration, validateLiveAssessment } from "../src/lib/ai/liveEvaluation";
import { runGeminiLiveTurn } from "../src/lib/ai/gateway/geminiLiveTransport";

const rubric = [{ item: "Language", points: 3 }];
const assessment = {
  rubric_scores: [{ item: "Language", points_earned: 2, points_possible: 3, feedback: "Private score comment" }],
  overall_feedback: "Summary",
  feedback_output: { version: 1, blocks: [{ kind: "section", title: "Progress", content: "Good start." }] },
};

test("validate scores and reject mismatched spoken feedback", () => {
  assert.throws(() => validateLiveAssessment({ ...assessment, rubric_scores: [] }, rubric));
  assert.throws(() => validateLiveAssessment(assessment, [{ item: "Language", points: 1 }]));
  const grade = validateLiveAssessment(assessment, rubric);
  assert.equal(grade.totalScore, 2);
  assert.ok(matchingNarration(grade.overallFeedback, "Progress: Good start!"));
  assert.ok(!matchingNarration(grade.overallFeedback, "Progress: Good start! Two points."));
});

test("Live accepts the assessment before speaking only the narrative", async t => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const order: string[] = [];
  server.on("connection", socket => {
    const send = (value: object) => socket.send(JSON.stringify(value));
    socket.on("message", raw => {
      const frame = JSON.parse(raw.toString());
      if (frame.setup) {
        assert.deepEqual(frame.setup.tools[0].functionDeclarations.map((d: { name: string }) => d.name), ["submit_evaluation"]);
        send({ setupComplete: {} });
      }
      if (frame.clientContent) order.push("history");
      if (frame.realtimeInput?.activityEnd) {
        send({ toolCall: { functionCalls: [{ id: "1", name: "submit_evaluation", args: assessment }] } });
      }
      if (frame.toolResponse) {
        const { readVerbatim } = frame.toolResponse.functionResponses[0].response;
        assert.equal(readVerbatim, "Progress\nGood start.");
        send({ serverContent: {
          outputTranscription: { text: readVerbatim },
          modelTurn: { parts: [{ inlineData: { data: "AAAAAA==" } }] },
          turnComplete: true,
        } });
      }
    });
  });
  const result = await runGeminiLiveTurn({
    apiKey: "", actions: [], silent: false, signal: AbortSignal.timeout(3000),
    call: { system: "Grade", messages: [
      { role: "user", content: "Hello" }, { role: "user", content: "Assess" },
    ] },
    evaluation: { schema: {}, accept(args) {
      order.push("grade");
      return validateLiveAssessment(args, rubric).overallFeedback;
    } },
    onText() {},
    onAudio() { order.push("audio"); },
  }, () => new WebSocket("ws://127.0.0.1:" + address.port));
  assert.deepEqual(order, ["history", "grade", "audio"]);
  assert.equal(result.output, "Progress\nGood start.");
});

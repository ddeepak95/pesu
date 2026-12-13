import { speechPhraseLength } from "../src/lib/multimodal/speechPhraseLength";
import test from "node:test";
import assert from "node:assert/strict";
import { geminiTtsProvider } from "../src/lib/konvo-voice/speech/providers/google/interactions";

const input = { text: "Read the entire reply.", providerApiKey: "test" };
const audio = (bytes: number[]) => ({ type: "audio", data: Buffer.from(bytes).toString("base64") });
const events = [
  { event_type: "step.start", step: { type: "model_output", content: [audio([1, 2])] } },
  { event_type: "step.delta", delta: audio([3, 4]) },
];
const complete = { event_type: "interaction.completed", interaction: { status: "completed" } };

function streamResponse(items: object[]) {
  return new Response(items.map(item => "data: " + JSON.stringify(item) + "\n\n").join(""));
}

test("batch synthesis wraps every model audio part in one playable WAV", async t => {
  t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(JSON.parse(String(init?.body)).response_format.mime_type, "audio/l16");
    return Response.json({ status: "completed", steps: [
      { type: "model_output", content: [audio([1, 2]), audio([3, 4])] },
      { type: "model_output", content: [audio([5, 6])] },
    ] });
  });
  const { audio: wav } = await geminiTtsProvider.synthesize(input);
  assert.equal(wav.readUInt32LE(40), 6);
  assert.deepEqual([...wav.subarray(44)], [1, 2, 3, 4, 5, 6]);
});

test("live synthesis plays opening audio and subsequent deltas in order", async t => {
  t.mock.method(globalThis, "fetch", async () => streamResponse([...events, complete]));
  const chunks = [];
  for await (const chunk of geminiTtsProvider.synthesizeStream!(input)) chunks.push(chunk);
  assert.deepEqual([...Buffer.concat(chunks)], [1, 2, 3, 4]);
});

test("a stream ending after audio without provider completion fails", async t => {
  t.mock.method(globalThis, "fetch", async () => streamResponse(events));
  await assert.rejects(async () => {
    for await (const _chunk of geminiTtsProvider.synthesizeStream!(input)) { /* drain */ }
  }, /before completion/);
});

test("streamed text retains whole words and the final unpunctuated phrase", () => {
  const text = "Describe ".repeat(13) + "photosynthesis in your own words. Then give an example";
  let pending = "";
  const phrases: string[] = [];
  for (const char of text) {
    pending += char;
    const length = speechPhraseLength(pending);
    if (length) {
      phrases.push(pending.slice(0, length).trim());
      pending = pending.slice(length);
    }
  }
  phrases.push(pending.trim());
  assert.equal(phrases.join(" "), text);
  assert.equal(phrases.at(-1), "Then give an example");
});

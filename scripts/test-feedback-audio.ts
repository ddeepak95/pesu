import assert from "node:assert/strict";
import test from "node:test";
import { readFinishResponse } from "../src/lib/multimodal/readFinishResponse";
import { feedbackLocale, feedbackNarrative, feedbackVoice, splitFeedback } from "../src/lib/feedbackSpeech";
import { validateFeedbackDoc } from "../src/types/feedbackDoc";
import { requestSpeechAudio } from "../src/lib/konvo-voice/speech/requestSpeechAudio";

const models = { ttsConfigured: true, ttsModelId: "openai-gpt-4o-mini-tts" };

test("structured narration uses only headings and content, with legacy fallback", () => {
  const doc = validateFeedbackDoc({
    version: 1, locale: "fr",
    blocks: [
      { kind: "section", title: "Progress", content: "Good introduction." },
      { kind: "section", title: "Practice", content: "Use examples." },
    ],
  });
  assert.equal(doc?.locale, "fr");
  assert.equal(feedbackNarrative(doc, "Summary"), "Progress\nGood introduction.\n\nPractice\nUse examples.");
  assert.equal(feedbackNarrative(null, " Older feedback "), "Older feedback");
  assert.equal(feedbackNarrative(undefined, " "), "");
});

test("only use configured voices for the feedback language", () => {
  assert.equal(feedbackLocale("speaking_practice", "es", "fr"), "fr");
  assert.equal(feedbackLocale("speaking_practice", "es", ""), "es");
  assert.equal(feedbackLocale("learning", "es", "fr"), "es");
  assert.equal(feedbackVoice("a", undefined, "fr"), undefined);
  assert.equal(feedbackVoice("a", { ...models, ttsConfigured: false }, "fr"), undefined);
  assert.equal(feedbackVoice("a", models, "unavailable"), undefined);
  assert.deepEqual(feedbackVoice("a", models, "fr"), {
    assignmentId: "a", language: "fr", ttsModelId: models.ttsModelId,
  });
});

test("long narration splits at sections, sentences and safe character boundaries", () => {
  assert.deepEqual(splitFeedback("First.\n\nSecond. Third.", 10), ["First.", "Second.", "Third."]);
  assert.deepEqual(splitFeedback("您好。再见。", 4), ["您好。", "再见。"]);
  assert.deepEqual(splitFeedback("abc😀xyz", 4), ["abc", "😀xy", "z"]);
});

test("receive written feedback before the native track, even with split UTF-8 frames", async () => {
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();
  const parsed = readFinishResponse(new Response(stream.readable, {
    headers: { "content-type": "application/x-feedback-audio" },
  }));
  const header = new TextEncoder().encode(JSON.stringify({ attempt: { feedback: "Bien!" } }) + "\n");
  await writer.write(header.slice(0, 5));
  await writer.write(new Uint8Array([...header.slice(5), 82, 73]));
  const result = await parsed;
  assert.equal(result.attempt.feedback, "Bien!");
  await writer.write(new Uint8Array(60));
  await writer.close();
  const clip = await result.nativeAudio;
  assert.equal(clip?.type, "audio/wav");
  assert.equal(clip?.size, 62);
});

test("a missing or interrupted native track keeps the assessment usable", async () => {
  const result = await readFinishResponse(new Response('{"attempt":{"id":"a"}}\n', {
    headers: { "content-type": "application/x-feedback-audio" },
  }));
  assert.equal(result.attempt.id, "a");
  assert.equal(await result.nativeAudio, null);
});

test("feedback requests use metered TTS and turn raw PCM into playable WAV", async (t) => {
  const voice = feedbackVoice("a", models, "en")!;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/multimodal/tts");
    assert.deepEqual(JSON.parse(String(init.body)), { ...voice, text: "Hello", purpose: "feedback" });
    return new Response([
      { type: "speech_start", mimeType: "audio/pcm", sampleRate: 24000 },
      { type: "speech_chunk", base64: "AAAAAA==" },
      { type: "speech_end" },
    ].map(event => "data: " + JSON.stringify(event) + "\n\n").join(""));
  });
  const blob = await requestSpeechAudio(voice, "Hello", undefined, "feedback");
  assert.equal(blob.type, "audio/wav");
  assert.equal(await blob.slice(0, 4).text(), "RIFF");
});

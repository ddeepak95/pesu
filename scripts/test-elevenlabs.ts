// node --conditions=react-server --import tsx --test scripts/test-elevenlabs.ts
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocketServer } from "ws";
import { loadEnvConfig } from "@next/env";
import { audioWeight, limited, speechFailure } from "../src/lib/konvo-voice/speech/providers/elevenlabs/capacity";
import { elevenStt, elevenTts } from "../src/lib/konvo-voice/speech/providers/elevenlabs";
import { dialogue } from "../src/lib/konvo-voice/speech/providers/elevenlabs/dialogue";

loadEnvConfig(process.cwd(), true);
const local = process.env.NEXT_PUBLIC_USE_LOCAL_SUPABASE === "true" &&
  /^http:\/\/(localhost|127\.0\.0\.1):\d+\/?$/.test(process.env.NEXT_PUBLIC_SUPABASE_LOCAL_URL ?? "");
process.env.ELEVENLABS_ACCOUNT_GROUP = randomUUID();
process.env.ELEVENLABS_DIALOGUE_LIMIT = "1";
process.env.ELEVENLABS_FLASH_LIMIT = "1";

test("weights and retries distinguish temporary limits from quota", () => {
  assert.deepEqual([100,480000,480001,960001,3600000].map(audioWeight), [1,1,2,3,3]);
  assert.equal(speechFailure({ body: "quota_exceeded", statusCode: 429 }, 0).statusCode, 402);
  assert.equal(speechFailure({ statusCode: 429, rawResponse: { headers: new Headers({ "retry-after": "9" }) } }, 0).responseHeaders["retry-after"], "9");
});

test("local DB serializes requests and releases on interruption", { skip: !local }, async () => {
  let active = 0;
  let peak = 0;
  async function* generate() {
    active++;
    peak = Math.max(peak, active);
    try { await sleep(85); yield 1; } finally { active--; }
  }
  async function consume() {
    for await (const n of limited("test", "flash", 1, undefined, generate)) {
      assert.equal(n, 1);
      break;
    }
  }
  await Promise.all([consume(), consume(), consume()]);
  assert.equal(peak, 1);
  assert.equal(active, 0);
  let attempts = 0;
  async function* busy() {
    if (++attempts === 1) throw Object.assign(new Error("busy"), { statusCode: 429 });
    yield 1;
    throw Object.assign(new Error("busy"), { statusCode: 429 });
  }
  const request = limited("test", "flash", 1, undefined, busy);
  assert.equal((await request.next()).value, 1);
  await assert.rejects(request.next(), { statusCode: 429 });
  assert.equal(attempts, 2);
});

test("Turbo streams one voice and flushes the last frame", { skip: !local }, async () => {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const frames: Record<string, unknown>[] = [];
  server.on("connection", socket => socket.on("message", bytes => {
    const frame = JSON.parse(bytes.toString());
    frames.push(frame);
    if (frames.length === 2) socket.send(JSON.stringify({ audio: "AwQ=" }));
    if (frame.close_socket) socket.send(JSON.stringify({ audio: "AQI=", is_final: true }));
  }));
  const session = dialogue("test", "voice", undefined, "ws://127.0.0.1:" + address.port);
  try {
    session.pushText("One ");
    const stream = session.consumeAudio();
    const first = await stream.next();
    assert.deepEqual(first.value, Buffer.from([3,4]));
    assert.equal(frames.length, 2);
    session.pushText("two", false);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), Buffer.from([1,2]));
    assert.deepEqual(frames[0].voices, ["voice"]);
    assert.equal(frames.length, 4);
  } finally { session.close(); server.close(); }
});

test("SDK handles batch Scribe and PCM Flash against fake provider responses", { skip: !local }, async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return original(input, init);
    assert.equal(url.hostname, "api.elevenlabs.io");
    requests.push(url.pathname);
    const headers = { "request-id": "test-request" };
    if (url.pathname === "/v1/speech-to-text") {
      const form = init?.body as FormData;
      assert.equal(form.get("model_id"), "scribe_v3");
      assert.equal(form.get("language_code"), "en");
      return Response.json({ language_code: "eng", language_probability: 1, text: "Hello", words: [], audio_duration_secs: 2 }, { headers });
    }
    assert.equal(url.searchParams.get("output_format"), "pcm_24000");
    assert.equal(JSON.parse(String(init?.body)).model_id, "eleven_flash_v2_5");
    return new Response(new Uint8Array([1,2,3,4]), { headers });
  };
  try {
    const common = { providerApiKey: "fake", language: "en-IN" };
    const transcript = await elevenStt.transcribe({ ...common, audio: Buffer.alloc(128), filename: "test.wav" });
    assert.equal(transcript.text, "Hello");
    assert.equal(transcript.usage?.audioMs, 2000);
    const output = await elevenTts.synthesize({ ...common, voice: "test", text: "Hi", apiModelId: "eleven_flash_v2_5" });
    assert.equal(output.audio.length, 4);
    assert.deepEqual(requests, ["/v1/speech-to-text", "/v1/text-to-speech/test/stream"]);
  } finally { globalThis.fetch = original; }
});

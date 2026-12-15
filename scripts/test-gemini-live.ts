import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import { runGeminiLiveTurn } from "../src/lib/ai/gateway/geminiLiveTransport";
import { buildMultimodalDirectives } from "../src/lib/ai/multimodal-directives";
import { computeUsage } from "../src/lib/ai/metering/computeUsage";

import { createDefaultLocalAiSettings } from "../src/lib/ai/catalog/defaults";
import { resolveClassEffectiveFunctionBinding } from "../src/lib/ai/catalog/helpers";
import {
  conversationMode,
  GEMINI_LIVE_MODEL,
  usesTextTutor,
} from "../src/lib/multimodal/conversationMode";

test("text-only and tap-to-hear use the text tutor only for typed activities", () => {
  for (const speechMode of ["none", "on_demand"] as const) {
    const output = { speechMode };
    assert.equal(usesTextTutor({ input: { modes: ["text"] }, output }), true);
    assert.equal(usesTextTutor({ input: { modes: ["text", "audio"] }, output }), false);
    assert.equal(usesTextTutor({ input: { modes: ["text"] }, output, realtimeConversation: true }), false);
  }
  assert.equal(usesTextTutor({ input: { modes: ["text"] }, output: { speechMode: "automatic" } }), false);
  assert.equal(usesTextTutor(undefined), false);
});

test("conversation mode inherits across scopes and supports an explicit Standard override", () => {
  const platform = createDefaultLocalAiSettings("platform");
  const institution = createDefaultLocalAiSettings("institution");
  const classroom = createDefaultLocalAiSettings("class");
  const effective = () =>
    conversationMode(
      resolveClassEffectiveFunctionBinding(
        classroom,
        institution,
        platform,
        "realtime_dialogue",
      ),
    );
  assert.equal(effective(), "standard");
  platform.functions.realtime_dialogue = {
    providerId: "google",
    modelId: GEMINI_LIVE_MODEL,
  };
  assert.equal(effective(), GEMINI_LIVE_MODEL);
  institution.functions.realtime_dialogue = {
    providerId: "google",
    modelId: "standard",
  };
  assert.equal(effective(), "standard");
  classroom.functions.realtime_dialogue = platform.functions.realtime_dialogue;
  assert.equal(effective(), GEMINI_LIVE_MODEL);
});

test("keeping a Live model configured does not switch the class default", () => {
  const platform = createDefaultLocalAiSettings("platform");
  platform.functions.realtime_dialogue = { providerId: "google", modelId: GEMINI_LIVE_MODEL, standardByDefault: true };
  const effective = resolveClassEffectiveFunctionBinding(createDefaultLocalAiSettings("class"),
    createDefaultLocalAiSettings("institution"), platform, "realtime_dialogue");
  assert.equal(effective?.modelId, GEMINI_LIVE_MODEL);
  assert.equal(conversationMode(effective), "standard");
});

test("native tutor instructions request speech instead of a structured response", () => {
  const directives = buildMultimodalDirectives({
    nativeAudio: true,
    availableActions: ["mcq"],
    primaryLanguageLabel: "French",
    endInstruction: "Finish after the second question.",
  });
  assert.match(directives, /French/);
  assert.match(directives, /mcq tool/);
  assert.match(directives, /second question/);
  assert.doesNotMatch(directives, /Respond with a JSON object/);
});

test("Live prices text, speech and thinking once and records session time", () => {
  const usage = computeUsage({
    catalogModelId: "gemini-4-live",
    usageType: "realtime_dialogue",
    metrics: {
      inputTokens: 100,
      outputTokens: 100,
      sessionSeconds: 3,
      tokenDetails: {
        audioInputTokens: 40,
        audioOutputTokens: 70,
        reasoningTokens: 10,
      },
    },
  });
  assert.equal(usage.missingRate, false);
  assert.ok(
    Math.abs(usage.costUsd! - (60 * 0.75 + 40 * 3 + 30 * 4.5 + 70 * 12) / 1e6) <
      1e-12,
  );
});

for (const scenario of ["normal", "silence", "disconnect"] as const) {
  test("record-and-send " + scenario, async (t) => {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
    t.after(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const { port } = server.address() as AddressInfo;
    const received: string[] = [];
    server.on("connection", (socket) => {
      const send = (event: object) => socket.send(JSON.stringify(event));
      socket.on("message", (raw) => {
        const frame = JSON.parse(raw.toString());
        if (frame.setup) {
          assert.deepEqual(frame.setup.contextWindowCompression, { slidingWindow: {} });
          assert.equal(
            frame.setup.historyConfig.initialHistoryInClientContent,
            true,
          );
          send({ setupComplete: {} });
        }
        if (frame.clientContent) received.push("history");
        if (frame.realtimeInput?.activityStart) received.push("start");
        if (frame.realtimeInput?.audio) received.push("audio");
        if (!frame.realtimeInput?.activityEnd) return;
        received.push("end");
        if (scenario === "disconnect") return socket.close();
        if (scenario === "normal") {
          send({ serverContent: { interimInputTranscription: { text: "Hel" } } });
          send({
            serverContent: {
              inputTranscription: { text: "Hello", finished: true },
            },
          });
        }
        send({
          serverContent: {
            outputTranscription: { text: "Hi" },
            modelTurn: { parts: [{ inlineData: { data: "AAA=" } }] },
            turnComplete: true,
          },
        });
      });
    });
    const emitted: string[] = [];
    const result = runGeminiLiveTurn(
      {
        apiKey: "",
        signal: AbortSignal.timeout(3000),
        silent: false,
        actions: [],
        call: {
          system: "Tutor",
          messages: [
            { role: "assistant", content: "Begin" },
            {
              role: "user",
              content: [
                {
                  type: "file",
                  data: "AAA=",
                  mediaType: "audio/pcm;rate=16000",
                },
              ],
            },
          ],
        },
        onTranscriptPreview(text) {
          emitted.push("preview:" + text);
        },
        async onTranscript(text) {
          emitted.push(text);
        },
        onAudio() {
          emitted.push("audio");
        },
        onText(text) {
          emitted.push(text);
        },
      },
      () => new WebSocket("ws://127.0.0.1:" + port),
    );
    if (scenario === "disconnect")
      await assert.rejects(result, /before the turn completed/);
    else await result;
    assert.deepEqual(received, ["history", "start", "audio", "end"]);
    assert.deepEqual(
      emitted,
      scenario === "normal" ? ["preview:Hel", "preview:Hello", "Hello", "Hi", "audio"] : [],
    );
  });
}

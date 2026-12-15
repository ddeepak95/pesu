import "server-only";
import type { SpeechTiming } from "@/lib/multimodal/speechTiming";
import { toProviderLanguageCode } from "@/lib/locales";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import type { SttProvider, TtsProvider, SynthesizeInput } from "../../types";
import { audioWeight, limited, SpeechFailure } from "./capacity";
import { dialogue } from "./dialogue";

const streamFormat = { mimeType: "audio/L16;rate=24000", sampleRate: 24000 };
function credential(value?: string) {
  const key = (value ?? process.env.ELEVENLABS_API_KEY)?.trim();
  if (!key) throw new SpeechFailure(401);
  return key;
}

export const elevenStt: SttProvider = {
  id: "elevenlabs", supportsStream: false,
  async transcribe(input) {
    const apiKey = credential(input.providerApiKey);
    const client = new ElevenLabsClient({ apiKey });
    const file = new File([new Uint8Array(input.audio)], input.filename, { type: input.mimeType });
    for await (const result of limited(apiKey, "stt", audioWeight(input.fallbackAudioMs), input.signal,
      async function* ({ signal, observe, queuedMs }) {
        const { data, rawResponse } = await client.speechToText.convert({
          file, modelId: "scribe_v3", languageCode: input.language ? toProviderLanguageCode(input.language) : undefined,
          tagAudioEvents: false, timestampsGranularity: "none",
        }, { abortSignal: signal, maxRetries: 0 }).withRawResponse();
        observe(rawResponse.headers);
        if (!("text" in data)) throw new Error("Missing transcript");
        yield { text: data.text.trim(), usage: {
          source: "provider" as const, providerRequestId: rawResponse.headers.get("request-id"),
          audioMs: data.audioDurationSecs == null ? null : Math.round(data.audioDurationSecs * 1000),
          raw: { queuedMs },
        } };
      })) return result;
    throw new SpeechFailure(502);
  },
};

export function openDialogue(input: Pick<SynthesizeInput, "voice" | "providerApiKey" | "signal">, timing?: SpeechTiming) {
  if (!input.voice) throw new SpeechFailure(400);
  return dialogue(credential(input.providerApiKey), input.voice, input.signal, undefined, timing);
}

async function* stream(input: SynthesizeInput) {
  if (input.apiModelId === "eleven_v4_turbo") {
    const session = openDialogue(input);
    session.pushText(input.text, false);
    try { yield* session.consumeAudio(); } finally { session.close(); }
    return;
  }
  const apiKey = credential(input.providerApiKey);
  const voice = input.voice;
  if (!voice || input.apiModelId !== "eleven_flash_v2_5") throw new SpeechFailure(400);
  const client = new ElevenLabsClient({ apiKey });
  yield* limited(apiKey, "flash", 1, input.signal, async function* ({ signal, observe, queuedMs }) {
    const { data, rawResponse } = await client.textToSpeech.stream(voice, {
      modelId: "eleven_flash_v2_5", text: input.text, outputFormat: "pcm_24000",
      languageCode: input.language ? toProviderLanguageCode(input.language) : undefined,
    }, { abortSignal: signal, maxRetries: 0 }).withRawResponse();
    observe(rawResponse.headers);
    input.onUsage?.({ source: "provider", providerRequestId: rawResponse.headers.get("request-id"), raw: { queuedMs } });
    const reader = data.getReader();
    try {
      while (true) {
        const frame = await reader.read();
        if (frame.done) break;
        yield frame.value;
      }
    } finally { await reader.cancel().catch(() => {}); }
  });
}

export const elevenTts: TtsProvider = {
  id: "elevenlabs", supportsStream: true, streamFormat, synthesizeStream: stream,
  async synthesize(input) {
    const buffers = [];
    for await (const chunk of stream(input)) buffers.push(chunk);
    return { audio: Buffer.concat(buffers), mimeType: streamFormat.mimeType };
  },
};

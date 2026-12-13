import "server-only";

import { EventSourceParserStream } from "eventsource-parser/stream";
import { GEMINI_TRANSCRIBE_LANGUAGE_CODES } from "../../../speechModelLocales";
import type { SpeechUsage, SttProvider, SynthesizeInput, TtsProvider } from "../../types";

interface Interaction {
  id?: string;
  status: string;
  usage?: { total_input_tokens?: number; total_output_tokens?: number };
  steps?: { type: string; content?: { type: string; text?: string; data?: string }[] }[];
}

function speechUsage(interaction: Interaction): SpeechUsage {
  return {
    source: "provider",
    providerRequestId: interaction.id,
    raw: interaction.usage,
    providerTokens: {
      input: interaction.usage?.total_input_tokens,
      output: interaction.usage?.total_output_tokens,
    },
  };
}

async function postInteraction(body: object, providerKey?: string, signal?: AbortSignal) {
  const key = providerKey?.trim() || process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
    || process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error("Gemini speech requires a Google API key.");
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ ...body, store: false }),
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error(`Gemini speech request failed (HTTP ${response.status}).`), {
      statusCode: response.status,
      responseHeaders: { "retry-after": response.headers.get("retry-after") },
    });
  }
  return response;
}

function outputContent(interaction: Interaction) {
  if (interaction.status !== "completed") {
    throw Object.assign(new Error("Gemini speech returned an incomplete interaction."), { statusCode: 502 });
  }
  // A successful silent transcription can omit steps entirely.
  return (interaction.steps ?? []).filter(step => step.type === "model_output").flatMap(step => step.content ?? []);
}

export const geminiSttProvider: SttProvider = {
  id: "google",
  supportsStream: false,
  async transcribe(input) {
    const mime = (input.mimeType || "audio/webm").split(";")[0].trim().toLowerCase();
    const mimeType = mime === "audio/mp4" ? "audio/m4a" : mime;
    const languageCode = input.language && GEMINI_TRANSCRIBE_LANGUAGE_CODES[input.language];
    const response = await postInteraction({
      model: input.apiModelId,
      input: [{ type: "audio", mime_type: mimeType, data: input.audio.toString("base64") }],
      generation_config: {
        transcription_config: {
          mode: { type: "verbatim" },
          language_codes: languageCode ? [languageCode] : [],
        },
      },
    }, input.providerApiKey);
    const interaction: Interaction = await response.json();
    const text = outputContent(interaction).filter(part => part.type === "text")
      .map(part => part.text).join(" ").trim();
    const usage = speechUsage(interaction);
    return { text, usage: { ...usage, providerTokens: {
      ...usage.providerTokens, audio: usage.providerTokens?.input,
    } } };
  },
};

function speechRequest(input: SynthesizeInput, stream: boolean) {
  return postInteraction({
    model: input.apiModelId,
    input: [{ type: "user_input", content: [{ type: "text", text: input.text }] }],
    response_format: { type: "audio", mime_type: stream ? "audio/l16" : "audio/wav", sample_rate: 24000 },
    generation_config: { speech_config: [{ voice: input.voice ?? "Kore" }] },
    stream,
  }, input.providerApiKey, input.signal);
}

export const geminiTtsProvider: TtsProvider = {
  id: "google",
  supportsStream: true,
  streamFormat: { mimeType: "audio/L16", sampleRate: 24000 },
  async synthesize(input) {
    const response = await speechRequest(input, false);
    const interaction: Interaction = await response.json();
    const audio = outputContent(interaction).find(part => part.type === "audio")?.data;
    if (!audio) throw new Error("Gemini returned no speech audio.");
    input.onUsage?.(speechUsage(interaction));
    return { audio: Buffer.from(audio, "base64"), mimeType: "audio/wav" };
  },
  async *synthesizeStream(input) {
    const response = await speechRequest(input, true);
    if (!response.body) throw new Error("Gemini returned no speech stream.");
    const reader = response.body.pipeThrough(new TextDecoderStream())
      .pipeThrough(new EventSourceParserStream()).getReader();
    let receivedAudio = false;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) throw new Error("Gemini speech stream ended before completion.");
        const event = JSON.parse(value.data);
        if (event.event_type === "step.delta" && event.delta?.type === "audio" && event.delta.data) {
          receivedAudio = true;
          yield Buffer.from(event.delta.data, "base64");
        } else if (event.event_type === "interaction.completed") {
          if (!receivedAudio || event.interaction?.status !== "completed") {
            throw new Error("Gemini returned incomplete speech audio.");
          }
          input.onUsage?.(speechUsage(event.interaction));
          return;
        } else if (event.event_type === "error" || event.event_type === "interaction.failed") {
          throw new Error("Gemini speech synthesis failed.");
        }
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
  },
};

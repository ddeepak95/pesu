import { pcmToWavArrayBuffer } from "./audioBufferToWav";

export interface TtsConfig {
  ttsModelId: string;
  assignmentId: string;
  language: string;
}

export async function requestSpeechAudio(
  ttsConfig: TtsConfig,
  text: string,
  signal?: AbortSignal,
  purpose?: "feedback",
): Promise<Blob> {
  const res = await fetch("/api/multimodal/tts", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ttsModelId: ttsConfig.ttsModelId,
      text,
      purpose,
      language: ttsConfig.language,
      assignmentId: ttsConfig.assignmentId,
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error("Speech request failed.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const chunks: Uint8Array[] = [];
  let mimeType = "audio/mpeg";
  let sampleRate = 24000;
  let buffer = "";
  let speechEnded = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const event = JSON.parse(line.slice(6)) as Record<string, unknown>;
      if (event.type === "speech_start") {
        if (typeof event.mimeType === "string") mimeType = event.mimeType;
        if (typeof event.sampleRate === "number")
          sampleRate = event.sampleRate;
      }
      if (
        event.type === "speech_chunk" &&
        typeof event.base64 === "string"
      ) {
        const raw = atob(event.base64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        chunks.push(bytes);
      }
      if (event.type === "error") throw new Error("Speech generation failed.");
      if (event.type === "speech_end") speechEnded = true;
    }
  }

  if (!speechEnded || !chunks.length) throw new Error("Incomplete speech audio.");

  // Raw PCM (e.g. audio/L16) is not playable directly — wrap in WAV.
  let blob: Blob;
  const isPcm =
    mimeType.toLowerCase().includes("l16") ||
    mimeType.toLowerCase().includes("pcm");
  if (isPcm && chunks.length > 0) {
    const totalBytes = chunks.reduce((sum, c) => sum + c.length, 0);
    const pcmBytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      pcmBytes.set(chunk, offset);
      offset += chunk.length;
    }
    blob = new Blob([pcmToWavArrayBuffer(pcmBytes, sampleRate)], {
      type: "audio/wav",
    });
  } else {
    blob = new Blob(chunks as BlobPart[], { type: mimeType });
  }

  return blob;
}

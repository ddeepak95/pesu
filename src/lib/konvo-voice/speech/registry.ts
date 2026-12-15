import "server-only";

import { getCatalogEntry } from "@/lib/konvo-voice/sessionCatalog";
import { geminiSttProvider, geminiTtsProvider } from "./providers/google/interactions";
import { cartesiaSttProvider } from "./providers/cartesia/stt";
import { cartesiaTtsProvider } from "./providers/cartesia/tts";
import { openaiSttProvider } from "./providers/openai/stt";
import { openaiTtsProvider } from "./providers/openai/tts";
import { sarvamSttProvider } from "./providers/sarvam/stt";
import { sarvamTtsProvider } from "./providers/sarvam/tts";
import { elevenStt, elevenTts } from "./providers/elevenlabs";
import type { SpeechProviderId, SttProvider, TtsProvider } from "./types";

const STT_PROVIDERS: Record<SpeechProviderId, SttProvider> = {
  elevenlabs: elevenStt,
  google: geminiSttProvider,
  openai: openaiSttProvider,
  cartesia: cartesiaSttProvider,
  sarvam: sarvamSttProvider,
};

const TTS_PROVIDERS: Record<SpeechProviderId, TtsProvider> = {
  elevenlabs: elevenTts,
  google: geminiTtsProvider,
  openai: openaiTtsProvider,
  cartesia: cartesiaTtsProvider,
  sarvam: sarvamTtsProvider,
};

export function getSttProvider(catalogModelId: string): SttProvider {
  const entry = getCatalogEntry(catalogModelId);
  if (entry?.status !== "available" || !entry.tasks.includes("speech_to_text")) {
    throw new Error(`Unknown STT catalog model: ${catalogModelId}`);
  }
  const providerId = entry.providerId;
  const provider = STT_PROVIDERS[providerId];
  if (!provider) {
    throw new Error(`No STT provider registered for: ${providerId}`);
  }
  return provider;
}

export function getTtsProvider(catalogModelId: string): TtsProvider {
  const entry = getCatalogEntry(catalogModelId);
  if (entry?.status !== "available" || !entry.tasks.includes("text_to_speech")) {
    throw new Error(`Unknown TTS catalog model: ${catalogModelId}`);
  }
  const providerId = entry.providerId;
  const provider = TTS_PROVIDERS[providerId];
  if (!provider) {
    throw new Error(`No TTS provider registered for: ${providerId}`);
  }
  return provider;
}

export function getSpeechApiModelId(catalogModelId: string): string | undefined {
  return getCatalogEntry(catalogModelId)?.apiModelId;
}

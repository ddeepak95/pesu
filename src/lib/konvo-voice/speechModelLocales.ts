import type { LocaleTag } from "@/lib/locales/types";

/** Locales supported by Sarvam Saaras STT / Bulbul TTS (Indian BCP-47 family). */
const SARVAM_SPEECH_LOCALES: readonly LocaleTag[] = [
  "en-IN",
  "hi",
  "bn",
  "gu",
  "kn",
  "ml",
  "mr",
  "od",
  "pa",
  "ta",
  "te",
];

/** Sarvam Bulbul v3 speakers — first recommended male per Sarvam docs. */
const SARVAM_BULBUL_V3_VOICES: Readonly<Record<LocaleTag, string>> = {
  "en-IN": "ratan",
  hi: "shubh",
  te: "shubh",
  kn: "shubh",
  bn: "rehan",
  ta: "ratan",
  od: "shubh",
  ml: "shubh",
  mr: "ratan",
  pa: "mani",
  gu: "ratan",
};

/**
 * Per-model locale support for Konvo speech.
 *
 * Language coverage is declared **per catalog model id**, and STT and TTS are
 * independent — a provider can support different locales for transcription vs
 * synthesis, and multiple models within a provider can each have their own
 * locale list (e.g. `whisper-1` vs `gpt-4o-mini-transcribe`).
 *
 * To add a new model: add an entry below (and a catalog row in
 * `src/lib/ai/catalog/data.ts`). To change a model's locales: edit the set/map
 * here without touching `konvoLocaleCapabilities.ts`.
 */

// Google Transcribe accepts regional BCP-47 hints. The app stores Odia as "od".
export const GEMINI_TRANSCRIBE_LANGUAGE_CODES: Readonly<Record<string, string>> = {
  ar: "ar-EG", bn: "bn-IN", zh: "cmn-Hans-CN", cs: "cs-CZ", da: "da-DK",
  nl: "nl-NL", od: "or-IN", en: "en-US", "en-IN": "en-IN", fr: "fr-FR",
  gu: "gu-IN", de: "de-DE", el: "el-GR", he: "he-IL", hi: "hi-IN",
  id: "id-ID", it: "it-IT", kn: "kn-IN", ja: "ja-JP", ko: "ko-KR",
  ml: "ml-IN", mr: "mr-IN", pa: "pa-IN", pt: "pt-BR", ru: "ru-RU",
  es: "es-419", ta: "ta-IN", te: "te-IN", th: "th-TH", tr: "tr-TR",
  uk: "uk-UA", vi: "vi-VN",
};

const GEMINI_FLASH_LITE_VOICES = Object.fromEntries([
  "ar", "bn", "zh", "cs", "da", "nl", "od", "en", "en-IN", "fr", "gu",
  "de", "el", "he", "hi", "id", "it", "kn", "ja", "ko", "ml", "mr",
  "pa", "pt", "ru", "es", "ta", "te", "tr", "vi",
].map((locale) => [locale, "Kore"]));

const elevenLocales = "ar bn zh cs da nl en en-IN fr gu de el he hi id it kn ja ko ml mr pa pt ru es ta te th tr uk vi".split(" ");
function elevenVoices(locales: string[]) {
  return Object.fromEntries(locales.map(locale => [locale, "JBFqnCBsd6RMkjVDRZzb"]));
}

/** Locales an STT model can transcribe. */
export const KONVO_STT_MODEL_LOCALES: Readonly<
  Record<string, ReadonlySet<LocaleTag>>
> = {
  "elevenlabs-scribe-v3": new Set(elevenLocales),
  "gemini-transcribe-1": new Set(Object.keys(GEMINI_TRANSCRIBE_LANGUAGE_CODES)),
  // OpenAI Whisper-quality language list.
  // @see https://developers.openai.com/api/docs/guides/speech-to-text#supported-languages
  "openai-gpt-4o-mini-transcribe": new Set<LocaleTag>([
    "ar", "zh", "cs", "da", "nl", "en", "en-IN", "fr", "de", "el", "he", "hi",
    "id", "it", "kn", "ja", "ko", "mr", "pt", "ru", "es", "ta", "th", "tr",
    "uk", "vi",
  ]),
  // Cartesia Ink Whisper STT (pesu-server LANGUAGE_CONSTANTS).
  "cartesia-ink-whisper": new Set<LocaleTag>([
    "ar", "bn", "zh", "cs", "da", "nl", "en", "en-IN", "fr", "de", "el", "he",
    "hi", "id", "it", "kn", "ja", "ko", "ml", "mr", "pa", "pt", "ru", "es",
    "ta", "te", "th", "tr", "uk", "vi",
  ]),
  // Sarvam Saaras v3 (batch REST STT; long audio split into 30s chunks).
  "sarvam-saaras-v3-stt": new Set<LocaleTag>(SARVAM_SPEECH_LOCALES),
};

/**
 * Voices a TTS model can speak, keyed by locale.
 *
 * Presence of a locale key implies the model supports that locale. The voice id
 * is the developer-curated default voice for the (model, locale) pair.
 */
export const KONVO_TTS_MODEL_VOICES: Readonly<
  Record<string, Readonly<Record<LocaleTag, string>>>
> = {
  "elevenlabs-v4-turbo": elevenVoices(elevenLocales),
  "elevenlabs-flash-v2-5": elevenVoices("ar zh cs da nl en en-IN fr de el hi id it ja ko pt ru es ta tr uk vi".split(" ")),
  "gemini-3.8-flash-lite-tts": GEMINI_FLASH_LITE_VOICES,
  "gemini-3.8-flash-tts": { ...GEMINI_FLASH_LITE_VOICES, th: "Kore" },
  // OpenAI gpt-4o-mini-tts (Whisper-quality language coverage).
  "openai-gpt-4o-mini-tts": {
    ar: "alloy",
    zh: "coral",
    cs: "alloy",
    da: "alloy",
    nl: "alloy",
    en: "alloy",
    "en-IN": "alloy",
    fr: "shimmer",
    de: "echo",
    el: "alloy",
    he: "alloy",
    hi: "sage",
    id: "alloy",
    it: "alloy",
    kn: "alloy",
    ja: "shimmer",
    ko: "alloy",
    mr: "alloy",
    pt: "verse",
    ru: "alloy",
    es: "nova",
    ta: "alloy",
    th: "alloy",
    tr: "alloy",
    uk: "alloy",
    vi: "alloy",
  },
  // Rohan - Steady Communicator across the app locales supported by Sonic 3.6.
  "cartesia-sonic-3-5": Object.fromEntries(
    [
      "ar", "bn", "zh", "cs", "da", "nl", "od", "en", "en-IN", "fr", "gu",
      "de", "el", "he", "hi", "id", "it", "kn", "ja", "ko", "ml", "mr",
      "pa", "pt", "ru", "es", "ta", "te", "th", "tr", "uk", "vi",
    ].map((locale) => [locale, "4877b818-c7fe-4c89-b1cf-eadf8e23da72"]),
  ),
  // Sarvam Bulbul v3 (@see Sarvam recommended speakers per language).
  "sarvam-bulbul-v3-tts": SARVAM_BULBUL_V3_VOICES,
};

export function isSttModelLocaleSupported(
  sttModelId: string,
  locale: string,
): boolean {
  return KONVO_STT_MODEL_LOCALES[sttModelId]?.has(locale) ?? false;
}

export function isTtsModelLocaleSupported(
  ttsModelId: string,
  locale: string,
): boolean {
  const map = KONVO_TTS_MODEL_VOICES[ttsModelId];
  return Boolean(map && locale in map);
}

export function getTtsVoiceForModelAndLocale(
  ttsModelId: string,
  locale: string,
): string | undefined {
  return KONVO_TTS_MODEL_VOICES[ttsModelId]?.[locale];
}

export function getKonvoSttModelIds(): string[] {
  return Object.keys(KONVO_STT_MODEL_LOCALES);
}

export function getKonvoTtsModelIds(): string[] {
  return Object.keys(KONVO_TTS_MODEL_VOICES);
}

/** Union of all locales across any STT or TTS model registered for Konvo. */
export function getAllSpeechSupportedLocales(): Set<LocaleTag> {
  const out = new Set<LocaleTag>();
  for (const set of Object.values(KONVO_STT_MODEL_LOCALES)) {
    for (const locale of set) out.add(locale);
  }
  for (const map of Object.values(KONVO_TTS_MODEL_VOICES)) {
    for (const locale of Object.keys(map)) out.add(locale);
  }
  return out;
}

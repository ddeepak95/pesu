import { TEXT_CAPABILITY_KEY } from "@/lib/ai/capabilities/registry";
import { buildCatalogLocaleCodesFromCapabilities } from "@/lib/konvo-voice/konvoLocaleCapabilities";

import type {
  AppFunctionCatalogEntry,
  GoogleThinkingLevel,
  ModelCatalogEntry,
  ModelClass,
  OpenAiReasoningEffort,
  ProviderCatalogEntry,
} from "./types";

export const GOOGLE_THINKING_LEVEL_OPTIONS: {
  value: GoogleThinkingLevel;
  label: string;
  description: string;
}[] = [
  {
    value: "minimal",
    label: "Minimal",
    description: "Fastest responses; light internal reasoning.",
  },
  {
    value: "low",
    label: "Low",
    description: "Balanced speed with modest reasoning depth.",
  },
  {
    value: "medium",
    label: "Medium",
    description: "More deliberate reasoning for harder tasks.",
  },
  {
    value: "high",
    label: "High",
    description: "Deepest reasoning; slower and higher latency.",
  },
];

/** Labels aligned with OpenAI reasoning effort guidance (GPT-5.4 supports all five). */
export const OPENAI_REASONING_EFFORT_OPTIONS: {
  value: OpenAiReasoningEffort;
  label: string;
  description: string;
}[] = [
  {
    value: "none",
    label: "None",
    description:
      "Latency-critical tasks with no reasoning or multi-chained tool calls (GPT-5.4 default).",
  },
  {
    value: "low",
    label: "Low",
    description:
      "Efficient reasoning with modest latency; tool use, planning, search, multi-step decisions.",
  },
  {
    value: "medium",
    label: "Medium",
    description:
      "Balanced quality for planning, complex reasoning, and judgment-heavy work.",
  },
  {
    value: "high",
    label: "High",
    description:
      "Hard reasoning, complex debugging, deep planning; quality over latency.",
  },
  {
    value: "xhigh",
    label: "Extra high",
    description:
      "Deep research and long agentic rollouts when evals justify extra latency and cost.",
  },
];

export const MODEL_CLASS_LABEL: Record<ModelClass, string> = {
  foundation: "Foundation (generative / multimodal)",
  speech: "Speech",
  realtime: "Realtime",
};

export const MODEL_CLASS_ORDER: ModelClass[] = [
  "foundation",
  "speech",
  "realtime",
];

export const CATALOG_PROVIDER_IDS = ["google", "openai", "cartesia", "sarvam", "elevenlabs"] as const;

export const CATALOG_PROVIDERS: ProviderCatalogEntry[] = [
  {
    id: "google",
    label: "Google (Gemini)",
    description: "Gemini foundation, speech, and live APIs.",
    activationLabel: "API key",
  },
  {
    id: "openai",
    label: "OpenAI",
    description: "GPT foundation models, Whisper, and TTS APIs.",
    activationLabel: "API key",
  },
  {
    id: "cartesia",
    label: "Cartesia",
    description: "Ink STT and Sonic TTS for voice prototypes.",
    activationLabel: "API key",
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    description: "Scribe transcription and Eleven v4 Turbo or Flash speech.",
    activationLabel: "API key",
  },
  {
    id: "sarvam",
    label: "Sarvam AI",
    description: "Saaras STT and Bulbul TTS for Indian languages.",
    activationLabel: "API key",
  },
];

export const CATALOG_MODELS: ModelCatalogEntry[] = [
  {
    id: "gemini-3.8-flash",
    providerId: "google",
    label: "Gemini 3.8 Flash",
    modelClass: "foundation",
    tasks: ["text_generation", "audio_input"],
    io: { inputs: ["text", "image", "audio"], outputs: ["text"] },
    status: "available",
    apiSurface: "chat_completions",
    reasoningCapabilities: {
      kind: "google",
      levels: ["low", "medium", "high"],
    },
  },
  {
    id: "gemini-3.5-flash-lite",
    providerId: "google",
    label: "Gemini 3.5 Flash-Lite",
    modelClass: "foundation",
    tasks: ["text_generation", "audio_input"],
    io: { inputs: ["text", "image", "audio"], outputs: ["text"] },
    status: "available",
    apiSurface: "chat_completions",
    reasoningCapabilities: {
      kind: "google",
      levels: ["minimal", "low", "medium", "high"],
    },
  },
  {
    id: "gemini-3-flash-preview",
    providerId: "google",
    label: "Gemini 3 Flash Preview",
    modelClass: "foundation",
    // audio_input: accepts an inline audio file part on the same
    // chat_completions/streamObject surface as text.chat_tutoring — distinct
    // from realtime_dialogue (gemini-4-live's separate Live API surface).
    tasks: ["text_generation", "audio_input"],
    io: { inputs: ["text", "audio"], outputs: ["text"] },
    status: "available",
    apiSurface: "chat_completions",
    reasoningCapabilities: {
      kind: "google",
      levels: ["minimal", "low", "medium", "high"],
    },
  },
  {
    id: "gemini-2.5-pro-preview",
    providerId: "google",
    label: "Gemini 2.5 Pro Preview",
    modelClass: "foundation",
    tasks: ["text_generation"],
    io: { inputs: ["text", "image"], outputs: ["text"] },
    status: "coming_soon",
    apiSurface: "chat_completions",
    reasoningCapabilities: {
      kind: "google",
      levels: ["low", "medium", "high"],
    },
  },
  {
    id: "gemini-4-live",
    providerId: "google",
    label: "Gemini 4 Live",
    modelClass: "realtime",
    tasks: ["realtime_dialogue"],
    io: { inputs: ["text", "audio"], outputs: ["text", "audio"] },
    status: "available",
    apiSurface: "live",
    // App locales covered by the Live API's supported languages.
    supportedLanguageCodes: ["ar", "bn", "zh", "cs", "da", "nl", "od", "en", "en-IN", "fr", "gu", "de", "el", "he", "hi", "id", "it", "kn", "ja", "ko", "ml", "mr", "pa", "pt", "ru", "es", "ta", "te", "th", "tr", "uk", "vi"],
  },
  {
    id: "gemini-transcribe-1",
    providerId: "google",
    label: "Gemini Transcribe 1",
    modelClass: "speech",
    tasks: ["speech_to_text"],
    io: { inputs: ["audio"], outputs: ["text"] },
    status: "available",
    apiSurface: "transcribe",
    apiModelId: "gemini-transcribe-1",
    sttDelivery: "batch",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities("gemini-transcribe-1", "speech_to_text"),
  },
  {
    id: "gemini-3.8-flash-lite-tts",
    providerId: "google",
    label: "Gemini 3.8 Flash-Lite TTS",
    modelClass: "speech",
    tasks: ["text_to_speech"],
    io: { inputs: ["text"], outputs: ["audio"] },
    status: "available",
    apiSurface: "synthesize",
    apiModelId: "gemini-3.8-flash-lite-tts",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities("gemini-3.8-flash-lite-tts", "text_to_speech"),
  },
  {
    id: "gemini-3.8-flash-tts",
    providerId: "google",
    label: "Gemini 3.8 Flash TTS",
    modelClass: "speech",
    tasks: ["text_to_speech"],
    io: { inputs: ["text"], outputs: ["audio"] },
    status: "available",
    apiSurface: "synthesize",
    apiModelId: "gemini-3.8-flash-tts",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities("gemini-3.8-flash-tts", "text_to_speech"),
  },
  {
    id: "google-stt-standard",
    providerId: "google",
    label: "Google Speech-to-Text",
    modelClass: "speech",
    tasks: ["speech_to_text"],
    io: { inputs: ["audio"], outputs: ["text"] },
    status: "coming_soon",
    apiSurface: "transcribe",
  },
  {
    id: "google-tts-standard",
    providerId: "google",
    label: "Google Text-to-Speech",
    modelClass: "speech",
    tasks: ["text_to_speech"],
    io: { inputs: ["text"], outputs: ["audio"] },
    status: "coming_soon",
    apiSurface: "synthesize",
  },
  {
    id: "gpt-6.1-sol",
    providerId: "openai",
    label: "GPT-6.1 Sol",
    modelClass: "foundation",
    tasks: ["text_generation"],
    io: { inputs: ["text", "image"], outputs: ["text"] },
    status: "available",
    apiSurface: "chat_completions",
    reasoningCapabilities: {
      kind: "openai",
      efforts: ["low", "medium", "high", "xhigh"],
    },
  },
  {
    id: "gpt-6-luna-decisions", providerId: "openai", label: "GPT-6 Luna (Decisions)",
    modelClass: "foundation", tasks: ["decisions"], io: { inputs: ["text"], outputs: ["text"] },
    status: "available", apiSurface: "decisions", apiModelId: "gpt-6-luna",
  },
  {
    id: "gpt-6-luna",
    providerId: "openai",
    label: "GPT-6 Luna",
    modelClass: "foundation",
    tasks: ["text_generation"],
    io: { inputs: ["text", "image"], outputs: ["text"] },
    status: "available",
    apiSurface: "chat_completions",
    reasoningCapabilities: {
      kind: "openai",
      efforts: ["none", "low", "medium", "high", "xhigh"],
    },
  },
  {
    id: "gpt-5.4",
    providerId: "openai",
    label: "GPT-5.4",
    modelClass: "foundation",
    tasks: ["text_generation"],
    io: { inputs: ["text", "image"], outputs: ["text"] },
    status: "available",
    apiSurface: "chat_completions",
    reasoningCapabilities: {
      kind: "openai",
      efforts: ["none", "low", "medium", "high", "xhigh"],
    },
  },
  {
    id: "gpt-4o",
    providerId: "openai",
    label: "GPT-4o",
    modelClass: "foundation",
    tasks: ["text_generation"],
    io: { inputs: ["text", "image"], outputs: ["text"] },
    status: "available",
    apiSurface: "chat_completions",
    reasoningCapabilities: {
      kind: "openai",
      efforts: ["low", "medium", "high"],
    },
  },
  {
    id: "openai-gpt-4o-mini-transcribe",
    providerId: "openai",
    label: "GPT-4o mini Transcribe",
    modelClass: "speech",
    tasks: ["speech_to_text"],
    io: { inputs: ["audio"], outputs: ["text"] },
    status: "available",
    apiSurface: "transcribe",
    apiModelId: "gpt-4o-mini-transcribe",
    sttDelivery: "batch",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities(
      "openai-gpt-4o-mini-transcribe",
      "speech_to_text",
    ),
  },
  {
    id: "openai-gpt-4o-mini-tts",
    providerId: "openai",
    label: "GPT-4o mini TTS",
    modelClass: "speech",
    tasks: ["text_to_speech"],
    io: { inputs: ["text"], outputs: ["audio"] },
    status: "available",
    apiSurface: "synthesize",
    apiModelId: "gpt-4o-mini-tts",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities(
      "openai-gpt-4o-mini-tts",
      "text_to_speech",
    ),
  },
  {
    id: "elevenlabs-scribe-v3",
    providerId: "elevenlabs",
    label: "Scribe v3",
    modelClass: "speech",
    tasks: ["speech_to_text"],
    io: { inputs: ["audio"], outputs: ["text"] },
    status: "available",
    apiSurface: "transcribe",
    apiModelId: "scribe_v3",
    sttDelivery: "batch",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities(
      "elevenlabs-scribe-v3",
      "speech_to_text",
    ),
  },
  {
    id: "elevenlabs-v4-turbo",
    providerId: "elevenlabs",
    label: "Eleven v4 Turbo",
    modelClass: "speech",
    tasks: ["text_to_speech"],
    io: { inputs: ["text"], outputs: ["audio"] },
    status: "available",
    apiSurface: "synthesize",
    apiModelId: "eleven_v4_turbo",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities(
      "elevenlabs-v4-turbo",
      "text_to_speech",
    ),
  },
  {
    id: "elevenlabs-flash-v2-5",
    providerId: "elevenlabs",
    label: "Eleven Flash v2.5",
    modelClass: "speech",
    tasks: ["text_to_speech"],
    io: { inputs: ["text"], outputs: ["audio"] },
    status: "available",
    apiSurface: "synthesize",
    apiModelId: "eleven_flash_v2_5",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities(
      "elevenlabs-flash-v2-5",
      "text_to_speech",
    ),
  },
  {
    id: "cartesia-ink-whisper",
    providerId: "cartesia",
    label: "Cartesia Ink Whisper",
    modelClass: "speech",
    tasks: ["speech_to_text"],
    io: { inputs: ["audio"], outputs: ["text"] },
    status: "available",
    apiSurface: "transcribe",
    apiModelId: "ink-whisper",
    sttDelivery: "batch",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities(
      "cartesia-ink-whisper",
      "speech_to_text",
    ),
  },
  {
    // Saved class and institution bindings reference this catalog ID.
    id: "cartesia-sonic-3-5",
    providerId: "cartesia",
    label: "Cartesia Sonic 3.6",
    modelClass: "speech",
    tasks: ["text_to_speech"],
    io: { inputs: ["text"], outputs: ["audio"] },
    status: "available",
    apiSurface: "synthesize",
    apiModelId: "sonic-3.6",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities(
      "cartesia-sonic-3-5",
      "text_to_speech",
    ),
  },
  {
    id: "sarvam-saaras-v3-stt",
    providerId: "sarvam",
    label: "Sarvam Saaras v3",
    modelClass: "speech",
    tasks: ["speech_to_text"],
    io: { inputs: ["audio"], outputs: ["text"] },
    status: "available",
    apiSurface: "transcribe",
    apiModelId: "saaras:v3",
    sttDelivery: "batch",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities(
      "sarvam-saaras-v3-stt",
      "speech_to_text",
    ),
  },
  {
    id: "sarvam-bulbul-v3-tts",
    providerId: "sarvam",
    label: "Sarvam Bulbul v3",
    modelClass: "speech",
    tasks: ["text_to_speech"],
    io: { inputs: ["text"], outputs: ["audio"] },
    status: "available",
    apiSurface: "synthesize",
    apiModelId: "bulbul:v3",
    supportedLanguageCodes: buildCatalogLocaleCodesFromCapabilities(
      "sarvam-bulbul-v3-tts",
      "text_to_speech",
    ),
  },
  {
    id: "whisper-1",
    providerId: "openai",
    label: "Whisper",
    modelClass: "speech",
    tasks: ["speech_to_text"],
    io: { inputs: ["audio"], outputs: ["text"] },
    status: "coming_soon",
    apiSurface: "transcribe",
  },
];

export const CATALOG_FUNCTIONS: AppFunctionCatalogEntry[] = [
  { key: "decisions", label: "Decisions", description: "Fast classification and selection.",
    requiredTasks: ["decisions"], status: "available", subFunctions: [
      { key: "chatbot_image_matching", label: "Chatbot image matching", description: "Select teacher-uploaded images for chatbot replies." }
    ] },
  {
    key: TEXT_CAPABILITY_KEY,
    label: "Foundation model",
    description:
      "A language model that reads and generates text — used for conversation, reasoning, and writing tasks.",
    requiredTasks: ["text_generation"],
    status: "available",
    subFunctions: [
      {
        key: "chat_tutoring",
        label: "Chat Tutoring",
        description: "Interactive tutoring conversations with students.",
        consumers: ["Assignment chat", "Tutor mode"],
      },
      {
        key: "evaluation",
        label: "Evaluation",
        description: "Score and feedback on student responses against rubrics.",
        consumers: ["Response evaluation", "Rubric scoring"],
      },
      {
        key: "dynamic_questions",
        label: "Dynamic Questions Generation",
        description: "Generate follow-up or adaptive questions from context.",
        consumers: ["Dynamic question flows"],
      },
      {
        key: "activity_authoring",
        label: "Magic Create with AI",
        description: "Generate and refine activities and activity templates.",
        consumers: ["Assignment editor", "Activity template editor"],
      },
      {
        key: "rubric_generation",
        label: "Rubric generation",
        description:
          "Generate rubrics and expected-answer keys in the assignment editor.",
        consumers: ["Assignment editor", "Rubric and expected answer AI"],
      },
      {
        key: "mcq_generation",
        label: "MCQ generation",
        description:
          "Author multiple choice questions the tutor poses during multimodal chat.",
        consumers: ["Multimodal assessment"],
      },
      {
        key: "suggested_response_generation",
        label: "Suggested response generation",
        description:
          "Generate sample learner responses for speaking practice hint cards.",
        consumers: ["Multimodal assessment"],
      },
      {
        key: "transliteration",
        label: "Transliteration / Translation",
        description:
          "Transliterate and translate bot messages into the student's support language for inline display.",
        consumers: ["Multimodal assessment (transliteration panel)"],
      },
    ],
  },
  {
    key: "speech_to_text",
    label: "Speech-to-text model",
    description: "A model that converts spoken audio into written text.",
    requiredTasks: ["speech_to_text"],
    consumers: ["Voice assessment", "Multimodal assessment"],
    status: "available",
  },
  {
    key: "text_to_speech",
    label: "Text-to-speech model",
    description: "A model that converts written text into spoken audio.",
    requiredTasks: ["text_to_speech"],
    consumers: ["Voice assessment", "Multimodal assessment"],
    status: "available",
  },
  {
    key: "realtime_dialogue",
    label: "Conversation mode",
    description: "Choose how the tutor handles multimodal conversations.",
    requiredTasks: ["realtime_dialogue"],
    consumers: ["Multimodal tutor"],
    status: "available",
  },
];

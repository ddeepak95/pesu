import { conversationMode, GEMINI_LIVE_MODEL } from "@/lib/multimodal/conversationMode";
import "server-only";

import { parseAppFunctionKey } from "@/lib/ai/catalog/appFunctions";
import {
  loadConversationCatalog,
  getProviderApiKey,
  resolveCatalogFunctionBinding,
} from "@/lib/ai/catalog/buildEffectiveRuntime";
import { getModelEntry, modelSupportsTasks } from "@/lib/ai/catalog/helpers";

export interface MultimodalInteractionSupport {
  realtimeAvailable: boolean;
  /**
   * The class's bound text.chat_tutoring model can accept the learner's audio
   * inline (the `audio_input` ModelTask) — gates the "direct audio input"
   * teacher toggle.
   */
  audioInputSupported: boolean;
  /**
   * The class has a genuinely-usable speech_to_text binding (a real bound model
   * whose status is "available" with a configured provider key). This is the
   * honest signal `resolveMultimodalSpeechModelsForClass` hides behind its
   * default-STT fallback.
   */
  sttSupported: boolean;
  /**
   * Whether learners can use audio input at all: STT can transcribe it, OR the
   * chat model can take it directly. When false, the audio input method must be
   * disabled in teacher config and hidden at runtime.
   */
  audioInputAvailable: boolean;
}

/**
 * Resolve all audio-input-related capabilities for a class in a single runtime
 * build. Direct-audio and STT are two independent ways to accept learner audio;
 * `audioInputAvailable` is their OR. See
 * dev-docs/multimodal-interaction-config-plan.md §3g and this feature's plan.
 */
export async function resolveInteractionSupportForClass(
  classDbId: string | null,
): Promise<MultimodalInteractionSupport> {
  const runtime = await loadConversationCatalog(classDbId);
  const live = conversationMode(runtime.functions.realtime_dialogue) === GEMINI_LIVE_MODEL && Boolean(getProviderApiKey(runtime, "google"));
  // Direct audio input: chat model declares the `audio_input` task.
  const { parentKey, subKey } = parseAppFunctionKey("text.chat_tutoring");
  const chatBinding = resolveCatalogFunctionBinding(runtime, parentKey, subKey);
  let audioInputSupported = false;
  if (chatBinding?.modelId) {
    const chatModel = getModelEntry(chatBinding.modelId);
    if (
      chatModel &&
      chatModel.status === "available" &&
      getProviderApiKey(runtime, chatBinding.providerId)
    ) {
      audioInputSupported = modelSupportsTasks(chatModel, ["audio_input"]);
    }
  }

  // STT: a genuinely-usable speech_to_text binding (mirrors the pre-fallback
  // condition in resolveMultimodalSpeechModelsForClass).
  const sttBinding = resolveCatalogFunctionBinding(runtime, "speech_to_text");
  let sttSupported = false;
  if (sttBinding?.modelId) {
    const sttModel = getModelEntry(sttBinding.modelId);
    sttSupported = Boolean(
      sttModel &&
        sttModel.status === "available" &&
        getProviderApiKey(runtime, sttBinding.providerId),
    );
  }

  return {
    realtimeAvailable: runtime.functions.realtime_dialogue?.modelId === GEMINI_LIVE_MODEL && Boolean(runtime.providerApiKeys.google),
    audioInputSupported: audioInputSupported || live,
    sttSupported,
    audioInputAvailable: live || sttSupported || audioInputSupported,
  };
}

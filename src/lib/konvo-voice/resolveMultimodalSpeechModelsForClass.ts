import { conversationMode, GEMINI_LIVE_MODEL } from "@/lib/multimodal/conversationMode";
import "server-only";

import { DEFAULT_KONVO_SESSION_CONFIG } from "@/components/Shared/KonvoVoice/defaultSessionConfig";
import { intersectSpeechLocales } from "./konvoLocaleCapabilitiesHelpers";
import { loadConversationCatalog, getProviderApiKey, resolveCatalogFunctionBinding } from "@/lib/ai/catalog/buildEffectiveRuntime";
import { getModelEntry } from "@/lib/ai/catalog/helpers";
import { getClassDbIdForAssignment } from "@/lib/assignments/assignmentClassCache";
import { createServerSupabaseClient } from "@/lib/supabase-server";

export interface ResolvedMultimodalSpeechModels {
  supportedLocales: string[];
  ttsConfigured: boolean;
  sttModelId: string;
  ttsModelId: string;
}

export async function resolveMultimodalSpeechModelsForAssignment(
  assignmentId: string,
): Promise<ResolvedMultimodalSpeechModels | null> {
  const classDbId = await getClassDbIdForAssignment(await createServerSupabaseClient(), assignmentId);
  if (classDbId === undefined) return null;

  return resolveMultimodalSpeechModelsForClass(classDbId);
}

export async function resolveMultimodalSpeechModelsForClass(
  classDbId: string | null,
): Promise<ResolvedMultimodalSpeechModels> {
  const runtime = await loadConversationCatalog(classDbId);
  const sttBinding = resolveCatalogFunctionBinding(runtime, "speech_to_text");
  const ttsBinding = resolveCatalogFunctionBinding(runtime, "text_to_speech");

  const sttModel = sttBinding?.modelId ? getModelEntry(sttBinding.modelId) : null;
  const ttsModel = ttsBinding?.modelId ? getModelEntry(ttsBinding.modelId) : null;
  const sttProviderKey = sttBinding?.providerId
    ? getProviderApiKey(runtime, sttBinding.providerId)
    : null;
  const ttsProviderKey = ttsBinding?.providerId
    ? getProviderApiKey(runtime, ttsBinding.providerId)
    : null;

  const sttModelId =
    sttBinding?.modelId &&
    sttModel &&
    sttModel.status === "available" &&
    Boolean(sttProviderKey)
      ? sttBinding.modelId
      : DEFAULT_KONVO_SESSION_CONFIG.sttModelId;

  const ttsConfigured = Boolean(ttsBinding?.modelId && ttsModel?.status === "available" && ttsProviderKey);
  const ttsModelId = ttsConfigured ? ttsBinding!.modelId : DEFAULT_KONVO_SESSION_CONFIG.ttsModelId;

  const nativeAudio = conversationMode(runtime.functions.realtime_dialogue) === GEMINI_LIVE_MODEL;
  return {
    ttsConfigured,
    supportedLocales: nativeAudio ? getModelEntry(GEMINI_LIVE_MODEL)?.supportedLanguageCodes ?? [] : intersectSpeechLocales(sttModelId, ttsModelId),
    sttModelId,
    ttsModelId,
  };
}

export function getDefaultMultimodalSpeechModels(): ResolvedMultimodalSpeechModels {
  return {
    ttsConfigured: false,
    supportedLocales: intersectSpeechLocales(DEFAULT_KONVO_SESSION_CONFIG.sttModelId, DEFAULT_KONVO_SESSION_CONFIG.ttsModelId),
    sttModelId: DEFAULT_KONVO_SESSION_CONFIG.sttModelId,
    ttsModelId: DEFAULT_KONVO_SESSION_CONFIG.ttsModelId,
  };
}

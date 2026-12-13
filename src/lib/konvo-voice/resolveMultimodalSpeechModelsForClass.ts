import { conversationMode, GEMINI_LIVE_MODEL, usesTextTutor } from "@/lib/multimodal/conversationMode";
import type { MultimodalInteractionConfig } from "@/lib/multimodal/turnConfig";
import { getAppLocaleTags } from "@/lib/locales";
import { isTtsModelLocaleSupported } from "./speechModelLocales";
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
  const db = await createServerSupabaseClient();
  const [classDbId, activity] = await Promise.all([
    getClassDbIdForAssignment(db, assignmentId),
    db.from("effective_assignments").select("bot_prompt_config").eq("assignment_id", assignmentId).maybeSingle(),
  ]);
  if (activity.error) throw activity.error;
  if (classDbId === undefined) return null;

  return resolveMultimodalSpeechModelsForClass(classDbId, activity.data?.bot_prompt_config?.multimodal_interaction);
}

export async function resolveMultimodalSpeechModelsForClass(
  classDbId: string | null,
  interaction?: MultimodalInteractionConfig,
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

  let supportedLocales: string[];
  if (usesTextTutor(interaction)) {
    supportedLocales = getAppLocaleTags();
    if (interaction?.output?.speechMode === "on_demand" && ttsConfigured) {
      supportedLocales = supportedLocales.filter(locale => isTtsModelLocaleSupported(ttsModelId, locale));
    }
  } else if (interaction?.realtimeConversation || conversationMode(runtime.functions.realtime_dialogue) === GEMINI_LIVE_MODEL) {
    supportedLocales = getModelEntry(GEMINI_LIVE_MODEL)?.supportedLanguageCodes ?? [];
  } else {
    supportedLocales = intersectSpeechLocales(sttModelId, ttsModelId);
  }
  return {
    ttsConfigured,
    supportedLocales,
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

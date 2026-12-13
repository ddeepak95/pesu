import type { FunctionBindingState } from "@/lib/ai/catalog/types";
import type { MultimodalInteractionConfig } from "./turnConfig";

export const GEMINI_LIVE_MODEL = "gemini-4-live";
export type ConversationMode = "standard" | typeof GEMINI_LIVE_MODEL;

export function usesTextTutor(settings?: MultimodalInteractionConfig | null): boolean {
  const modes = settings?.input?.modes;
  const speech = settings?.output?.speechMode;
  return !settings?.realtimeConversation && !!modes?.includes("text") &&
    !modes.includes("audio") && (speech === "none" || speech === "on_demand");
}

/** An absent binding inherits at the catalog layer. No effective binding means Standard. */
export function conversationMode(
  binding: FunctionBindingState | undefined,
): ConversationMode {
  return !binding?.standardByDefault && binding?.modelId === GEMINI_LIVE_MODEL
    ? GEMINI_LIVE_MODEL
    : "standard";
}

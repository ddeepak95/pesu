import type { FunctionBindingState } from "@/lib/ai/catalog/types";

export const GEMINI_LIVE_MODEL = "gemini-4-live";
export type ConversationMode = "standard" | typeof GEMINI_LIVE_MODEL;

/** An absent binding inherits at the catalog layer. No effective binding means Standard. */
export function conversationMode(
  binding: FunctionBindingState | undefined,
): ConversationMode {
  return binding?.modelId === GEMINI_LIVE_MODEL
    ? GEMINI_LIVE_MODEL
    : "standard";
}

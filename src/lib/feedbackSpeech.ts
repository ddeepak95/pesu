import { normalizeLocaleTag } from "@/lib/locales";
import { getTtsVoiceForModelAndLocale } from "@/lib/konvo-voice/speechModelLocales";
import type { TtsConfig } from "@/lib/konvo-voice/speech/requestSpeechAudio";
import { flattenFeedbackDoc, type FeedbackDoc } from "@/types/feedbackDoc";

export function feedbackLocale(activityType: string, language: string, supportLanguage?: string) {
  return normalizeLocaleTag(
    activityType === "speaking_practice" && supportLanguage ? supportLanguage : language,
  );
}

export function feedbackVoice(
  assignmentId: string,
  models: { ttsConfigured: boolean; ttsModelId: string } | undefined,
  language: string,
): TtsConfig | undefined {
  if (!models?.ttsConfigured || !getTtsVoiceForModelAndLocale(models.ttsModelId, language)) {
    return undefined;
  }
  return { assignmentId, language, ttsModelId: models.ttsModelId };
}

export function feedbackNarrative(doc?: FeedbackDoc | null, legacy?: string | null) {
  return flattenFeedbackDoc(doc).trim() || legacy?.trim() || "";
}

// Keep normal feedback in one request. Prefer paragraph and sentence breaks
// for longer documents, with a bounded fallback for unpunctuated text.
export function splitFeedback(text: string, limit = 900): string[] {
  const parts: string[] = [];
  let remaining = text.trim();
  while (remaining.length > limit) {
    const prefix = remaining.slice(0, limit);
    let end = prefix.lastIndexOf("\n\n");
    if (end < 1) {
      const matches = prefix.matchAll(/[.!?。！？।](?:\s|$)|[。！？]/gu);
      for (const match of matches) end = match.index + 1;
    }
    if (end < 1) end = prefix.lastIndexOf(" ");
    if (end < 1) end = /[\uD800-\uDBFF]$/.test(prefix) ? limit - 1 : limit;
    parts.push(remaining.slice(0, end).trim());
    remaining = remaining.slice(end).trimStart();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

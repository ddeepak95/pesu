import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

export const feedbackBucket = "feedback-audio";
export function narrativeHash(text: string) {
  return createHash("sha256").update(text.trim()).digest("hex");
}

async function saveAudio(db: SupabaseClient, attemptId: string, text: string, bytes: Uint8Array) {
  const path = attemptId + "/" + randomUUID() + ".wav";
  const bucket = db.storage.from(feedbackBucket);
  const { error } = await bucket.upload(path, bytes, { contentType: "audio/wav" });
  if (error) throw error;
  const saved = await db.from("submission_attempts")
    .update({ feedback_audio: {
      path, duration: (bytes.byteLength - 44) / 48000, hash: narrativeHash(text),
    } })
    .eq("id", attemptId).eq("feedback", text).eq("stale", false)
    .select("id").maybeSingle();
  if (!saved.data || saved.error) {
    await bucket.remove([path]);
    if (saved.error) throw saved.error;
  }
}

// The first line is the committed attempt. The remaining bytes are an optional
// validated WAV. Persist even if the original client navigates away.
export function liveFeedbackResponse(
  db: SupabaseClient, attemptId: string, text: string, result: object,
  audio: Promise<Uint8Array | null>,
) {
  after(async () => {
    const bytes = await audio;
    if (!bytes) return;
    try {
      await saveAudio(db, attemptId, text, bytes);
    } catch {
      console.warn("Unable to persist native feedback audio", attemptId);
    }
  });
  let cancelled = false;
  const body = new ReadableStream({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify(result) + "\n"));
      const bytes = await audio;
      if (bytes && !cancelled) controller.enqueue(bytes);
      if (!cancelled) controller.close();
    },
    cancel() { cancelled = true; },
  });
  return new Response(body, { headers: {
    "Content-Type": "application/x-feedback-audio",
    "Cache-Control": "private, no-store, no-transform",
  } });
}

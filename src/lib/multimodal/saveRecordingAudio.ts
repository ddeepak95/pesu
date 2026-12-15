import { setTimeout as delay } from "node:timers/promises";
import { getStorageBucket } from "@/lib/firebase-admin";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function canSaveRecording(db: SupabaseClient, submissionId: string, assignmentId: string) {
  if (!/^[\w-]+$/.test(submissionId)) return false;
  const [{ data: { user } }, { data: sub }] = await Promise.all([
    db.auth.getUser(),
    db.from("submissions").select("student_id,is_preview,integrity_access_revoked_at")
      .eq("submission_id", submissionId).eq("assignment_id", assignmentId).maybeSingle(),
  ]);
  if (!sub || sub.integrity_access_revoked_at) return false;
  if (sub.student_id) return sub.student_id === user?.id;
  const { data: assignment } = await db.from("effective_assignments")
    .select("is_public,created_by").eq("assignment_id", assignmentId).maybeSingle();
  return !!assignment && (sub.is_preview ? !!user && user.id === assignment.created_by : assignment.is_public);
}

const transientCodes = new Set(["ECONNRESET", "EPIPE", "ETIMEDOUT", "EAI_AGAIN", "408", "429", "500", "502", "503", "504"]);

function isTransientStorageError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = "code" in error ? String(error.code) : "";
  return transientCodes.has(code) || /socket hang up/i.test(error.message) ||
    (error.cause instanceof Error && transientCodes.has(String((error.cause as NodeJS.ErrnoException).code)));
}

export async function saveRecordingAudio(path: string, bytes: Buffer, contentType: string) {
  const file = getStorageBucket().file(path);
  for (let attempt = 1; ; attempt++) {
    try {
      await file.save(bytes, {
        contentType,
        resumable: false,
        metadata: { cacheControl: "private, no-store" },
      });
      return "/api/multimodal/audio/recording?" + new URLSearchParams({ path });
    } catch (error) {
      if (attempt >= 3 || !isTransientStorageError(error)) throw error;
      await delay(300 * 2 ** (attempt - 1) + Math.random() * 200);
    }
  }
}

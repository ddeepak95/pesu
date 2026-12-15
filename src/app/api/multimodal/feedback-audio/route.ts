import type { NextRequest } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase-server";
import { feedbackBucket, narrativeHash } from "@/lib/submissions/feedbackAudio";
import { feedbackNarrative } from "@/lib/feedbackSpeech";
import { validateFeedbackDoc } from "@/types/feedbackDoc";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const attemptId = searchParams.get("attemptId");
  const submissionId = searchParams.get("submissionId");
  const unavailable = () => new Response(null, { status: 404 });
  if (!attemptId || !submissionId) return unavailable();
  const db = await createServerSupabaseClient();
  const [{ data: { user } }, { data: sub }] = await Promise.all([
    db.auth.getUser(),
    db.from("submissions").select("assignment_id,student_id,is_preview,integrity_access_revoked_at")
      .eq("submission_id", submissionId).maybeSingle(),
  ]);
  if (!sub || sub.integrity_access_revoked_at || (sub.student_id && sub.student_id !== user?.id)) {
    return unavailable();
  }
  const { data: assignment } = await db.from("effective_assignments")
    .select("is_public,created_by,conversation_feedback_enabled,assessment_mode")
    .eq("assignment_id", sub.assignment_id).maybeSingle();
  if (!assignment?.conversation_feedback_enabled || assignment.assessment_mode !== "multimodal" ||
      (!sub.student_id && !assignment.is_public && !(sub.is_preview && user && user.id === assignment.created_by))) {
    return unavailable();
  }
  const service = createServiceRoleClient();
  const { data } = await service.from("submission_attempts")
    .select("feedback_audio,feedback_doc,feedback,submission_questions!submission_attempts_submission_question_id_fkey!inner(submission_id)")
    .eq("id", attemptId).eq("submission_questions.submission_id", submissionId)
    .eq("stale", false).not("graded_at", "is", null).maybeSingle();
  const meta = data?.feedback_audio;
  if (!meta?.path?.startsWith(attemptId + "/") ||
      meta.hash !== narrativeHash(feedbackNarrative(validateFeedbackDoc(data?.feedback_doc), data?.feedback))) {
    return unavailable();
  }
  const { data: access } = await service.storage.from(feedbackBucket).createSignedUrl(meta.path, 300);
  if (!access) return unavailable();
  return new Response(null, { status: 307, headers: {
    Location: access.signedUrl, "Cache-Control": "private, no-store",
  } });
}

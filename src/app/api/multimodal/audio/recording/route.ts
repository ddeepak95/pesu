import type { NextRequest } from "next/server";
import { getStorageBucket } from "@/lib/firebase-admin";
import { createServerSupabaseClient } from "@/lib/supabase-server";

// The database stores this stable app URL. Sign only a recording belonging
// to the authenticated learner or a teacher of the corresponding submission.
export async function GET(request: NextRequest) {
  const path = request.nextUrl.searchParams.get("path") ?? "";
  const match = /^voice-recordings\/([\w-]+)\/private\/\d+\/\d+\/(?:(?:user|bot)-\d+|session_composite_chunk_\d+)\.wav$/.exec(path);
  if (!match) return new Response(null, { status: 404 });
  const submissionId = match[1];
  const db = await createServerSupabaseClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return new Response(null, { status: 401 });
  const [{ data: teacher }, { data: sub }] = await Promise.all([
    db.rpc("is_submission_teacher", { p_submission_id: submissionId }),
    db.from("submissions").select("student_id,integrity_access_revoked_at")
      .eq("submission_id", submissionId).maybeSingle(),
  ]);
  if (!teacher && (sub?.student_id !== user.id || sub.integrity_access_revoked_at)) {
    return new Response(null, { status: 403 });
  }
  const [url] = await getStorageBucket().file(path).getSignedUrl({
    version: "v4", action: "read", expires: Date.now() + 300_000,
  });
  return new Response(null, { status: 307, headers: { Location: url, "Cache-Control": "private, no-store" } });
}

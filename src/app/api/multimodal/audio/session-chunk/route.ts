import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase-server";
import { getStorageBucket } from "@/lib/firebase-admin";

function asInt(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string") return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function asText(value: FormDataEntryValue | null): string | null {
  return typeof value === "string" ? value : null;
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const submissionId = asText(formData.get("submissionId"));
    const assignmentId = asText(formData.get("assignmentId"));
    const questionOrder = asInt(formData.get("questionOrder"));
    const questionId = asText(formData.get("questionId"));
    const attemptNumber = asInt(formData.get("attemptNumber"));
    const attemptId = asText(formData.get("attemptId"));
    const chunkIndex = asInt(formData.get("chunkIndex"));
    const recordingStartedAt = asText(formData.get("recordingStartedAt"));
    const audio = formData.get("audio");

    if (
      !submissionId ||
      !assignmentId ||
      questionOrder == null ||
      !questionId ||
      attemptNumber == null ||
      chunkIndex == null ||
      !(audio instanceof File)
    ) {
      return NextResponse.json(
        { error: "Missing required fields for session chunk logging" },
        { status: 400 },
      );
    }

    if (submissionId.startsWith("tp-")) return NextResponse.json({ ok: true });
    const bucket = getStorageBucket();
    const bytes = Buffer.from(await audio.arrayBuffer());
    const safeSubmissionId = submissionId.replaceAll("/", "_").replaceAll("\\", "_");
    const storagePath = `voice-recordings/${safeSubmissionId}/${questionOrder}/${attemptNumber}/session_composite_chunk_${String(chunkIndex).padStart(3, "0")}.wav`;
    const file = bucket.file(storagePath);
    await file.save(bytes, {
      contentType: audio.type || "audio/wav",
      resumable: false,
      predefinedAcl: "publicRead",
      metadata: { cacheControl: "private, max-age=0" },
    });
    const audioFileUrl = file.publicUrl();

    const supabase = await createServerSupabaseClient();
    const { error } = await supabase.rpc("record_session_audio_chunk", {
      p_submission_id: submissionId,
      p_question_order: questionOrder,
      p_question_id: questionId,
      p_attempt_number: attemptNumber,
      p_attempt_id: attemptId,
      p_recording_started_at: recordingStartedAt,
      p_url: audioFileUrl,
    });
    if (error) throw error;

    return NextResponse.json({ ok: true, audioFileUrl });
  } catch (error) {
    console.error("[multimodal/audio/session-chunk]", error);
    return NextResponse.json(
      {
        error: "Failed to persist session audio chunk",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

import { recordingStorageEnabled } from "@/lib/multimodal/recordingStorage";
import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase-server";
import { canSaveRecording, saveRecordingAudio } from "@/lib/multimodal/saveRecordingAudio";
import { ensureAttemptSession } from "@/lib/submissions/attemptSessions";

type DbRole = "student" | "assistant";
type StorageRole = "user" | "bot";

function asInt(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string") return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function asBool(value: FormDataEntryValue | null): boolean {
  return typeof value === "string" && value.toLowerCase() === "true";
}

function asText(value: FormDataEntryValue | null): string | null {
  return typeof value === "string" ? value : null;
}

export async function POST(request: NextRequest) {
  try {
    if (!recordingStorageEnabled()) return NextResponse.json({ stored: false });
    const formData = await request.formData();
    const submissionId = asText(formData.get("submissionId"));
    const assignmentId = asText(formData.get("assignmentId"));
    const questionOrder = asInt(formData.get("questionOrder"));
    const questionId = asText(formData.get("questionId"));
    const sessionId = asText(formData.get("sessionId"));
    const attemptId = asText(formData.get("attemptId"));
    const attemptNumber = asInt(formData.get("attemptNumber"));
    const utteranceOrdinal = asInt(formData.get("utteranceOrdinal"));
    const dbRole = asText(formData.get("dbRole")) as DbRole | null;
    const storageRole = asText(formData.get("storageRole")) as StorageRole | null;
    const interrupted = asBool(formData.get("interrupted"));
    const spokenAt = asText(formData.get("spokenAt"));
    const content = asText(formData.get("content")) ?? "";
    const generatedContent = asText(formData.get("generatedContent"));
    const chatMessageId = asText(formData.get("chatMessageId"));
    const audio = formData.get("audio");

    if (
      !submissionId ||
      !assignmentId ||
      questionOrder == null ||
      !questionId ||
      attemptNumber == null ||
      utteranceOrdinal == null ||
      (dbRole !== "student" && dbRole !== "assistant") ||
      (storageRole !== "user" && storageRole !== "bot") ||
      !(audio instanceof File)
    ) {
      return NextResponse.json(
        { error: "Missing required fields for utterance logging" },
        { status: 400 },
      );
    }

    if (submissionId.startsWith("tp-")) return NextResponse.json({ ok: true });
    const supabase = await createServerSupabaseClient();
    if (!(await canSaveRecording(supabase, submissionId, assignmentId))) {
      return NextResponse.json({ error: "Recording unavailable" }, { status: 403 });
    }
    const bytes = Buffer.from(await audio.arrayBuffer());
    const storagePath = `voice-recordings/${submissionId}/private/${questionOrder}/${attemptNumber}/${storageRole}-${utteranceOrdinal}.wav`;
    const audioFileUrl = await saveRecordingAudio(storagePath, bytes, "audio/wav");

    const utteranceId = `${submissionId}:${questionOrder}:${attemptNumber}:${storageRole}:${utteranceOrdinal}`;

    if (sessionId) {
      await ensureAttemptSession(supabase, {
        id: sessionId,
        submissionId,
        questionId,
        attemptNumber,
        attemptId,
      });
    }

    const { data: existing } = await supabase
      .from("voice_messages")
      .select("id")
      .eq("assignment_id", assignmentId)
      .eq("utterance_id", utteranceId)
      .maybeSingle();

    const payload = {
      submission_id: submissionId,
      assignment_id: assignmentId,
      question_order: questionOrder,
      question_id: questionId,
      role: dbRole,
      content,
      audio_file_url: audioFileUrl,
      attempt_number: attemptNumber,
      interrupted,
      spoken_at: spokenAt,
      generated_content: generatedContent,
      utterance_id: utteranceId,
      chat_message_id: chatMessageId,
      session_id: sessionId,
      attempt_id: attemptId,
    };

    if (existing?.id) {
      const { error } = await supabase
        .from("voice_messages")
        .update(payload)
        .eq("id", existing.id);
      if (error) throw error;
    } else {
      const { error } = await supabase.from("voice_messages").insert(payload);
      if (error) throw error;
    }

    return NextResponse.json({ ok: true, audioFileUrl, utteranceId });
  } catch (error) {
    console.error("[multimodal/audio/utterance]", error);
    return NextResponse.json(
      {
        error: "Failed to persist utterance audio",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

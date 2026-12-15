import { recordingStorageEnabled } from "@/lib/multimodal/recordingStorage";
import { conversationMode, GEMINI_LIVE_MODEL, usesTextTutor } from "@/lib/multimodal/conversationMode";
import { aiAccessDisabledResponse } from "@/lib/ai/metering/access";
import { catalogNotConfiguredResponse } from "@/lib/ai/credentials/resolveCatalogConfig";
import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase-server";
import { getClassDbIdForAssignment } from "@/lib/assignments/assignmentClassCache";
import {
  getOrCreateCurrentAttempt,
  type CurrentAttempt,
  upsertSubmissionQuestion,
} from "@/lib/submissions/attempts";
import { ensureAttemptSession } from "@/lib/submissions/attemptSessions";
import { assertSessionCanStart, QuotaExceededError, quotaExceededResponse } from "@/lib/ai/metering/quota";
import { AiNotConfiguredError } from "@/lib/ai/credentials/resolve";
import { isCatalogConfiguredForClass } from "@/lib/ai/catalog/resolveRuntime";
import { loadConversationCatalog, resolveCatalogFunctionBinding } from "@/lib/ai/catalog/buildEffectiveRuntime";
import { DOCUMENT_GUIDED_TEMPLATE_ID } from "@/lib/activityTypes/templates";
import { logAppEvent } from "@/lib/logging/appLog";
import { classifyAiError } from "@/lib/ai/errors";

interface AttemptStartRequestBody {
  sessionId: string;
  submissionId: string;
  questionOrder: number;
  questionId: string;
  maxScore: number;
}

/**
 * The single place a multimodal attempt (and its first attempt_sessions row)
 * is created. Client-blocking: the conversation does not start until this
 * resolves, since every downstream write (chat_messages, ai_invocations, ...)
 * FKs to the attempt_id this returns. See dev-docs/attempt-identity-plan.md
 * Phase C.
 *
 * Also the single per-session quota admission point (dev-docs/ai-usage-
 * metering-phase3-plan.md D6) â€” assertSessionCanStart resolves every AI
 * surface the session will use and refuses to start it (no attempt/session
 * row written) if any is block-enforced and exhausted.
 */
export async function POST(request: NextRequest) {
  // Populated as the handler progresses so the catch-all below can attach
  // whatever request context was resolved before the failure, for app_logs.
  const logContext: {
    classId: string | null;
    activityId: string | null;
    submissionId: string | null;
    questionOrder: number | null;
    questionId: string | null;
  } = {
    classId: null,
    activityId: null,
    submissionId: null,
    questionOrder: null,
    questionId: null,
  };
  try {
    const storeRecordings = recordingStorageEnabled();
    const body = (await request.json()) as AttemptStartRequestBody;
    const { sessionId, submissionId, questionOrder, questionId, maxScore } = body;
    logContext.submissionId = submissionId ?? null;
    logContext.questionOrder = questionOrder ?? null;
    logContext.questionId = questionId ?? null;

    if (
      !sessionId ||
      !submissionId ||
      questionOrder === undefined ||
      !questionId ||
      maxScore == null
    ) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 },
      );
    }

    const supabase = await createServerSupabaseClient();

    const { data: submissionRow, error: submissionError } = await supabase
      .from("submissions")
      .select("assignment_id,is_preview")
      .eq("submission_id", submissionId)
      .single();
    if (submissionError || !submissionRow?.assignment_id) {
      return NextResponse.json(
        { error: "Submission not found" },
        { status: 404 },
      );
    }
    const assignmentId = submissionRow.assignment_id as string;
    logContext.activityId = assignmentId;

    const classDbId = await getClassDbIdForAssignment(supabase, assignmentId);
    if (classDbId === undefined) {
      return NextResponse.json(
        { error: "Assignment not found" },
        { status: 404 },
      );
    }
    logContext.classId = classDbId;

    const runtime = await loadConversationCatalog(classDbId);
    const { data: activity, error: activityError } = await supabase.from("assignments")
      .select("activity_template_id,preview_source_id").eq("assignment_id", assignmentId).single();
    if (activityError) throw activityError;
    const { data: effective, error: configError } = await supabase.from("effective_assignments")
      .select("bot_prompt_config").eq("assignment_id", assignmentId).single();
    if (configError) throw configError;
    const interaction = effective.bot_prompt_config?.multimodal_interaction;
    const defaultMode = interaction?.realtimeConversation
      ? "gemini-4-live-hands-free"
      : usesTextTutor(interaction) ? "standard" : conversationMode(runtime.functions.realtime_dialogue);
    try {
      if (classDbId) await assertSessionCanStart({ classDbId });
    } catch (error) {
      if (error instanceof QuotaExceededError) {
        const quotaBlocked = quotaExceededResponse(error);
        if (quotaBlocked) {
          logAppEvent({
            level: "warn",
            source: "multimodal_attempt_start",
            event: "quota_exceeded",
            errorCode: "QUOTA_EXCEEDED",
            message: error.message,
            ...logContext,
          });
          return NextResponse.json(quotaBlocked.body, { status: quotaBlocked.status });
        }
      }
      throw error;
    }

    function checkEngine(mode: string) {
      if (mode === "gemini-4-live-hands-free" && runtime.functions.realtime_dialogue?.modelId !== GEMINI_LIVE_MODEL) {
        throw new AiNotConfiguredError("Configure a Live model in AI settings to start this realtime activity.");
      }
      if (mode === GEMINI_LIVE_MODEL || mode === "gemini-4-live-hands-free") {
        if (!runtime.providerApiKeys.google) throw new AiNotConfiguredError("Activate Google in AI settings to start this Live conversation.");
      } else if (!isCatalogConfiguredForClass(runtime, resolveCatalogFunctionBinding(runtime, "text", "chat_tutoring"))) {
        throw new AiNotConfiguredError();
      }
    }
    // A resumed attempt may use a different engine from today's default.
    // Check that engine before allocating any new attempt.
    const preview = submissionRow.is_preview === true;
    const attempts = supabase.from("submission_attempts");
    const currentQuery = preview
      ? attempts.select("conversation_mode,submission_questions!submission_attempts_submission_question_id_fkey!inner(submission_id,question_id),attempt_sessions!attempt_sessions_attempt_id_fkey!inner(id)")
          .eq("attempt_sessions.id", sessionId)
      : attempts.select("conversation_mode,submission_questions!submission_attempts_submission_question_id_fkey!inner(submission_id,question_id)")
          .eq("stale", false).is("completed_at", null).is("graded_at", null).is("score", null);
    const { data: current, error: currentError } = await currentQuery
      .eq("submission_questions.submission_id", submissionId)
      .eq("submission_questions.question_id", questionId)
      .limit(1).maybeSingle();
    if (currentError) throw currentError;
    checkEngine(current?.conversation_mode ?? defaultMode);
    const submissionQuestionId = await upsertSubmissionQuestion(supabase, {
      submissionId, questionOrder, questionId,
    });
    let attempt: CurrentAttempt;
    if (preview) {
      const { data, error } = await createServiceRoleClient().rpc("start_multimodal_preview_attempt", {
        p_submission_question_id: submissionQuestionId,
        p_session_id: sessionId,
        p_max_score: maxScore,
        p_mode: defaultMode,
      });
      if (error) throw error;
      attempt = data;
    } else {
      attempt = await getOrCreateCurrentAttempt(supabase, { submissionQuestionId, maxScore });
    }
    let mode = attempt.conversation_mode;
    if (!mode) {
      const { data, error } = await createServiceRoleClient().from("submission_attempts")
        .update({ conversation_mode: defaultMode }).eq("id", attempt.id)
        .is("conversation_mode", null).select("conversation_mode").maybeSingle();
      if (error) throw error;
      mode = data?.conversation_mode ?? (await supabase.from("submission_attempts")
        .select("conversation_mode").eq("id", attempt.id).single().throwOnError()).data.conversation_mode;
    }
    checkEngine(mode ?? defaultMode);

    if (!preview) await ensureAttemptSession(supabase, {
      id: sessionId,
      submissionId,
      questionId,
      attemptNumber: attempt.attempt_number,
      attemptId: attempt.id,
    });

    return NextResponse.json({
      conversationMode: mode === "gemini-4-live-hands-free" ? GEMINI_LIVE_MODEL : mode,
      recordingStorageEnabled: storeRecordings,
      realtimeConversation: mode === "gemini-4-live-hands-free",
      documentGuided: (assignmentId.startsWith("tp-") ? activity.preview_source_id : activity.activity_template_id) === DOCUMENT_GUIDED_TEMPLATE_ID,
      attemptId: attempt.id,
      attemptNumber: attempt.attempt_number,
    });
  } catch (error) {
    const denied = aiAccessDisabledResponse(error) ?? catalogNotConfiguredResponse(error);
    if (denied) return NextResponse.json(denied.body, { status: denied.status });
    console.error("[multimodal/attempt-start]", error);
    const classified = classifyAiError(error);
    logAppEvent({
      level: "error",
      source: "multimodal_attempt_start",
      event: "attempt_start_failure",
      errorCode: classified.code,
      message: classified.message,
      ...logContext,
    });
    return NextResponse.json(
      {
        error: "Failed to start attempt",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

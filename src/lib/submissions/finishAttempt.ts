import {
  conversationReference,
  conversationTurns,
  formatConversation,
  shouldEvaluateConversation,
} from "@/lib/multimodal/completion";
import { NextRequest, NextResponse } from "next/server";
import {
  createServerSupabaseClient,
  createServiceRoleClient,
} from "@/lib/supabase-server";
import { assertSubmissionNotIntegrityLocked } from "@/lib/integrity/assertSubmissionNotIntegrityLocked";
import {
  catalogNotConfiguredResponse,
} from "@/lib/ai/credentials/resolveCatalogConfig";
import { quotaExceededResponse } from "@/lib/ai/metering/quota";
import {
  resolveMeteredModel,
  runWithAiContext,
  type AiCallContext,
} from "@/lib/ai/gateway";
import { feedbackLocale } from "@/lib/feedbackSpeech";
import { startLiveEvaluation } from "@/lib/ai/liveEvaluation";
import { liveFeedbackResponse } from "./feedbackAudio";
import { evaluateSubmission, type EvaluateSubmissionParams } from "@/lib/ai/evaluateSubmission";
import { buildRuntimeContext, interpolatePrompt } from "@/lib/promptInterpolation";
import type { Assignment, Question } from "@/types/assignment";
import { normalizeDefinition } from "@/lib/activityTypes/templates";
import { classifyAiError } from "@/lib/ai/errors";
import { logAppEvent } from "@/lib/logging/appLog";
import {
  buildFeedbackFocusPromptText,
  parseFeedbackFocusAreas,
} from "@/lib/feedbackFocus";
import {
  getActivityTypeForAssignment,
  getClassDbIdForAssignment,
} from "@/lib/assignments/assignmentClassCache";
import {
  getOrCreateCurrentAttempt,
  upsertSubmissionQuestion,
} from "@/lib/submissions/attempts";

interface EvaluateRequestBody {
  submissionId: string;
  questionOrder: number;
  questionId: string;
  sessionId?: string | null;
  answerText?: string;
  turns?: unknown;
  questionPrompt: string;
  rubric: Array<{ item: string; points: number }>;
  language: string;
  shared_context?: string;
  fileSubmissionsContent?: string;
  supportLanguage?: string;
  expectedAnswer?: string;
  custom_evaluation_prompt?: string;
}

export async function finishAttempt(request: NextRequest, mode: "conversation" | "submission") {

  // Captured inside the try for use by the terminal-failure log in the catch
  // (classDbId/activityType are resolved mid-request, past the destructure).
  let logClassId: string | null = null;
  let logActivityId: string | null = null;
  let logSubmissionId: string | null = null;
  let logQuestionOrder: number | null = null;

  try {
    const body: EvaluateRequestBody = await request.json();

    const {
      submissionId,
      questionOrder,
      questionId,
      sessionId,
      questionPrompt: providedPrompt,
      rubric: providedRubric,
      language,
      shared_context: sharedContext,
      custom_evaluation_prompt: requestedEvaluationPrompt,
    } = body;
    const conversation = mode === "conversation";
    const turns = conversation ? conversationTurns.safeParse(body.turns).data : undefined;
    if (conversation && (!turns || !sessionId)) {
      return NextResponse.json({ error: "Missing conversation or session." }, { status: 400 });
    }
    const answerText = turns ? formatConversation(turns) : body.answerText;

    if (
      !submissionId ||
      questionOrder === undefined ||
      !questionId ||
      !answerText ||
      !providedPrompt ||
      !providedRubric ||
      !language
    ) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 },
      );
    }

    const supabase = await createServerSupabaseClient();
    // Service-role client for the normalized tables: attempt_ai_evaluations is
    // teacher-only (RLS) and submitting students/public responders are not teachers.
    const serviceClient = createServiceRoleClient();

    const integrityBlock = await assertSubmissionNotIntegrityLocked(
      supabase,
      submissionId,
    );
    if (integrityBlock) {
      return integrityBlock;
    }

    // --- Fetch submission ---
    const { data: currentSubmission, error: fetchError } = await supabase
      .from("submissions")
      .select("student_id, is_preview, submission_mode, assignment_id, feedback_released_at, generated_questions")
      .eq("submission_id", submissionId)
      .single();

    if (fetchError || !currentSubmission) {
      console.error("Error fetching submission:", fetchError);
      return NextResponse.json(
        { error: "Failed to fetch submission" },
        { status: 500 },
      );
    }

    const assignmentId = currentSubmission.assignment_id as string | undefined;
    if (!assignmentId) {
      return NextResponse.json(
        { error: "Submission has no assignment" },
        { status: 400 },
      );
    }

    const classDbId = await getClassDbIdForAssignment(supabase, assignmentId);
    if (classDbId === undefined) {
      return NextResponse.json(
        { error: "Assignment not found" },
        { status: 404 },
      );
    }

    logClassId = classDbId;
    logActivityId = assignmentId;
    logSubmissionId = submissionId;
    logQuestionOrder = questionOrder;

    // Teacher "Feedback focus" areas steer the AI's feedback sections.
    const { data: assignmentConfig, error: configError } = await serviceClient
      .from("effective_assignments")
      .select("is_public, created_by, assessment_mode, conversation_feedback_enabled, feedback_requires_approval, activity_template_id, evaluation_prompt, feedback_focus, activity_definition_snapshot, title, student_instructions, max_attempts, shared_context, questions")
      .eq("assignment_id", assignmentId)
      .maybeSingle();
    if (configError) throw configError;
    if (!assignmentConfig) return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
    const feedbackRequiresApproval = assignmentConfig.feedback_requires_approval;
    const evaluate = shouldEvaluateConversation(assignmentConfig);
    if (conversation && assignmentConfig.assessment_mode !== "multimodal") {
      return NextResponse.json({ error: "Not a conversation activity." }, { status: 409 });
    }
    if (!evaluate && !sessionId) {
      return NextResponse.json({ error: "Finish the active conversation." }, { status: 409 });
    }
    const questions: Question[] = assignmentConfig.questions ?? [];
    const stored = questions.find((q) => q.id === questionId);
    const generated = (currentSubmission.generated_questions as Question[] | null)?.find((q) => q.id === questionId);
    const effectiveQuestion = generated ?? stored;
    const rubric = conversation ? effectiveQuestion?.rubric ?? providedRubric : providedRubric;
    const questionPrompt = conversation ? effectiveQuestion?.prompt ?? providedPrompt : providedPrompt;
    const maxScore = rubric.reduce((sum, item) => sum + item.points, 0);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const userId = user?.id ?? null;

    if (conversation && (currentSubmission.student_id
      ? currentSubmission.student_id !== userId
      : !assignmentConfig.is_public && !(currentSubmission.is_preview && userId && userId === assignmentConfig.created_by))) {
      return NextResponse.json({ error: "Conversation unavailable." }, { status: 403 });
    }

    return await runWithAiContext({ userId, classId: classDbId }, async () => {
    // A finish retry must resolve the original session, never open another attempt.
    let attempt;
    if (sessionId) {
      const { data: session, error } = await serviceClient.from("attempt_sessions")
        .select("attempt_id").eq("id", sessionId).eq("submission_id", submissionId)
        .eq("question_id", questionId).maybeSingle();
      if (error) throw error;
      const { data, error: lookupError } = session?.attempt_id
        ? await serviceClient.from("submission_attempts")
            .select("id, submission_question_id, attempt_number, max_score, stale, score, feedback, feedback_doc, rubric_scores, created_at, completed_at, conversation_mode, has_feedback_audio, submission_questions!submission_attempts_submission_question_id_fkey!inner(submission_id, question_id, question_order)")
            .eq("id", session.attempt_id)
            .eq("submission_questions.submission_id", submissionId)
            .eq("submission_questions.question_id", questionId)
            .eq("submission_questions.question_order", questionOrder)
            .eq("stale", false).maybeSingle()
        : { data: null, error: null };
      if (lookupError) throw lookupError;
      if (!data) return NextResponse.json({ error: "Conversation no longer active." }, { status: 409 });
      if (data.completed_at) {
        return NextResponse.json({ success: true, reopened: true, attempt: {
          ...data, released: currentSubmission.feedback_released_at != null,
        } });
      }
      attempt = data;
    } else {
      const submissionQuestionId = await upsertSubmissionQuestion(serviceClient, {
        submissionId, questionOrder, questionId,
      });
      attempt = await getOrCreateCurrentAttempt(serviceClient, { submissionQuestionId, maxScore });
    }
    const { id: attemptId, attempt_number: attemptNumber, submission_question_id: submissionQuestionId } = attempt;

    // --- Save transcript (and static_activity) keyed by attempt number ---
    const { error: transcriptError } = await supabase
      .from("submission_transcripts")
      .upsert(
        {
          submission_id: submissionId,
          question_order: questionOrder,
          question_id: questionId,
          attempt_number: attemptNumber,
          answer_text: answerText,
          session_id: sessionId ?? null,
          attempt_id: attemptId,
        },
        { onConflict: "submission_id,question_id,attempt_number" },
      );
    if (transcriptError) {
      throw transcriptError;
    }

    if (currentSubmission.submission_mode === "static_text") {
      const { error: staticError } = await supabase
        .from("static_activity")
        .upsert(
          {
            submission_id: submissionId,
            assignment_id: currentSubmission.assignment_id,
            question_order: questionOrder,
            question_id: questionId,
            attempt_number: attemptNumber,
            content: answerText,
            session_id: sessionId ?? null,
            attempt_id: attemptId,
          },
          { onConflict: "submission_id,question_id,attempt_number" },
        );
      if (staticError) {
        console.error("Error saving static activity:", staticError);
      }
    }

    if (!evaluate) {
      const { data, error } = await serviceClient.from("submission_attempts")
        .update({ session_id: sessionId, completed_at: new Date().toISOString() })
        .eq("id", attemptId).eq("stale", false).is("completed_at", null)
        .select("id, submission_question_id, attempt_number, max_score, stale, score, feedback, feedback_doc, rubric_scores, created_at, completed_at")
        .single();
      if (error) throw error;
      return NextResponse.json({ success: true, attempt: { ...data, released: false } });
    }

    const activityType = await getActivityTypeForAssignment(
      supabase,
      assignmentId,
    );

    const feedbackFocus =
      buildFeedbackFocusPromptText(
        parseFeedbackFocusAreas(assignmentConfig?.feedback_focus),
      ) || undefined;
    const evaluationSystemPersona = normalizeDefinition(
      assignmentConfig?.activity_definition_snapshot,
    )?.evaluationSystemPersona;

    // attempt id/number are known up front now (unlike before), so the
    // evaluation call's ai_invocations row gets them without any post-hoc
    // linking.
    const evalContext: AiCallContext = {
      classDbId,
      assignmentId,
      submissionId,
      questionOrder,
      questionId,
      sessionId,
      attemptId,
      attemptNumber,
      // Grading already-completed work must never be blocked (decision #2) —
      // rides through the quota check unconditionally; still debits and may
      // drive the wallet negative.
      quotaPolicy: "ride-through",
    };
    // Interpolate teacher instructions only after the conversation has finished.
    let customEvaluationPrompt = conversation || assignmentConfig.activity_template_id ? undefined : requestedEvaluationPrompt;
    if (assignmentConfig?.evaluation_prompt && !customEvaluationPrompt) {
      const context = buildRuntimeContext(
        { ...assignmentConfig, questions } as Assignment,
        { ...stored, id: questionId, order: questionOrder, prompt: questionPrompt,
          dynamic_prompt: false, rubric, total_points: maxScore, supporting_content: stored?.supporting_content ?? "",
          expected_answer: effectiveQuestion?.expected_answer ?? body.expectedAnswer },
        language, attemptNumber, questionOrder, turns ? conversationReference : answerText, body.fileSubmissionsContent, body.supportLanguage,
      );
      customEvaluationPrompt = interpolatePrompt(assignmentConfig.evaluation_prompt, context);
    }
    console.log(
      "[evaluate] Using custom evaluation prompt:",
      !!customEvaluationPrompt,
    );

    const params: Omit<EvaluateSubmissionParams, "handle"> = {
        questionPrompt,
        answerText,
        turns,
        rubric,
        language,
        sharedContext: assignmentConfig.shared_context ?? sharedContext,
        customEvaluationPrompt,
        feedbackFocus,
        activityType,
        evaluationSystemPersona,
        onRetryAttempt: (attempt, error) => {
          logAppEvent({
            level: "warn",
            source: "evaluate",
            event: "silent_retry",
            errorCode: classifyAiError(error).code,
            message: error instanceof Error ? error.message : undefined,
            classId: classDbId,
            activityId: assignmentId,
            submissionId,
            questionOrder,
            metadata: { attempt },
          });
        },
      };
    let native: Awaited<ReturnType<typeof startLiveEvaluation>> | undefined;
    if (conversation && (attempt.conversation_mode === "gemini-4-live" ||
        attempt.conversation_mode === "gemini-4-live-hands-free")) {
      try {
        native = await startLiveEvaluation(evalContext, params);
      } catch {
        console.warn("Live grading unavailable, using text evaluation", attemptId);
      }
    }
    let assessment;
    let modelMeta;
    let lastInvocationId;
    if (native) {
      assessment = native.result;
      modelMeta = native.meta;
      lastInvocationId = native.invocationId;
    } else {
      let evalHandle;
      try {
        evalHandle = await resolveMeteredModel({
          appFunctionKey: "text.evaluation",
          context: evalContext,
        });
      } catch (error) {
        const notConfigured = catalogNotConfiguredResponse(error);
        if (notConfigured) {
          return NextResponse.json(notConfigured.body, {
            status: notConfigured.status,
          });
        }
        const quotaBlocked = quotaExceededResponse(error);
        if (quotaBlocked) {
          return NextResponse.json(quotaBlocked.body, { status: quotaBlocked.status });
        }
        throw error;
      }
      assessment = await evaluateSubmission({ ...params, handle: evalHandle });
      modelMeta = evalHandle.meta;
      lastInvocationId = evalHandle.lastInvocationId;
    }
    const { validatedRubricScores, overallFeedback, feedbackDoc, totalScore } = assessment;

    if (conversation) {
      feedbackDoc.locale = feedbackLocale(activityType, language, body.supportLanguage);
    }

    // --- Persist the attempt (displayable grade) + AI audit row ---
    // The row already exists (created earlier by attempt-start or the
    // getOrCreateCurrentAttempt fallback above) — grading UPDATEs it rather
    // than inserting a new one. max_score is re-stamped from the rubric sum
    // (the authoritative denominator) rather than trusting whatever seed value
    // the row was created with, so every graded attempt (multimodal and
    // static/voice alike) carries the identical denominator the rollup relies on.
    const { data: attemptRow, error: attemptError } = await serviceClient
      .from("submission_attempts")
      .update({
        max_score: maxScore,
        score: totalScore,
        feedback: overallFeedback,
        feedback_doc: feedbackDoc,
        rubric_scores: validatedRubricScores,
        graded_at: new Date().toISOString(),
        session_id: sessionId ?? null,
      })
      .eq("id", attemptId).eq("stale", false).is("completed_at", null)
      .select("id, created_at, completed_at")
      .single();

    if (attemptError || !attemptRow) {
      console.error("Error saving attempt:", attemptError);
      return NextResponse.json(
        { error: "Failed to save evaluation" },
        { status: 500 },
      );
    }

    const { error: aiError } = await serviceClient
      .from("attempt_ai_evaluations")
      .insert({
        attempt_id: attemptId,
        ai_score: totalScore,
        ai_feedback: overallFeedback,
        ai_feedback_doc: feedbackDoc,
        ai_rubric_scores: validatedRubricScores,
        model_meta: modelMeta,
        ai_invocation_id: lastInvocationId ?? null,
      });
    if (aiError) {
      console.error("Error saving AI evaluation audit row:", aiError);
    }

    // --- Selection (default-last) + release branch ---
    const isReleased = !feedbackRequiresApproval;
    const questionUpdate: Record<string, unknown> = {
      selected_attempt_id: attemptId,
    };
    // Approval off → released immediately: count this attempt toward the total.
    if (isReleased) questionUpdate.released_score = totalScore;

    const { error: selError } = await serviceClient
      .from("submission_questions")
      .update(questionUpdate)
      .eq("id", submissionQuestionId);
    if (selError) {
      console.error("Error updating selection/released_score:", selError);
    }

    if (isReleased && currentSubmission.feedback_released_at == null) {
      const now = new Date().toISOString();
      await serviceClient
        .from("submissions")
        .update({ feedback_released_at: now, updated_at: now })
        .eq("submission_id", submissionId)
        .is("feedback_released_at", null);
    }

    console.log("Returning success response with attempt:", {
      attemptNumber,
      score: totalScore,
      maxScore,
      released: isReleased,
    });

    const response = {
      success: true,
      attempt: {
        id: attemptId,
        submission_question_id: submissionQuestionId,
        attempt_number: attemptNumber,
        max_score: maxScore,
        stale: false,
        score: totalScore,
        feedback: overallFeedback,
        feedback_doc: feedbackDoc,
        rubric_scores: validatedRubricScores,
        created_at: attemptRow.created_at,
        completed_at: attemptRow.completed_at,
        released: isReleased,
      },
    };
    return native
      ? liveFeedbackResponse(serviceClient, attemptId, overallFeedback, response, native.audio)
      : NextResponse.json(response);
    });
  } catch (error) {
    console.error("=== Evaluation error ===");
    console.error("Error:", error);
    console.error("Stack:", error instanceof Error ? error.stack : "N/A");

    // Classify + pass through honest HTTP statuses (429/503) so the client can
    // decide retry treatment from `code`/`retryable` rather than a blanket 500.
    const classified = classifyAiError(error);

    logAppEvent({
      level: "error",
      source: "evaluate",
      event: "ai_failure",
      errorCode: classified.code,
      message: classified.message,
      classId: logClassId,
      activityId: logActivityId,
      submissionId: logSubmissionId,
      questionOrder: logQuestionOrder,
    });
    const status =
      classified.code === "RATE_LIMITED"
        ? 429
        : classified.code === "PROVIDER_UNAVAILABLE"
          ? 503
          : classified.code === "AI_NOT_CONFIGURED"
            ? 503
            : classified.code === "BAD_REQUEST"
              ? 400
              : 500;

    return NextResponse.json(
      {
        error: "Failed to evaluate answer",
        details: error instanceof Error ? error.message : "Unknown error",
        code: classified.code,
        retryable: classified.retryable,
        ...(classified.retryAfterMs
          ? { retryAfterMs: classified.retryAfterMs }
          : {}),
      },
      { status },
    );
  }
}

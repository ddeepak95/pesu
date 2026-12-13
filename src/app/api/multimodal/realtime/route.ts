import { catalogNotConfiguredResponse } from "@/lib/ai/credentials/resolveCatalogConfig";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase-server";
import { getClassDbIdForAssignment } from "@/lib/assignments/assignmentClassCache";
import { aiAccessDisabledResponse } from "@/lib/ai/metering/access";
import { quotaExceededResponse } from "@/lib/ai/metering/quota";
import {
  resolveMeteredLive,
  resolveMeteredModel,
  resolveMultimodalTurnCall,
  runWithAiContext,
} from "@/lib/ai/gateway";
import { interpolatePromptsForRuntime } from "@/lib/promptInterpolation";
import { getLocaleLabel } from "@/lib/locales";
import { resolveAutoActions } from "@/lib/multimodal/actions/registry";
import { resolveActionModel } from "@/lib/multimodal/actions/resolveActionModel";
import { dispatchAction } from "@/lib/multimodal/actions/dispatcher";
import { insertChatMessage } from "@/lib/queries/chatMessages";
import {
  authorizedDocumentActivity,
  retrieveDocumentContext,
} from "@/lib/classDocuments/student";
import { DOCUMENT_GUIDED_TEMPLATE_ID } from "@/lib/activityTypes/templates";
import { getClassLearnerPrompt } from "@/lib/ai/classLearnerContext";
import type { Assignment, Question } from "@/types/assignment";

const requestSchema = z.object({
  attemptId: z.uuid(),
  sessionId: z.uuid(),
  submissionId: z.string().min(1).max(100),
  language: z.string().min(1).max(32),
  supportLanguage: z.string().max(32).optional(),
  fileSubmissionsContent: z.string().max(500000).optional(),
});

export async function POST(request: NextRequest) {
  const args = requestSchema.safeParse(await request.json().catch(() => null));
  if (!args.success)
    return NextResponse.json(
      { error: "Invalid realtime session." },
      { status: 400 },
    );
  const { attemptId, sessionId, submissionId, language } = args.data;
  const db = await createServerSupabaseClient();
  const [
    {
      data: { user },
    },
    { data: sub },
    { data: session },
    { data: attempt },
  ] = await Promise.all([
    db.auth.getUser(),
    db
      .from("submissions")
      .select(
        "assignment_id,student_id,is_preview,generated_questions,integrity_access_revoked_at",
      )
      .eq("submission_id", submissionId)
      .maybeSingle(),
    db
      .from("attempt_sessions")
      .select("question_id,attempt_number")
      .eq("id", sessionId)
      .eq("attempt_id", attemptId)
      .eq("submission_id", submissionId)
      .maybeSingle(),
    db
      .from("submission_attempts")
      .select(
        "id,attempt_number,submission_questions!submission_attempts_submission_question_id_fkey!inner(question_id,submission_id)",
      )
      .eq("id", attemptId)
      .eq("submission_questions.submission_id", submissionId)
      .eq("conversation_mode", "gemini-4-live-hands-free")
      .eq("stale", false)
      .is("graded_at", null)
      .is("score", null)
      .maybeSingle(),
  ]);
  if (
    !attempt ||
    !session ||
    !sub ||
    session.attempt_number !== attempt.attempt_number ||
    sub.integrity_access_revoked_at ||
    (sub.student_id && sub.student_id !== user?.id)
  ) {
    return NextResponse.json(
      { error: "This realtime attempt is unavailable." },
      { status: 403 },
    );
  }
  const assignmentId = sub.assignment_id;
  const { data: row } = await db
    .from("effective_assignments")
    .select("*")
    .eq("assignment_id", assignmentId)
    .single();
  if (
    !row ||
    (!sub.student_id &&
      !row.is_public &&
      !(sub.is_preview && user?.id === row.created_by))
  ) {
    return NextResponse.json(
      { error: "Activity unavailable." },
      { status: 403 },
    );
  }
  const assignment = row as Assignment;
  const joined = attempt.submission_questions;
  const questionId = session.question_id;
  const question = (
    (sub.generated_questions ?? assignment.questions) as Question[]
  ).find((q) => q.id === questionId);
  if (
    !question ||
    (Array.isArray(joined) ? joined[0] : joined)?.question_id !== questionId
  ) {
    return NextResponse.json(
      { error: "Question unavailable." },
      { status: 404 },
    );
  }
  const classDbId = await getClassDbIdForAssignment(db, assignmentId);
  if (classDbId === undefined) return new Response(null, { status: 404 });
  const context = {
    classDbId,
    assignmentId,
    questionId,
    questionOrder: question.order,
    attemptId,
    sessionId,
    submissionId,
    attemptNumber: attempt.attempt_number,
    userId: user?.id ?? null,
  };
  try {
    const live = await resolveMeteredLive(context);
    if (!live.configuredForActivities) {
      return NextResponse.json(
        {
          error:
            "Configure a Live model in AI settings to start this activity.",
        },
        { status: 409 },
      );
    }
    const config = assignment.bot_prompt_config;
    const support = config?.multimodal_actions?.languageSupport?.enabled
      ? args.data.supportLanguage
      : undefined;
    const prompt = interpolatePromptsForRuntime(
      assignment,
      question,
      language,
      context.attemptNumber,
      args.data.fileSubmissionsContent,
      support,
    );
    if (!prompt)
      return NextResponse.json(
        { error: "Activity prompt unavailable." },
        { status: 409 },
      );
    const kind = assignment.activity_type ?? "learning";
    const actions = [
      ...new Set([
        ...resolveAutoActions(assignment.activity_definition_snapshot, kind),
        ...(config?.multimodal_actions?.availableActions ?? []),
      ]),
    ];
    const docs =
      assignment.activity_template_id === DOCUMENT_GUIDED_TEMPLATE_ID ||
      assignmentId.startsWith("tp-")
        ? await authorizedDocumentActivity(
            assignmentId,
            submissionId,
            context.userId,
          )
        : null;
    if (docs && !actions.includes("display_content"))
      actions.push("display_content");
    const learnerPrompt = await getClassLearnerPrompt(db, classDbId);
    const system =
      resolveMultimodalTurnCall({
        nativeAudio: true,
        systemPrompt: prompt.system_prompt,
        greeting: prompt.greeting,
        messages: [],
        availableActions: actions,
        activityType: kind,
        activityDefinitionSnapshot: assignment.activity_definition_snapshot,
        endConversation: config?.multimodal_actions?.endConversation,
        primaryLanguageLabel: getLocaleLabel(language),
        languageHelpAvailable: support
          ? { languageLabel: getLocaleLabel(support) }
          : undefined,
      }).system +
      (docs
        ? "\nUse lookup_document before answering questions about the assigned document."
        : "");
    const { data: history, error } = await db
      .from("chat_messages")
      .select("role,content,id")
      .eq("attempt_id", attemptId)
      .eq("session_id", sessionId)
      .order("created_at");
    if (error) throw error;
    const abort = new AbortController();
    const stream = new ReadableStream({
      start(controller) {
        const signal = AbortSignal.any([abort.signal, request.signal]);
        const emit = (event: Record<string, unknown>) => {
          if (!signal.aborted)
            controller.enqueue(
              new TextEncoder().encode(JSON.stringify(event) + "\n"),
            );
        };
        if (history?.length) emit({ type: "history", messages: history });
        void runWithAiContext(
          { userId: context.userId, classId: classDbId },
          async () => {
            try {
              await live.runSession({
                textEnabled: config?.multimodal_interaction?.realtimeTextEnabled ?? true,
                attemptId,
                system,
                signal,
                actions,
                emit,
                history: history ?? [],
                async persist(id, role, content, invocationId) {
                  await insertChatMessage(db, {
                    id,
                    role,
                    content,
                    assignment_id: assignmentId,
                    submission_id: submissionId,
                    question_id: questionId,
                    question_order: question.order,
                    attempt_id: attemptId,
                    attempt_number: context.attemptNumber,
                    session_id: sessionId,
                    aiInvocationId: invocationId,
                  });
                  const previous = history?.find((m) => m.id === id);
                  if (previous) previous.content = content;
                  else history?.push({ id, role, content });
                },
                async action(action, chatMessageId) {
                  const id = crypto.randomUUID();
                  emit({
                    type: "action_start",
                    id,
                    input: action,
                    kind: action.kind,
                    chatMessageId,
                  });
                  try {
                    const handle = await resolveActionModel({
                      context: {
                        ...context,
                        relatedEntity: { type: "chat_message_action", id },
                      },
                      kind: action.kind,
                    });
                    await dispatchAction({
                      ...context,
                      id,
                      action,
                      chatMessageId,
                      handle,
                      enqueue: emit,
                      supabase: db,
                      classId: classDbId,
                      learnerPrompt,
                      recentMessages: history?.slice(-6),
                      languageLabel: getLocaleLabel(language),
                      supportLanguageLabel: support
                        ? getLocaleLabel(support)
                        : undefined,
                    });
                  } catch {
                    emit({
                      type: "action_error",
                      id,
                      kind: action.kind,
                      error: "Could not generate this activity card.",
                    });
                  }
                },
                async answer(id, index) {
                  const { data } = await db
                    .from("chat_message_actions")
                    .select(
                      "payload,response,chat_messages!inner(session_id,attempt_id)",
                    )
                    .eq("id", id)
                    .eq("kind", "mcq")
                    .eq("chat_messages.session_id", sessionId)
                    .eq("chat_messages.attempt_id", attemptId)
                    .maybeSingle();
                  if (
                    data?.response?.answeredIndex !== index ||
                    !data?.payload?.choices?.[index]
                  )
                    return null;
                  return (
                    "The learner selected " +
                    data.payload.choices[index] +
                    " for " +
                    data.payload.question +
                    ". The answer was " +
                    (index === data.payload.correctIndex
                      ? "correct."
                      : "incorrect.")
                  );
                },
                retrieve: docs
                  ? async (question) =>
                      retrieveDocumentContext(
                        docs.documents,
                        [{ role: "student", content: question }],
                        await resolveMeteredModel({
                          context,
                          appFunctionKey: "text.chat_tutoring",
                        }),
                      )
                  : undefined,
              });
            } catch (error) {
              const failure =
                error instanceof Error
                  ? error.message
                  : "Live conversation failed.";
              emit({ type: "error", error: failure });
            } finally {
              if (!abort.signal.aborted) controller.close();
            }
          },
        ).catch((error) => console.error("[multimodal/realtime]", error));
      },
      cancel() {
        abort.abort();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    const denied =
      catalogNotConfiguredResponse(error) ??
      aiAccessDisabledResponse(error) ??
      quotaExceededResponse(error);
    if (denied)
      return NextResponse.json(denied.body, { status: denied.status });
    console.error("[multimodal/realtime]", error);
    return NextResponse.json(
      { error: "Could not open realtime conversation." },
      { status: 500 },
    );
  }
}

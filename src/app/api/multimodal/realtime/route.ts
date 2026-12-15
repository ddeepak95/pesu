import { directCardId } from "@/lib/multimodal/directCardId";
import { catalogNotConfiguredResponse } from "@/lib/ai/credentials/resolveCatalogConfig";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  createServiceRoleClient,
  createServerSupabaseClient,
} from "@/lib/supabase-server";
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
import { actionInputSchema } from "@/lib/multimodal/actions/schema";
import {
  authorizedDocumentActivity,
  retrieveDocumentContext,
} from "@/lib/classDocuments/student";
import { DOCUMENT_GUIDED_TEMPLATE_ID } from "@/lib/activityTypes/templates";
import { getClassLearnerPrompt } from "@/lib/ai/classLearnerContext";
import type { Assignment, Question } from "@/types/assignment";

const tokenCount = z.number().int().min(0).max(100_000_000);
const commandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heartbeat") }),
  z.object({
    type: z.literal("open"),
    resume: z.string().max(8192).optional(),
  }),
  z.object({
    type: z.literal("message"),
    id: z.uuid(),
    role: z.enum(["student", "assistant"]),
    content: z.string().max(200000),
  }),
  z.object({
    type: z.literal("action"),
    callId: z.string().min(1).max(512),
    chatMessageId: z.uuid(),
    action: actionInputSchema,
  }),
  z.object({
    type: z.literal("answer"),
    id: z.uuid(),
    index: z.number().int().min(0).max(30),
  }),
  z.object({
    type: z.literal("lookup"),
    question: z.string().min(1).max(12000),
  }),
  z.object({
    type: z.literal("usage"),
    input: tokenCount,
    output: tokenCount,
    thinking: tokenCount,
    audioIn: tokenCount,
    audioOut: tokenCount,
  }),
]);

const requestSchema = z.object({
  command: commandSchema,
  lease: z.uuid().optional(),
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
      .is("completed_at", null).is("graded_at", null)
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
    const command = args.data.command;
    const admin = createServiceRoleClient();
    const lease =
      command.type === "open" ? crypto.randomUUID() : args.data.lease;
    if (!lease)
      return NextResponse.json(
        { error: "Missing realtime session." },
        { status: 403 },
      );
    const leaseRow = () =>
      admin
        .from("realtime_browser_leases")
        .delete()
        .eq("attempt_id", attemptId)
        .eq("lease_id", lease);
    let invocationId: string | null = null;
    if (command.type !== "open") {
      const { data, error } = await admin
        .from("realtime_browser_leases")
        .update({ expires_at: new Date(Date.now() + 120000).toISOString() })
        .eq("attempt_id", attemptId)
        .eq("lease_id", lease)
        .gt("expires_at", new Date().toISOString())
        .select("invocation_id")
        .maybeSingle();
      if (error) throw error;
      if (!data)
        return NextResponse.json(
          { error: "This Live session expired. Reconnect to continue." },
          { status: 409 },
        );
      invocationId = data.invocation_id;
      if (command.type === "heartbeat") return NextResponse.json({ ok: true });
    }
    if (command.type === "message") {
      const message = {
        ai_invocation_id: invocationId,
        id: command.id,
        role: command.role,
        content: command.content,
        assignment_id: assignmentId,
        submission_id: submissionId,
        question_id: questionId,
        question_order: question.order,
        attempt_id: attemptId,
        attempt_number: context.attemptNumber,
        session_id: sessionId,
      };
      const { error } = await db.from("chat_messages").insert(message);
      if (error?.code === "23505") {
        const updated = await db
          .from("chat_messages")
          .update({ content: command.content })
          .eq("id", command.id)
          .eq("role", command.role)
          .eq("attempt_id", attemptId)
          .eq("session_id", sessionId)
          .select("id")
          .single();
        if (updated.error) throw updated.error;
      } else if (error) throw error;
      return NextResponse.json({ ok: true });
    }
    return await runWithAiContext(
      { userId: context.userId, classId: classDbId },
      async () => {
        if (command.type === "usage") {
          const live = await resolveMeteredLive({
            ...context,
            admittedAtSessionStart: true,
          });
          if (invocationId) await live.finishBrowser(invocationId, command);
          await leaseRow().throwOnError();
          return NextResponse.json({ ok: true });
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
            ...resolveAutoActions(
              assignment.activity_definition_snapshot,
              kind,
            ),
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
        if (command.type === "open") {
          const live = await resolveMeteredLive(context);
          if (!live.configuredForActivities)
            return NextResponse.json(
              { error: "Configure a Live model for this activity." },
              { status: 409 },
            );
          const claim = await admin.rpc("claim_realtime_browser_lease", {
            p_attempt: attemptId,
            p_lease: lease,
          });
          if (claim.error) throw claim.error;
          if (!claim.data)
            return NextResponse.json(
              {
                error:
                  "Another Live conversation is open for this attempt. Close it or wait two minutes before reconnecting.",
              },
              { status: 409 },
            );
          try {
            const { token, model, invocationId } = await live.authorizeBrowser(
              {
                system,
                actions,
                retrieve: Boolean(docs),
                history: history ?? [],
              },
              command.resume,
            );
            await admin
              .from("realtime_browser_leases")
              .update({ invocation_id: invocationId })
              .eq("attempt_id", attemptId)
              .eq("lease_id", lease)
              .select("attempt_id")
              .single()
              .throwOnError();
            return NextResponse.json(
              { token, model, lease, history: history ?? [] },
              { headers: { "Cache-Control": "no-store" } },
            );
          } catch (error) {
            await leaseRow();
            throw error;
          }
        }
        if (command.type === "lookup") {
          if (!docs)
            return NextResponse.json(
              { error: "Document unavailable." },
              { status: 403 },
            );
          const passages = await retrieveDocumentContext(
            docs.documents,
            [{ role: "student", content: command.question }],
            await resolveMeteredModel({
              context,
              appFunctionKey: "text.chat_tutoring",
            }),
          );
          return NextResponse.json({ passages });
        }
        if (command.type === "answer") {
          const { data } = await db
            .from("chat_message_actions")
            .select(
              "payload,response,chat_messages!inner(session_id,attempt_id)",
            )
            .eq("id", command.id)
            .eq("kind", "mcq")
            .eq("chat_messages.session_id", sessionId)
            .eq("chat_messages.attempt_id", attemptId)
            .maybeSingle();
          if (
            data?.response?.answeredIndex !== command.index ||
            !data?.payload?.choices?.[command.index]
          )
            return NextResponse.json({ text: null });
          return NextResponse.json({
            text:
              "The learner selected " +
              data.payload.choices[command.index] +
              " for " +
              data.payload.question +
              ". The answer was " +
              (command.index === data.payload.correctIndex
                ? "correct."
                : "incorrect."),
          });
        }
        const { action, chatMessageId, callId } = command;
        const id = await directCardId(attemptId, chatMessageId, callId);
        if (
          !actions.includes(action.kind) ||
          !history?.some(
            (m) => m.id === chatMessageId && m.role === "assistant",
          )
        ) {
          return NextResponse.json(
            { error: "Unavailable activity card." },
            { status: 403 },
          );
        }
        const existing = await db
          .from("chat_message_actions")
          .select("payload")
          .eq("id", id)
          .eq("chat_message_id", chatMessageId)
          .eq("submission_id", submissionId)
          .maybeSingle()
          .throwOnError();
        if (existing.data?.payload)
          return NextResponse.json({
            events: [
              { type: "action_payload", id, data: existing.data.payload },
            ],
          });
        const events: Record<string, unknown>[] = [];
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
          enqueue: (event) => events.push(event),
          supabase: db,
          classId: classDbId,
          learnerPrompt,
          recentMessages: history.slice(-6),
          languageLabel: getLocaleLabel(language),
          supportLanguageLabel: support ? getLocaleLabel(support) : undefined,
        });
        return NextResponse.json({ events });
      },
    );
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

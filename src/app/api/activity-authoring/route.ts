import { getClassLearnerPrompt } from "@/lib/ai/classLearnerContext";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase-server";
import { resolveMeteredModel, runWithAiContext } from "@/lib/ai/gateway";
import { catalogNotConfiguredResponse } from "@/lib/ai/credentials/resolveCatalogConfig";
import { INTERACTIVE_MAX_ATTEMPTS } from "@/lib/ai/retry";
import { quotaExceededResponse } from "@/lib/ai/metering/quota";
import { listAvailableTemplatesForClass } from "@/lib/queries/activityTemplates";
import { authoringResponse, initialActivityResponse } from "@/lib/activityAuthoring";
import { getAppLocaleTags } from "@/lib/locales";

const requestSchema = z.object({
  classId: z.guid(), prompt: z.string().trim().min(1).max(12000),
  mode: z.enum(["create", "edit"]).default("create"),
  form: z.object({ title: z.string(), questions: z.array(z.unknown()).optional() }).passthrough(),
  history: z.array(z.object({ prompt: z.string().max(12000), reply: z.string().max(12000) })).max(12),
});

export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to create an activity." }, { status: 401 });
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid activity request." }, { status: 400 });
  const { classId, mode, prompt, form, history } = parsed.data;
  const { data: allowed, error } = await supabase.rpc("chatbot_teacher", { p_class_id: classId });
  if (error || !allowed) return NextResponse.json({ error: "Class editing permission required." }, { status: 403 });
  try {
    const [templates, learnerPrompt] = await Promise.all([
      listAvailableTemplatesForClass(classId, supabase),
      getClassLearnerPrompt(supabase, classId),
    ]);
    if (mode === "create" && !templates.length) return NextResponse.json({ error: "Enable an activity template for this class first." }, { status: 409 });
    const needsQuestions = mode === "create" && form.questions?.length === 0;
    const instruction = !needsQuestions && (mode === "edit" || history.length > 0)
      ? "Revise the supplied activity. Preserve the existing template, questions, rubric scores, and settings unless the teacher asks to change them. Omit templateId unless switching to an available template."
      : "Create an activity from the teacher's request. Choose an available template and supply a title, learner instructions, questions, expected answers, and scored rubrics. Unless the teacher specifies otherwise, use 1 question, 3 measurable rubric criteria per question, and 10 points across the whole activity.";
    const result = await runWithAiContext({ userId: user.id, classId }, async () => {
      const model = await resolveMeteredModel({ appFunctionKey: "text.activity_authoring", context: { classDbId: classId } });
      return model.generateStructured({ schema: needsQuestions ? initialActivityResponse : authoringResponse, maxRetries: INTERACTIVE_MAX_ATTEMPTS, schemaName: "activityAuthoring", messages: [
        { role: "system", content: `${instruction} Write concisely in language appropriate to the learners. Assign positive whole points to each criterion that add up to the requested total.

Use settings.studentInstructions for directions to learners. The selected activity template already provides the AI tutor's system prompt. Use settings.sharedContext for any additional guidance the teacher wants the tutor to follow during the conversation. Preserve existing context unless the teacher asks to change or remove it.

For revisions, start from the supplied form and change only what the teacher requests. Omit unchanged settings and inherited template defaults. When editing questions, return the full list in order. For an unchanged question, return its existing id with null content. For a revised question, return its id and only the changed content fields. For a new question, return a null id with prompt, expected_answer, and rubric. Omit questions on settings-only revisions.

Use the supplied language codes and class audio capabilities. File-based dynamic questions require file submissions. If requirements conflict or cannot be supported, ask a focused question with null changes. Otherwise summarize the changes applied to the form.` + learnerPrompt },
        { role: "user", content: JSON.stringify({ templates: templates.map(({ id, name, description, definition }) => ({ id, name, description, defaults: definition.defaults, generation: definition.generation })), languages: getAppLocaleTags(), form, history, prompt }) },
      ] });
    });
    const changes = result.changes;
    if (changes?.templateId && !templates.some(t => t.id === changes.templateId)) throw new Error("Invalid template");
    const language = changes?.settings?.preferredLanguage;
    if (language && !getAppLocaleTags().includes(language)) throw new Error("Invalid language");
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof Error && error.cause instanceof Error) {
      const cause = error.cause.cause;
      if (cause instanceof z.ZodError) console.warn("Activity generation validation", JSON.stringify(cause.issues.map(i => ({ path: i.path.join("."), code: i.code }))));
    }
    const known = catalogNotConfiguredResponse(error) ?? quotaExceededResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    return NextResponse.json({ error: "Could not generate valid activity changes. Please retry." }, { status: 502 });
  }
}

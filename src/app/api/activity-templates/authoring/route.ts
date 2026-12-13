import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase-server";
import { getClassLearnerPrompt } from "@/lib/ai/classLearnerContext";
import { resolveMeteredModel, runWithAiContext } from "@/lib/ai/gateway";
import { catalogNotConfiguredResponse } from "@/lib/ai/credentials/resolveCatalogConfig";
import { quotaExceededResponse } from "@/lib/ai/metering/quota";
import { INTERACTIVE_MAX_ATTEMPTS } from "@/lib/ai/retry";
import {
  applyTemplateEdits,
  decodeTemplateEdits,
  templateAuthoringForm,
  templateAuthoringResponse,
} from "@/lib/templates/authoring";
import { initialTrialExample, trialExampleSchema } from "@/lib/templates/trial";
import { listImplementedActions } from "@/lib/multimodal/actions/registry";
import {
  PROMPT_VARS,
  EVAL_VARS,
  LANGUAGE_SUPPORT_VARS,
} from "@/components/Platform/Templates/templatePromptFields";

const requestSchema = z.object({
  templateId: z.guid().nullable(),
  scope: z.enum(["class", "institution", "system", "user"]),
  classId: z.guid().nullable(),
  institutionId: z.guid().nullable(),
  prompt: z.string().trim().min(1).max(12000),
  form: templateAuthoringForm,
  history: z
    .array(
      z.object({ prompt: z.string().max(12000), reply: z.string().max(12000) }),
    )
    .max(12),
});

export async function POST(request: Request) {
  const db = await createServerSupabaseClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user)
    return NextResponse.json(
      { error: "Sign in to author a template." },
      { status: 401 },
    );
  const parsed = requestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: "Check the template and preview fields." },
      { status: 400 },
    );
  const { templateId, scope, classId, institutionId, form, history, prompt } =
    parsed.data;
  const { data: allowed, error } = await db.rpc("can_author_template", {
    p_template: templateId,
    p_scope: scope,
    p_class: classId,
    p_institution: institutionId,
  });
  if (error)
    return NextResponse.json(
      { error: "Could not verify template editing permission." },
      { status: 500 },
    );
  if (!allowed)
    return NextResponse.json(
      { error: "Template editing permission required." },
      { status: 403 },
    );
  const creating = !templateId && (!history.length || !form.name.trim());
  try {
    const learnerContext = await getClassLearnerPrompt(db, classId);
    const result = await runWithAiContext(
      { userId: user.id, classId },
      async () => {
        const model = await resolveMeteredModel({
          appFunctionKey: "text.activity_authoring",
          context: { classDbId: classId },
        });
        return model.generateStructured({
          schema: templateAuthoringResponse,
          schemaName: "templateAuthoring",
          maxRetries: INTERACTIVE_MAX_ATTEMPTS,
          messages: [
            {
              role: "system",
              content: [
                creating
                  ? "Create the requested template from the supplied draft. Supply a name, description and a complete matching previewExample with title, instructions, question, and a scored rubric."
                  : "Revise the supplied draft. Return only the requested fields and changes needed for consistency. Keep unrelated fields and the preview exactly as authored. For a preview-only edit return only previewExample changes.",
                "Keep template prompts reusable across assignments. Use a requested example topic in the preview. Specialize the template itself to that topic only when explicitly requested.",
                "For a new template or a broad change, adapt the tutor system prompt, both greetings, ending condition, evaluator persona and grading prompt, feedback focus areas, all generation guidance (rubric, expected answer, general and dynamic), language support, and relevant implemented action guidance. Align the preview with the learning goal, student level, and feedback criteria. Retain the runtime variables for the question, rubric, learner answer, language and relevant optional assignment details. Use the supplied field-specific placeholders and balanced {{#if variable}}...{{/if}} blocks.",
                "The preview is an example assignment. Use concrete student-facing prose and positive whole rubric points. Preserve requested scoring. Summarize the actual edits. For an ambiguous or unsupported request, ask a focused question with null changes.",
                "Return changed text as field/value pairs. Use previewRubric and feedbackFocusAreas for their respective lists, or null to preserve the current list.",
                learnerContext,
              ].join("\n"),
            },
            {
              role: "user",
              content: JSON.stringify({
                form,
                currentPreview:
                  form.definition.previewExample ?? initialTrialExample,
                implementedActions: listImplementedActions().map(
                  (action) => action.kind,
                ),
                variables: {
                  systemAndGreetings: PROMPT_VARS,
                  evaluationPrompt: EVAL_VARS,
                  languageSupportDirective: LANGUAGE_SUPPORT_VARS,
                },
                history,
                prompt,
              }),
            },
          ],
        });
      },
    );
    if (!result.changes) return NextResponse.json(result);
    const changes = decodeTemplateEdits(result.changes);
    const revised = applyTemplateEdits(form, changes);
    if (
      creating &&
      (!revised.name.trim() ||
        !trialExampleSchema.safeParse({
          ...changes.previewExample,
          language: "en",
        }).success)
    ) {
      throw new Error("Incomplete generated template");
    }
    return NextResponse.json({ summary: result.summary, changes: revised });
  } catch (error) {
    const known =
      catalogNotConfiguredResponse(error) ?? quotaExceededResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    return NextResponse.json(
      { error: "Could not generate valid template changes. Please retry." },
      { status: 502 },
    );
  }
}

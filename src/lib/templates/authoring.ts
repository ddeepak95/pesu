import { z } from "zod";
import {
  actionKindSchema,
  templateDefinitionSchema,
} from "@/lib/activityTypes/templates";
import { listImplementedActions } from "@/lib/multimodal/actions/registry";
import { initialTrialExample, trialExampleSchema } from "./trial";
import { toEditorDefinition } from "@/components/Teacher/Templates/adapters";
import { buildValidatableFields } from "@/components/Platform/Templates/templatePromptFields";
import { validateFields } from "@/components/Platform/Templates/validateTemplate";

export const templateAuthoringForm = z.object({
  name: z.string(),
  description: z.string(),
  definition: templateDefinitionSchema,
});
const fields = templateDefinitionSchema.shape;
const text = z.string().max(16000);
const edits = z
  .strictObject({
    name: z.string().trim().min(1).max(300),
    description: text,
    systemPrompt: text,
    conversationStart: fields.conversationStart.partial(),
    evaluationPrompt: text,
    evaluationSystemPersona: text,
    endConditionInstruction: text,
    languageSupportDirective: text,
    actionGuidance: z.array(
      z.object({ action: actionKindSchema, guidance: text }),
    ),
    labels: fields.labels.partial(),
    generation: fields.generation,
    defaultFeedbackFocusAreas: fields.defaultFeedbackFocusAreas,
    previewExample: trialExampleSchema.omit({ language: true }).partial(),
  })
  .partial();

// A flat list avoids requiring providers to compile a grammar with dozens of
// nested optional properties and lets a one-field revision stay one field.
const editableTextFields = [
  "name",
  "description",
  "systemPrompt",
  "evaluationPrompt",
  "evaluationSystemPersona",
  "endConditionInstruction",
  "languageSupportDirective",
  ...Object.keys(fields.conversationStart.shape).map(
    (key) => "conversationStart." + key,
  ),
  ...Object.keys(fields.labels.shape).map((key) => "labels." + key),
  ...Object.keys(fields.generation.shape).map((key) => "generation." + key),
  ...listImplementedActions().map((action) => "actionGuidance." + action.kind),
  "previewExample.title",
  "previewExample.instructions",
  "previewExample.question",
];
const generatedChanges = z.object({
  textFields: z.array(
    z.object({ field: z.enum(editableTextFields), value: text }),
  ),
  previewRubric: trialExampleSchema.shape.rubric.nullable(),
  feedbackFocusAreas: fields.defaultFeedbackFocusAreas.nullable(),
});
export const templateAuthoringResponse = z.object({
  summary: z.string().trim().min(1).max(12000),
  changes: generatedChanges.nullable(),
});

export function decodeTemplateEdits(
  generated: z.infer<typeof generatedChanges>,
) {
  const groups: Record<string, Record<string, string>> = {};
  const scalar: Record<string, string> = {};
  const seen = new Set<string>();
  for (const { field, value } of generated.textFields) {
    if (!editableTextFields.includes(field) || seen.has(field))
      throw new Error("Invalid or duplicate template field.");
    seen.add(field);
    const [group, key] = field.split(".");
    if (key) (groups[group] ??= {})[key] = value;
    else scalar[field] = value;
  }
  const { actionGuidance, previewExample, ...otherGroups } = groups;
  return edits.parse({
    ...scalar,
    ...otherGroups,
    ...(actionGuidance && {
      actionGuidance: Object.entries(actionGuidance).map(
        ([action, guidance]) => ({ action, guidance }),
      ),
    }),
    ...((previewExample || generated.previewRubric) && {
      previewExample: {
        ...previewExample,
        ...(generated.previewRubric && { rubric: generated.previewRubric }),
      },
    }),
    ...(generated.feedbackFocusAreas && {
      defaultFeedbackFocusAreas: generated.feedbackFocusAreas,
    }),
  });
}
export type TemplateForm = z.infer<typeof templateAuthoringForm>;

export function applyTemplateEdits(
  form: TemplateForm,
  changes: z.infer<typeof edits>,
): TemplateForm {
  const {
    name,
    description,
    actionGuidance,
    conversationStart,
    labels,
    generation,
    previewExample,
    ...prompts
  } = changes;
  if (
    actionGuidance?.some(
      (edit) =>
        !listImplementedActions().some((action) => action.kind === edit.action),
    )
  ) {
    throw new Error("The requested action is unavailable.");
  }
  const current = form.definition;
  const definition = templateDefinitionSchema.parse({
    ...current,
    ...prompts,
    conversationStart: { ...current.conversationStart, ...conversationStart },
    labels: { ...current.labels, ...labels },
    generation: { ...current.generation, ...generation },
    ...(actionGuidance && {
      actionGuidance: {
        ...current.actionGuidance,
        ...Object.fromEntries(
          actionGuidance.map((edit) => [edit.action, edit.guidance]),
        ),
      },
    }),
    ...(previewExample && {
      previewExample: {
        ...(current.previewExample ?? initialTrialExample),
        ...previewExample,
      },
    }),
  });
  const issues = validateFields(
    buildValidatableFields(toEditorDefinition(definition)),
  );
  if (issues.length)
    throw new Error(issues[0].fieldLabel + ": " + issues[0].message);
  return {
    name: name ?? form.name,
    description: description ?? form.description,
    definition,
  };
}

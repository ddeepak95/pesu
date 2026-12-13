import { z } from "zod";
import type { Question } from "@/types/assignment";

export interface AuthoringTurn {
  id: string;
  prompt: string;
  reply: string;
}

const positive = z.number().int().positive();
const settings = z.strictObject({
  title: z.string().trim().min(1).nullable(),
  studentInstructions: z.string().nullable(),
  preferredLanguage: z.string().nullable(),
  assessmentMode: z.enum(["static_text", "multimodal"]).nullable(),
  maxAttempts: positive.nullable(),
  starScale: positive.max(20).nullable(),
  sharedContext: z.string().nullable(),
  tabSwitchPolicy: z.enum(["allow", "warn", "block_after_threshold"]).nullable(),
  tabSwitchMaxLeaves: positive.nullable(),
  fileInstructions: z.string().nullable(),
  fileAllowedTypes: z.array(z.string()).min(1).nullable(),
  isPublic: z.boolean().nullable(),
  lockLanguage: z.boolean().nullable(),
  showRubric: z.boolean().nullable(),
  showRubricPoints: z.boolean().nullable(),
  requireAllAttempts: z.boolean().nullable(),
  useStarDisplay: z.boolean().nullable(),
  experienceRatingEnabled: z.boolean().nullable(),
  experienceRatingRequired: z.boolean().nullable(),
  feedbackRequiresApproval: z.boolean().nullable(),
  batchGradeRelease: z.boolean().nullable(),
  allowCopyPaste: z.boolean().nullable(),
  sharedContextEnabled: z.boolean().nullable(),
  fileSubmissionEnabled: z.boolean().nullable(),
  fileAllowMultiple: z.boolean().nullable(),
  responderFields: z.array(z.object({
    field: z.string().min(1), label: z.string().min(1), type: z.enum(["text","email","tel","select"]),
    required: z.boolean(), placeholder: z.string().optional(), options: z.array(z.string()).optional(),
  })).nullable(),
  tutor: z.strictObject({
    supportLanguage: z.string().optional(),
    supportEnabled: z.boolean().optional(),
    supportLocked: z.boolean().optional(),
    inputModes: z.array(z.enum(["text","audio"])).min(1).optional(),
    audioDelivery: z.enum(["direct","transcribe"]).optional(),
    speechMode: z.enum(["automatic","on_demand","none"]).optional(),
  }).nullable(),
}).partial();
const questionContent = z.strictObject({
  prompt: z.string().trim().min(1),
  expected_answer: z.string().trim().min(1),
  dynamic_prompt: z.boolean().optional(),
  dynamic_rubric: z.boolean().optional(),
  question_focus: z.string().optional(),
  rubric: z.array(z.object({ item: z.string().trim().min(1), points: positive })).min(1),
});
const newQuestion = z.object({ id: z.null(), content: questionContent });

export const authoringResponse = z.object({
  summary: z.string().trim().min(1).max(12000),
  changes: z.object({
    templateId: z.guid().nullish(),
    settings: settings.nullish(),
    questions: z.array(z.union([
      newQuestion,
      z.object({ id: z.string(), content: questionContent.partial().extend({
        prompt: questionContent.shape.prompt.nullish(),
        expected_answer: questionContent.shape.expected_answer.nullish(),
        rubric: questionContent.shape.rubric.nullish(),
      }).nullish() }),
    ])).nullish(),
  }).nullable(),
});
// A blank create form has no existing question IDs to preserve or patch.
export const initialActivityResponse = authoringResponse.extend({
  changes: authoringResponse.shape.changes.unwrap().extend({
    questions: z.array(newQuestion).min(1),
  }).nullable(),
});

export function questionsForAuthoring(questions: Question[], mode: "create" | "edit" | "view") {
  if (mode !== "create") return questions;
  return questions.filter(q =>
    q.prompt.trim() || q.question_focus?.trim() || q.expected_answer?.trim() ||
    q.supporting_content?.trim() || q.total_points || q.dynamic_prompt || q.dynamic_rubric ||
    q.rubric.some(r => r.item.trim() || r.points)
  );
}

export type AuthoringChanges = NonNullable<z.infer<typeof authoringResponse>["changes"]>;

export function applyQuestionChanges(previous: Question[], edits: AuthoringChanges["questions"]): Question[] {
  if (!edits?.length) return previous;
  const seen = new Set<string>();
  return edits.map(({ id, content }, order) => {
    const old = id === null ? undefined : previous.find(q => q.id === id);
    if (id !== null && (!old || seen.has(id))) throw new Error("The question list changed. Please retry.");
    if (id !== null) seen.add(id);
    if (!content) {
      if (!old) throw new Error("A generated question was empty. Please retry.");
      return { ...old, order };
    }
    const prompt = content.prompt ?? old?.prompt;
    const rubric = content.rubric ?? old?.rubric;
    if (prompt === undefined || !rubric || (!old && !content.expected_answer)) {
      throw new Error("A new question needs a prompt, expected answer, and rubric.");
    }
    return {
      ...old, ...content, order, id: old?.id ?? crypto.randomUUID(), prompt, rubric,
      expected_answer: content.expected_answer ?? old?.expected_answer,
      supporting_content: old?.supporting_content ?? "",
      total_points: content.rubric == null && old ? old.total_points : rubric.reduce((sum, item) => sum + item.points, 0),
    };
  });
}

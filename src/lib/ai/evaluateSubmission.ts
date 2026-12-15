/**
 * Shared LLM evaluation helper used by src/app/api/evaluate/route.ts.
 *
 * Accepts an already-resolved MeteredTextModel handle (§7.1) so callers
 * control which provider/model/key are used, and every attempt is metered.
 */

import { closingMessages, conversationReference, type ConversationTurn } from "@/lib/multimodal/completion";
import { buildEvaluationSystemMessage } from "@/lib/activityTypes/registry";
import type { ActivityTypeKind } from "@/lib/activityTypes/types";
import type { MeteredTextModel } from "@/lib/ai/gateway";
import { supportedLanguages } from "@/utils/supportedLanguages";
import {
  appendFeedbackFocusBlock,
  buildEvaluationUserMessage,
} from "./evaluationPromptText";
import {
  feedbackDocFromText,
  flattenFeedbackDoc,
  validateFeedbackDoc,
  type FeedbackDoc,
} from "@/types/feedbackDoc";
import {
  evaluationSchema,
  type EvaluationResult,
  type LLMRubricScore,
} from "./schemas/evaluation";
import { INTERACTIVE_MAX_ATTEMPTS } from "./retry";
import { roundScore } from "@/lib/utils/scoreDisplay";

/** Validation-driven regenerations of feedback_doc (on top of provider retries). */
const MAX_FEEDBACK_DOC_ATTEMPTS = 2;

const FEEDBACK_DOC_CORRECTIVE_NOTE = `

IMPORTANT CORRECTION: Your previous response contained an invalid feedback_output. Regenerate it strictly as { "version": 1, "blocks": [...] }, where every block has "kind": "section" with a "title" (string) and "content" (string). Do not invent other fields or block kinds, do not include the rubric scores, and keep all text plain (no markdown).`;

export interface EvaluateSubmissionParams {
  handle: MeteredTextModel;
  questionPrompt: string;
  answerText: string;
  turns?: ConversationTurn[];
  rubric: Array<{ item: string; points: number }>;
  language: string;
  sharedContext?: string;
  customEvaluationPrompt?: string;
  /** Teacher's free-text "Feedback focus" — steers the AI's dynamic section titles. */
  feedbackFocus?: string;
  activityType?: ActivityTypeKind;
  /** Persona from the assignment's saved template snapshot, when available. */
  evaluationSystemPersona?: string;
  /** Forwarded to generateStructured so silent retries can be logged (plan §8). */
  onRetryAttempt?: (attempt: number, error: unknown) => void;
}

export interface ValidatedRubricScore {
  item: string;
  points_earned: number;
  points_possible: number;
  feedback: string;
}

export interface EvaluationOutput {
  validatedRubricScores: ValidatedRubricScore[];
  /** Flattened plain-text rendering of feedbackDoc (kept for fallback/search). */
  overallFeedback: string;
  /** Structured block document — always valid (self-healed or paragraph fallback). */
  feedbackDoc: FeedbackDoc;
  totalScore: number;
  maxScore: number;
}

export function evaluationInstructions(params: Omit<EvaluateSubmissionParams, "handle">) {
  const {
    questionPrompt,
    answerText,
    rubric,
    language,
    sharedContext,
    customEvaluationPrompt,
    feedbackFocus,
    activityType,
    evaluationSystemPersona,
  } = params;

  const languageNames = Object.fromEntries(
    supportedLanguages.map((lang) => [lang.code, lang.name]),
  );
  const languageName = languageNames[language] || "English";

  const userMessageContent = appendFeedbackFocusBlock(
    buildEvaluationUserMessage({
        questionPrompt,
        rubric,
        answerText: params.turns ? conversationReference : answerText,
        languageName,
        sharedContext,
      }, customEvaluationPrompt),
    feedbackFocus,
  );

  const systemMessage = buildEvaluationSystemMessage(
    activityType ?? "learning",
    evaluationSystemPersona,
  );

  return { systemMessage, userMessageContent };
}

export async function evaluateSubmission(params: EvaluateSubmissionParams): Promise<EvaluationOutput> {
  const { handle, rubric, onRetryAttempt } = params;
  const { systemMessage, userMessageContent } = evaluationInstructions(params);
  // Generate, then validate feedback_output against the Zod schema. If it is
  // structurally invalid, regenerate (bounded) with a corrective note appended.
  // Only after exhausting retries do we fall back to wrapping overall_feedback in
  // a single paragraph — so storage/UI never see a malformed document.
  let evaluationResult!: EvaluationResult;
  let feedbackDoc: FeedbackDoc | null = null;
  for (let attempt = 0; attempt < MAX_FEEDBACK_DOC_ATTEMPTS; attempt++) {
    const content =
      attempt === 0
        ? userMessageContent
        : userMessageContent + FEEDBACK_DOC_CORRECTIVE_NOTE;
    evaluationResult = await handle.generateStructured({
      schema: evaluationSchema,
      messages: [
        { role: "system", content: systemMessage },
        ...(params.turns ? closingMessages(params.turns, content) : [{ role: "user" as const, content }]),
      ],
      // Student-facing interactive flow: keep silent retries short; beyond this
      // the student controls the retry via the UI. See plan §4/§7.
      maxRetries: INTERACTIVE_MAX_ATTEMPTS,
      onRetryAttempt,
      schemaName: "evaluationSchema",
    });
    feedbackDoc = validateFeedbackDoc(evaluationResult.feedback_output);
    if (feedbackDoc) break;
    console.warn(
      `[evaluate] feedback_output invalid on attempt ${attempt + 1}/${MAX_FEEDBACK_DOC_ATTEMPTS}`,
    );
  }

  // Fallback: wrap the plain-text overall_feedback in a single-paragraph doc.
  if (!feedbackDoc) {
    feedbackDoc = feedbackDocFromText(evaluationResult.overall_feedback ?? "");
  }

  return scoreEvaluation(evaluationResult, feedbackDoc, rubric);
}

export function scoreEvaluation(
  evaluationResult: EvaluationResult,
  feedbackDoc: FeedbackDoc,
  rubric: EvaluateSubmissionParams["rubric"],
): EvaluationOutput {
  const maxScore = rubric.reduce((sum, item) => sum + item.points, 0);
  // The flat `feedback` text mirrors the document (fallback render + search).
  const overallFeedback =
    flattenFeedbackDoc(feedbackDoc) || evaluationResult.overall_feedback || "";

  const validatedRubricScores = evaluationResult.rubric_scores.map(
    (score: LLMRubricScore, index: number) => {
      const rubricItem = rubric[index];
      const clamped = Math.min(
        Math.max(0, score.points_earned),
        rubricItem.points,
      );
      // The LLM emits arbitrary-precision floats (e.g. 6.6666667). Snap to the
      // nearest 0.05 so the stored/displayed points stay tidy across every consumer.
      const pointsEarned = roundScore(clamped);
      return {
        item: score.item || rubricItem.item,
        points_earned: pointsEarned,
        points_possible: rubricItem.points,
        feedback: score.feedback || "",
      };
    },
  );

  const totalScore = roundScore(
    validatedRubricScores.reduce((sum, item) => sum + item.points_earned, 0),
  );

  return {
    validatedRubricScores,
    overallFeedback,
    feedbackDoc,
    totalScore,
    maxScore,
  };
}

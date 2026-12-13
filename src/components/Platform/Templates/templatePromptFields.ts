import { listImplementedActions } from "@/lib/multimodal/actions/registry";
import type { TemplateDefinition } from "./types";
import { bareVarName, type ValidatableField } from "./validateTemplate";

export const PROMPT_VARS = [
  "{{title}}",
  "{{instructions}}",
  "{{context_for_ai}}",
  "{{language}}",
  "{{support_language}}",
  "{{question_prompt}}",
  "{{rubric}}",
  "{{expected_answer}}",
  "{{file_submissions}}",
];

export const GREETING_VARS = PROMPT_VARS;
export const EVAL_VARS = [...PROMPT_VARS, "{{answer_text}}"];
export const LANGUAGE_SUPPORT_VARS = ["{{language}}", "{{support_language}}"];

// Bare (brace-stripped) equivalents of the vars lists above, for the
// "{{#if variable}}" / "{{variable}}" validator, which checks against bare names.
const PROMPT_VAR_NAMES = PROMPT_VARS.map(bareVarName);
const GREETING_VAR_NAMES = PROMPT_VAR_NAMES;
const EVAL_VAR_NAMES = EVAL_VARS.map(bareVarName);
const LANGUAGE_SUPPORT_VAR_NAMES = LANGUAGE_SUPPORT_VARS.map(bareVarName);

/** Every prompt-ish field, paired with its recognized variables, for the Validate button. */
export function buildValidatableFields(
  def: TemplateDefinition,
): ValidatableField[] {
  return [
    {
      id: "systemPrompt",
      label: "Conversation system prompt",
      value: def.systemPrompt,
      required: true,
      knownVars: PROMPT_VAR_NAMES,
    },
    ...listImplementedActions().map((action) => ({
      id: `actionGuidance.${action.kind}`,
      label: `${action.label} guidance`,
      value: def.actionGuidance[action.kind] ?? "",
    })),
    {
      id: "languageSupportDirective",
      label: "Language support directive",
      value: def.languageSupportDirective,
      knownVars: LANGUAGE_SUPPORT_VAR_NAMES,
    },
    {
      id: "conversationStart.first_question",
      label: "First-question greeting",
      value: def.conversationStart.first_question,
      knownVars: GREETING_VAR_NAMES,
    },
    {
      id: "conversationStart.subsequent_questions",
      label: "Subsequent-question greeting",
      value: def.conversationStart.subsequent_questions,
      knownVars: GREETING_VAR_NAMES,
    },
    {
      id: "endConditionInstruction",
      label: "Conversation end condition",
      value: def.endConditionInstruction,
      required: true,
    },
    {
      id: "evaluationSystemPersona",
      label: "Evaluator persona (system)",
      value: def.evaluationSystemPersona,
    },
    {
      id: "evaluationPrompt",
      label: "Evaluation prompt (user)",
      value: def.evaluationPrompt,
      knownVars: EVAL_VAR_NAMES,
    },
    {
      id: "generation.rubricCoverage",
      label: "Rubric coverage",
      value: def.generation.rubricCoverage,
    },
    {
      id: "generation.expectedAnswerCoverage",
      label: "Expected-answer coverage",
      value: def.generation.expectedAnswerCoverage,
    },
    {
      id: "generation.guidance",
      label: "Generation guidance",
      value: def.generation.guidance,
    },
    {
      id: "generation.dynamicGenerationGuidance",
      label: "Runtime question-generation guidance",
      value: def.generation.dynamicGenerationGuidance,
    },
  ];
}

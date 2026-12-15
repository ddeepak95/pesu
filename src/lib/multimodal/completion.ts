import { z } from "zod";

export const conversationTurns = z.array(z.object({
  role: z.enum(["student", "assistant"]),
  content: z.string().trim().min(1),
  answeredMcq: z.literal(true).optional(),
})).min(1).refine(turns => turns.some(turn => turn.role === "student" || turn.answeredMcq),
  "A student response is required.");

export type ConversationTurn = z.infer<typeof conversationTurns>[number];

export function formatConversation(turns: ConversationTurn[]) {
  return turns.map(({ role, content }) =>
    `${role === "student" ? "Student" : "Tutor"}: ${content}`
  ).join("\n\n");
}

export function shouldEvaluateConversation(assignment: {
  assessment_mode?: string | null;
  conversation_feedback_enabled?: boolean | null;
}) {
  return assignment.assessment_mode !== "multimodal" ||
    assignment.conversation_feedback_enabled !== false;
}

// Keep assessment instructions out of dialogue and never send the transcript
// twice, including when a teacher template uses {{answer_text}}.
export const conversationReference = "Use the preceding conversation, including recorded activity answers.";

export function closingMessages(turns: ConversationTurn[], instructions: string) {
  return [
    ...turns.map(({ role, content }) => ({
      role: role === "student" ? "user" as const : "assistant" as const,
      content,
    })),
    { role: "user" as const, content: "The conversation is complete. Assess only the student's contributions. Do not credit the tutor's explanations or continue the dialogue.\n\n" + instructions },
  ];
}

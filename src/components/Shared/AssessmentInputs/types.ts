import type { ConversationTurn } from "@/lib/multimodal/completion";
import { Question, BotPromptConfig } from "@/types/assignment";
import { SubmissionAttempt } from "@/types/submission";

/**
 * Shared props contract that all assessment input areas (Voice, Chat, StaticText) implement.
 * The AssessmentShell passes these down; each input area only handles its own interaction logic.
 */
export interface AssessmentInputProps {
  question: Question;
  language: string;
  assignmentId: string;
  submissionId: string;
  existingAnswer?: string;
  maxAttemptsReached?: boolean;
  attempts: SubmissionAttempt[];
  /**
   * The attempt_number the next attempt will be recorded under (= max over all
   * attempts incl. stale + 1). Input areas that persist per-attempt data before
   * evaluation (e.g. multimodal conversation/audio) must key it by this so the
   * rows match the number the evaluate route assigns.
   */
  nextAttemptNumber: number;
  isEvaluating: boolean;
  feedbackEnabled?: boolean;

  /**
   * `sessionId` (multimodal only) stamps `submission_attempts.session_id`
   * with the attempt_sessions row whose messages actually got graded —
   * StaticText/Voice input areas never pass one.
   */
  onSubmitForEvaluation: (
    answerText: string,
    sessionId?: string,
    turns?: ConversationTurn[],
  ) => Promise<void>;
  onLanguageDisabledChange?: (disabled: boolean) => void;
  onNavigationDisabledChange?: (disabled: boolean) => void;
  /**
   * Voice assessments: true while getUserMedia is awaiting so the shell can
   * pause tab-leave integrity tracking during the browser permission prompt.
   */
  onVoiceMicPermissionRequestPendingChange?: (pending: boolean) => void;

  botPromptConfig?: BotPromptConfig;
  /**
   * Multimodal only: the learner-selected (or teacher-locked) support language
   * the tutor can use for explanations. Chosen alongside the main
   * language before the activity starts.
   */
  supportLanguage?: string;
  maxAttempts?: number;
  sharedContext?: string;
  evaluationPrompt?: string;
  /** When true, paste and clipboard shortcuts are allowed in text areas */
  allowCopyPaste?: boolean;
  /** Chat API returned integrity lock */
  onIntegrityAccessRevoked?: () => void;
  /** Pre-fetched formatted content of uploaded files for prompt interpolation */
  fileSubmissionsContent?: string;
  /** Activity type for prompt defaults (learning / assessment / speaking practice). */
  activityType?: import("@/lib/activityTypes/types").ActivityTypeKind;
  /**
   * The assignment's definition snapshot supplies automatic actions. Legacy
   * assignments fall back to the built-in activity type.
   */
  activityDefinitionSnapshot?:
    | import("@/lib/activityTypes/templates").TemplateDefinition
    | null;
  /** Assignment title for prompt interpolation */
  title?: string;
  /** Student instructions for prompt interpolation */
  studentInstructions?: string;
}

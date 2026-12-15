"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Assignment, Question } from "@/types/assignment";
import { SubmissionFile } from "@/types/submission";
import { AssessmentShell } from "@/components/Shared/AssessmentShell";
import { AssessmentNavigation } from "@/components/Shared/AssessmentNavigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import FileUploadZone from "@/components/Shared/FileUploadZone";
import { updateQuestionIndex } from "@/utils/sessionStorage";
import { useActivityTracking } from "@/hooks/useActivityTracking";
import {
  useIsContentComplete,
  useQuestionsWithAttempts,
} from "@/hooks/swr";
import { getEffectiveAllowCopyPaste } from "@/lib/integrity/assignmentPolicy";
import MarkdownContent from "@/components/Shared/MarkdownContent";
import PageTitle from "@/components/Shared/PageTitle";
import { Pill } from "@/components/ui/pill";
import { TabSwitchWarningDialog } from "@/components/Shared/Integrity/TabSwitchWarningDialog";
import { useTabLeaveTracking } from "@/hooks/useTabLeaveTracking";
import { showWarningToast } from "@/lib/toast";
import { Loader2 } from "lucide-react";

interface AssignmentResponseCoreProps {
  assignmentData: Assignment;
  submissionId: string; // Required - must be provided by wrapper
  displayName: string; // For display in header - derived from responder_details or user
  preferredLanguage: string;
  contentItemId?: string | null; // For marking as complete
  /**
   * Force the completed UI on, independent of content-item completion. Used by
   * the public flow (no content item), where completion is tracked on the
   * submission itself rather than via `useIsContentComplete`.
   */
  forceComplete?: boolean;
  onComplete?: () => void;
  onBack?: () => void;
  onLanguageChange?: (lang: string) => void;
  assignmentId: string; // For session storage
  /** Scopes the localStorage session key to the logged-in student; omitted for the public (no-account) flow. */
  sessionUserId?: string;
  initialQuestionIndex?: number; // Initial question index
  existingAnswers?: { [key: string]: string }; // Existing answers to restore
  /** When server returns integrity lock during evaluate */
  onIntegrityAccessRevoked?: () => void;
  /** True when the wrapper is showing the integrity-revoked screen (hook safety; Core usually unmounts). */
  integrityAccessRevoked?: boolean;
  // Note: classId and userId for activity tracking are provided via ActivityTrackingContext
  /** File upload integration -- when true, step 0 is a file upload step */
  fileUploadRequired?: boolean;
  uploadedFiles?: SubmissionFile[];
  onUploadedFilesChanged?: (files: SubmissionFile[]) => void;
  /** Dynamic question generation */
  dynamicQuestionsEnabled?: boolean;
  /** Pre-loaded generated questions from the submission (for session restore) */
  initialGeneratedQuestions?: Question[] | null;
  /** File IDs snapshot from when questions were generated (for change detection) */
  generatedFromFileIds?: string[] | null;
  /** After dynamic questions are saved or returned from cache, sync wrapper state */
  onDynamicQuestionsSaved?: (payload: {
    questions: Question[];
    generatedFromFileIds: string[];
  }) => void;
  /**
   * Teacher "Save and Preview" mode. Runs the real pipeline but: disables tab-leave
   * integrity tracking, forces copy/paste on, and removes the `max_attempts` cap so
   * the teacher can rehearse freely. Completion is never marked (wrapper passes
   * `contentItemId={null}`).
   */
  previewMode?: boolean;
}

/**
 * Core assessment component that handles question answering logic
 * Does not handle entry flow (responder details form, auto-start)
 * Must be wrapped by PublicAssignmentResponse or StudentAssignmentResponse
 */
export default function AssignmentResponseCore({
  assignmentData,
  submissionId,
  preferredLanguage: initialPreferredLanguage,
  contentItemId,
  forceComplete = false,
  onComplete,
  onBack: _onBack,
  onLanguageChange,
  assignmentId,
  sessionUserId,
  initialQuestionIndex = 0,
  existingAnswers = {},
  onIntegrityAccessRevoked,
  integrityAccessRevoked = false,
  fileUploadRequired = false,
  uploadedFiles = [],
  onUploadedFilesChanged,
  dynamicQuestionsEnabled = false,
  initialGeneratedQuestions = null,
  generatedFromFileIds = null,
  onDynamicQuestionsSaved,
  previewMode = false,
}: AssignmentResponseCoreProps) {
  const [currentStepIndex, setCurrentStepIndex] =
    useState(initialQuestionIndex);
  const [answers, setAnswers] = useState<{ [key: string]: string }>(
    existingAnswers,
  );
  // Use assignment's preferred_language as fallback if initialPreferredLanguage is empty
  const [preferredLanguage, setPreferredLanguage] = useState(
    initialPreferredLanguage || assignmentData.preferred_language || "en",
  );

  // Track which questions have at least one attempt (driven by SWR so the
  // global overlay covers the load).
  const questionsWithAttemptsQuery = useQuestionsWithAttempts(submissionId);
  const questionsWithAttempts = useMemo(
    () => questionsWithAttemptsQuery.data ?? new Set<string>(),
    [questionsWithAttemptsQuery.data]
  );

  // Has the current student already completed this content item?
  const isContentCompleteQuery = useIsContentComplete(contentItemId ?? null);
  const isComplete = forceComplete || (isContentCompleteQuery.data ?? false);

  // Dynamic question generation state
  const [generatedQuestions, setGeneratedQuestions] = useState<
    Question[] | null
  >(initialGeneratedQuestions);
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  /** Legacy: no file snapshot on submission — still warn once on Next */
  const [showRegenConfirm, setShowRegenConfirm] = useState(false);
  const fileMutationResolverRef = useRef<((ok: boolean) => void) | null>(
    null,
  );
  const [fileMutationDialog, setFileMutationDialog] = useState<
    "add" | "remove" | null
  >(null);
  /** After one confirm, skip further add/remove prompts until questions are regenerated */
  const [fileMutationWarnedThisCycle, setFileMutationWarnedThisCycle] =
    useState(false);

  useEffect(() => {
    setFileMutationWarnedThisCycle(false);
  }, [submissionId]);

  // Sorted questions — merged snapshot after upload when dynamic; never leak template before merge
  const sortedQuestions = useMemo(() => {
    if (!dynamicQuestionsEnabled) {
      return [...assignmentData.questions].sort((a, b) => a.order - b.order);
    }
    if (generatedQuestions?.length) {
      return [...generatedQuestions].sort((a, b) => a.order - b.order);
    }
    return [];
  }, [assignmentData.questions, generatedQuestions, dynamicQuestionsEnabled]);

  const questionOffset = fileUploadRequired ? 1 : 0;
  const totalSteps = sortedQuestions.length + questionOffset;
  const isOnFileUploadStep = fileUploadRequired && currentStepIndex === 0;
  const questionIndex = currentStepIndex - questionOffset;

  // Re-check attempts when navigating between questions. SWR will dedupe the
  // call so this is cheap.
  const revalidateAttempts = questionsWithAttemptsQuery.mutate;
  useEffect(() => {
    revalidateAttempts();
  }, [revalidateAttempts, currentStepIndex]);

  // Callback for assessment components to trigger re-check after new attempt
  const handleAttemptCreated = useCallback(() => {
    revalidateAttempts();
  }, [revalidateAttempts]);

  // Determine if all questions have attempts
  const allQuestionsHaveAttempts =
    questionsWithAttempts.size === sortedQuestions.length;

  // 0-based indices of questions that have at least one attempt (for questions-status dialog)
  const completedQuestionIndices = useMemo(
    () =>
      sortedQuestions
        .map((q, i) => i)
        .filter((i) => questionsWithAttempts.has(sortedQuestions[i].id)),
    [sortedQuestions, questionsWithAttempts]
  );

  const handleGoToQuestion = useCallback(
    (qIdx: number) => {
      const stepIdx = qIdx + questionOffset;
      setCurrentStepIndex(stepIdx);
      updateQuestionIndex(assignmentId, stepIdx, sessionUserId);
    },
    [assignmentId, questionOffset, sessionUserId]
  );

  // Activity tracking for assignment-level time
  // Uses ActivityTrackingContext for userId, classId, submissionId
  useActivityTracking({
    componentType: "assignment",
    componentId: assignmentId,
  });

  const handleAnswerSave = async (transcript: string) => {
    if (!assignmentData || !submissionId || isOnFileUploadStep) return;

    const currentQuestion = sortedQuestions[questionIndex];

    setAnswers((prev) => ({
      ...prev,
      [currentQuestion.id]: transcript,
    }));

    updateQuestionIndex(assignmentId, currentStepIndex, sessionUserId);
  };

  const handlePrevious = () => {
    if (currentStepIndex > 0) {
      const newIndex = currentStepIndex - 1;
      setCurrentStepIndex(newIndex);
      updateQuestionIndex(assignmentId, newIndex, sessionUserId);
    }
  };

  const handleNext = useCallback(() => {
    if (currentStepIndex < totalSteps - 1) {
      const newIndex = currentStepIndex + 1;
      setCurrentStepIndex(newIndex);
      updateQuestionIndex(assignmentId, newIndex, sessionUserId);
    } else {
      onComplete?.();
    }
  }, [assignmentId, currentStepIndex, onComplete, totalSteps, sessionUserId]);

  // No explicit submission needed - attempts are automatically saved
  // When student finishes last question, they can navigate back or close

  const handleLanguageChange = (newLanguage: string) => {
    setPreferredLanguage(newLanguage);
    if (onLanguageChange) {
      onLanguageChange(newLanguage);
    }
  };

  const resolveFileMutation = useCallback((ok: boolean) => {
    if (ok) {
      setFileMutationWarnedThisCycle(true);
    }
    fileMutationResolverRef.current?.(ok);
    fileMutationResolverRef.current = null;
    setFileMutationDialog(null);
  }, []);

  const guardFileMutation = useCallback(
    async (kind: "add" | "remove"): Promise<boolean> => {
      if (!dynamicQuestionsEnabled || !generatedQuestions?.length) {
        return true;
      }
      if (fileMutationWarnedThisCycle) {
        return true;
      }
      return new Promise<boolean>((resolve) => {
        fileMutationResolverRef.current = resolve;
        setFileMutationDialog(kind);
      });
    },
    [dynamicQuestionsEnabled, generatedQuestions, fileMutationWarnedThisCycle],
  );

  // Generate dynamic questions after file upload
  const triggerDynamicGeneration = useCallback(
    async (force: boolean) => {
      setIsGeneratingQuestions(true);
      setGenerateError(null);
      try {
        const res = await fetch("/api/generate-dynamic-questions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            submissionId,
            assignmentId: assignmentData.assignment_id,
            force,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(
            err.error || `Generation failed (${res.status})`,
          );
        }
        const data = (await res.json()) as {
          questions: Question[];
          generated_from_file_ids?: string[];
        };
        setGeneratedQuestions(data.questions);
        if (Array.isArray(data.generated_from_file_ids)) {
          onDynamicQuestionsSaved?.({
            questions: data.questions,
            generatedFromFileIds: data.generated_from_file_ids,
          });
        }
        setFileMutationWarnedThisCycle(false);
        // Advance to first question step explicitly — handleNext() is a no-op here
        // because totalSteps is still 1 until generatedQuestions is applied (empty assignment.questions).
        setCurrentStepIndex(questionOffset);
        updateQuestionIndex(assignmentId, questionOffset, sessionUserId);
      } catch (err) {
        console.error("Dynamic question generation failed:", err);
        setGenerateError(
          err instanceof Error ? err.message : "Failed to generate questions",
        );
      } finally {
        setIsGeneratingQuestions(false);
      }
    },
    [
      submissionId,
      assignmentData.assignment_id,
      assignmentId,
      questionOffset,
      onDynamicQuestionsSaved,
      sessionUserId,
    ],
  );

  const handleFileUploadNext = useCallback(() => {
    if (uploadedFiles.length === 0) {
      showWarningToast("Please upload the required files to continue.");
      return;
    }

    // Check if all files are processed
    const allProcessed = uploadedFiles.every(
      (f) => f.processing_status === "processed",
    );
    if (!allProcessed) {
      showWarningToast(
        "Please wait for all files to finish processing before continuing.",
      );
      return;
    }

    if (!dynamicQuestionsEnabled) {
      handleNext();
      return;
    }

    // If questions already generated, check snapshot / file set
    if (generatedQuestions?.length) {
      const snapshotMissing = !generatedFromFileIds?.length;
      if (snapshotMissing) {
        setShowRegenConfirm(true);
        return;
      }

      const currentFileIds = uploadedFiles
        .map((f) => f.id)
        .sort()
        .join(",");
      const previousFileIds = [...generatedFromFileIds].sort().join(",");

      if (currentFileIds !== previousFileIds) {
        // Add/remove already confirmed in FileUploadZone; regen without second prompt
        triggerDynamicGeneration(false);
        return;
      }

      handleNext();
      return;
    }

    // First time generation
    triggerDynamicGeneration(false);
  }, [
    uploadedFiles,
    dynamicQuestionsEnabled,
    generatedQuestions,
    generatedFromFileIds,
    handleNext,
    triggerDynamicGeneration,
  ]);

  const currentQuestion = isOnFileUploadStep ? null : sortedQuestions[questionIndex];
  const isLastQuestion = !isOnFileUploadStep && questionIndex === sortedQuestions.length - 1;

  const assessmentMode = assignmentData.assessment_mode ?? "voice";
  // In preview, integrity is relaxed: copy/paste is always allowed.
  const allowCopyPaste = previewMode
    ? true
    : getEffectiveAllowCopyPaste(assignmentData);

  const [fileSubmissionsContent, setFileSubmissionsContent] = useState<
    string | undefined
  >(undefined);

  useEffect(() => {
    if (!fileUploadRequired || !submissionId) return;
    if (fileUploadRequired && currentStepIndex === 0) return;
    let cancelled = false;

    async function fetchContent() {
      try {
        const res = await fetch(
          `/api/files/submission-content?submissionId=${encodeURIComponent(submissionId)}`,
        );
        if (!res.ok) return;
        const { content } = (await res.json()) as { content: string };
        if (!cancelled) setFileSubmissionsContent(content || undefined);
      } catch {
        /* non-critical -- prompts just won't include file content */
      }
    }

    fetchContent();
    return () => {
      cancelled = true;
    };
  }, [fileUploadRequired, submissionId, currentStepIndex]);

  const [tabTrackingActive, setTabTrackingActive] = useState(false);
  const [voiceMicPermissionPending, setVoiceMicPermissionPending] =
    useState(false);

  const { showTabWarning, dismissTabWarning, tabWarningQuota } =
    useTabLeaveTracking({
      submissionId,
      assignment: assignmentData,
      integrityAccessRevoked,
      // Preview disables tab-leave tracking entirely.
      active: previewMode ? false : tabTrackingActive,
      onAccessRevoked: onIntegrityAccessRevoked,
      suspendTabLeaveTracking: voiceMicPermissionPending,
    });

  return (
    <>
      <TabSwitchWarningDialog
        open={showTabWarning}
        quota={tabWarningQuota}
        onOpenChange={(open) => {
          if (!open) dismissTabWarning();
        }}
      />
      <div className="w-full space-y-6 rounded-md border bg-background p-4 sm:p-6 md:p-8">
      {/* Assignment Title and Language Selector */}
      <PageTitle
        title={assignmentData.title}
        badge={
          isComplete ? (
            <Pill purpose="contentCompleted" className="w-fit">
              Completed
            </Pill>
          ) : null
        }
      />

      {/* Instructions (markdown) - shown below the title */}
      {assignmentData.student_instructions && (
        <div className="mt-1">
          <MarkdownContent content={assignmentData.student_instructions} />
        </div>
      )}

      {/* Additional context is not shown as a separate student block; it is passed to AI prompts */}

      {/* Only when we cannot compare file snapshots (legacy rows); file changes use add/remove confirm */}
      {showRegenConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <Card className="max-w-md mx-4">
            <CardHeader>
              <CardTitle className="text-lg">Regenerate questions?</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Questions were already generated for this submission. Continuing
                will regenerate them from your current files and reset all your
                previous answers and scores.
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => setShowRegenConfirm(false)}
                >
                  Cancel
                </Button>
                <Button
                  onClick={() => {
                    setShowRegenConfirm(false);
                    triggerDynamicGeneration(true);
                  }}
                >
                  Regenerate Questions
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {fileMutationDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <Card className="max-w-md mx-4">
            <CardHeader>
              <CardTitle className="text-lg">
                {fileMutationDialog === "add"
                  ? "Add a file?"
                  : "Remove this file?"}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                You already have generated questions for this submission.
                {fileMutationDialog === "add"
                  ? " Adding a file means questions will need to be regenerated from your new set of files, which resets your previous answers and scores when you continue."
                  : " Removing a file means questions will need to be regenerated from your remaining files, which resets your previous answers and scores when you continue."}
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => resolveFileMutation(false)}
                >
                  Cancel
                </Button>
                <Button onClick={() => resolveFileMutation(true)}>
                  Continue
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Generating questions screen */}
      {isGeneratingQuestions ? (
        <Card className="w-full">
          <CardContent className="flex flex-col items-center justify-center py-16 space-y-4">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">
              Generating questions based on your submission...
            </p>
          </CardContent>
        </Card>
      ) : generateError ? (
        <Card className="w-full">
          <CardContent className="flex flex-col items-center justify-center py-16 space-y-4">
            <p className="text-sm text-destructive">{generateError}</p>
            <Button onClick={() => triggerDynamicGeneration(false)}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : /* File Upload Step (step 0) or Question Assessment */
      isOnFileUploadStep ? (
        <div className="space-y-2 w-full">
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">Upload Files</p>
          </div>
          <Card className="w-full">
            <CardHeader>
              <CardTitle className="text-lg">Upload Required Files</CardTitle>
            </CardHeader>
            <CardContent>
              {assignmentData.file_submission_config && (
                <FileUploadZone
                  submissionId={submissionId}
                  assignmentId={assignmentData.assignment_id}
                  config={assignmentData.file_submission_config}
                  existingFiles={uploadedFiles}
                  onFilesChanged={(files) => onUploadedFilesChanged?.(files)}
                  guardFileMutation={guardFileMutation}
                />
              )}
            </CardContent>
          </Card>
          {/* Upload step is never the final step; dynamic mode has no assignment.questions yet */}
          <AssessmentNavigation
            isFirstQuestion={true}
            isLastQuestion={false}
            onNext={handleFileUploadNext}
          />
        </div>
      ) : currentQuestion ? (
        <AssessmentShell
          key={currentQuestion.id}
          assessmentMode={assessmentMode}
          question={currentQuestion}
          language={preferredLanguage}
          assignmentId={assignmentData.assignment_id}
          submissionId={submissionId}
          questionNumber={questionIndex + 1}
          totalQuestions={sortedQuestions.length}
          onAnswerSave={handleAnswerSave}
          onPrevious={handlePrevious}
          onNext={handleNext}
          isFirstQuestion={currentStepIndex === 0}
          isLastQuestion={isLastQuestion}
          existingAnswer={answers[currentQuestion.id]}
          onLanguageChange={handleLanguageChange}
          languageLocked={assignmentData.lock_language ?? false}
          maxAttempts={previewMode ? undefined : assignmentData.max_attempts ?? 1}
          botPromptConfig={assignmentData.bot_prompt_config}
          contentItemId={contentItemId}
          showRubric={assignmentData.show_rubric ?? true}
          showRubricPoints={assignmentData.show_rubric_points ?? true}
          useStarDisplay={assignmentData.use_star_display ?? false}
          starScale={assignmentData.star_scale ?? 5}
          requireAllAttempts={assignmentData.require_all_attempts ?? false}
          allQuestionsHaveAttempts={allQuestionsHaveAttempts}
          questionsWithAttempts={questionsWithAttempts}
          completedQuestionIndices={completedQuestionIndices}
          onGoToQuestion={handleGoToQuestion}
          onAttemptCreated={handleAttemptCreated}
          onMarkedComplete={() => {
            isContentCompleteQuery.mutate(true, false);
          }}
          isComplete={isComplete}
          sharedContext={
            assignmentData.shared_context_enabled
              ? assignmentData.shared_context
              : undefined
          }
          evaluationPrompt={assignmentData.evaluation_prompt}
          experienceRatingEnabled={
            assignmentData.experience_rating_enabled ?? false
          }
          experienceRatingRequired={
            assignmentData.experience_rating_required ?? false
          }
          conversationFeedbackEnabled={assignmentData.conversation_feedback_enabled ?? true}
          feedbackRequiresApproval={
            assignmentData.feedback_requires_approval ?? false
          }
          allowCopyPaste={allowCopyPaste}
          onIntegrityAccessRevoked={onIntegrityAccessRevoked}
          onTabTrackingActiveChange={setTabTrackingActive}
          onVoiceMicPermissionRequestPendingChange={
            setVoiceMicPermissionPending
          }
          fileSubmissionsContent={fileSubmissionsContent}
          activityType={assignmentData.activity_type ?? "learning"}
          activityDefinitionSnapshot={
            assignmentData.activity_definition_snapshot
          }
          title={assignmentData.title}
          studentInstructions={assignmentData.student_instructions}
        />
      ) : null}
    </div>
    </>
  );
}

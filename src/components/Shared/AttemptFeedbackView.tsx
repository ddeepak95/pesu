"use client";

import type { RubricScore } from "@/types/submission";
import type { FeedbackDoc } from "@/types/feedbackDoc";
import { feedbackDocHasContent } from "@/types/feedbackDoc";
import { getScoreColor, getScoreBgColor, formatPoints } from "@/lib/utils/scoreDisplay";
import { FeedbackDocView } from "@/components/Shared/FeedbackDoc/FeedbackDocView";
import { RubricBreakdown } from "@/components/Shared/FeedbackDoc/RubricBreakdown";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { FeedbackAudioPlayer, type FeedbackPlayback } from "./FeedbackAudioPlayer";
import { feedbackNarrative } from "@/lib/feedbackSpeech";
import type { TtsConfig } from "@/lib/konvo-voice/speech/requestSpeechAudio";

export interface AttemptFeedbackViewProps {
  playback?: FeedbackPlayback;
  voice?: TtsConfig;
  score: number;
  maxScore: number;
  feedback?: string | null;
  /** Structured block document; when present it renders instead of plain `feedback`. */
  feedbackDoc?: FeedbackDoc | null;
  rubricScores?: RubricScore[] | null;
  useStarDisplay?: boolean;
  starScale?: number;
  /** When true, shows score summary block (e.g. for student panel). Teacher row omits it. */
  showScoreSummary?: boolean;
}

export function AttemptFeedbackView({
  voice,
  playback,
  score,
  maxScore,
  feedback,
  feedbackDoc,
  rubricScores,
  useStarDisplay = false,
  starScale = 5,
  showScoreSummary = false,
}: AttemptFeedbackViewProps) {
  const scorePercentage = maxScore > 0 ? (score / maxScore) * 100 : 0;

  const hasDoc = feedbackDocHasContent(feedbackDoc);
  const narrative = feedbackNarrative(feedbackDoc, feedback);
  const hasRubric = !!rubricScores && rubricScores.length > 0;
  const hasFeedback = hasDoc || feedback || hasRubric;

  if (!hasFeedback && !showScoreSummary) {
    return null;
  }

  return (
    <div className="space-y-3">
      {showScoreSummary && (
        <div
          className={`inline-flex px-5 py-2.5 rounded-lg ${getScoreBgColor(scorePercentage)}`}
        >
          <span
            className={`text-2xl font-bold ${getScoreColor(scorePercentage)}`}
          >
            {formatPoints(score)}/{formatPoints(maxScore)}
          </span>
          <span className="text-sm ml-2 text-muted-foreground">
            ({Math.round(scorePercentage)}%)
          </span>
        </div>
      )}

      {playback && narrative && (voice || playback.saved || playback.nativeAudio) && (
        <FeedbackAudioPlayer
          key={JSON.stringify([playback.attemptId, voice?.ttsModelId, voice?.language, narrative])}
          config={voice}
          text={narrative}
          playback={playback}
        />
      )}
      {hasDoc ? (
        <FeedbackDocView doc={feedbackDoc!} fallbackText={feedback} />
      ) : feedback ? (
        <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm">{feedback}</p>
      ) : null}
      {hasRubric && (
        <Accordion type="single" collapsible>
          <AccordionItem value="rubric" className="rounded-lg border">
            <AccordionTrigger className="px-4 py-3 text-sm font-medium hover:no-underline">
              Rubric breakdown
            </AccordionTrigger>
            <AccordionContent className="px-4 pb-4">
              <RubricBreakdown
                heading={null}
                rubricScores={rubricScores!}
                useStarDisplay={useStarDisplay}
                starScale={starScale}
              />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </div>
  );
}

import { z } from "zod";
import { resolveMeteredLive, type AiCallContext } from "./gateway";
import { evaluationInstructions, scoreEvaluation, type EvaluateSubmissionParams, type EvaluationOutput } from "./evaluateSubmission";
import { closingMessages } from "@/lib/multimodal/completion";
import { feedbackDocSchema } from "@/types/feedbackDoc";
import { pcmToWavArrayBuffer } from "@/lib/konvo-voice/speech/audioBufferToWav";

const assessment = z.object({
  rubric_scores: z.array(z.object({
    item: z.string(), points_earned: z.number(), points_possible: z.number(), feedback: z.string(),
  })),
  overall_feedback: z.string(),
  feedback_output: feedbackDocSchema.omit({ locale: true }),
});

export function matchingNarration(expected: string, transcript: string) {
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");
  return !!normalize(expected) && normalize(expected) === normalize(transcript);
}

export function validateLiveAssessment(args: unknown, rubric: EvaluateSubmissionParams["rubric"]) {
  const result = assessment.parse(args);
  if (result.rubric_scores.length !== rubric.length ||
      result.rubric_scores.some((score, i) => score.item.trim() !== rubric[i].item.trim() ||
        score.points_possible !== rubric[i].points || score.points_earned < 0 || score.points_earned > rubric[i].points) ||
      !result.feedback_output.blocks.some(block => block.content.trim())) {
    throw new Error("Incomplete Live assessment");
  }
  return scoreEvaluation(result, result.feedback_output, rubric);
}

// The grade is available at the tool call. Narration can finish independently
// without delaying the written result or invalidating an accepted assessment.
export async function startLiveEvaluation(
  context: AiCallContext,
  params: Omit<EvaluateSubmissionParams, "handle">,
) {
  const live = await resolveMeteredLive(context);
  if (!live.configuredForActivities || !params.turns?.length) throw new Error("Live unavailable");
  const { systemMessage, userMessageContent } = evaluationInstructions(params);
  const schema = z.toJSONSchema(assessment, { io: "input" });
  delete schema.$schema;
  let accept!: (grade: EvaluationOutput) => void;
  let reject!: (error: unknown) => void;
  const grade = new Promise<EvaluationOutput>((resolve, fail) => { accept = resolve; reject = fail; });
  let invocationId: string | null = null;
  let accepted: EvaluationOutput | undefined;
  const chunks: Buffer[] = [];
  const audio = live.run({
    call: {
      system: systemMessage +
        "\nUse submit_evaluation exactly once before any speech. Copy every rubric item exactly, in order. " +
        "After the tool succeeds, read only its readVerbatim text aloud exactly once, including headings. " +
        "Do not announce grades, tools, additional comments or greetings.",
      messages: closingMessages(params.turns, userMessageContent),
    },
    evaluation: {
      schema,
      accept(args) {
        accepted = validateLiveAssessment(args, params.rubric);
        accept(accepted);
        return accepted.overallFeedback;
      },
    },
    actions: [],
    silent: false,
    signal: AbortSignal.timeout(90000),
    onInvocation(id) { invocationId = id; },
    onAudio(chunk) { if (accepted) chunks.push(chunk); },
    onText() {},
    async onTranscript() {},
  }).then(result => {
    if (!accepted) throw new Error("Live did not submit a grade");
    if (!chunks.length || !matchingNarration(accepted.overallFeedback, result.output)) return null;
    return new Uint8Array(pcmToWavArrayBuffer(Buffer.concat(chunks), 24000));
  }).catch(error => {
    if (!accepted) reject(error);
    else console.warn("Live feedback narration unavailable");
    return null;
  });
  const result = await grade;
  return { result, audio, meta: live.meta, invocationId };
}

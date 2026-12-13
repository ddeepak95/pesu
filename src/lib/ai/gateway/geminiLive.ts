import "server-only";

import { loadConversationCatalog } from "@/lib/ai/catalog/buildEffectiveRuntime";
import { resolveCreditContext } from "@/lib/ai/metering/quota";
import {
  completeAiInvocation,
  startAiInvocation,
  scheduleFailAiInvocation,
} from "@/lib/ai/logging/recordInvocation";
import { AiNotConfiguredError } from "@/lib/ai/credentials/resolve";
import type { AiCallContext } from "./model";
import { GEMINI_LIVE_MODEL } from "@/lib/multimodal/conversationMode";
import { runGeminiLiveTurn } from "./geminiLiveTransport";

export async function resolveMeteredLive(context: AiCallContext) {
  const [runtime, credit] = await Promise.all([
    loadConversationCatalog(context.classDbId),
    resolveCreditContext(context),
  ]);
  const apiKey = runtime.providerApiKeys.google;
  if (!apiKey) throw new AiNotConfiguredError();
  const meta = {
    provider: "google",
    modelId: GEMINI_LIVE_MODEL,
    keySource: "platform" as const,
  };
  return {
    meta,
    async run(
      input: Omit<
        Parameters<typeof runGeminiLiveTurn>[0],
        "apiKey" | "onTranscript"
      > & {
        onTranscript: (
          text: string,
          invocationId: string | null,
        ) => Promise<void>;
      },
    ) {
      const started = Date.now();
      const invocationId = await startAiInvocation({
        ...context,
        ...credit,
        classId: context.classDbId,
        appFunctionKey: "realtime_dialogue",
        usageType: "realtime_dialogue",
        model: meta,
        sdkRequest: {
          system: input.call.system,
          messages: input.call.messages.map((message) => ({
            ...message,
            content:
              typeof message.content === "string"
                ? message.content
                : "[audio attached]",
          })),
        },
      });
      try {
        const result = await runGeminiLiveTurn({
          ...input,
          apiKey,
          onTranscript: (text) => input.onTranscript(text, invocationId),
        });
        if (invocationId) {
          const totals = result.usage.reduce(
            (sum, u) => ({
              promptTokens: sum.promptTokens + (u.promptTokenCount ?? 0),
              completionTokens:
                sum.completionTokens +
                (u.responseTokenCount ?? 0) +
                (u.thoughtsTokenCount ?? 0),
              totalTokens: sum.totalTokens + (u.totalTokenCount ?? 0),
              audioInputTokens:
                sum.audioInputTokens +
                (u.promptTokensDetails?.find((t) => t.modality === "AUDIO")
                  ?.tokenCount ?? 0),
              audioOutputTokens:
                sum.audioOutputTokens +
                (u.responseTokensDetails?.find((t) => t.modality === "AUDIO")
                  ?.tokenCount ?? 0),
              reasoningTokens:
                sum.reasoningTokens + (u.thoughtsTokenCount ?? 0),
            }),
            {
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              audioInputTokens: 0,
              audioOutputTokens: 0,
              reasoningTokens: 0,
            },
          );
          const {
            promptTokens,
            completionTokens,
            totalTokens,
            ...tokenDetails
          } = totals;
          await completeAiInvocation(
            invocationId,
            {
              sdkResponse: {
                output: result.output,
                transcript: result.transcript,
                action: result.action,
                endConversation: result.endConversation,
                usageMetadata: result.usage,
              },
              usage: { promptTokens, completionTokens, totalTokens },
              tokenDetails,
              sessionMs: Date.now() - started,
              metricSource: "measured",
            },
            started,
          );
        }
        return { ...result, invocationId };
      } catch (error) {
        if (invocationId)
          scheduleFailAiInvocation(invocationId, error, started);
        throw error;
      }
    },
  };
}

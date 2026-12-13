import "server-only";

import { loadConversationCatalog } from "@/lib/ai/catalog/buildEffectiveRuntime";
import { resolveCreditContext } from "@/lib/ai/metering/quota";
import {
  completeAiInvocation,
  failAiInvocation,
  startAiInvocation,
  scheduleFailAiInvocation,
} from "@/lib/ai/logging/recordInvocation";
import { AiNotConfiguredError } from "@/lib/ai/credentials/resolve";
import type { AiCallContext } from "./model";
import { GEMINI_LIVE_MODEL } from "@/lib/multimodal/conversationMode";
import { runRealtimeSession } from "./realtimeSession";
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
    configuredForActivities: runtime.functions.realtime_dialogue?.modelId === GEMINI_LIVE_MODEL,
    async runSession(input: Omit<Parameters<typeof runRealtimeSession>[0], "usage" | "onProviderStart" | "apiKey" | "persist"> & {
      persist: (id: string, role: "student" | "assistant", text: string, invocationId: string | null) => Promise<void>;
    }) {
      let invocationId: string | null = null;
      let started = 0;
      const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
      const details = { audioInputTokens: 0, audioOutputTokens: 0, reasoningTokens: 0 };
      let failure: unknown;
      try {
        await runRealtimeSession({
          ...input, apiKey,
          persist: (id, role, text) => input.persist(id, role, text, invocationId),
          async onProviderStart() {
            started = Date.now();
            invocationId = await startAiInvocation({ ...context, ...credit, classId: context.classDbId, model: meta,
              appFunctionKey: "realtime_dialogue", usageType: "realtime_dialogue", sdkRequest: { system: input.system, actions: input.actions } });
          },
          usage(record) {
            usage.promptTokens += record.promptTokenCount ?? 0;
            usage.completionTokens += (record.responseTokenCount ?? 0) + (record.thoughtsTokenCount ?? 0);
            usage.totalTokens += record.totalTokenCount ?? 0;
            details.reasoningTokens += record.thoughtsTokenCount ?? 0;
            details.audioInputTokens += record.promptTokensDetails?.find(t => t.modality === "AUDIO")?.tokenCount ?? 0;
            details.audioOutputTokens += record.responseTokensDetails?.find(t => t.modality === "AUDIO")?.tokenCount ?? 0;
          },
        });
      } catch (error) {
        failure = error;
        throw error;
      } finally {
        if (invocationId && failure && !usage.totalTokens) await failAiInvocation(invocationId, failure, started);
        else if (invocationId) await completeAiInvocation(invocationId, { sdkResponse: { ended: failure ? "disconnected" : "closed" }, usage,
          tokenDetails: details, sessionMs: Date.now() - started, metricSource: "measured" }, started);
      }
    },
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

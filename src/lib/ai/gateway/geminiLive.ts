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
import { issueBrowserToken, type BrowserSetup } from "./browserLive";
import { createServiceRoleClient } from "@/lib/supabase-server";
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
    configuredForActivities:
      runtime.functions.realtime_dialogue?.modelId === GEMINI_LIVE_MODEL,
    async authorizeBrowser(options: BrowserSetup, resume?: string) {
      const token = await issueBrowserToken(apiKey, options, resume);
      const invocationId = await startAiInvocation({
        ...context,
        ...credit,
        classId: context.classDbId,
        model: meta,
        appFunctionKey: "realtime_dialogue",
        usageType: "realtime_dialogue",
        sdkRequest: {
          system: options.system,
          actions: options.actions,
          transport: "browser",
        },
      });
      return { ...token, invocationId };
    },
    async finishBrowser(
      id: string,
      record: {
        input: number;
        output: number;
        thinking: number;
        audioIn: number;
        audioOut: number;
      },
    ) {
      // Claim this attempt's invocation before metering, including on repeated close requests.
      const db = createServiceRoleClient();
      const { data, error } = await db
        .from("ai_invocations")
        .update({ completed_at: new Date().toISOString() })
        .eq("id", id)
        .eq("attempt_id", context.attemptId)
        .eq("session_id", context.sessionId)
        .eq("usage_type", "realtime_dialogue")
        .is("completed_at", null)
        .select("started_at")
        .maybeSingle();
      if (error) throw error;
      if (!data) return;
      const started = Date.parse(data.started_at);
      const sessionMs = Math.max(0, Date.now() - started);
      // Browser-forwarded usage is an estimate. Limit the exposure of a single
      // report using elapsed server time, including headroom for repeated context.
      const seconds = Math.ceil(sessionMs / 1000);
      const plausible =
        record.audioIn <= record.input &&
        record.audioOut <= record.output &&
        record.input <= 32768 + 2048 * seconds &&
        record.output + record.thinking <= 4096 + 256 * seconds;
      await completeAiInvocation(
        id,
        {
          sdkResponse: { transport: "browser", usageAccepted: plausible },
          usage: plausible
            ? {
                promptTokens: record.input,
                completionTokens: record.output + record.thinking,
                totalTokens: record.input + record.output + record.thinking,
              }
            : undefined,
          tokenDetails: plausible
            ? {
                audioInputTokens: record.audioIn,
                audioOutputTokens: record.audioOut,
                reasoningTokens: record.thinking,
              }
            : undefined,
          metricSource: "estimated",
          sessionMs,
        },
        started,
      );
    },
    async run(
      input: Omit<
        Parameters<typeof runGeminiLiveTurn>[0],
        "apiKey" | "onTranscript"
      > & {
        onInvocation?: (id: string | null) => void;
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
        input.onInvocation?.(invocationId);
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

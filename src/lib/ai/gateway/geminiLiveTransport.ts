import WebSocket from "ws";
import { z } from "zod";
import {
  actionInputSchema,
  type ActionInput,
} from "@/lib/multimodal/actions/schema";
import type { ActionKind } from "@/lib/multimodal/actions/types";
import type { ResolvedMultimodalTurnCall } from "./turnStream";

import { GEMINI_LIVE_MODEL } from "@/lib/multimodal/conversationMode";

export const geminiLiveEndpoint =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

interface LiveUsage {
  promptTokenCount?: number;
  responseTokenCount?: number;
  totalTokenCount?: number;
  thoughtsTokenCount?: number;
  promptTokensDetails?: { modality: string; tokenCount: number }[];
  responseTokensDetails?: { modality: string; tokenCount: number }[];
}

interface LiveEvent {
  setupComplete?: object;
  error?: { message: string };
  usageMetadata?: LiveUsage;
  serverContent?: {
    inputTranscription?: { text?: string; finished?: boolean };
    interimInputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: { parts?: { inlineData?: { data: string } }[] };
    turnComplete?: boolean;
  };
  toolCall?: {
    functionCalls: {
      id: string;
      name: string;
      args?: Record<string, unknown>;
    }[];
  };
}

export function liveToolDeclarations(actions: ActionKind[]) {
  const declarations: Record<string, unknown>[] = [
    {
      name: "end_conversation",
      description: "Finish the activity after delivering the closing reply.",
    },
  ];
  for (const schema of actionInputSchema.options) {
    const kind = schema.shape.kind.value;
    if (!actions.includes(kind)) continue;
    const parameters = z.toJSONSchema(
      z.object(
        Object.fromEntries(
          Object.entries(schema.shape).filter(([key]) => key !== "kind"),
        ),
      ),
      { io: "input" },
    );
    delete parameters.$schema;
    declarations.push({
      name: kind,
      description: "Request this activity card once.",
      parametersJsonSchema: parameters,
    });
  }
  return declarations;
}

export async function runGeminiLiveTurn(
  input: {
    apiKey: string;
    call: Pick<ResolvedMultimodalTurnCall, "system" | "messages">;
    actions: ActionKind[];
    evaluation?: {
      schema: Record<string, unknown>;
      accept: (args: unknown) => string;
    };
    candidates?: string[];
    silent: boolean;
    signal: AbortSignal;
    onTranscript?: (text: string) => Promise<void>;
    onTranscriptPreview?: (text: string) => void;
    onText: (text: string) => void;
    onAudio: (pcm: Buffer) => void;
  },
  connect = (key: string) =>
    new WebSocket(geminiLiveEndpoint, {
      headers: { "x-goog-api-key": key },
      handshakeTimeout: 12000,
    }),
) {
  const history = input.call.messages.slice(0, -1);
  const latest = input.call.messages.at(-1)!.content;
  const declarations = input.evaluation ? [{
    name: "submit_evaluation",
    description: "Submit the complete rubric and feedback before speaking.",
    parametersJsonSchema: input.evaluation.schema,
  }] : liveToolDeclarations(input.actions);
  let narration: string | undefined;
  if (input.candidates?.length) {
    declarations.push({
      name: "select_transcript",
      description: "Select the coherent reading before replying.",
      parameters: {
        type: "OBJECT",
        properties: { index: { type: "INTEGER" } },
        required: ["index"],
      },
    });
  }
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(90000)]);
  signal.throwIfAborted();
  let transcript = "";
  let action: ActionInput | null = null;
  let endConversation = false;
  let requestedSpokenReply = false;
  let usage: LiveUsage = {};
  const completedUsage: LiveUsage[] = [];
  let output = "";
  let receivedAudio = false;
  let transcriptReady = typeof latest === "string" && !input.candidates?.length;
  let transcriptSaved = transcriptReady;
  const pendingOutput: (() => void)[] = [];
  function deliver(fn: () => void) {
    if (transcriptReady) fn();
    else pendingOutput.push(fn);
  }
  function releaseOutput() {
    transcriptReady = true;
    for (const emit of pendingOutput.splice(0)) emit();
  }
  async function finishTranscript() {
    if (transcriptSaved) return;
    const text = transcript.trim() || input.candidates?.[0];
    if (!text) return;
    transcript = text;
    transcriptSaved = true;
    await input.onTranscript?.(text);
    releaseOutput();
  }
  await new Promise<void>((resolve, reject) => {
    const socket = connect(input.apiKey);
    const send = (payload: unknown) => socket.send(JSON.stringify(payload));
    let settled = false;
    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (socket.readyState === WebSocket.OPEN) socket.close();
      else if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
      if (error) reject(error);
      else resolve();
    }
    const abort = () =>
      finish(new Error("Live conversation interrupted or timed out."));
    signal.addEventListener("abort", abort, { once: true });
    socket.on("error", (error) => finish(error));
    socket.on("close", (code) =>
      finish(
        new Error(
          "Live connection closed before the turn completed (" + code + ").",
        ),
      ),
    );
    socket.on("open", () =>
      send({
        setup: {
          model: "models/" + GEMINI_LIVE_MODEL,
          generationConfig: { responseModalities: ["AUDIO"] },
          systemInstruction: {
            parts: [
              {
                text:
                  input.evaluation ? input.call.system : input.call.system +
                  "\nSpeak your reply aloud. Use the provided tools for activity controls." +
                  (input.silent
                    ? " This is a silent turn. Issue only the requested activity tool call."
                    : "") +
                  (input.candidates?.length
                    ? " Use select_transcript with zero-based index before answering."
                    : ""),
              },
            ],
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: { slidingWindow: {} },
          realtimeInputConfig: {
            automaticActivityDetection: { disabled: true },
          },
          ...(history.length
            ? { historyConfig: { initialHistoryInClientContent: true } }
            : {}),
          tools: [{ functionDeclarations: declarations }],
        },
      }),
    );
    let processing = Promise.resolve();
    socket.on("message", (raw) => {
      // A transcript write can await the database. Keep later audio and turn
      // completion in wire order while that write is pending.
      processing = processing
        .then(async () => {
          if (settled) return;
          const event = JSON.parse(raw.toString()) as LiveEvent;
          if (event.error) throw new Error(event.error.message);
          if (event.setupComplete) {
            if (history.length)
              send({
                clientContent: {
                  turnComplete: true,
                  turns: history.map((message) => ({
                    role: message.role === "assistant" ? "model" : "user",
                    parts: [{ text: message.content }],
                  })),
                },
              });
            send({ realtimeInput: { activityStart: {} } });
            if (typeof latest === "string")
              send({ realtimeInput: { text: latest } });
            else {
              const pcm = Buffer.from(latest[0].data, "base64");
              for (let start = 0; start < pcm.length; start += 3200) {
                send({
                  realtimeInput: {
                    audio: {
                      mimeType: "audio/pcm;rate=16000",
                      data: pcm
                        .subarray(start, start + 3200)
                        .toString("base64"),
                    },
                  },
                });
              }
            }
            send({ realtimeInput: { activityEnd: {} } });
          }
          if (event.usageMetadata) usage = event.usageMetadata;
          const content = event.serverContent;
          transcript += content?.inputTranscription?.text ?? "";
          if (!transcriptSaved && !input.candidates?.length &&
              (content?.inputTranscription?.text || content?.interimInputTranscription?.text)) {
            input.onTranscriptPreview?.(transcript + (content.interimInputTranscription?.text ?? ""));
          }
          if (content?.inputTranscription?.finished) await finishTranscript();
          else if (!transcriptReady && transcript.trim()) releaseOutput();
          if (input.evaluation && !narration && content?.modelTurn?.parts?.some(p => p.inlineData)) {
            throw new Error("Unexpected speech before grading.");
          }
          if (content?.outputTranscription?.text && (!input.evaluation || narration)) {
            output += content.outputTranscription.text;
            const delta = content.outputTranscription.text;
            deliver(() => input.onText(delta));
          }
          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData) {
              receivedAudio = true;
              const chunk = Buffer.from(part.inlineData.data, "base64");
              deliver(() => input.onAudio(chunk));
            }
          }
          if (event.toolCall) {
            const functionResponses = event.toolCall.functionCalls.map(
              ({ id, name, args }) => {
                if (input.evaluation) {
                  if (name !== "submit_evaluation" || narration) throw new Error("Unexpected grading tool.");
                  narration = input.evaluation.accept(args);
                  return { id, name, response: { accepted: true, readVerbatim: narration } };
                }
                if (name === "end_conversation") endConversation = true;
                else if (name === "select_transcript" && input.candidates) {
                  const index = args?.index;
                  if (typeof index !== "number" || !input.candidates[index])
                    throw new Error("Invalid transcript selection.");
                  transcript = input.candidates[index];
                } else {
                  const parsed = actionInputSchema.parse({
                    ...args,
                    kind: name,
                  });
                  if (!input.actions.includes(parsed.kind))
                    throw new Error("Unavailable activity action.");
                  action ??= parsed;
                }
                return { id, name, response: { accepted: true } };
              },
            );
            if (input.candidates && transcript) await finishTranscript();
            send({ toolResponse: { functionResponses } });
          }
          if (content?.turnComplete) {
            await finishTranscript();
            // Selection can consume a model turn with only a tool call. The
            // learner still needs a spoken reply to their selected utterance.
            if (
              (input.candidates?.length || narration) &&
              !receivedAudio &&
              !output &&
              !action &&
              !requestedSpokenReply
            ) {
              requestedSpokenReply = true;
              completedUsage.push(usage);
              usage = {};
              send({ realtimeInput: { activityStart: {} } });
              send({
                realtimeInput: {
                  text: narration ? "Read the accepted readVerbatim text aloud now." : "The transcript selection is complete. Reply aloud to the selected learner utterance now.",
                },
              });
              send({ realtimeInput: { activityEnd: {} } });
            } else {
              finish();
            }
          }
        })
        .catch((error) => {
          finish(
            error instanceof Error
              ? error
              : new Error("Invalid Gemini Live event."),
          );
        });
    });
  }).catch(async (error) => {
    if (transcript.trim() && !transcriptSaved) await finishTranscript();
    throw error;
  });
  if (
    !output.trim() &&
    !action &&
    (typeof latest === "string" || transcript.trim())
  ) {
    throw new Error("Gemini Live completed the turn without a reply.");
  }
  if (!input.silent && output.trim() && !receivedAudio)
    throw new Error("Gemini Live returned a transcript without speech.");
  if (input.silent && input.actions.length && !action)
    throw new Error("Gemini Live did not request the activity card.");
  return {
    transcript,
    output,
    action: action as ActionInput | null,
    endConversation,
    usage: [...completedUsage, usage],
  };
}

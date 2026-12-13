import "server-only";
import WebSocket from "ws";
import { GEMINI_LIVE_MODEL } from "@/lib/multimodal/conversationMode";
import {
  actionInputSchema,
  type ActionInput,
} from "@/lib/multimodal/actions/schema";
import type { ActionKind } from "@/lib/multimodal/actions/types";
import {
  geminiLiveEndpoint,
  liveToolDeclarations,
} from "./geminiLiveTransport";

type Role = "student" | "assistant";
type ToolCall = { name: string; id: string; args?: Record<string, unknown> };
interface ProviderEvent {
  setupComplete?: object;
  error?: { message: string };
  sessionResumptionUpdate?: { resumable: boolean; newHandle?: string };
  goAway?: object;
  toolCall?: { functionCalls: ToolCall[] };
  usageMetadata?: {
    promptTokenCount?: number;
    responseTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
    promptTokensDetails?: { modality: string; tokenCount: number }[];
    responseTokensDetails?: { modality: string; tokenCount: number }[];
  };
  serverContent?: {
    inputTranscription?: { text?: string; finished?: boolean };
    interimInputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: { parts?: { inlineData?: { data: string } }[] };
    interrupted?: boolean;
    turnComplete?: boolean;
  };
}
interface SessionOptions {
  textEnabled: boolean;
  attemptId: string;
  apiKey: string;
  onProviderStart: () => Promise<void>;
  system: string;
  actions: ActionKind[];
  history: { role: Role; content: string }[];
  signal: AbortSignal;
  emit: (event: Record<string, unknown>) => void;
  persist: (id: string, role: Role, content: string) => Promise<void>;
  action: (action: ActionInput, messageId: string) => Promise<void>;
  answer: (id: string, index: number) => Promise<string | null>;
  retrieve?: (question: string) => Promise<string>;
  usage: (metadata: NonNullable<ProviderEvent["usageMetadata"]>) => void;
}

export async function runRealtimeSession(options: SessionOptions) {
  const { emit } = options;
  const relay = new WebSocket(
    process.env.REALTIME_RELAY_INTERNAL_URL ?? "ws://127.0.0.1:3011/host",
    {
      headers: {
        authorization: "Bearer " + (process.env.REALTIME_RELAY_SECRET ?? ""),
        "x-attempt-id": options.attemptId,
      },
      handshakeTimeout: 8000,
    },
  );
  let provider: WebSocket | undefined;
  let ready = false;
  let resume: string | undefined;
  let reconnects = 0;
  let closing = false;
  let learner = "";
  let reply = "";
  let studentId = crypto.randomUUID();
  let tutorId = crypto.randomUUID();
  let closingReply = false;
  let typed = false;
  let latestUsage: ProviderEvent["usageMetadata"];
  let chain = Promise.resolve();
  const completedTools = new Map<string, Record<string, unknown>>();
  const pendingCards = new Set<Promise<void>>();
  const send = (payload: unknown) => provider?.send(JSON.stringify(payload));
  async function saveStudent() {
    if (!learner.trim()) return;
    await options.persist(studentId, "student", learner);
    emit({
      type: "message",
      role: "student",
      id: studentId,
      ...(typed ? {} : { beforeId: tutorId }),
      content: learner,
      final: true,
      typed,
    });
    studentId = crypto.randomUUID();
    learner = "";
    typed = false;
  }
  async function finishTurn(interrupted: boolean) {
    await saveStudent();
    if (reply.trim()) {
      await options.persist(tutorId, "assistant", reply);
      emit({
        type: "message",
        role: "assistant",
        id: tutorId,
        content: reply,
        final: true,
        interrupted,
      });
    }
    if (latestUsage) options.usage(latestUsage);
    latestUsage = undefined;
    tutorId = crypto.randomUUID();
    reply = "";
  }
  let finish!: (error?: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    finish = (error) => {
      if (!closing) {
        closing = true;
        if (error) reject(error);
        else resolve();
      }
    };
  });
  function queue(task: () => Promise<void>) {
    chain = chain.then(task).catch((error) => finish(error));
  }
  async function onProvider(event: ProviderEvent) {
    if (event.error) throw new Error(event.error.message);
    if (event.setupComplete) {
      ready = true;
      emit({ type: "ready" });
      if (!resume) {
        const turns = options.history.map((m) => ({
          role: m.role === "student" ? "user" : "model",
          parts: [{ text: m.content }],
        }));
        if (turns.length) {
          // Commit the saved history as the initial context before opening
          // the microphone. A greeting originally followed the Begin turn.
          if (turns[0].role === "model") {
            turns.unshift({ role: "user", parts: [{ text: "Begin the activity." }] });
          }
          send({ clientContent: { turns, turnComplete: true } });
        } else {
          send({ clientContent: { turns: [{ role: "user", parts: [{ text: "Begin the activity." }] }], turnComplete: true } });
        }
      }
    }
    if (event.sessionResumptionUpdate)
      resume = event.sessionResumptionUpdate.resumable
        ? event.sessionResumptionUpdate.newHandle
        : undefined;
    if (event.usageMetadata) latestUsage = event.usageMetadata;
    const content = event.serverContent;
    if (content?.interrupted) {
      emit({ type: "interrupt" });
      await finishTurn(true);
    }
    if (content?.inputTranscription?.text) {
      learner += content.inputTranscription.text;
      emit({
        type: "message",
        id: studentId,
        role: "student",
        content: learner,
        beforeId: tutorId,
      });
    }
    if (content?.interimInputTranscription?.text && !content.inputTranscription?.finished) {
      emit({ type: "student_preview", id: studentId, beforeId: tutorId,
        content: learner + content.interimInputTranscription.text });
    }
    if (content?.inputTranscription?.finished) await saveStudent();
    if (content?.outputTranscription?.text) {
      reply += content.outputTranscription.text;
      emit({ type: "message", id: tutorId, role: "assistant", content: reply });
    }
    for (const part of content?.modelTurn?.parts ?? []) {
      if (part.inlineData)
        emit({ type: "audio", id: tutorId, data: part.inlineData.data });
    }
    for (const call of event.toolCall?.functionCalls ?? []) {
      let response = completedTools.get(call.id);
      if (!response) {
        response = { accepted: true };
        if (call.name === "end_conversation") closingReply = true;
        else if (call.name === "lookup_document" && options.retrieve) {
          response = {
            passages: await options.retrieve(
              String(call.args?.question ?? learner),
            ),
          };
        } else {
          const action = actionInputSchema.parse({
            ...call.args,
            kind: call.name,
          });
          if (!options.actions.includes(action.kind))
            throw new Error("Unavailable activity action.");
          await options.persist(tutorId, "assistant", reply || "â€¦");
          const card = options.action(action, tutorId);
          if (action.kind === "mcq") {
            // The tool acknowledges a card request. Its payload goes directly
            // to the learner, so generation needn't hold up queued tutor audio.
            pendingCards.add(card);
            void card.then(
              () => pendingCards.delete(card),
              (error) => {
                pendingCards.delete(card);
                finish(error);
              },
            );
          } else {
            await card;
          }
        }
        completedTools.set(call.id, response);
      }
      send({
        toolResponse: {
          functionResponses: [{
            id: call.id,
            name: call.name,
            response,
            ...(call.name === "mcq" ? { scheduling: "SILENT" } : {}),
          }],
        },
      });
    }
    if (content?.turnComplete) {
      await finishTurn(false);
      if (closingReply) {
        emit({ type: "completed" });
        finish();
      }
    }
    if (event.goAway && resume) provider?.close();
  }
  function connect() {
    const ws = new WebSocket(geminiLiveEndpoint, {
      headers: { "x-goog-api-key": options.apiKey },
      handshakeTimeout: 12000,
    });
    provider = ws;
    ws.on("open", () => {
      const declarations = liveToolDeclarations(options.actions);
      const mcq = declarations.find(tool => tool.name === "mcq");
      if (mcq) mcq.behavior = "NON_BLOCKING";
      if (options.retrieve)
        declarations.push({
          name: "lookup_document",
          description:
            "Retrieve approved document passages before answering a document question.",
          parameters: {
            type: "OBJECT",
            properties: { question: { type: "STRING" } },
            required: ["question"],
          },
        });
      send({
        setup: {
          model: "models/" + GEMINI_LIVE_MODEL,
          generationConfig: { responseModalities: ["AUDIO"] },
          systemInstruction: { parts: [{ text: options.system + (options.actions.includes("mcq")
            ? "\nWhen presenting a multiple-choice question, finish your brief spoken introduction before calling the mcq tool. The card will appear separately. Wait for the learner's selection."
            : "") }] },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          ...(!resume && options.history.length ? { historyConfig: { initialHistoryInClientContent: true } } : {}),
          sessionResumption: resume ? { handle: resume } : {},
          contextWindowCompression: { slidingWindow: {} },
          tools: [{ functionDeclarations: declarations }],
        },
      });
    });
    ws.on("message", (raw) =>
      queue(() => onProvider(JSON.parse(raw.toString()))),
    );
    ws.on("error", () => {
      /* close follows and handles resumption */
    });
    ws.on("close", () =>
      queue(async () => {
        if (closing) return;
        ready = false;
        if (resume && reconnects++ < 3) {
          emit({ type: "reconnecting" });
          connect();
        } else
          finish(
            new Error(
              "The Live connection closed. Reconnect to continue this attempt.",
            ),
          );
      }),
    );
  }
  const stop = () => finish();
  options.signal.addEventListener("abort", stop, { once: true });
  relay.on("error", () =>
    finish(new Error("Realtime audio relay is unavailable.")),
  );
  relay.on("close", () =>
    finish(new Error("Audio connection closed. Reconnect to continue.")),
  );
  relay.on("message", (raw, binary) => {
    if (closing) return;
    if (binary) {
      if (ready && provider?.readyState === WebSocket.OPEN) {
        if (provider.bufferedAmount > 524288)
          return finish(new Error("Audio connection is too slow."));
        send({
          realtimeInput: {
            audio: {
              mimeType: "audio/pcm;rate=16000",
              data: Buffer.from(raw as Buffer).toString("base64"),
            },
          },
        });
      }
      return;
    }
    queue(async () => {
      const e = JSON.parse(raw.toString());
      if (e.type === "ticket") emit({ type: "ticket", ticket: e.ticket });
      if (e.type === "attached" && !provider) {
        await options.onProviderStart();
        if (!closing) connect();
      }
      if (e.type === "attached" && ready) emit({ type: "ready" });
      if (e.type === "end") finish();
      if (
        e.type === "answer" &&
        ready &&
        typeof e.id === "string" &&
        Number.isInteger(e.index)
      ) {
        const text = await options.answer(e.id, e.index);
        if (text)
          send({
            clientContent: {
              turns: [{ role: "user", parts: [{ text }] }],
              turnComplete: true,
            },
          });
      }
      if (e.type === "mute" && ready)
        send({ realtimeInput: { audioStreamEnd: true } });
      if (
        e.type === "text" &&
        options.textEnabled &&
        ready &&
        typeof e.text === "string" &&
        e.text.trim()
      ) {
        await saveStudent();
        learner = e.text.trim().slice(0, 12000);
        typed = true;
        const text = learner;
        await saveStudent();
        send({
          clientContent: {
            turns: [{ role: "user", parts: [{ text }] }],
            turnComplete: true,
          },
        });
      }
    });
  });
  if (options.signal.aborted) stop();
  try {
    await done;
  } finally {
    ready = false;
    provider?.close();
    relay.close();
    options.signal.removeEventListener("abort", stop);
    await chain;
    await Promise.allSettled(pendingCards);
    await finishTurn(true);
  }
}

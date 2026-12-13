import { directCardId } from "./directCardId";
import { actionInputSchema, type ActionInput } from "./actions/schema";
import type { ActionKind, ActionPayload } from "./actions/types";
import type { ChatDisplayMessage } from "@/components/Shared/KonvoVoice/ContentBox";

export type Role = "student" | "assistant";
export type LiveEvent =
  | { type: "history"; messages: ChatDisplayMessage[] }
  | { type: "ready" | "interrupt" | "completed" | "reconnecting" }
  | { type: "audio"; id: string; data: string }
  | { type: "student_preview"; id: string; beforeId: string; content: string }
  | {
      type: "message";
      id: string;
      role: Role;
      content: string;
      final?: boolean;
      beforeId?: string;
      interrupted?: boolean;
      typed?: boolean;
    }
  | {
      type: "action_start";
      id: string;
      chatMessageId: string;
      kind: ActionKind;
      input: ActionInput;
    }
  | { type: "action_payload"; id: string; data: ActionPayload }
  | { type: "action_error"; id: string; error: string }
  | { type: "error"; error: string };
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

interface Result {
  token?: string;
  model?: string;
  lease?: string;
  history?: ChatDisplayMessage[];
  passages?: string;
  text?: string;
  events?: LiveEvent[];
}
export interface DirectControls {
  audio(frame: ArrayBuffer): boolean;
  text(text: string): void;
  answer(id: string, index: number): void;
  mute(): void;
  end(): void;
}
export function directConversation(
  params: {
    attemptId: string;
    sessionId: string;
    submissionId: string;
    language: string;
    supportLanguage?: string;
    fileSubmissionsContent?: string;
  },
  signal: AbortSignal,
  emit: (event: LiveEvent) => void,
) {
  async function request(command: Record<string, unknown>): Promise<Result> {
    const response = await fetch("/api/multimodal/realtime", {
      method: "POST",
      keepalive: command.type === "usage",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...params,
        fileSubmissionsContent:
          command.type === "open" ? params.fileSubmissionsContent : undefined,
        lease,
        command,
      }),
      signal:
        command.type === "open"
          ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
          : AbortSignal.timeout(90000),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || "Realtime request failed.");
    return result;
  }
  let history: ChatDisplayMessage[] = [];
  let lease: string | undefined;
  const totals = { input: 0, output: 0, thinking: 0, audioIn: 0, audioOut: 0 };
  let provider: WebSocket | null = null;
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
  const send = (payload: unknown) => {
    if (provider?.readyState === WebSocket.OPEN)
      provider.send(JSON.stringify(payload));
  };
  async function saveStudent() {
    if (!learner.trim()) return;
    await request({
      type: "message",
      id: studentId,
      role: "student",
      content: learner,
    });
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
      await request({
        type: "message",
        id: tutorId,
        role: "assistant",
        content: reply,
      });
      emit({
        type: "message",
        role: "assistant",
        id: tutorId,
        content: reply,
        final: true,
        interrupted,
      });
    }
    if (latestUsage) {
      totals.input += latestUsage.promptTokenCount ?? 0;
      totals.output += latestUsage.responseTokenCount ?? 0;
      totals.thinking += latestUsage.thoughtsTokenCount ?? 0;
      totals.audioIn +=
        latestUsage.promptTokensDetails?.find((t) => t.modality === "AUDIO")
          ?.tokenCount ?? 0;
      totals.audioOut +=
        latestUsage.responseTokensDetails?.find((t) => t.modality === "AUDIO")
          ?.tokenCount ?? 0;
    }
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
        const turns = history.map((m) => ({
          role: m.role === "student" ? "user" : "model",
          parts: [{ text: m.content }],
        }));
        if (turns.length) {
          // Commit the saved history as the initial context before opening
          // the microphone. A greeting originally followed the Begin turn.
          if (turns[0].role === "model") {
            turns.unshift({
              role: "user",
              parts: [{ text: "Begin the activity." }],
            });
          }
          send({ clientContent: { turns, turnComplete: true } });
        } else {
          send({
            clientContent: {
              turns: [
                { role: "user", parts: [{ text: "Begin the activity." }] },
              ],
              turnComplete: true,
            },
          });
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
    if (
      content?.interimInputTranscription?.text &&
      !content.inputTranscription?.finished
    ) {
      emit({
        type: "student_preview",
        id: studentId,
        beforeId: tutorId,
        content: learner + content.interimInputTranscription.text,
      });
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
        else if (call.name === "lookup_document") {
          response = {
            passages: (
              await request({
                type: "lookup",
                question: String(call.args?.question ?? learner),
              })
            ).passages,
          };
        } else {
          const action = actionInputSchema.parse({
            ...call.args,
            kind: call.name,
          });
          await request({
            type: "message",
            id: tutorId,
            role: "assistant",
            content: reply || "...",
          });
          const id = await directCardId(params.attemptId, tutorId, call.id);
          emit({
            type: "action_start",
            id,
            input: action,
            kind: action.kind,
            chatMessageId: tutorId,
          });
          const card = request({
            type: "action",
            action,
            callId: call.id,
            chatMessageId: tutorId,
          })
            .then((result) => {
              for (const e of result.events || []) emit(e);
            })
            .catch(() =>
              emit({
                type: "action_error",
                id,
                error: "Could not generate this activity card.",
              }),
            );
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
          functionResponses: [
            {
              id: call.id,
              name: call.name,
              response,
              ...(call.name === "mcq" ? { scheduling: "SILENT" } : {}),
            },
          ],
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

  async function settleUsage() {
    if (lease) await request({ type: "usage", ...totals });
    lease = undefined;
    Object.assign(totals, {
      input: 0,
      output: 0,
      thinking: 0,
      audioIn: 0,
      audioOut: 0,
    });
  }
  async function connect() {
    const credential = await request({ type: "open", resume });
    lease = credential.lease;
    if (closing) return;
    if (!credential.token || !credential.model)
      throw new Error("Missing Live session credential.");
    if (!resume) {
      history = credential.history ?? [];
      if (history.length) emit({ type: "history", messages: history });
    }
    const url = new URL(
      "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained",
    );
    url.searchParams.set("access_token", credential.token);
    const ws = new WebSocket(url);
    provider = ws;
    ws.binaryType = "arraybuffer";
    const timeout = setTimeout(() => {
      if (!ready) ws.close();
    }, 15000);
    ws.onopen = () => send({ setup: { model: credential.model } });
    ws.onmessage = ({ data }) =>
      queue(async () => {
        const event = JSON.parse(
          typeof data === "string" ? data : new TextDecoder().decode(data),
        );
        if (event.setupComplete) clearTimeout(timeout);
        await onProvider(event);
      });
    ws.onclose = () => {
      clearTimeout(timeout);
      ready = false;
      if (!closing)
        queue(async () => {
          if (closing) return;
          if (!resume || reconnects++ >= 3)
            throw new Error(
              "Gemini disconnected. Reconnect to continue this attempt.",
            );
          emit({ type: "reconnecting" });
          await Promise.allSettled(pendingCards);
          await settleUsage();
          if (!closing) await connect();
        });
    };
  }
  const controls: DirectControls = {
    audio(frame) {
      if (closing || !ready || provider?.readyState !== WebSocket.OPEN)
        return false;
      if (provider.bufferedAmount > 524288) {
        provider.close();
        return false;
      }
      send({
        realtimeInput: {
          audio: {
            mimeType: "audio/pcm;rate=16000",
            data: btoa(String.fromCharCode(...new Uint8Array(frame))),
          },
        },
      });
      return true;
    },
    text(text) {
      if (closing || !ready || !text.trim()) return;
      queue(async () => {
        await saveStudent();
        learner = text.trim().slice(0, 12000);
        typed = true;
        await saveStudent();
        send({
          clientContent: {
            turns: [{ role: "user", parts: [{ text }] }],
            turnComplete: true,
          },
        });
      });
    },
    answer(id, index) {
      queue(async () => {
        const result = await request({ type: "answer", id, index });
        if (result.text)
          send({
            clientContent: {
              turns: [{ role: "user", parts: [{ text: result.text }] }],
              turnComplete: true,
            },
          });
      });
    },
    mute() {
      send({ realtimeInput: { audioStreamEnd: true } });
    },
    end() {
      finish();
    },
  };
  async function run() {
    const heartbeat = setInterval(() => {
      if (ready && !closing)
        void request({ type: "heartbeat" }).catch((error) => finish(error));
    }, 45000);
    signal.addEventListener("abort", controls.end, { once: true });
    try {
      if (signal.aborted) return;
      queue(connect);
      await done;
    } finally {
      clearInterval(heartbeat);
      closing = true;
      provider?.close();
      signal.removeEventListener("abort", controls.end);
      await chain;
      await Promise.allSettled(pendingCards);
      try {
        await finishTurn(true);
      } finally {
        await settleUsage();
      }
    }
  }
  return { controls, run };
}

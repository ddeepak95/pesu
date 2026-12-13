"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { EvaluatingIndicator } from "@/components/Shared/EvaluatingIndicator";
import { Loader2, Mic, MicOff, Play } from "lucide-react";
import { UserInputPanel } from "@/components/Shared/KonvoVoice/UserInputPanel";
import { APP_ASSESSMENT_SHELL_CLASS } from "@/components/Shared/KonvoVoice/layoutConstants";
import { getKonvoUiConfig } from "@/components/Shared/KonvoVoice/uiState";
import { cn } from "@/lib/utils";
import { InfoBanner } from "@/components/ui/info-banner";
import {
  ContentBox,
  type ChatDisplayMessage,
} from "@/components/Shared/KonvoVoice/ContentBox";
import type { ActionInput } from "@/lib/multimodal/actions/schema";
import type { ActionKind, ActionPayload } from "@/lib/multimodal/actions/types";
import { RealtimeAudio } from "@/lib/multimodal/realtimeAudio";

type Role = "student" | "assistant";
type LiveEvent =
  | { type: "history"; messages: ChatDisplayMessage[] }
  | { type: "ticket"; ticket: string }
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
interface Props {
  attemptId: string;
  sessionId: string;
  submissionId: string;
  language: string;
  supportLanguage?: string;
  fileSubmissionsContent?: string;
  textEnabled: boolean;
  allowCopyPaste?: boolean;
  disabled: boolean;
  isEvaluating: boolean;
  onMicPending?: (pending: boolean) => void;
  onActive?: (active: boolean) => void;
  onNavigationDisabled?: (disabled: boolean) => void;
  onRecording: (
    role: Role,
    id: string,
    blob: Blob,
    text: string,
    interrupted: boolean,
  ) => Promise<unknown>;
  onEvaluate: (messages: ChatDisplayMessage[]) => Promise<void>;
}

function upsertMessage(messages: ChatDisplayMessage[], message: ChatDisplayMessage, beforeId?: string) {
  if (messages.some(m => m.id === message.id)) {
    return messages.map(m => m.id === message.id ? message : m);
  }
  const index = beforeId ? messages.findIndex(m => m.id === beforeId) : -1;
  if (index < 0) return [...messages, message];
  return [...messages.slice(0, index), message, ...messages.slice(index)];
}

export function RealtimeConversation(props: Props) {
  const [status, setStatus] = useState<
    "idle" | "connecting" | "listening" | "ending"
  >("idle");
  const [muted, setMuted] = useState(false);
  const [micUnavailable, setMicUnavailable] = useState(false);
  const speechMessageId = useRef<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatDisplayMessage[]>([]);
  const [studentPreview, setStudentPreview] = useState<Extract<LiveEvent, { type: "student_preview" }> | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [playing, setPlaying] = useState<string | null>(null);
  const transcript = useRef<ChatDisplayMessage[]>([]);
  const audio = useRef<RealtimeAudio | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const run = useRef<AbortController | null>(null);
  const clips = useRef(new Map<string, string>());
  const replay = useRef<HTMLAudioElement | null>(null);
  const uploads = useRef(new Set<Promise<unknown>>());
  const pendingAnswers = useRef(new Map<string, Promise<void>>());
  const finishing = useRef(false);
  const alive = useRef(true);
  const { onActive, onNavigationDisabled } = props;
  const active = status !== "idle";
  useEffect(() => {
    onActive?.(active);
    onNavigationDisabled?.(active);
    return () => {
      onActive?.(false);
      onNavigationDisabled?.(false);
    };
  }, [active, onActive, onNavigationDisabled]);
  useEffect(() => {
    alive.current = true;
    const urls = clips.current;
    const leave = () => {
      if (socket.current?.readyState === WebSocket.OPEN) {
        socket.current.send(JSON.stringify({ type: "end" }));
      }
      run.current?.abort();
      socket.current?.close();
      audio.current?.close();
      replay.current?.pause();
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      alive.current = false;
      leave();
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, []);
  function update(next: ChatDisplayMessage[]) {
    transcript.current = next;
    setMessages(next);
  }
  async function start() {
    if (run.current || props.disabled) return;
    const controller = new AbortController();
    run.current = controller;
    finishing.current = false;
    setStatus("connecting");
    setError("");
    setMuted(false);
    setMicUnavailable(false);
    let capture: RealtimeAudio | undefined;
    let micOpened = false;
    let connected = false;
    let completed = false;
    try {
      capture = new RealtimeAudio(setSpeaking);
      audio.current = capture;
      const response = await fetch("/api/multimodal/realtime", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attemptId: props.attemptId,
          sessionId: props.sessionId,
          submissionId: props.submissionId,
          language: props.language,
          supportLanguage: props.supportLanguage,
          fileSubmissionsContent: props.fileSubmissionsContent,
        }),
      });
      if (!response.ok || !response.body)
        throw new Error(
          (await response.json().catch(() => null))?.error ??
            "Realtime connection unavailable.",
        );
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let pending = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += value;
        let boundary;
        while ((boundary = pending.indexOf("\n")) >= 0) {
          const event = JSON.parse(pending.slice(0, boundary)) as LiveEvent;
          pending = pending.slice(boundary + 1);
          if (event.type === "error") throw new Error(event.error);
          if (event.type === "history") {
            const saved = new Map(event.messages.map(m => [m.id, m]));
            const restored = transcript.current.map(m => {
              const record = saved.get(m.id);
              saved.delete(m.id);
              return record ? { ...m, content: record.content, streaming: false } : m;
            });
            update([...restored, ...saved.values()]);
          } else if (event.type === "ticket") {
            if (finishing.current) continue;
            connected = false;
            setStatus("connecting");
            if (!micOpened) {
              props.onMicPending?.(true);
              try {
                const opening = capture.start((frame) => {
                  const ws = socket.current;
                  if (
                    !connected ||
                    finishing.current ||
                    ws?.readyState !== WebSocket.OPEN
                  )
                    return false;
                  if (ws.bufferedAmount > 262144) {
                    ws.close();
                    return false;
                  }
                  ws.send(frame);
                  return true;
                });
                await Promise.race([
                  opening,
                  new Promise<never>((_, reject) => {
                    controller.signal.addEventListener(
                      "abort",
                      () => reject(controller.signal.reason),
                      { once: true },
                    );
                  }),
                ]);
                micOpened = true;
              } catch (error) {
                if (!props.textEnabled || !(error instanceof DOMException) || !["NotAllowedError", "NotFoundError"].includes(error.name)) throw error;
                micOpened = true;
                setMicUnavailable(true);
              } finally {
                props.onMicPending?.(false);
              }
            }
            if (controller.signal.aborted) return;
            const url =
              process.env.NEXT_PUBLIC_REALTIME_RELAY_URL ??
              (location.protocol === "https:" ? "wss://" : "ws://") +
                location.hostname +
                ":3011/audio";
            const ws = new WebSocket(url, event.ticket);
            socket.current = ws;
            ws.onclose = () => {
              if (
                socket.current === ws &&
                !finishing.current &&
                !controller.signal.aborted
              ) {
                connected = false;
                setStatus("connecting");
              }
            };
          } else if (event.type === "ready") {
            connected = true;
            setStatus("listening");
          } else if (event.type === "reconnecting") {
            connected = false;
            setStatus("connecting");
          } else if (event.type === "audio") {
            if (speechMessageId.current !== event.id) {
              speechMessageId.current = event.id;
              if (!transcript.current.some(message => message.id === event.id)) {
                update([...transcript.current, { id: event.id, role: "assistant", content: "", streaming: true }]);
              }
            }
            capture?.play(event.id, event.data);
          } else if (event.type === "interrupt") capture?.interrupt();
          else if (event.type === "completed") {
            completed = true;
            finishing.current = true;
            setStatus("ending");
            capture?.releaseMic();
          } else if (event.type === "student_preview") {
            setStudentPreview(event);
          } else if (event.type === "message") {
            if (event.role === "student") setStudentPreview(null);
            const message = {
              id: event.id,
              role: event.role,
              content: event.content,
              streaming: !event.final,
              typed: event.typed,
            };
            if (event.final && !event.typed) {
              const blob = capture?.recording(event.id, event.role);
              if (blob && !clips.current.has(event.id)) {
                clips.current.set(event.id, URL.createObjectURL(blob));
                const upload = props.onRecording(
                  event.role,
                  event.id,
                  blob,
                  event.content,
                  Boolean(event.interrupted),
                );
                uploads.current.add(upload);
                void upload.then(
                  () => uploads.current.delete(upload),
                  () => uploads.current.delete(upload),
                );
              }
            }
            update(upsertMessage(transcript.current, message, event.beforeId));
          } else if (event.type === "action_start") {
            update([
              ...transcript.current,
              {
                id: event.id,
                role: "assistant",
                content: "",
                action: {
                  id: event.id,
                  kind: event.kind,
                  input: event.input,
                  chatMessageId: event.chatMessageId,
                  state: "loading",
                },
              },
            ]);
          } else if (
            event.type === "action_payload" ||
            event.type === "action_error"
          ) {
            update(
              transcript.current.map((m) =>
                m.id !== event.id || !m.action
                  ? m
                  : {
                      ...m,
                      action: {
                        ...m.action,
                        state:
                          event.type === "action_payload" ? "ready" : "error",
                        payload:
                          event.type === "action_payload"
                            ? event.data
                            : undefined,
                      },
                    },
              ),
            );
          }
        }
      }
      if (!finishing.current)
        throw new Error(
          "Connection closed. Reconnect to continue this attempt.",
        );
      if (completed && capture)
        await new Promise((resolve) =>
          setTimeout(resolve, capture!.remainingPlaybackMs()),
        );
    } catch (e) {
      if (!finishing.current && !controller.signal.aborted && alive.current)
        setError(
          e instanceof DOMException && e.name === "NotAllowedError"
            ? "Microphone access was denied. Allow microphone access in your browser and start again."
            : e instanceof Error ? e.message : "Realtime conversation failed.",
        );
    } finally {
      controller.abort();
      if (alive.current) setStudentPreview(null);
      capture?.close();
      audio.current = null;
      socket.current?.close();
      socket.current = null;
      if (finishing.current && alive.current) {
        setStatus("ending");
        await Promise.allSettled(pendingAnswers.current.values());
        if (alive.current) {
          const turns = transcript.current;
          const hasResponse = turns.some(
            m => (m.role === "student" && m.content.trim()) || m.action?.answeredIndex !== undefined,
          );
          if (hasResponse) {
            // Grading uses the transcript. Recordings may finish saving in parallel.
            await Promise.allSettled([props.onEvaluate(turns), ...uploads.current]);
          } else {
            setError("There is no student response to evaluate yet. Reconnect and speak, type, or answer a question.");
          }
        }
      }
      run.current = null;
      if (alive.current) setStatus("idle");
    }
  }
  function end() {
    finishing.current = true;
    audio.current?.releaseMic();
    audio.current?.interrupt();
    setStatus("ending");
    if (socket.current?.readyState === WebSocket.OPEN)
      socket.current.send(JSON.stringify({ type: "end" }));
    else run.current?.abort();
  }
  function answer(id: string, index: number) {
    if (finishing.current || pendingAnswers.current.has(id)) return;
    const pending = saveAnswer(id, index)
      .catch(() => setError("Could not save this answer. Try again."))
      .finally(() => pendingAnswers.current.delete(id));
    pendingAnswers.current.set(id, pending);
  }
  async function saveAnswer(id: string, index: number) {
    const item = transcript.current.find((m) => m.id === id);
    const action = item?.action;
    if (
      action?.payload?.kind !== "mcq" ||
      action.answeredIndex !== undefined ||
      socket.current?.readyState !== WebSocket.OPEN
    )
      return;
    const result = await fetch("/api/multimodal/mcq-answer", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionId: action.id, answeredIndex: index }),
    });
    if (!result.ok) {
      setError("Could not save this answer. Try again.");
      return;
    }
    update(
      transcript.current.map((m) =>
        m.id === id ? { ...m, action: { ...action, answeredIndex: index } } : m,
      ),
    );
    if (!finishing.current && socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify({ type: "answer", id: action.id, index }));
    }
  }
  const ui = getKonvoUiConfig(status === "connecting" ? "bot_thinking" : speaking ? "bot_speaking" : "user_idle", false);
  function sendText() {
    if (!props.textEnabled || status !== "listening" || !draft.trim() || socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(JSON.stringify({ type: "text", text: draft }));
    setDraft("");
  }
  const showOverlay = status === "ending" || props.isEvaluating;
  const chat = (
    <div inert={showOverlay} className={cn("space-y-4", (active || showOverlay) && [APP_ASSESSMENT_SHELL_CLASS, "min-h-[420px] flex flex-col"])}>
      {error && <InfoBanner variant="error">{error}</InfoBanner>}
      {(active || messages.length > 0) && (
        <ContentBox
          tutorSpeech={{ messageId: speaking ? speechMessageId.current : null, analyser: audio.current?.playbackAnalyser ?? null, getPosition: audio.current?.getSpeechPosition, replay: replay.current }}
          content={null}
          messages={studentPreview ? upsertMessage(messages, {
            id: studentPreview.id, role: "student", content: studentPreview.content, streaming: true,
          }, studentPreview.beforeId) : messages}
          nativeTutorAudio
          expandedMessageIds={expanded}
          onToggleExpanded={(id) =>
            setExpanded((prev) => ({ ...prev, [id]: !prev[id] }))
          }
          onMcqAnswer={(id, index) => void answer(id, index)}
          audioAvailableIds={new Set(clips.current.keys())}
          playingMessageId={playing}
          onReplayAudio={(id) => {
            replay.current?.pause();
            if (playing === id) {
              setPlaying(null);
              return;
            }
            const player = new Audio(clips.current.get(id));
            replay.current = player;
            setPlaying(id);
            player.onended = () => setPlaying(null);
            void player.play().catch(() => setPlaying(null));
          }}
        />
      )}
      {!active ? (
        <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-border bg-muted/20 p-6">
          <p className="text-center text-sm text-muted-foreground">{props.textEnabled ? "Speak or type to the tutor." : "Speak to the tutor."} You can interrupt by speaking.</p>
          <Button type="button" className="gap-2" onClick={() => void start()} disabled={props.disabled}>
            <Play className="h-4 w-4" />{messages.length ? "Reconnect" : "Start Activity"}
          </Button>
        </div>
      ) : (
        <>
          {status === "connecting" && <p role="status" className="text-sm text-muted-foreground">Connecting...</p>}
          <div className="w-full shrink-0">
              <UserInputPanel ui={ui} expanded
                listeningAnalyser={status === "listening" && !muted && !micUnavailable ? audio.current?.microphoneAnalyser : null}
                listeningDisabled={muted || micUnavailable}
                audioEnabled={false} textEnabled={props.textEnabled} textValue={draft} onTextChange={setDraft} maxLength={12000}
                inputsDisabled={status !== "listening"} onTextSubmit={sendText} canSubmitText={status === "listening" && Boolean(draft.trim())}
                allowCopyPaste={props.allowCopyPaste} submissionId={props.submissionId}
                microphoneControl={
                  <Button type="button" variant="outline" size="sm"
                    className="rounded-xl" disabled={micUnavailable || status !== "listening"}
                    onClick={() => {
                      audio.current?.setMuted(!muted);
                      if (!muted && socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: "mute" }));
                      setMuted(!muted);
                    }}>
                    {muted || micUnavailable ? <MicOff /> : <Mic />}
                    {micUnavailable ? "Microphone unavailable" : muted ? "Resume listening" : "Stop listening"}
                  </Button>
                } />
          </div>
          <div className="mt-2 flex justify-center">
            <Button type="button" variant="outline" onClick={end} disabled={status === "ending"}>
              {status === "ending" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Finish &amp; Evaluate
            </Button>
          </div>
        </>
      )}
    </div>
  );
  return (
    <div className="relative isolate w-full">
      {chat}
      {showOverlay && (
        <div role="status" className="absolute inset-0 z-20">
          <EvaluatingIndicator message={props.isEvaluating ? undefined : "Finishing your conversation…"} />
        </div>
      )}
    </div>
  );
}

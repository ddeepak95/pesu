"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { feedbackTrack } from "@/lib/konvo-voice/speech/feedbackTrack";
import type { TtsConfig } from "@/lib/konvo-voice/speech/requestSpeechAudio";

export interface FeedbackPlayback {
  submissionId: string;
  attemptId: string;
  saved: boolean;
  autoplay: boolean;
  nativeAudio?: Promise<Blob | null>;
}

export function FeedbackAudioPlayer({ config, text, playback }: {
  config?: TtsConfig;
  text: string;
  playback: FeedbackPlayback;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [request, setRequest] = useState(playback.autoplay ? 1 : 0);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error" | "unavailable">("idle");
  const { attemptId, submissionId, saved, nativeAudio } = playback;
  const model = config?.ttsModelId;
  const language = config?.language;
  const assignmentId = config?.assignmentId;

  useEffect(() => {
    const player = audio.current;
    if (!player || !request) return;
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    async function load(element: HTMLAudioElement) {
      await Promise.resolve();
      if (signal.aborted) return;
      setStatus("loading");
      let clip = await nativeAudio;
      signal.throwIfAborted();
      if (!clip && model && language && assignmentId) {
        clip = await feedbackTrack({ ttsModelId: model, language, assignmentId }, text, signal);
      }
      if (!clip) {
        setStatus("unavailable");
        return;
      }
      signal.throwIfAborted();
      url = URL.createObjectURL(clip);
      element.src = url;
      setStatus("ready");
      try {
        await element.play();
      } catch (error) {
        // A browser can require a gesture. Its built-in Play control remains usable.
        if (!(error instanceof DOMException && error.name === "NotAllowedError")) throw error;
      }
    }
    void load(player).catch(() => { if (!signal.aborted) setStatus("error"); });
    return () => {
      controller.abort();
      player.pause();
      player.removeAttribute("src");
      player.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [request, nativeAudio, model, language, assignmentId, text]);

  // Saved tracks are already seekable. Let the browser load them on Play.
  if (saved && !request) {
    const params = new URLSearchParams({ attemptId, submissionId });
    return (
      <audio
        controls
        preload="none"
        className="mx-auto block w-full max-w-md"
        aria-label="Spoken feedback"
        src={"/api/multimodal/feedback-audio?" + params}
        onError={() => { setStatus("error"); setRequest(1); }}
      />
    );
  }
  if (status === "unavailable") return null;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-2">
      <audio
        ref={audio}
        controls
        aria-label="Spoken feedback"
        className="w-full"
        hidden={status !== "ready"}
        onError={() => { if (audio.current?.hasAttribute("src")) setStatus("error"); }}
      />
      {status !== "ready" && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-center">
          <Button type="button" size="sm" variant="outline" disabled={status === "loading"}
            onClick={() => setRequest(n => n + 1)}>
            {status === "loading" ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
            {status === "loading" ? "Preparing audio..." : status === "error" ? "Retry" : "Play feedback"}
          </Button>
          {status === "error" && <span role="status" className="text-sm">Could not play feedback audio.</span>}
        </div>
      )}
    </div>
  );
}

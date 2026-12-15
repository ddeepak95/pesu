"use client";

import React from "react";
import { requestSpeechAudio } from "@/lib/konvo-voice/speech/requestSpeechAudio";
import type { TtsConfig } from "./ActionCard";

/**
 * On-demand (tap-to-hear) TTS playback for a piece of text. Synthesizes via
 * `/api/multimodal/tts`, wrapping raw PCM in a WAV container so it's playable,
 * then plays it. Used by the `on_demand` speech-output mode (per-message play
 * button) and the suggested-response card. Each call re-synthesizes — this is a
 * lightweight, non-persisted playback (see plan §4c for the persisted variant).
 */
export function useOnDemandTts(ttsConfig?: TtsConfig) {
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [error, setError] = React.useState(false);
  const requesting = React.useRef(false);
  const audioRef = React.useRef<HTMLAudioElement | null>(null);

  const stop = React.useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setIsPlaying(false);
  }, []);

  const play = React.useCallback(
    async (text: string) => {
      if (!ttsConfig || !text.trim() || requesting.current) return;

      if (audioRef.current && !audioRef.current.paused) {
        stop();
        return;
      }

      requesting.current = true;
      setError(false);
      try {
        const blob = await requestSpeechAudio(ttsConfig, text);
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => {
          setIsPlaying(false);
          URL.revokeObjectURL(url);
          audioRef.current = null;
        };
        setIsPlaying(true);
        await audio.play();
      } catch {
        setError(true);
        setIsPlaying(false);
      } finally {
        requesting.current = false;
      }
    },
    [ttsConfig, stop],
  );

  return { isPlaying, error, play, stop, audio: isPlaying ? audioRef.current : null };
}

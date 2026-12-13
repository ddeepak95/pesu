"use client";

import { Pause, Play } from "lucide-react";
import { useOnDemandTts } from "../useOnDemandTts";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import type { SuggestedResponseActionPayload } from "@/lib/multimodal/actions/types";
import type { TtsConfig } from "../ActionCard";

export interface SuggestedResponseCardProps {
  payload: SuggestedResponseActionPayload;
  ttsConfig?: TtsConfig;
}

export function SuggestedResponseCard({
  payload,
  ttsConfig,
}: SuggestedResponseCardProps) {
  const { isPlaying, error: audioError, play } = useOnDemandTts(ttsConfig);

  return (
    <div
      className="rounded-xl border border-border/60 bg-background/70 p-3 space-y-2"
      aria-label="Suggested response"
    >
      <div className="flex items-center gap-1.5">
        <span className="inline-flex items-center rounded-full bg-amber-100/90 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
          Suggested Response
        </span>
        <InfoTooltip text="This is a sample response you could say. Try saying it out loud to practice!" />
      </div>
      <div className="flex items-center gap-3">
        {ttsConfig ? (
          <button
            type="button"
            onClick={() => void play(payload.responseText)}
            aria-label={isPlaying ? "Pause" : "Play suggested response"}
            className="shrink-0 flex h-9 w-9 items-center justify-center rounded-full bg-amber-500 text-white shadow-sm hover:bg-amber-600 active:bg-amber-700 transition-colors"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4" />
            ) : (
              <Play className="h-4 w-4" />
            )}
          </button>
        ) : null}
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium text-foreground leading-snug">
            {payload.responseText}
          </p>
          {payload.transliteration ? (
            <p className="text-xs text-muted-foreground">
              {payload.transliteration}
            </p>
          ) : null}
          {payload.translation ? (
            <p className="text-xs text-muted-foreground italic">
              {payload.translation}
            </p>
          ) : null}
          {audioError ? (
            <p className="text-xs text-destructive">Could not load audio.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

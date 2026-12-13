"use client";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  MultimodalAudioInputEditor,
  type InputMode,
  type SpeechMode,
} from "@/components/Teacher/Assignments/MultimodalAudioInputEditor";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { InfoTooltip } from "@/components/ui/info-tooltip";

interface InteractionSettingDialogProps {
  realtimeConversation: boolean;
  realtimeTextEnabled: boolean;
  onRealtimeTextChange: (enabled: boolean) => void;
  realtimeAvailable: boolean;
  onRealtimeChange: (enabled: boolean) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inputModes: InputMode[];
  onInputModesChange: (modes: InputMode[]) => void;
  speechMode: SpeechMode;
  onSpeechModeChange: (mode: SpeechMode) => void;
  /** Whether learner audio input is usable at all (gates the "Voice" method). */
  audioInputAvailable?: boolean;
  disabled?: boolean;
  /** View mode: keep controls legible (not greyed) but reject edits. */
  readOnly?: boolean;
}

/**
 * How the learner and tutor exchange input/output in this multimodal activity:
 * which input methods the learner may use and whether the tutor speaks. Shared by
 * the assignment form (bound to that assignment's saved config) and the
 * activity-type template editor (bound to the template's default) —
 * intentionally shape-agnostic (primitive props, not BotPromptConfig) so both
 * can reuse it.
 */
export function InteractionSettingDialog({
  open,
  onOpenChange,
  realtimeConversation, realtimeAvailable, onRealtimeChange, realtimeTextEnabled, onRealtimeTextChange,
  inputModes,
  onInputModesChange,
  speechMode,
  onSpeechModeChange,
  audioInputAvailable,
  disabled,
  readOnly,
}: InteractionSettingDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Multimodal Setting</DialogTitle>
        </DialogHeader>
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Label htmlFor="realtime-conversation">Realtime conversation</Label>
            <InfoTooltip text="Learners start the microphone once and can interrupt the tutor by speaking." />
          </div>
          <Switch id="realtime-conversation" checked={realtimeConversation}
            disabled={disabled || readOnly || (!realtimeAvailable && !realtimeConversation)}
            onCheckedChange={onRealtimeChange} />
        </div>
        {!realtimeAvailable && <p className="text-sm text-muted-foreground">Configure a Live model in AI settings to use realtime conversation.</p>}
        <MultimodalAudioInputEditor
          inputModes={realtimeConversation ? (realtimeTextEnabled ? ["text", "audio"] : ["audio"]) : inputModes}
          onInputModesChange={realtimeConversation ? modes => onRealtimeTextChange(modes.includes("text")) : onInputModesChange}
          speechMode={realtimeConversation ? "automatic" : speechMode}
          onSpeechModeChange={onSpeechModeChange}
          audioInputAvailable={realtimeConversation || audioInputAvailable}
          disabled={disabled}
          readOnly={readOnly}
          realtimeConversation={realtimeConversation}
        />
      </DialogContent>
    </Dialog>
  );
}

"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import type { AuthoringTurn } from "@/lib/activityAuthoring";

export interface MagicAuthoringProps<Changes> {
  subject: "activity" | "template";
  mode: "create" | "edit";
  getForm: () => object;
  turns: AuthoringTurn[];
  disabled: boolean;
  pending: boolean;
  setPending: (pending: boolean) => void;
  apply: (changes: Changes) => void;
  append: (turn: AuthoringTurn) => void;
  generateChanges: (
    form: object,
    prompt: string,
    history: AuthoringTurn[],
  ) => Promise<{ summary: string; changes: Changes | null }>;
}

export function MagicAuthoring<Changes>({
  subject,
  mode,
  getForm,
  turns,
  disabled,
  pending,
  setPending,
  apply,
  append,
  generateChanges,
}: MagicAuthoringProps<Changes>) {
  const isRevision = mode === "edit" || turns.length > 0;
  const title =
    subject === "template" ? "Magic Edit with AI" : "Magic Create with AI";
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState("");
  const [fieldsUpdated, setFieldsUpdated] = useState(false);
  const latest = useRef(getForm);
  useLayoutEffect(() => {
    latest.current = getForm;
  }, [getForm]);

  async function generate() {
    const snapshot = JSON.stringify(getForm());
    setError("");
    setFieldsUpdated(false);
    setPending(true);
    try {
      const result = await generateChanges(
        JSON.parse(snapshot),
        prompt,
        turns.slice(-12),
      );
      if (JSON.stringify(latest.current()) !== snapshot)
        throw new Error(
          "Your form changed during generation. Send the request again to use your edits.",
        );
      if (result.changes) {
        apply(result.changes);
        setFieldsUpdated(true);
      }
      append({ id: crypto.randomUUID(), prompt, reply: result.summary });
      setPrompt("");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Generation failed. Please retry.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <Sparkles aria-hidden="true" /> {title}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onOpenAutoFocus={(event) => {
          if (promptRef.current && !promptRef.current.disabled) {
            event.preventDefault();
            promptRef.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Changes appear in your {subject} form. Save the {subject} to keep
            this conversation.
          </DialogDescription>
        </DialogHeader>
        {turns.length > 0 && (
          <div
            role="log"
            aria-label={subject + " conversation"}
            className="max-h-[35dvh] space-y-3 overflow-y-auto"
          >
            {turns.map((turn) => (
              <div key={turn.id} className="space-y-2 text-sm">
                <p className="ml-6 whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2">
                  <span className="sr-only">You: </span>
                  {turn.prompt}
                </p>
                <p className="whitespace-pre-wrap break-words">
                  <span className="sr-only">AI: </span>
                  {turn.reply}
                </p>
              </div>
            ))}
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="authoring-prompt">
            {isRevision
              ? "What would you like to change?"
              : "Describe your " + subject}
          </Label>
          <Textarea
            ref={promptRef}
            id="authoring-prompt"
            rows={4}
            maxLength={12000}
            value={prompt}
            disabled={pending || disabled}
            onChange={(event) => setPrompt(event.target.value)}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <p
            role="status"
            className="text-sm text-muted-foreground empty:sr-only"
          >
            {fieldsUpdated &&
              (subject === "activity"
                ? "Activity fields updated."
                : "Template fields updated.")}
          </p>
        </div>
        <DialogFooter className="gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Back to {subject}
            </Button>
          </DialogClose>
          <Button
            type="button"
            disabled={pending || disabled || !prompt.trim()}
            onClick={generate}
          >
            {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {pending
              ? "Generating…"
              : isRevision
                ? "Send request"
                : "Generate " + subject}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

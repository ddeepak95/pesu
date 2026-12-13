"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import AssignmentPreviewResponse from "@/components/Teacher/Assignments/AssignmentPreviewResponse";
import { ClassDocumentPicker } from "@/components/Teacher/Assignments/ClassDocumentPicker";
import { useAuth } from "@/contexts/AuthContext";
import { useClassesByUser } from "@/hooks/swr/useClasses";
import type { Assignment } from "@/types/assignment";
import {
  DOCUMENT_GUIDED_TEMPLATE_ID,
  type TemplateDefinition,
} from "@/lib/activityTypes/templates";
import { type TrialExample, trialExampleSchema } from "@/lib/templates/trial";

interface Props {
  definition: TemplateDefinition;
  templateId: string | null;
  classDbId: string | null;
  readOnly: boolean;
  /** A list card has already opened setup and owns the return focus. */
  onDismiss?: () => void;
  example: TrialExample;
  setExample: (example: TrialExample) => void;
}

export function TemplateTrial({
  definition,
  templateId,
  classDbId,
  readOnly,
  onDismiss,
  example,
  setExample,
}: Props) {
  const [open, setOpen] = useState(Boolean(onDismiss));
  const [preview, setPreview] = useState<{
    assignment: Assignment;
    teacherId: string;
  } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const active = useRef<string | null>(null);
  const mounted = useRef(true);
  const [documents, setDocuments] = useState<string[]>([]);
  const [documentClass, setDocumentClass] = useState("");
  const needsDocuments = templateId === DOCUMENT_GUIDED_TEMPLATE_ID;
  const { user } = useAuth();
  const classes = useClassesByUser(
    open && needsDocuments && !classDbId ? (user?.id ?? null) : null,
  );
  const valid =
    trialExampleSchema.safeParse(example).success &&
    (!needsDocuments || documents.length > 0);

  function dispose(id: string) {
    void fetch("/api/activity-templates/trial?id=" + encodeURIComponent(id), {
      method: "DELETE",
      keepalive: true,
    }).catch(() => {});
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (active.current) dispose(active.current);
    };
  }, []);

  async function start() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/activity-templates/trial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classDbId,
          templateId,
          draft: readOnly ? undefined : definition,
          example,
          documents,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Preview unavailable.");
      if (!mounted.current) {
        dispose(data.assignment.assignment_id);
        return;
      }
      active.current = data.assignment.assignment_id;
      setOpen(false);
      setPreview(data);
    } catch (reason) {
      if (mounted.current)
        setError(
          reason instanceof Error ? reason.message : "Preview unavailable.",
        );
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function closePreview() {
    if (active.current) dispose(active.current);
    active.current = null;
    setPreview(null);
  }
  return (
    <>
      {!onDismiss && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setError("");
            setOpen(true);
          }}
        >
          <Play />
          Preview Activity
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (busy) return;
          setOpen(value);
          if (!value) onDismiss?.();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Preview Activity</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="trial-title">Activity title</Label>
              <Input
                id="trial-title"
                maxLength={300}
                value={example.title}
                onChange={(e) =>
                  setExample({ ...example, title: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="trial-instructions">Student instructions</Label>
              <Textarea
                id="trial-instructions"
                maxLength={4000}
                value={example.instructions}
                onChange={(e) =>
                  setExample({ ...example, instructions: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="trial-question">
                {definition.labels.question || "Question"}
              </Label>
              <Textarea
                id="trial-question"
                maxLength={4000}
                value={example.question}
                onChange={(e) =>
                  setExample({ ...example, question: e.target.value })
                }
              />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">
                {definition.labels.rubric || "Rubric"}
              </legend>
              {example.rubric.map((row, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    aria-label={`Criterion ${i + 1}`}
                    maxLength={1000}
                    value={row.item}
                    onChange={(e) =>
                      setExample({
                        ...example,
                        rubric: example.rubric.map((r, j) =>
                          j === i ? { ...r, item: e.target.value } : r,
                        ),
                      })
                    }
                  />
                  <Input
                    aria-label={`Points for criterion ${i + 1}`}
                    className="w-20"
                    type="number"
                    min={1}
                    max={100}
                    value={row.points || ""}
                    onChange={(e) =>
                      setExample({
                        ...example,
                        rubric: example.rubric.map((r, j) =>
                          j === i
                            ? { ...r, points: Number(e.target.value) }
                            : r,
                        ),
                      })
                    }
                  />
                  <span className="text-xs">pts</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={example.rubric.length === 1}
                    onClick={() =>
                      setExample({
                        ...example,
                        rubric: example.rubric.filter((_, j) => j !== i),
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={example.rubric.length >= 10}
                onClick={() =>
                  setExample({
                    ...example,
                    rubric: [...example.rubric, { item: "", points: 1 }],
                  })
                }
              >
                Add criterion
              </Button>
            </fieldset>
            {needsDocuments && (
              <>
                {!classDbId && (
                  <Select
                    value={documentClass}
                    onValueChange={(id) => {
                      setDocumentClass(id);
                      setDocuments([]);
                    }}
                  >
                    <SelectTrigger aria-label="Document library">
                      <SelectValue placeholder="Choose a class document library" />
                    </SelectTrigger>
                    <SelectContent>
                      {classes.data?.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <ClassDocumentPicker
                  classDbId={classDbId || documentClass || null}
                  selected={documents}
                  onChange={setDocuments}
                />
              </>
            )}
            {!trialExampleSchema.safeParse(example).success && (
              <p className="text-sm text-destructive">
                Enter a title, question, and scored rubric.
              </p>
            )}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <Button type="button" disabled={!valid || busy} onClick={start}>
              {busy && <Loader2 className="animate-spin" />}Start preview
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {preview && (
        <AssignmentPreviewResponse
          assignment={preview.assignment}
          teacherId={preview.teacherId}
          initialPreviewSubmission={preview.assignment.assignment_id}
          onExit={() => {
            closePreview();
            onDismiss?.();
          }}
          onRestartPreview={() => {
            closePreview();
            setOpen(true);
          }}
        />
      )}
    </>
  );
}

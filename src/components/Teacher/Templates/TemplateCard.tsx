"use client";

import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Play } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { TemplateTrial } from "@/components/Platform/Templates/TemplateTrial";
import { useTemplateById } from "@/hooks/swr/useActivityTemplates";
import { initialTrialExample } from "@/lib/templates/trial";
import type { ActivityTemplateRow } from "@/lib/queries/activityTemplates";

const PreviewContext = createContext<
  ((id: string, trigger: HTMLButtonElement) => void) | null
>(null);

function SavedTemplatePreview({
  template,
  classDbId,
  onDismiss,
}: {
  template: ActivityTemplateRow;
  classDbId: string | null;
  onDismiss: () => void;
}) {
  const [example, setExample] = useState(
    template.definition.previewExample ?? initialTrialExample,
  );
  return (
    <TemplateTrial
      definition={template.definition}
      templateId={template.id}
      readOnly
      classDbId={classDbId}
      example={example}
      setExample={setExample}
      onDismiss={onDismiss}
    />
  );
}

export function TemplateCardList({
  children,
  classDbId = null,
  className = "space-y-3",
}: {
  children: ReactNode;
  classDbId?: string | null;
  className?: string;
}) {
  const [id, setId] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const { data, error } = useTemplateById(id);
  function dismiss() {
    setId(null);
    requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true }),
    );
  }
  return (
    <PreviewContext.Provider
      value={(templateId, button) => {
        trigger.current = button;
        setId(templateId);
      }}
    >
      <div className={className}>{children}</div>
      {id &&
        (error || data === null || data?.status === "archived" ? (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) dismiss();
            }}
          >
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Preview unavailable</DialogTitle>
              <p>This template is unavailable for preview.</p>
            </DialogContent>
          </Dialog>
        ) : (
          data && (
            <SavedTemplatePreview
              key={id}
              template={data}
              classDbId={classDbId}
              onDismiss={dismiss}
            />
          )
        ))}
    </PreviewContext.Provider>
  );
}

export function TemplateCard({
  templateId,
  name,
  description,
  badges,
  onOpen,
  selected,
  children,
}: {
  templateId: string;
  name: string;
  description?: string | null;
  badges?: ReactNode;
  onOpen?: () => void;
  selected?: boolean;
  children?: ReactNode;
}) {
  const preview = useContext(PreviewContext);
  const headingId = useId();
  return (
    <Card
      role="article"
      aria-labelledby={headingId}
      className={`relative flex w-full min-w-0 flex-col gap-3 p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between ${selected ? "border-primary bg-primary/5" : ""}`}
    >
      <div className="min-w-0 space-y-1 sm:min-w-48 sm:flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={headingId} className="min-w-0 break-words font-medium">
            {onOpen ? (
              <button
                type="button"
                className="text-left hover:underline after:absolute after:inset-0"
                onClick={onOpen}
              >
                {name}
              </button>
            ) : (
              name
            )}
          </h3>
          {badges}
        </div>
        {description && (
          <p className="break-words text-sm text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {(preview || children) && (
        <div className="relative flex flex-wrap items-center gap-2">
          {preview && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={(event) => preview(templateId, event.currentTarget)}
            >
              <Play aria-hidden="true" /> Preview
            </Button>
          )}
          {children}
        </div>
      )}
    </Card>
  );
}

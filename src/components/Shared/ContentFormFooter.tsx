"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { StickyFooter } from "@/components/ui/sticky-footer";

interface ContentFormFooterProps {
  activityActions?: { magic: React.ReactNode };
  primaryText?: string;
  disabled?: boolean;
  mode: "create" | "edit";
  /** Whether the assignment being edited is currently a draft (drives the primary label). */
  initialIsDraft?: boolean;
  loading: boolean;
  /** Validation/submit error, shown above the buttons so it stays visible. */
  error?: string | null;
  /** Cancel/close action; the button is hidden when not provided. */
  onCancel?: () => void;
  /** Save-as-draft action. Wire to `(e) => handleSubmit(e, true)` in the parent. */
  onSaveDraft: (e: React.MouseEvent) => void;
  /**
   * Save-and-preview action. When provided, renders a "Save and Preview" button
   * between Save-as-Draft and the primary submit. Saves the current config (create
   * → draft; edit → preserving status) and opens the student preview.
   */
  onSaveAndPreview?: (e: React.MouseEvent) => void;
}

/** Label for the primary submit button, given mode/draft/loading state. */
function primaryLabel(
  mode: "create" | "edit",
  initialIsDraft: boolean,
  loading: boolean,
): string {
  if (loading) {
    if (mode === "edit")
      return initialIsDraft ? "Publishing..." : "Updating...";
    return "Creating...";
  }
  if (mode === "edit") return initialIsDraft ? "Publish" : "Update Assignment";
  return "Create Assignment";
}

/**
 * Sticky action bar for the assignment create/edit form: Cancel · Save as Draft ·
 * Create/Update. Renders inside the parent `<form>` so the primary button can stay
 * `type="submit"` (native submit fires the form's handler with `draft=false`).
 */
export function ContentFormFooter({
  activityActions,
  primaryText,
  disabled,
  mode,
  initialIsDraft = false,
  loading,
  error,
  onCancel,
  onSaveDraft,
  onSaveAndPreview,
}: ContentFormFooterProps) {
  const previewButton = onSaveAndPreview && (
    <Button
      type="button"
      variant="outline"
      onClick={onSaveAndPreview}
      disabled={loading || disabled}
    >
      {activityActions ? "Preview" : "Save and Preview"}
    </Button>
  );

  return (
    <StickyFooter>
      {error && (
        <p className="mb-2 text-center text-sm text-destructive">{error}</p>
      )}
      <div className="flex flex-wrap justify-center gap-3">
        {activityActions?.magic}
        {activityActions && previewButton}
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={loading}
          >
            Cancel
          </Button>
        )}
        {!activityActions && previewButton}
        <Button
          type="button"
          variant="outline"
          onClick={onSaveDraft}
          disabled={loading || disabled}
        >
          {loading ? "Saving..." : activityActions ? "Save Draft" : "Save as Draft"}
        </Button>
        <Button type="submit" disabled={loading || disabled}>
          {primaryText
            ? loading
              ? "Saving..."
              : primaryText
            : primaryLabel(mode, initialIsDraft, loading)}
        </Button>
      </div>
    </StickyFooter>
  );
}

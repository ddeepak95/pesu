"use client";

import { Component, type ReactNode } from "react";
import { type FeedbackDoc } from "@/types/feedbackDoc";
import { FeedbackBlock } from "./FeedbackBlock";

export interface FeedbackDocViewProps {
  doc: FeedbackDoc;
  /** Plain-text feedback rendered if the structured render throws (legacy fallback). */
  fallbackText?: string | null;
}

/**
 * Error boundary that falls back to legacy plain-text feedback if any block
 * render throws — so a structured doc can never crash the feedback panel.
 */
class FeedbackDocBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error("[FeedbackDocView] render failed, falling back:", error);
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

export function FeedbackDocView({
  doc,
  fallbackText,
}: FeedbackDocViewProps) {

  const fallback = fallbackText ? (
    <div className="p-3 bg-muted/50 rounded-md">
      <p className="text-sm whitespace-pre-wrap">{fallbackText}</p>
    </div>
  ) : null;

  return (
    <FeedbackDocBoundary fallback={fallback}>
      <div className="space-y-4">
        {doc.blocks.map((block, i) => (
          <FeedbackBlock key={i} block={block} />
        ))}
      </div>
    </FeedbackDocBoundary>
  );
}

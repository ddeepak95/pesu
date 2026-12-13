"use client";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Eye, RotateCcw, X } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
const subscribe = () => () => {};
export function StudentPreviewOverlay({
  children,
  modal = false,
  onExit,
  onRestart,
  restartDisabled,
  restarting,
}: {
  children: ReactNode;
  modal?: boolean;
  onExit: () => void;
  onRestart: () => void;
  restartDisabled?: boolean;
  restarting?: boolean;
}) {
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  useEffect(() => {
    const body = document.body.style.overflow;
    const html = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = body;
      document.documentElement.style.overflow = html;
    };
  }, []);
  if (!mounted) return null;
  const screen = (
    <div
      className="grain-canvas fixed inset-0 z-50 flex flex-col bg-canvas"
      role={modal ? undefined : "dialog"}
      aria-modal={modal ? undefined : true}
      aria-label="Preview as Student"
    >
      <div className="flex items-center justify-between gap-3 border-b bg-muted/40 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Eye className="h-4 w-4 text-primary" />
          Preview as Student
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRestart}
            disabled={restartDisabled || restarting}
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            {restarting ? "Restarting..." : "Restart preview"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onExit}>
            <X className="mr-1.5 h-3.5 w-3.5" />
            Exit preview
          </Button>
        </div>
      </div>
      {children}
    </div>
  );
  if (modal) return <Dialog open onOpenChange={open => { if (!open) onExit(); }}>
    <DialogContent aria-describedby={undefined} className="!inset-0 !flex !h-dvh !w-screen !max-w-none !translate-x-0 !translate-y-0 flex-col overflow-hidden border-0 p-0 [&>button:last-child]:hidden">
      <DialogTitle className="sr-only">Preview Activity</DialogTitle>{screen}
    </DialogContent>
  </Dialog>;
  return createPortal(screen, document.body);
}

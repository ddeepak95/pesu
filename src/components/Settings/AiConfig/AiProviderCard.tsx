"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  AiSettingsScope,
  ProviderActivationState,
  ProviderCatalogEntry,
} from "@/lib/ai/catalog/types";

export type InstitutionDefaultSource = "platform" | "none";

interface AiProviderCardProps {
  provider: ProviderCatalogEntry;
  scope: AiSettingsScope;
  activation: ProviderActivationState;
  /** Whether the institution has access to platform AI credits. */
  allowUsePlatformDefaults?: boolean;
  /** Whether this class may fall back to institution AI credits (the class's AI-access toggle). Institution scope is unaffected. */
  allowUseInstitutionDefault?: boolean;
  /** Class scope only — what "Institution Default" resolves to for this provider (drives the helper text under the dropdown). */
  institutionDefaultSource?: InstitutionDefaultSource;
  /** Whether the viewer may edit provider config. When false, controls render read-only. */
  canEdit?: boolean;
  onActivate: (apiKey: string) => void;
  onDeactivate: () => void;
  onUsePlatformChange: (usePlatform: boolean) => void;
}

type ProviderMode = "off" | "credits" | "platform_key";

export default function AiProviderCard({
  provider,
  scope,
  activation,
  allowUsePlatformDefaults = true,
  allowUseInstitutionDefault = true,
  institutionDefaultSource,
  canEdit = true,
  onActivate,
  onDeactivate,
  onUsePlatformChange,
}: AiProviderCardProps) {
  const [draftKey, setDraftKey] = useState("");

  const canUseCredits =
    scope === "class"
      ? allowUsePlatformDefaults && allowUseInstitutionDefault
      : scope === "institution" && allowUsePlatformDefaults;
  const usingParent = canUseCredits && activation.usePlatformDefault;
  const isActive = scope === "platform" && activation.isActive;

  const derivedMode: ProviderMode = usingParent
    ? "credits"
    : isActive
      ? "platform_key"
      : "off";
  const [keyEntryMode, setKeyEntryMode] = useState(false);
  const mode: ProviderMode = scope === "platform" && keyEntryMode ? "platform_key" : derivedMode;

  const handleModeChange = (next: ProviderMode) => {
    if (next === "platform_key") {
      setKeyEntryMode(true);
      return;
    }
    setKeyEntryMode(false);
    setDraftKey("");
    if (next === "credits") {
      onUsePlatformChange(true);
      return;
    }
    if (scope === "platform") {
      if (isActive) onDeactivate();
    } else {
      onUsePlatformChange(false);
    }
  };

  return (
    <div className="w-full rounded-lg border p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="font-medium">{provider.label}</h4>
        <Select
          value={mode}
          onValueChange={(value) => handleModeChange(value as ProviderMode)}
          disabled={!canEdit}
        >
          <SelectTrigger
            id={`mode-${provider.id}`}
            className="w-auto min-w-[180px] shrink-0"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="off">Off</SelectItem>
            {canUseCredits && (
              <SelectItem value="credits">
                {scope === "class" ? "Institution Default" : "AI Credits"}
              </SelectItem>
            )}
            {scope === "platform" && <SelectItem value="platform_key">Provider API key</SelectItem>}
          </SelectContent>
        </Select>
      </div>

      {scope === "class" && mode === "credits" && institutionDefaultSource && (
        <p className="text-xs text-muted-foreground">
          {institutionDefaultSource === "platform" && "Uses AI credits."}
          {institutionDefaultSource === "none" &&
            "The institution hasn't set up this provider yet."}
        </p>
      )}

      {scope === "class" && !canUseCredits && (
        <p className="text-xs text-muted-foreground">
          Institution AI access is off for this class.
        </p>
      )}

      {mode === "platform_key" && (
        <div className="space-y-2">
          <Label htmlFor={`key-${provider.id}`}>{provider.activationLabel}</Label>
          <Input
            id={`key-${provider.id}`}
            type="password"
            placeholder={
              activation.keyHint
                ? `Saved ••••${activation.keyHint}`
                : "Paste API key"
            }
            value={draftKey}
            onChange={(e) => setDraftKey(e.target.value)}
            disabled={provider.comingSoon || !canEdit}
          />
          {provider.comingSoon && (
            <p className="text-xs text-muted-foreground">
              This provider cannot be activated yet.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!draftKey.trim() || provider.comingSoon || !canEdit}
              onClick={() => {
                onActivate(draftKey);
                setKeyEntryMode(false);
                setDraftKey("");
              }}
            >
              {isActive ? "Update key" : "Activate"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

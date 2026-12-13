"use client";

import { useId, useState } from "react";
import { Settings } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  formatReasoningLabel,
  getModelEntry,
  getProviderEntry,
  isProviderActive,
  modelHasReasoningConfig,
  modelsEligibleForFunction,
  normalizeFunctionBinding,
} from "@/lib/ai/catalog/helpers";
import type {
  AiSettingsScope,
  FunctionBindingState,
  LocalAiSettingsState,
  SavedModelReasoningConfig,
} from "@/lib/ai/catalog/types";

import AiModelConfigureDialog from "./AiModelConfigureDialog";

interface AiFunctionBindingControlsProps {
  parentFnKey: string;
  scope: AiSettingsScope;
  state: LocalAiSettingsState;
  binding: FunctionBindingState | undefined;
  canEdit?: boolean;
  onBindingChange: (binding: FunctionBindingState) => void;
}

export default function AiFunctionBindingControls({
  parentFnKey,
  scope,
  state,
  binding,
  canEdit = true,
  onBindingChange,
}: AiFunctionBindingControlsProps) {
  const [configureOpen, setConfigureOpen] = useState(false);
  const controlId = useId();

  const eligible = modelsEligibleForFunction(parentFnKey, state, scope);

  const providers = [...new Set(eligible.map((m) => m.providerId))];
  const selectedProvider = binding?.providerId ?? "";
  const selectedModel = binding?.modelId ?? "";
  const modelsForProvider = selectedProvider
    ? eligible.filter((m) => m.providerId === selectedProvider)
    : [];
  const hasSelectedModel = Boolean(selectedProvider && selectedModel);
  const selectedProviderInactive = selectedProvider
    ? !isProviderActive(state, selectedProvider, scope)
    : false;
  const selectedProviderLabel = selectedProvider
    ? (getProviderEntry(selectedProvider)?.label ?? selectedProvider)
    : "";
  const normalizedBinding =
    selectedProvider && selectedModel
      ? normalizeFunctionBinding({
          providerId: selectedProvider,
          modelId: selectedModel,
          ...binding,
        })
      : undefined;
  const canConfigure = Boolean(
    hasSelectedModel && modelHasReasoningConfig(selectedModel),
  );
  const reasoningLabel = normalizedBinding
    ? formatReasoningLabel(normalizedBinding)
    : null;

  const commitBinding = (next: FunctionBindingState) => {
    onBindingChange(normalizeFunctionBinding(next));
  };

  const openConfigure = () => {
    if (!canConfigure) return;
    setConfigureOpen(true);
  };

  if (parentFnKey === "realtime_dialogue") {
    const configured = Boolean(selectedModel && selectedModel !== "standard");
    const isLive = configured && !binding?.standardByDefault;
    const selectLiveModel = (modelId: string) => {
      if (!isLive && modelId === "standard") {
        setConfigureOpen(false);
        commitBinding({ providerId: "google", modelId: "standard" });
        return;
      }
      const model = eligible.find((option) => option.id === modelId);
      if (model) commitBinding({ providerId: model.providerId, modelId: model.id, standardByDefault: !isLive });
    };
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={controlId}>Conversation mode</Label>
          <Select
            value={isLive ? "live" : "standard"}
            disabled={!canEdit}
            onValueChange={(mode) => {
              setConfigureOpen(false);
              if (mode === "standard") {
                commitBinding({ providerId: "google", modelId: selectedModel || "standard", standardByDefault: true });
              } else if (eligible[0]) {
                commitBinding({ providerId: eligible[0].providerId, modelId: eligible.find(m => m.id === selectedModel)?.id ?? eligible[0].id });
              }
            }}
          >
            <SelectTrigger id={controlId}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="standard">Standard</SelectItem>
              <SelectItem value="live" disabled={!eligible.length}>Live</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {!isLive && !configureOpen && (
          <Button variant="outline" type="button" className="self-end" disabled={!canEdit || (!configured && !eligible.length)}
            onClick={() => setConfigureOpen(true)}>Configure Live model</Button>
        )}
        {(isLive || configureOpen) && (
          <div className="space-y-2">
            <Label htmlFor={`${controlId}-model`}>Model</Label>
            <Select value={configured ? selectedModel : ""} onValueChange={selectLiveModel} disabled={!canEdit || (!eligible.length && isLive)}>
              <SelectTrigger id={`${controlId}-model`}><SelectValue placeholder="Select Live model" /></SelectTrigger>
              <SelectContent>
                {!isLive && <SelectItem value="standard">No Live model</SelectItem>}
                {configured && !eligible.some((model) => model.id === selectedModel) && (
                  <SelectItem value={selectedModel} disabled>
                    {getModelEntry(selectedModel)?.label ?? selectedModel} (unavailable)
                  </SelectItem>
                )}
                {eligible.map((model) => (
                  <SelectItem key={model.id} value={model.id}>{model.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {selectedProviderInactive && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-300">
          {selectedProviderLabel} is off — this selection won&apos;t work
          until it&apos;s reactivated or reassigned.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>Provider</Label>
          <Select
            value={selectedProvider || undefined}
            onValueChange={(providerId) => {
              setConfigureOpen(false);
              commitBinding({
                providerId: providerId as FunctionBindingState["providerId"],
                modelId: "",
              });
            }}
            disabled={eligible.length === 0 || !canEdit}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select provider" />
            </SelectTrigger>
            <SelectContent>
              {providers.map((id) => (
                <SelectItem key={id} value={id}>
                  {getProviderEntry(id)?.label ?? id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>Model</Label>
          <div className="flex gap-2">
            <Select
              value={selectedModel || undefined}
              onValueChange={(modelId) => {
                if (!selectedProvider) return;
                commitBinding({
                  providerId: selectedProvider,
                  modelId,
                });
              }}
              disabled={
                !selectedProvider || modelsForProvider.length === 0 || !canEdit
              }
            >
              <SelectTrigger className="min-w-0 flex-1">
                <SelectValue placeholder="Select model" />
              </SelectTrigger>
              <SelectContent>
                {modelsForProvider.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 shrink-0 gap-1.5 px-2.5"
              disabled={!canConfigure || !canEdit}
              aria-disabled={!canConfigure || !canEdit}
              onClick={openConfigure}
            >
              <Settings className="h-3.5 w-3.5" />
              Configure
            </Button>
          </div>
          {canConfigure && reasoningLabel && (
            <p className="text-xs text-muted-foreground">
              Reasoning: {reasoningLabel}
            </p>
          )}
        </div>
      </div>

      {hasSelectedModel && (
        <AiModelConfigureDialog
          open={configureOpen && canConfigure}
          onOpenChange={(open) => {
            if (open && !canConfigure) return;
            setConfigureOpen(open);
          }}
          modelId={selectedModel}
          reasoning={normalizedBinding?.reasoning}
          onSave={(reasoning: SavedModelReasoningConfig) => {
            if (!selectedProvider || !selectedModel) return;
            commitBinding({
              providerId: selectedProvider,
              modelId: selectedModel,
              reasoning,
            });
          }}
        />
      )}

    </div>
  );
}

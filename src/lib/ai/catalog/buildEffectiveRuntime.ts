import "server-only";

import { PLATFORM_SCOPE_ID } from "@/lib/ai/credentials/constants";
import { getCatalogSecretsForScope } from "@/lib/queries/aiCatalog";
import { createServiceRoleClient } from "@/lib/supabase-server";
import { CATALOG_PROVIDER_IDS } from "@/lib/ai/catalog/data";
import { createDefaultLocalAiSettings } from "@/lib/ai/catalog/defaults";
import { normalizeFunctionBinding, resolveFunctionBinding } from "@/lib/ai/catalog/helpers";
import type {
  FunctionBindingState,
  LocalAiSettingsState,
  ProviderId,
} from "@/lib/ai/catalog/types";
import { decryptApiKey } from "@/lib/ai/credentials/crypto";
import type { CatalogScopeSecrets } from "@/types/aiCatalog";

export interface CatalogRuntimeState extends LocalAiSettingsState {
  /** Decrypted API keys for active providers (server-only). */
  providerApiKeys: Partial<Record<ProviderId, string>>;
}

function decryptRowKey(encrypted: string | null): string | null {
  if (!encrypted) return null;
  try {
    return decryptApiKey(encrypted);
  } catch {
    return null;
  }
}

function bindingRowsToFunctions(
  rows: CatalogScopeSecrets["bindings"],
): Record<string, FunctionBindingState> {
  const functions: Record<string, FunctionBindingState> = {};
  for (const row of rows) {
    functions[row.binding_key] = normalizeFunctionBinding({
      providerId: row.provider_id,
      modelId: row.model_id,
      standardByDefault: row.standard_by_default,
      reasoning: row.reasoning_json ?? undefined,
    });
  }
  return functions;
}

/**
 * Merge platform + institution + class catalog for class-level runtime resolve.
 */
export function buildEffectiveCatalogRuntimeState(
  platform: CatalogScopeSecrets,
  institution: CatalogScopeSecrets | null,
  classScope: CatalogScopeSecrets | null = null,
): CatalogRuntimeState {
  const base = createDefaultLocalAiSettings("institution");
  const providerApiKeys: Partial<Record<ProviderId, string>> = {};

  for (const providerId of CATALOG_PROVIDER_IDS) {
    const platRow = platform.providers.find((r) => r.provider_id === providerId);
    const instRow = institution?.providers.find(
      (r) => r.provider_id === providerId,
    );
    const classRow = classScope?.providers.find(
      (r) => r.provider_id === providerId,
    );

    const enabled = instRow?.use_platform_default !== false &&
      classRow?.use_platform_default !== false;
    const key = enabled && platRow?.is_active
      ? decryptRowKey(platRow.encrypted_api_key)
      : null;

    base.providers[providerId] = {
      isActive: Boolean(key),
      apiKey: "",
      keyHint: key ? platRow?.key_hint ?? null : null,
      usePlatformDefault: enabled,
    };
    if (key) providerApiKeys[providerId] = key;
  }

  const functions = {
    ...bindingRowsToFunctions(platform.bindings),
    ...(institution ? bindingRowsToFunctions(institution.bindings) : {}),
    ...(classScope ? bindingRowsToFunctions(classScope.bindings) : {}),
  };

  return {
    providers: base.providers,
    functions,
    providerApiKeys,
  };
}

export function getProviderApiKey(
  state: CatalogRuntimeState,
  providerId: ProviderId,
): string | null {
  return state.providerApiKeys[providerId] ?? null;
}

export function resolveCatalogFunctionBinding(
  state: CatalogRuntimeState,
  parentKey: string,
  subKey?: string,
): FunctionBindingState | undefined {
  return resolveFunctionBinding(state, parentKey, subKey);
}

export async function loadConversationCatalog(classDbId: string | null) {
  const service = createServiceRoleClient();

  const { data: classRow, error: classError } = classDbId ? await service
    .from("classes")
    .select("institution_id")
    .eq("id", classDbId)
    .maybeSingle() : { data: null, error: null };
  if (classError) throw classError;
  const institutionId = classRow?.institution_id as string | undefined;

  const [platformSecrets, institutionSecrets, classSecrets] = await Promise.all([
    getCatalogSecretsForScope(service, "platform", PLATFORM_SCOPE_ID),
    institutionId
      ? getCatalogSecretsForScope(service, "institution", institutionId)
      : Promise.resolve(null),
    classDbId ? getCatalogSecretsForScope(service, "class", classDbId) : null,
  ]);

  return buildEffectiveCatalogRuntimeState(
    platformSecrets,
    institutionSecrets,
    classSecrets,
  );
}

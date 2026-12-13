"use server";

import "server-only";

import { verifySession } from "@/lib/dal";
import { CATALOG_FUNCTIONS } from "@/lib/ai/catalog/data";
import {
  normalizeFunctionBinding,
  resolveInstitutionEffectiveFunctionBinding,
  subFunctionBindingKey,
} from "@/lib/ai/catalog/helpers";
import type {
  AiSettingsScope,
  FunctionBindingState,
  LocalAiSettingsState,
  ProviderId,
} from "@/lib/ai/catalog/types";
import {
  encryptApiKey,
  keyHintFromPlaintext,
} from "@/lib/ai/credentials/crypto";
import {
  assertCanEditClassAiConfig,
  assertCanEditInstitutionAiConfig,
  assertCanUsePlatformDefault,
} from "@/lib/ai/credentials/enforce";
import type { AiConfigSection } from "@/lib/ai/credentials/capabilities";
import {
  clearModelConfigCache,
  invalidateModelConfigCache,
  invalidateModelConfigCacheForInstitution,
} from "@/lib/ai/credentials/modelConfigCache";
import {
  clearSpeechProviderKeyCache,
  invalidateSpeechProviderKeyCacheForClass,
  invalidateSpeechProviderKeyCacheForInstitution,
} from "@/lib/konvo-voice/speech/speechKeyCacheAdmin";
import { getInstitutionAiPolicy } from "@/lib/queries/aiInstitutionSettings";
import { getClassAiOverride } from "@/lib/queries/aiClassSettings";
import { PLATFORM_SCOPE_ID } from "@/lib/ai/credentials/constants";
import {
  deleteFunctionBinding,
  deleteFunctionBindings,
  getCatalogSettingsForScope,
  listFunctionBindingsForScope,
  normalizeCatalogScopeId,
  resetCatalogScope,
  upsertFunctionBinding,
  upsertProviderActivation,
} from "@/lib/queries/aiCatalog";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveClassSettingsViewer } from "@/lib/settings/classViewerRole";
import type { ViewerRole } from "@/lib/settings/capabilities";
import type { AiInstitutionPolicy } from "@/types/aiSettings";

export interface CatalogActionResult {
  ok: boolean;
  error?: string;
}

function ok(): CatalogActionResult {
  return { ok: true };
}

function fail(message: string): CatalogActionResult {
  return { ok: false, error: message };
}

async function resolveViewerForInstitution(
  supabase: Awaited<ReturnType<typeof verifySession>>["supabase"],
  userId: string,
  institutionId: string,
): Promise<ViewerRole> {
  const [superRes, memberRes] = await Promise.all([
    supabase
      .from("platform_super_admins")
      .select("user_id")
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("institution_members")
      .select("user_id")
      .eq("institution_id", institutionId)
      .eq("user_id", userId)
      .eq("role", "admin")
      .maybeSingle(),
  ]);
  if (!superRes.error && superRes.data) return "super_admin";
  if (!memberRes.error && memberRes.data) return "institution_admin";
  return "viewer";
}

async function loadInstitutionIdForClass(
  supabase: Awaited<ReturnType<typeof verifySession>>["supabase"],
  classDbId: string,
): Promise<{ institutionId: string; classShortId: string } | undefined> {
  const { data, error } = await supabase
    .from("classes")
    .select("institution_id, class_id")
    .eq("id", classDbId)
    .maybeSingle();
  if (error) throw error;
  if (!data?.institution_id) return undefined;
  return {
    institutionId: data.institution_id as string,
    classShortId: data.class_id as string,
  };
}

async function assertPlatformSuperAdmin(
  supabase: Awaited<ReturnType<typeof verifySession>>["supabase"],
  userId: string,
) {
  const { data, error } = await supabase
    .from("platform_super_admins")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new Error("Only platform super admins may edit platform AI catalog");
  }
}

async function assertCatalogEditAccess(input: {
  supabase: Awaited<ReturnType<typeof verifySession>>["supabase"];
  userId: string;
  scope: AiSettingsScope;
  scopeId: string;
  section: AiConfigSection;
}): Promise<{
  institutionId?: string;
  classShortId?: string;
  institutionPolicy?: AiInstitutionPolicy;
}> {
  const scopeId = normalizeCatalogScopeId(input.scope, input.scopeId);

  if (input.scope === "platform") {
    await assertPlatformSuperAdmin(input.supabase, input.userId);
    return {};
  }

  if (input.scope === "institution") {
    const viewerRole = await resolveViewerForInstitution(
      input.supabase,
      input.userId,
      scopeId,
    );
    const institutionPolicy = await getInstitutionAiPolicy(
      input.supabase,
      scopeId,
    );
    assertCanEditInstitutionAiConfig({
      viewerRole,
      section: input.section,
      institutionPolicy,
    });
    return { institutionId: scopeId, institutionPolicy };
  }

  const classMeta = await loadInstitutionIdForClass(input.supabase, scopeId);
  if (!classMeta?.institutionId) {
    throw new Error("Class not found");
  }
  const [{ viewerRole }, institutionPolicy, classOverridePolicy] = await Promise.all([
    resolveClassSettingsViewer(input.supabase, input.userId, scopeId),
    getInstitutionAiPolicy(input.supabase, classMeta.institutionId),
    getClassAiOverride(input.supabase, scopeId),
  ]);
  assertCanEditClassAiConfig({
    viewerRole,
    section: input.section,
    institutionPolicy,
    classOverridePolicy,
  });
  return {
    institutionId: classMeta.institutionId,
    classShortId: classMeta.classShortId,
    institutionPolicy,
  };
}

/** Invalidate runtime model-config cache only; UI reloads via SWR. */
async function afterCatalogMutation(input: {
  scope: AiSettingsScope;
  institutionId?: string;
  classDbId?: string;
}) {
  clearModelConfigCache();
  clearSpeechProviderKeyCache();
  if (input.scope === "platform") {
    return;
  }
  if (input.scope === "institution" && input.institutionId) {
    await invalidateModelConfigCacheForInstitution(input.institutionId);
    await invalidateSpeechProviderKeyCacheForInstitution(input.institutionId);
    return;
  }
  if (input.scope === "class" && input.classDbId) {
    invalidateModelConfigCache(input.classDbId);
    await invalidateSpeechProviderKeyCacheForClass(input.classDbId);
    if (input.institutionId) {
      await invalidateModelConfigCacheForInstitution(input.institutionId);
      await invalidateSpeechProviderKeyCacheForInstitution(input.institutionId);
    }
  }
}

export async function loadCatalogSettingsAction(
  scope: AiSettingsScope,
  scopeId: string,
): Promise<LocalAiSettingsState> {
  const { supabase } = await verifySession();
  return getCatalogSettingsForScope(supabase, scope, scopeId);
}

export async function activateCatalogProviderAction(input: {
  scope: AiSettingsScope;
  scopeId: string;
  providerId: ProviderId;
  apiKey: string;
}): Promise<CatalogActionResult> {
  try {
    const { user, supabase } = await verifySession();
    const scopeId = normalizeCatalogScopeId(input.scope, input.scopeId);
    if (input.scope !== "platform") return fail("Provider keys are managed at platform scope.");
    await assertPlatformSuperAdmin(supabase, user.id);

    const trimmed = input.apiKey.trim();
    if (!trimmed) {
      return fail("API key is required");
    }

    await upsertProviderActivation(supabase, {
      scope: input.scope,
      scopeId,
      providerId: input.providerId,
      usePlatformDefault: false,
      isActive: true,
      encryptedApiKey: encryptApiKey(trimmed),
      keyHint: keyHintFromPlaintext(trimmed),
      updatedBy: user.id,
    });

    await afterCatalogMutation({ scope: "platform" });
    return ok();
  } catch (err) {
    return fail((err as Error).message);
  }
}

async function clearFunctionBindingsForProvider(
  supabase: SupabaseClient,
  scope: AiSettingsScope,
  scopeId: string,
  providerId: ProviderId,
): Promise<void> {
  const rows = await listFunctionBindingsForScope(supabase, scope, scopeId);
  const staleKeys = rows
    .filter((row) => row.provider_id === providerId && row.model_id !== "standard")
    .map((row) => row.binding_key);
  await deleteFunctionBindings(supabase, scope, scopeId, staleKeys);
}

export async function deactivateCatalogProviderAction(input: {
  scope: AiSettingsScope;
  scopeId: string;
  providerId: ProviderId;
}): Promise<CatalogActionResult> {
  try {
    const { user, supabase } = await verifySession();
    const scopeId = normalizeCatalogScopeId(input.scope, input.scopeId);
    const ctx = await assertCatalogEditAccess({
      supabase,
      userId: user.id,
      scope: input.scope,
      scopeId,
      section: "providers",
    });

    await upsertProviderActivation(supabase, {
      scope: input.scope,
      scopeId,
      providerId: input.providerId,
      usePlatformDefault: input.scope !== "platform",
      isActive: false,
      encryptedApiKey: null,
      keyHint: null,
      updatedBy: user.id,
    });

    await clearFunctionBindingsForProvider(
      supabase,
      input.scope,
      scopeId,
      input.providerId,
    );

    await afterCatalogMutation({
      scope: input.scope,
      institutionId: ctx.institutionId,
      classDbId: input.scope === "class" ? scopeId : undefined,
    });
    return ok();
  } catch (err) {
    return fail((err as Error).message);
  }
}

export async function setCatalogUsePlatformProviderAction(input: {
  scope: AiSettingsScope;
  scopeId: string;
  providerId: ProviderId;
  usePlatform: boolean;
}): Promise<CatalogActionResult> {
  try {
    const { user, supabase } = await verifySession();
    const scopeId = normalizeCatalogScopeId(input.scope, input.scopeId);

    if (input.scope === "platform") {
      return fail("Parent default toggle does not apply at platform scope");
    }

    const ctx = await assertCatalogEditAccess({
      supabase,
      userId: user.id,
      scope: input.scope,
      scopeId,
      section: "providers",
    });

    if (ctx.institutionPolicy) {
      assertCanUsePlatformDefault({
        scope: input.scope as "institution" | "class",
        usePlatform: input.usePlatform,
        institutionPolicy: ctx.institutionPolicy,
      });
    }

    await upsertProviderActivation(supabase, {
      scope: input.scope,
      scopeId,
      providerId: input.providerId,
      usePlatformDefault: input.usePlatform,
      isActive: false,
      encryptedApiKey: null,
      keyHint: null,
      updatedBy: user.id,
    });

    await afterCatalogMutation({
      scope: input.scope,
      institutionId: ctx.institutionId,
      classDbId: input.scope === "class" ? scopeId : undefined,
    });
    return ok();
  } catch (err) {
    return fail((err as Error).message);
  }
}

export async function saveCatalogFunctionBindingAction(input: {
  scope: AiSettingsScope;
  scopeId: string;
  bindingKey: string;
  binding: FunctionBindingState;
}): Promise<CatalogActionResult> {
  try {
    const { user, supabase } = await verifySession();
    const scopeId = normalizeCatalogScopeId(input.scope, input.scopeId);
    const binding = normalizeFunctionBinding(input.binding);
    if (input.bindingKey === "realtime_dialogue" &&
        (binding.providerId !== "google" || !["standard", "gemini-4-live"].includes(binding.modelId))) {
      return fail("Unknown conversation mode.");
    }
    const ctx = await assertCatalogEditAccess({
      supabase,
      userId: user.id,
      scope: input.scope,
      scopeId,
      section: "functions",
    });

    await upsertFunctionBinding(supabase, {
      scope: input.scope,
      scopeId,
      bindingKey: input.bindingKey,
      providerId: binding.providerId,
      modelId: binding.modelId,
      standardByDefault: binding.standardByDefault,
      reasoning: binding.reasoning ?? null,
      updatedBy: user.id,
    });

    await afterCatalogMutation({
      scope: input.scope,
      institutionId: ctx.institutionId,
      classDbId: input.scope === "class" ? scopeId : undefined,
    });
    return ok();
  } catch (err) {
    return fail((err as Error).message);
  }
}

function bindingKeysForParent(parentKey: string): string[] {
  const fn = CATALOG_FUNCTIONS.find((f) => f.key === parentKey);
  const subKeys =
    fn?.subFunctions?.map((sub) =>
      subFunctionBindingKey(parentKey, sub.key),
    ) ?? [];
  return [parentKey, ...subKeys];
}

export async function setCatalogUsePlatformFunctionDefaultAction(input: {
  scope: AiSettingsScope;
  scopeId: string;
  parentKey: string;
  usePlatform: boolean;
}): Promise<CatalogActionResult> {
  try {
    if (input.scope === "platform") {
      return fail("Parent default toggle does not apply at platform scope");
    }

    const { user, supabase } = await verifySession();
    const scopeId = normalizeCatalogScopeId(input.scope, input.scopeId);
    const ctx = await assertCatalogEditAccess({
      supabase,
      userId: user.id,
      scope: input.scope,
      scopeId,
      section: "functions",
    });

    if (input.usePlatform) {
      await deleteFunctionBindings(
        supabase,
        input.scope,
        scopeId,
        bindingKeysForParent(input.parentKey),
      );
    } else {
      let seedBinding: FunctionBindingState | undefined;
      if (input.scope === "class" && ctx.institutionId) {
        const [institution, platform] = await Promise.all([
          getCatalogSettingsForScope(supabase, "institution", ctx.institutionId),
          getCatalogSettingsForScope(
            supabase,
            "platform",
            PLATFORM_SCOPE_ID,
          ),
        ]);
        seedBinding = resolveInstitutionEffectiveFunctionBinding(
          institution,
          platform,
          input.parentKey,
        );
      } else if (input.scope === "institution" || input.parentKey === "realtime_dialogue") {
        const platform = await getCatalogSettingsForScope(
          supabase,
          "platform",
          PLATFORM_SCOPE_ID,
        );
        seedBinding = platform.functions[input.parentKey];
      }

      if (!seedBinding && input.parentKey === "realtime_dialogue") seedBinding = { providerId: "google", modelId: "standard" };
      if (seedBinding) {
        const binding = normalizeFunctionBinding(seedBinding);
        await upsertFunctionBinding(supabase, {
          scope: input.scope,
          scopeId,
          bindingKey: input.parentKey,
          providerId: binding.providerId,
          modelId: binding.modelId,
          standardByDefault: binding.standardByDefault,
          reasoning: binding.reasoning ?? null,
          updatedBy: user.id,
        });
      }
    }

    await afterCatalogMutation({
      scope: input.scope,
      institutionId: ctx.institutionId,
      classDbId: input.scope === "class" ? scopeId : undefined,
    });
    return ok();
  } catch (err) {
    return fail((err as Error).message);
  }
}

export async function clearCatalogFunctionBindingAction(input: {
  scope: AiSettingsScope;
  scopeId: string;
  bindingKey: string;
}): Promise<CatalogActionResult> {
  try {
    const { user, supabase } = await verifySession();
    const scopeId = normalizeCatalogScopeId(input.scope, input.scopeId);
    const ctx = await assertCatalogEditAccess({
      supabase,
      userId: user.id,
      scope: input.scope,
      scopeId,
      section: "functions",
    });

    await deleteFunctionBinding(
      supabase,
      input.scope,
      scopeId,
      input.bindingKey,
    );

    await afterCatalogMutation({
      scope: input.scope,
      institutionId: ctx.institutionId,
      classDbId: input.scope === "class" ? scopeId : undefined,
    });
    return ok();
  } catch (err) {
    return fail((err as Error).message);
  }
}

export async function resetCatalogScopeAction(input: {
  scope: AiSettingsScope;
  scopeId: string;
  section?: AiConfigSection;
}): Promise<CatalogActionResult> {
  try {
    const { user, supabase } = await verifySession();
    const scopeId = normalizeCatalogScopeId(input.scope, input.scopeId);
    // Resetting wipes only the requested section (or both, when omitted), so
    // the viewer only needs edit rights to the section(s) actually being
    // wiped — a partial-rights viewer must not be able to use this to wipe
    // the section they can't otherwise edit.
    let ctx: { institutionId?: string } = {};
    if (!input.section || input.section === "providers") {
      ctx = await assertCatalogEditAccess({
        supabase,
        userId: user.id,
        scope: input.scope,
        scopeId,
        section: "providers",
      });
    }
    if (!input.section || input.section === "functions") {
      ctx = await assertCatalogEditAccess({
        supabase,
        userId: user.id,
        scope: input.scope,
        scopeId,
        section: "functions",
      });
    }

    await resetCatalogScope(supabase, input.scope, scopeId, input.section);

    await afterCatalogMutation({
      scope: input.scope,
      institutionId: ctx.institutionId,
      classDbId: input.scope === "class" ? scopeId : undefined,
    });
    return ok();
  } catch (err) {
    return fail((err as Error).message);
  }
}

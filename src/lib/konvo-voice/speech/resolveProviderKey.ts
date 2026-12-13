import "server-only";

import type { ProviderId } from "@/lib/ai/catalog/types";
import { PLATFORM_SCOPE_ID } from "@/lib/ai/credentials/constants";
import {
  buildEffectiveCatalogRuntimeState,
  getProviderApiKey,
} from "@/lib/ai/catalog/buildEffectiveRuntime";
import { getCatalogSecretsForScope } from "@/lib/queries/aiCatalog";
import { createServiceRoleClient } from "@/lib/supabase-server";

/** Per warm server instance; not shared across lambdas/regions. */
const CACHE_TTL_MS = 5 * 60 * 1000;

type CacheEntry = {
  providerApiKey: string | null;
  expiresAt: number;
};

type SpeechProviderKeyCacheStore = {
  cache: Map<string, CacheEntry>;
  inflight: Map<string, Promise<string | null>>;
};

const globalStore = globalThis as typeof globalThis & {
  __speechProviderKeyCacheStore?: SpeechProviderKeyCacheStore;
};

function getStore(): SpeechProviderKeyCacheStore {
  if (!globalStore.__speechProviderKeyCacheStore) {
    globalStore.__speechProviderKeyCacheStore = {
      cache: new Map(),
      inflight: new Map(),
    };
  }
  return globalStore.__speechProviderKeyCacheStore;
}

function cacheKey(assignmentId: string, providerId: ProviderId): string {
  return `${providerId}:${assignmentId}`;
}

function getCached(key: string): string | null | undefined {
  const { cache } = getStore();
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() >= entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return entry.providerApiKey;
}

function setCached(key: string, providerApiKey: string | null): void {
  getStore().cache.set(key, {
    providerApiKey,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

async function loadClassAndInstitutionForAssignment(assignmentId: string): Promise<{
  classDbId: string | null;
  institutionId: string | null;
}> {
  const service = createServiceRoleClient();
  const { data: assignment, error: assignmentError } = await service
    .from("assignments")
    .select("class_id,status")
    .eq("assignment_id", assignmentId)
    .maybeSingle();
  if (assignmentError) throw assignmentError;
  if (!assignment || (!assignment.class_id && assignment.status !== "template_preview")) throw new Error("Assignment unavailable");
  const classDbId = (assignment?.class_id as string | null) ?? null;
  if (!classDbId) {
    return { classDbId: null, institutionId: null };
  }

  const { data: classRow, error: classError } = await service
    .from("classes")
    .select("institution_id")
    .eq("id", classDbId)
    .maybeSingle();
  if (classError) throw classError;

  return {
    classDbId,
    institutionId: (classRow?.institution_id as string | null) ?? null,
  };
}

export async function resolveProviderApiKeyForAssignment(
  assignmentId: string,
  providerId: ProviderId,
): Promise<string | null> {
  const key = cacheKey(assignmentId, providerId);
  const hit = getCached(key);
  if (hit !== undefined) return hit;

  const { inflight } = getStore();
  let pending = inflight.get(key);
  if (!pending) {
    pending = (async () => {
      const { classDbId, institutionId } =
        await loadClassAndInstitutionForAssignment(assignmentId);


      const service = createServiceRoleClient();
      const [platformSecrets, institutionSecrets, classSecrets] = await Promise.all([
        getCatalogSecretsForScope(service, "platform", PLATFORM_SCOPE_ID),
        institutionId
          ? getCatalogSecretsForScope(service, "institution", institutionId)
          : Promise.resolve(null),
        classDbId ? getCatalogSecretsForScope(service, "class", classDbId) : null,
      ]);

      const runtime = buildEffectiveCatalogRuntimeState(
        platformSecrets,
        institutionSecrets,
        classSecrets,
      );
      return getProviderApiKey(runtime, providerId);
    })()
      .then((providerApiKey) => {
        if (inflight.get(key) === pending) setCached(key, providerApiKey);
        return providerApiKey;
      })
      .finally(() => {
        if (inflight.get(key) === pending) inflight.delete(key);
      });
    inflight.set(key, pending);
  }

  return pending;
}

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { buildEffectiveCatalogRuntimeState } from "../src/lib/ai/catalog/buildEffectiveRuntime";
import { encryptApiKey } from "../src/lib/ai/credentials/crypto";
import type { AiProviderActivationRow, CatalogScopeSecrets } from "../src/types/aiCatalog";

test("only an enabled, inherited platform activation supplies a provider key", () => {
  const previous = process.env.AI_CREDENTIALS_ENCRYPTION_KEY;
  process.env.AI_CREDENTIALS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  try {
    const activation: AiProviderActivationRow = {
      scope: "platform", scope_id: "platform", provider_id: "google",
      is_active: true, use_platform_default: false,
      encrypted_api_key: encryptApiKey("platform"), key_hint: "form",
      updated_at: "", updated_by: null,
    };
    const platform: CatalogScopeSecrets = { providers: [activation], bindings: [] };
    for (const scope of ["institution", "class"] as const) {
      const child = { ...activation, scope, encrypted_api_key: encryptApiKey("retired") };
      const resolve = (row?: AiProviderActivationRow) => {
        const settings = { providers: row ? [row] : [], bindings: [] };
        return buildEffectiveCatalogRuntimeState(platform,
          scope === "institution" ? settings : null,
          scope === "class" ? settings : null);
      };
      assert.equal(resolve().providerApiKeys.google, "platform");
      assert.equal(resolve({ ...child, use_platform_default: true }).providerApiKeys.google, "platform");
      assert.equal(resolve(child).providers.google.isActive, false);
      assert.equal(resolve(child).providerApiKeys.google, undefined);
      assert.equal(resolve({ ...child, is_active: false }).providerApiKeys.google, undefined);
    }
    activation.encrypted_api_key = encryptApiKey("rotated");
    assert.equal(buildEffectiveCatalogRuntimeState(platform, null).providerApiKeys.google, "rotated");
    activation.is_active = false;
    assert.equal(buildEffectiveCatalogRuntimeState(platform, null).providerApiKeys.google, undefined);
  } finally {
    if (previous === undefined) delete process.env.AI_CREDENTIALS_ENCRYPTION_KEY;
    else process.env.AI_CREDENTIALS_ENCRYPTION_KEY = previous;
  }
});

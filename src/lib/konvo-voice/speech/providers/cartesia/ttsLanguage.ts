import { getProviderLanguageCodeForKonvo } from "@/lib/konvo-voice/konvoLocaleCapabilitiesHelpers";

export function cartesiaTtsLanguage(locale: string) {
  if (locale === "en-IN") return { locale };
  return { language: locale === "od" ? "or" : getProviderLanguageCodeForKonvo(locale) };
}

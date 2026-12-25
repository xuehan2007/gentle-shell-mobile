import { NativeModules } from 'react-native';

export type Language = 'en' | 'es' | 'zh';

export type LanguagePreference = 'system' | Language;

export const DEFAULT_LANGUAGE: Language = 'en';

export const LANGUAGES: readonly { code: Language; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'zh', name: '简体中文' },
];

export function normalizeLanguage(value: string | null | undefined): Language {
  const primary = (value ?? '').split(/[-_]/)[0]?.trim().toLowerCase() ?? '';
  return LANGUAGES.find((l) => l.code === primary)?.code ?? DEFAULT_LANGUAGE;
}

export function readPreference(raw: string | null | undefined): LanguagePreference {
  return raw === 'en' || raw === 'es' || raw === 'zh' || raw === 'system' ? raw : 'system';
}

export function systemLocale(): string {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (typeof locale === 'string' && locale) return locale;
  } catch {
  }
  try {
    const manager = (NativeModules as Record<string, unknown>).I18nManager as { localeIdentifier?: unknown; getConstants?: () => { localeIdentifier?: unknown } } | undefined;
    const id = manager?.localeIdentifier ?? manager?.getConstants?.().localeIdentifier;
    if (typeof id === 'string') return id;
  } catch {
  }
  return '';
}

export function resolveLanguage(preference: LanguagePreference, system: () => string = systemLocale): Language {
  return preference === 'system' ? normalizeLanguage(system()) : preference;
}

import { ConfigProvider } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/en';
import 'dayjs/locale/zh-cn';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useSyncExternalStore } from 'react';

import enUSMessages from '../locales/en-US.json';
import zhCNMessages from '../locales/zh-CN.json';

export type LocaleCode = 'zh-CN' | 'en-US';
export type TranslationValue = string | number | boolean | null | undefined;
export type TranslationParams = Record<string, TranslationValue>;

interface MessageDescriptorLike {
  code: string;
  params?: TranslationParams;
}

const STORAGE_KEY = 'billweave.locale';
const DEFAULT_LOCALE: LocaleCode = 'zh-CN';

const RESOURCES: Record<LocaleCode, Record<string, unknown>> = {
  'zh-CN': zhCNMessages as Record<string, unknown>,
  'en-US': enUSMessages as Record<string, unknown>,
};

const ANT_LOCALES = {
  'zh-CN': zhCN,
  'en-US': enUS,
} as const;

const DAYJS_LOCALES = {
  'zh-CN': 'zh-cn',
  'en-US': 'en',
} as const;

const SUPPORTED_LOCALES: LocaleCode[] = ['zh-CN', 'en-US'];

const listeners = new Set<() => void>();

function parseLocale(value: string | null | undefined): LocaleCode | null {
  return value === 'zh-CN' || value === 'en-US' ? value : null;
}

function detectInitialLocale(): LocaleCode {
  if (typeof window === 'undefined') {
    return DEFAULT_LOCALE;
  }

  const storedLocale = parseLocale(window.localStorage.getItem(STORAGE_KEY));
  if (storedLocale) {
    return storedLocale;
  }

  const browserLocale = window.navigator.language.toLowerCase();
  if (browserLocale.startsWith('en')) {
    return 'en-US';
  }
  return DEFAULT_LOCALE;
}

let currentLocale = detectInitialLocale();

function applyLocaleSideEffects(locale: LocaleCode) {
  dayjs.locale(DAYJS_LOCALES[locale]);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

applyLocaleSideEffects(currentLocale);

function notifyListeners() {
  listeners.forEach((listener) => listener());
}

function getDictionaryValue(dictionary: Record<string, unknown>, key: string): unknown {
  return key.split('.').reduce<unknown>((current, segment) => {
    if (!current || typeof current !== 'object') {
      return undefined;
    }
    return (current as Record<string, unknown>)[segment];
  }, dictionary);
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = params[key];
    return value === null || value === undefined ? '' : String(value);
  });
}

export function hasTranslation(key: string, locale: LocaleCode = currentLocale): boolean {
  return typeof getDictionaryValue(RESOURCES[locale], key) === 'string';
}

export function translate(key: string, params?: TranslationParams, locale: LocaleCode = currentLocale): string {
  const rawValue = getDictionaryValue(RESOURCES[locale], key);
  if (typeof rawValue !== 'string') {
    return key;
  }
  return interpolate(rawValue, params);
}

export function translateMessage(
  value: MessageDescriptorLike | string | null | undefined,
  fallbackKey?: string,
  locale: LocaleCode = currentLocale,
): string {
  if (!value) {
    return fallbackKey ? translate(fallbackKey, undefined, locale) : '';
  }

  if (typeof value === 'string') {
    if (hasTranslation(value, locale)) {
      return translate(value, undefined, locale);
    }
    return value;
  }

  if (hasTranslation(value.code, locale)) {
    return translate(value.code, value.params, locale);
  }
  return value.code;
}

export function getLocale(): LocaleCode {
  return currentLocale;
}

export function getSupportedLocales(): LocaleCode[] {
  return [...SUPPORTED_LOCALES];
}

export function setLocale(locale: LocaleCode, options?: { persist?: boolean }) {
  const persist = options?.persist ?? true;
  if (persist && typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, locale);
  }

  if (currentLocale === locale) {
    applyLocaleSideEffects(locale);
    return;
  }

  currentLocale = locale;
  applyLocaleSideEffects(locale);
  notifyListeners();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocale() {
  return useSyncExternalStore(subscribe, getLocale, () => DEFAULT_LOCALE);
}

export function useI18n() {
  const locale = useLocale();
  return useMemo(
    () => ({
      locale,
      setLocale,
      t: (key: string, params?: TranslationParams) => translate(key, params, locale),
      translateMessage: (
        value: MessageDescriptorLike | string | null | undefined,
        fallbackKey?: string,
      ) => translateMessage(value, fallbackKey, locale),
    }),
    [locale],
  );
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const locale = useLocale();

  useEffect(() => {
    applyLocaleSideEffects(locale);
  }, [locale]);

  return <ConfigProvider locale={ANT_LOCALES[locale]}>{children}</ConfigProvider>;
}

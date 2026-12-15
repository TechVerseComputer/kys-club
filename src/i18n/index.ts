import en from './en';
import hi from './hi';
import mr from './mr';

export type Lang = 'en' | 'hi' | 'mr';
export type Dict = typeof en;
export const LANGS: { code: Lang; short: string; name: string }[] = [
  { code: 'en', short: 'EN', name: 'English' },
  { code: 'hi', short: 'हिं', name: 'हिंदी' },
  { code: 'mr', short: 'मरा', name: 'मराठी' },
];
const DICTS: Record<Lang, Dict> = { en, hi, mr };

/** Language of the current page (from its URL: /, /hi/…, /mr/…). */
export const langOf = (locale: string | undefined): Lang => (locale === 'hi' || locale === 'mr' ? locale : 'en');
export const t = (lang: Lang) => DICTS[lang];
/** Same page path in a language, e.g. path('mr', '/register/') → '/mr/register/'. */
export const path = (lang: Lang, p: string) => (lang === 'en' ? p : `/${lang}${p}`);
/** Strip the language prefix from a URL path. */
export const basePath = (p: string) => p.replace(/^\/(hi|mr)(?=\/|$)/, '') || '/';

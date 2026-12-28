import { defineBoot } from '#q-app/wrappers'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import messages from '@/i18n'

export const RTL_LOCALES = ['fa-IR', 'ar', 'he', 'ur']

export function isRtlLocale(locale) {
  if (!locale || typeof locale !== 'string') return false
  return RTL_LOCALES.some(rtl => locale === rtl || locale.startsWith(`${rtl}-`))
}

const quasarLangLoaders = {
  'en-US': () => import('quasar/lang/en-US'),
  'fr-FR': () => import('quasar/lang/fr'),
  'de-DE': () => import('quasar/lang/de'),
  'zh-CN': () => import('quasar/lang/zh-CN'),
  'pt-BR': () => import('quasar/lang/pt-BR'),
  'fa-IR': () => import('quasar/lang/fa-IR')
}

export async function applyLocaleDirection(locale) {
  const rtl = isRtlLocale(locale)
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('dir', rtl ? 'rtl' : 'ltr')
    document.documentElement.setAttribute('lang', locale || 'en-US')
  }
  const loader = quasarLangLoaders[locale] || quasarLangLoaders['en-US']
  try {
    const langPack = await loader()
    if (Quasar && typeof Quasar.lang?.set === 'function') {
      Quasar.lang.set(langPack.default)
    }
  } catch {
    // Gracefully skip if running in minimal test environments
  }
}

let language = localStorage.getItem("system_language");
if (!language) {
  language = "en-US";
  localStorage.setItem("system_language", language);
}

const i18n = createI18n({
  legacy: false, // Use Composition API
  globalInjection: true, // Enable global $t in templates
  locale: language,
  fallbackLocale: 'en-US',
  messages
})

export default defineBoot(async ({ app }) => {
  app.use(i18n)
  await applyLocaleDirection(language)

  // Quasar's dev entry hardcodes app.config.performance = true, which makes Vue
  // scan the whole User-Timing buffer on every render. vue-i18n emits 3 uncleared
  // performance.measure entries per $t() call and never clears them, so the buffer
  // grows unbounded over a session and renders get progressively slower. Disable
  // it in dev; production builds never set the flag in the first place.
  if (process.env.DEV)
    app.config.performance = false
})

export const $t = (...args) => i18n.global.t(...args)

/**
 * plugins/ui-init.client.ts
 * @why Client-side UI initialization — locale restoration, tooltip registry, interaction observers
 * @defaults defineNuxtPlugin
 * @deps ~/stores/ui (useUiStore)
 */
import { useUiStore } from '~/stores/ui'

export default defineNuxtPlugin((nuxtApp) => {
  if (import.meta.client) {
    const ui = useUiStore()
    console.log('[DEBUG:ui-init] plugin running — ui.locale:', ui.locale.value)
    nuxtApp.hook('app:mounted', () => {
      const i18n = (nuxtApp as Record<string, unknown>).$i18n as { locale?: { value: string } } | undefined
      console.log('[DEBUG:ui-init] app:mounted — i18n.locale:', i18n?.locale?.value, 'ui.locale before:', ui.locale.value)
      let saved: string | null = null
      try { saved = localStorage.getItem('locale') } catch { /* noop */ }
      const supported = ['en', 'es', 'pt', 'fr', 'ja', 'zh', 'ar', 'hi', 'nl', 'de', 'it', 'ko', 'pl', 'ru', 'sv', 'tr']
      if (saved && supported.includes(saved)) {
        // Restore the user's saved choice (i18n always reports a default, which used to overwrite it).
        ui.setLocale(saved as 'en')
        if (i18n?.locale) i18n.locale.value = saved
      } else if (i18n?.locale?.value) {
        ui.setLocale(i18n.locale.value as 'en' | 'es' | 'fr' | 'pt' | 'ar' | 'hi' | 'ja' | 'zh' | 'nl' | 'de')
      } else {
        ui.initLocale()
      }
      console.log('[DEBUG:ui-init] app:mounted — ui.locale after:', ui.locale.value)
    })
  }
})

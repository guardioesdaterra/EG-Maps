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
      // Restore the saved (or browser) locale. The i18n locale is always
      // 'en' at this point (SSR parity), so it must not overwrite the store;
      // useI18n watches ui.locale and loads the catalog before switching.
      ui.initLocale()
      console.log('[DEBUG:ui-init] app:mounted — ui.locale after:', ui.locale.value)
    })
  }
})

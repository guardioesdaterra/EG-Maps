/**
 * vue-i18n configuration for @nuxtjs/i18n.
 *
 * Catalogs are NOT imported here. nuxt.config.ts lists every locale with a
 * `file`, and @nuxtjs/i18n loads each one on demand (only the default/fallback
 * `en` is needed for SSR and first paint). Importing them here would put all
 * 16 catalogs (~600 KB) in the startup bundle and fetch them on every load.
 */
export default defineI18nConfig(() => ({
  legacy: false,
  fallbackLocale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  silentFallbackWarn: true,
}))

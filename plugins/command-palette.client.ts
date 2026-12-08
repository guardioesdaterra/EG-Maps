/**
 * plugins/command-palette.client.ts
 * @why Command palette keyboard shortcut (Cmd+K) and global event listener
 * @defaults defineNuxtPlugin
 * @deps @/composables/useCommandPalette (useCommandPalette); @/composables/useDarkMode (useDarkMode); @/composables/useI18n (useI18n)
 */
import { useCommandPalette } from '@/composables/useCommandPalette'
import { useDarkMode } from '@/composables/useDarkMode'
import { useI18n } from '@/composables/useI18n'

export default defineNuxtPlugin(() => {
  if (import.meta.server) return

  const { register } = useCommandPalette()
  const { t, locale } = useI18n()

  register({
    id: 'nav:home',
    group: t('palette.groupNavigation'),
    label: t('nav.home'),
    icon: 'tabler:home',
    keywords: ['home', 'index', 'landing'],
    onSelect: () => { void navigateTo('/') },
  })
  register({
    id: 'nav:info',
    group: t('palette.groupNavigation'),
    label: t('nav.info'),
    icon: 'tabler:info-circle',
    keywords: ['about', 'info', 'feedback'],
    onSelect: () => { void navigateTo('/info') },
  })
  register({
    id: 'nav:project-grants',
    group: t('palette.groupNavigation'),
    label: t('nav.projectGrants'),
    icon: 'tabler:chart-line',
    keywords: ['grants', 'projects', 'funding'],
    onSelect: () => { void navigateTo('/project-grants') },
  })
  register({
    id: 'nav:endangered-species',
    group: t('palette.groupNavigation'),
    label: t('nav.endangeredSpecies'),
    icon: 'tabler:paw',
    keywords: ['species', 'wildlife', 'endangered'],
    onSelect: () => { void navigateTo('/endangered-species') },
  })
  register({
    id: 'nav:observatory',
    group: t('palette.groupNavigation'),
    label: t('nav.observatoryOfVulcan'),
    icon: 'tabler:volcano',
    keywords: ['observatory', 'vulcan', 'ree', 'mining'],
    onSelect: () => { void navigateTo('/vulcan-observatory') },
  })

  const dark = useDarkMode()
  register({
    id: 'theme:toggle',
    group: t('palette.groupSettings'),
    label: dark.isDark.value ? t('nav.switchToLight') : t('nav.switchToDark'),
    icon: dark.isDark.value ? 'tabler:brightness-half' : 'tabler:moon-2',
    shortcut: 'Ctrl+Shift+D',
    keywords: ['theme', 'dark', 'light', 'mode'],
    onSelect: () => { dark.toggle() },
  })

  const LOCALES = ['en', 'es', 'fr', 'pt', 'ar', 'hi', 'ja', 'zh', 'nl', 'de', 'it', 'ko', 'pl', 'ru', 'sv', 'tr'] as const
  const LOCALE_NAMES: Record<typeof LOCALES[number], string> = {
    en: 'English', es: 'Español', fr: 'Français', pt: 'Português',
    ar: 'العربية', hi: 'हिन्दी', ja: '日本語', zh: '中文',
    nl: 'Nederlands', de: 'Deutsch', it: 'Italiano', ko: '한국어',
    pl: 'Polski', ru: 'Русский', sv: 'Svenska', tr: 'Türkçe',
  }
  for (const code of LOCALES) {
    register({
      id: `lang:${code}`,
      group: t('palette.groupLanguage'),
      label: LOCALE_NAMES[code],
      icon: 'tabler:language',
      keywords: ['language', 'locale', code, LOCALE_NAMES[code].toLowerCase()],
      onSelect: () => {
        locale.value = code
      },
    })
  }
})

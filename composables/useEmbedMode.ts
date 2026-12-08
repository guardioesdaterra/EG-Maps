/**
 * composables/useEmbedMode.ts
 * @why Single source of truth for embedded-viewer URL parameters.
 *
 *       Map pages run inside third-party hosts (earthguardians.org Squarespace,
 *       Vulcan Observatory) as iframes. Hosts tune the embedded map through
 *       query params — which chrome stays visible, the language/theme/region
 *       the map boots with, and whether gestures are gated behind a
 *       click-to-activate overlay so the host page keeps its scroll.
 *
 *       Historical params stay valid and unchanged:
 *         embed=true | embedded | iframe | eg-embed  embedded context flag
 *         hideAll=true                                hides all chrome
 *         no-control=true                             hides header + controls
 *         controls=true                               forces controls visible
 *
 *       New params (see docs/embed-mode.md):
 *         header=0     hide the unified header
 *         panels=0     hide filter/side panels and the import widget
 *         legend=0     hide the data legend bubble
 *         controls=0   hide the map control bar and zoom control
 *         interactive=click|none   gate map gestures behind activation
 *         lang=<locale>            boot locale (en, es, pt, …)
 *         region=<slug>            initial crew region filter
 *         theme=light|dark|auto    boot theme
 *
 * @functions useEmbedMode
 * @connections composables/useMapBase.ts, layouts/default.vue,
 *              components/EmbedGate.vue, docs/embed-mode.md
 */
import { computed } from 'vue'

export type EmbedInteractiveMode = 'always' | 'click' | 'none'

/** Query keys that mark the page as embedded (any truthy value, bare key = true). */
const EMBED_KEYS = ['embed', 'embedded', 'iframe', 'eg-embed'] as const

function rawQueryValue(name: string): string | undefined {
  const route = useRoute()
  const routeValue = route.query[name]
  if (routeValue !== undefined) {
    return Array.isArray(routeValue) ? String(routeValue[0] ?? '') : String(routeValue ?? '')
  }
  if (import.meta.client !== true) return undefined
  const live = new URLSearchParams(window.location.search).get(name)
  if (live !== null) return live
  const initial = document.documentElement.dataset.egInitialMapSearch ?? ''
  const fromDataset = new URLSearchParams(initial).get(name)
  return fromDataset === null ? undefined : fromDataset
}

/** Presence-style flag: `?embed`, `?embed=1`, `?embed=true`, `?embed=yes` are all true. */
function flagIsTrue(value: string | undefined): boolean {
  if (value === undefined) return false
  const s = value.toLowerCase().trim()
  return s === '' || s === '1' || s === 'true' || s === 'yes' || s === 'on'
}

/**
 * Tri-state chrome flag: absent = null (keep page default),
 * `0|false|no|off|hide` = false (hidden), anything else = true (shown).
 */
function flagTriState(name: string): boolean | null {
  const value = rawQueryValue(name)
  if (value === undefined) return null
  const s = value.toLowerCase().trim()
  if (['0', 'false', 'no', 'off', 'hide'].includes(s)) return false
  return true
}

export function useEmbedMode() {
  const isEmbed = computed(() => EMBED_KEYS.some((k) => flagIsTrue(rawQueryValue(k))))
  const hideAll = computed(() => flagIsTrue(rawQueryValue('hideAll')))
  const noControl = computed(() => flagIsTrue(rawQueryValue('no-control')))
  const controlsForced = computed(() => flagIsTrue(rawQueryValue('controls')))

  /** header=0 hides the unified header (hideAll / no-control already do). */
  const headerOff = computed(() => flagTriState('header') === false)
  /** panels=0 hides filter panels, the species panel and the import widget. */
  const panelsOff = computed(() => flagTriState('panels') === false)
  /** legend=0 hides the data legend bubble. */
  const legendOff = computed(() => flagTriState('legend') === false)
  /** controls=0 hides the control bar + zoom control entirely. */
  const controlsOff = computed(() => flagTriState('controls') === false)

  const interactive = computed<EmbedInteractiveMode>(() => {
    const value = (rawQueryValue('interactive') ?? '').toLowerCase().trim()
    return value === 'click' || value === 'none' ? value : 'always'
  })

  const lang = computed(() => (rawQueryValue('lang') ?? '').toLowerCase().trim())
  const region = computed(() => (rawQueryValue('region') ?? '').toLowerCase().trim())
  const theme = computed(() => {
    const value = (rawQueryValue('theme') ?? '').toLowerCase().trim()
    return value === 'light' || value === 'dark' || value === 'auto' ? value : ''
  })

  return {
    isEmbed,
    hideAll,
    noControl,
    controlsForced,
    headerOff,
    panelsOff,
    legendOff,
    controlsOff,
    interactive,
    lang,
    region,
    theme,
  }
}

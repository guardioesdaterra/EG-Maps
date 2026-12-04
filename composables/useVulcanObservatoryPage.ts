/**
 * composables/useVulcanObservatoryPage.ts
 * @why Vulcan observatory page state — combines observatory data, filters, selection, and map layers
 * @functions useVulcanObservatoryPage
 * @deps vue (ref, computed, watch, onMounted, onUnmounted); @/composables/useObservatoryControls (useObservatoryControls, type ObservatoryData, type ObservatoryTabKey); @/composables/useObservatorySelection (useObservatorySelection); @/composables/useRareEarthData (useRareEarthData, type DataRegion); @/composables/useCulturalAgentsData (useCulturalAgentsData)
 * @connections pages/vulcan-observatory/3d.vue, pages/vulcan-observatory/index.vue
 */
import { ref, shallowRef, computed, watch, onMounted, onUnmounted } from 'vue'
import type maplibregl from 'maplibre-gl'
import { useObservatoryControls, type ObservatoryData, type ObservatoryTabKey } from '@/composables/useObservatoryControls'
import { useObservatorySelection } from '@/composables/useObservatorySelection'
import { useRareEarthData, type DataRegion } from '@/composables/useRareEarthData'
import { useCulturalAgentsData } from '@/composables/useCulturalAgentsData'
import { normalizeName } from '@/lib/observatory-analysis'
import { foreignHolderRanking, type ForeignHolderRank } from '@/lib/enterprise-data'
import { haversineKm } from '@/lib/water-defense'
import { VULCAN_MAX_BOUNDS } from '@/composables/useMapBase'

export function useVulcanObservatoryPage(initialRegion: DataRegion = 'pococaldas') {
  const { t } = useI18n()
  const baseURL = useRuntimeConfig().app.baseURL

  const controls = useObservatoryControls()
  const {
    yearMin, yearMax, selectedPhases, searchTerm, sobDemandaOnly, filtersExpanded, activeTab,
    showShortcuts, showDataTable, showTimeline, showExport, showGeoLocate, showClaimReport,
    reportClaim, userLocationRadius, mapContainerRef, filteredCount,
    layerVis, enterpriseLayerVisible, toggleLayer, toggleEnterpriseLayer,
    flyToTarget, mapRef: _mapRef, onMapInit, flyToCoord, onGeoLocate, expandToFullBrazil, zoomToDanger, flyToEnterprise,
    filteredPoints, filteredPolygons,
    categoryStats, totalCount, activeFilterCount, activeFilterSummary, formatSyncDate, formatHa,
    displayCounts, startCounterAnimation, animatedCount, animateCounters,
    restoredState,
    handleKeydown,
    debouncedFilter, updateFilter,
  } = controls

  const { pointsData: _rawPointsData, polygonsData: _rawPolygonsData, protectedData: _rawProtectedData, waterData: _rawWaterData, culturalData: _rawCulturalData, basinsDataL2, basinsDataL3, basinsDataL4, basinsDataL5, basinsDataL6, loadDeepBasins, mogianaData, features: allFeatures, speculatorIndex, deepAnalysis, layerCounts, overlapSummary, protectedSummary, waterThreats, waterSummary, resourceErrors, isLoading, loadPhase, loadProgress, error, load: loadRareEarthData, loadFullBrazil, isRegional } = useRareEarthData(baseURL, initialRegion)

  const { combinedData: culturalAgentsCombined, sourceCounts, load: loadCulturalAgents, isLoading: culturalLoading, error: culturalError, sourceErrors: culturalSourceErrors } = useCulturalAgentsData(baseURL)

  const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
  const pointsData = computed(() => _rawPointsData.value ?? EMPTY_FC)
  const polygonsData = computed(() => _rawPolygonsData.value)
  const protectedData = computed(() => _rawProtectedData.value)
  const waterData = computed(() => _rawWaterData.value)

  /**
   * Combined cultural layer for the observatory map.
   *
   * `culturalAgentsCombined` already contains:
   *   - Mapa Cultura BR (digested from public/map-culture.json)
   *   - Floresta Ativista (live HTTP fetch, deduplicated against Mapa Cultura)
   *   - Community pins (Supabase)
   *
   * `_rawCulturalData` is the curated rare-earth/cultural-features.geojson
   * overlay; we append the API/community layer on top.
   */
  const culturalData = computed<GeoJSON.FeatureCollection | undefined>(() => {
    const base = _rawCulturalData.value
    const agents = culturalAgentsCombined.value?.features ?? []
    if (!agents.length) return base
    const baseFeatures = (base?.features ?? [])
    if (!baseFeatures.length) return { type: 'FeatureCollection', features: [...agents] }
    // Cross-dedup: the curated overlay and the agent digests occasionally
    // describe the same place (same name + ~10m coords) — keep one pin.
    const agentKeys = new Set<string>()
    for (const a of agents) {
      const ap = (a.properties ?? {}) as Record<string, unknown>
      const ac = (a.geometry as GeoJSON.Point | undefined)?.coordinates
      if (Array.isArray(ac) && ac.length >= 2 && Number.isFinite(ac[0]) && Number.isFinite(ac[1])) {
        agentKeys.add(`${String(ap.name ?? '').toLowerCase()}|${Number(ac[0]).toFixed(4)},${Number(ac[1]).toFixed(4)}`)
      }
    }
    const kept = (baseFeatures as GeoJSON.Feature[]).filter((f) => {
      const p = (f.properties ?? {}) as Record<string, unknown>
      const c = (f.geometry as GeoJSON.Point | undefined)?.coordinates
      if (!Array.isArray(c) || c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return true
      return !agentKeys.has(`${String(p.name ?? '').toLowerCase()}|${Number(c[0]).toFixed(4)},${Number(c[1]).toFixed(4)}`)
    })
    return {
      type: 'FeatureCollection',
      features: [...kept, ...agents],
    }
  })

  // Cultural-agent counts derived from `culturalAgentsCombined` (already
  // contains mapa_cultura + floresta_ativista, deduped).
  const culturalTotalCount = computed(() => culturalAgentsCombined.value?.features?.length ?? 0)
  const culturalSourceCounts = computed<Record<string, number>>(() => {
    const out: Record<string, number> = { mapa_cultura: 0, floresta_ativista: 0 }
    for (const f of culturalAgentsCombined.value?.features ?? []) {
      const s = (f.properties as { source?: string } | undefined)?.source
      if (s && s in out) out[s]++
    }
    return out
  })

  // Merged cultural ref (raw cultural-features.geojson + Mapa Cultura /
  // Floresta Ativista agents) kept in sync so controls/data consumers see
  // the same layer the map renders.
  const mergedCulturalRef = shallowRef<GeoJSON.FeatureCollection | undefined>(undefined)
  watch(culturalData, (v) => { mergedCulturalRef.value = v }, { immediate: true })

  // One-time nudge when the regional maxBounds wall stops a drag, pointing
  // the user at the Full Brazil action instead of a silent clamp.
  let boundsHintShown = false

  // Deep basin levels (L5/L6) render from zoom 10 up; prefetch from 9 so the
  // ~7 MB is only downloaded when the user actually heads there.
  const DEEP_BASINS_PREFETCH_ZOOM = 9
  function handleMapInit(map: maplibregl.Map) {
    controls.onMapInit(map)
    const maybeLoadDeepBasins = () => {
      if (map.getZoom() >= DEEP_BASINS_PREFETCH_ZOOM) void loadDeepBasins()
    }
    map.on('zoomend', maybeLoadDeepBasins)
    maybeLoadDeepBasins()
    try {
      const container = map.getContainer() as HTMLElement | null
      if (container) controls.mapContainerRef.value = container
    } catch { /* ignore */ }
    map.on('dragend', () => {
      if (boundsHintShown || !isRegional.value) return
      const b = map.getBounds()
      const [[minLng, minLat], [maxLng, maxLat]] = VULCAN_MAX_BOUNDS
      const EPS = 0.02
      const atEdge = b.getWest() <= minLng + EPS || b.getEast() >= maxLng - EPS ||
        b.getSouth() <= minLat + EPS || b.getNorth() >= maxLat - EPS
      if (!atEdge) return
      boundsHintShown = true
      useToast().info(t('observatory.v2.boundsHintTitle'), t('observatory.v2.boundsHintBody'))
    })
  }

  controls.setupObservatory({
    allFeatures,
    pointsData: _rawPointsData,
    polygonsData: _rawPolygonsData,
    protectedData: _rawProtectedData,
    waterData: _rawWaterData,
    culturalData: mergedCulturalRef as unknown as typeof _rawCulturalData,
    speculatorIndex,
    deepAnalysis,
    isLoading,
    loadPhase,
    loadProgress,
    error,
    loadRareEarthData,
    loadFullBrazil,
    isRegional,
  })

  const stats = { categoryStats, totalCount, filteredCount, activeFilterCount, activeFilterSummary, formatSyncDate, formatHa }
  const data: ObservatoryData = {
    allFeatures,
    pointsData: _rawPointsData,
    filteredPoints,
    filteredPolygons,
    polygonsData: _rawPolygonsData,
    protectedData: _rawProtectedData,
    waterData: _rawWaterData,
    culturalData: mergedCulturalRef as unknown as typeof _rawCulturalData,
    speculatorIndex,
    deepAnalysis,
    isLoading,
    loadPhase,
    loadProgress,
    error,
    loadRareEarthData,
    loadFullBrazil,
    isRegional,
    setupObservatory: () => {},
  }

  const showRedeCorporativa = ref(false)
  const showDownload = ref(false)
  const showUserContribution = ref(false)
  const showAll = ref(false)

  const showClaimDetail = ref(false)
  const claimDetailProps = ref<Record<string, unknown> | null>(null)
  const claimDetailContext = ref<{
    suspicionScore: number
    suspicionFlags: string[]
    holderClaims: number
    holderAreaHa: number
  } | null>(null)
  const obsSel = useObservatorySelection()

  watch(() => obsSel.selection.value.processo, (processo) => {
    if (processo) {
      const sel = obsSel.selection.value
      const features = allFeatures.value as unknown as Array<Record<string, unknown>>
      const feature = features.find(f => f.p === processo) ?? { p: processo, n: sel.nome }
      claimDetailProps.value = {
        ...feature,
        lo: sel.coords?.[0] ?? feature.lo,
        la: sel.coords?.[1] ?? feature.la,
      } as Record<string, unknown>
      // Holder intelligence: join the speculator index so the modal can
      // explain WHY a claim scores dangerous (flags, volume, rush).
      const holderName = String(feature.n ?? sel.nome ?? '')
      const entry = (speculatorIndex.value as Array<{
        normalizedName: string
        displayName: string
        count: number
        totalAreaHa: number
        suspicionScore: number
        suspicionFlags: string[]
      }>).find(s =>
        s.normalizedName === normalizeName(holderName)
        || s.displayName === holderName,
      )
      claimDetailContext.value = entry
        ? {
            suspicionScore: entry.suspicionScore,
            suspicionFlags: entry.suspicionFlags ?? [],
            holderClaims: entry.count,
            holderAreaHa: Math.round(entry.totalAreaHa),
          }
        : null
      showClaimDetail.value = true
    }
  })

  function closeClaimDetail() {
    showClaimDetail.value = false
    claimDetailProps.value = null
    claimDetailContext.value = null
  }

  const { pin: userPin, sharedFromUrl: userPinShared, setPin: setUserPin, clearPin, getShareUrl, copyShareUrl } = useUserPin()
  const pinPickerMode = ref(false)
  const shareCopied = ref(false)
  let pinClickHandler: ((_e: maplibregl.MapMouseEvent) => void) | null = null
  let pinKeyHandler: ((_e: KeyboardEvent) => void) | null = null

  function togglePinPicker() {
    if (pinPickerMode.value) {
      pinPickerMode.value = false
      detachPinClick()
    } else {
      pinPickerMode.value = true
      attachPinClick()
    }
  }

  function attachPinClick() {
    const m = _mapRef.value
    if (!m) return
    m.getCanvas().style.cursor = 'crosshair'
    pinClickHandler = (e: maplibregl.MapMouseEvent) => {
      if (!pinPickerMode.value) return
      const { lng, lat } = e.lngLat
      setUserPin({ lng, lat }, t('observatory.myTerritory.defaultLabel'))
      pinPickerMode.value = false
      if (m) m.getCanvas().style.cursor = ''
      flyToTarget.value = { lng, lat, zoom: 8 }
    }
    m.on('click', pinClickHandler)
    pinKeyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pinPickerMode.value) togglePinPicker()
    }
    window.addEventListener('keydown', pinKeyHandler)
  }

  function detachPinClick() {
    const m = _mapRef.value
    if (m && pinClickHandler) {
      m.off('click', pinClickHandler)
      m.getCanvas().style.cursor = ''
      pinClickHandler = null
    }
    if (pinKeyHandler) {
      window.removeEventListener('keydown', pinKeyHandler)
      pinKeyHandler = null
    }
  }

  function flyToUserPin() {
    if (userPin.value) {
      flyToTarget.value = { lng: userPin.value.lng, lat: userPin.value.lat, zoom: 8 }
    }
  }

  async function copyPinUrl() {
    const toast = useToast()
    const ok = await copyShareUrl()
    if (ok) {
      shareCopied.value = true
      setTimeout(() => { shareCopied.value = false }, 2000)
      toast.success(t('observatory.myTerritory.copied'))
    } else {
      toast.error(t('observatory.myTerritory.shareError') || 'Copy failed')
    }
  }

  const loadingMessage = computed(() => {
    const regionLabel = isRegional.value ? 'Poços de Caldas region' : 'Brazil'
    switch (loadPhase.value) {
      case 'points': return `Loading mining claims (${regionLabel})...`
      case 'overlaps': return 'Loading territory overlaps...'
      case 'polygons': return 'Loading claim boundaries...'
      case 'protected': return 'Loading protected areas, waterbodies & analysis...'
      case 'complete': return 'Ready'
      default: return 'Initializing...'
    }
  })

  function handleKeydownPage(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return
    if (e.key === 'Escape') {
      if (showTimeline.value) { showTimeline.value = false; return }
      if (showRedeCorporativa.value) { showRedeCorporativa.value = false; return }
      if (showDownload.value) { showDownload.value = false; return }
      if (showClaimReport.value) { showClaimReport.value = false; return }
      if (showUserContribution.value) { showUserContribution.value = false; return }
      if (showClaimDetail.value) { closeClaimDetail(); return }
    }
  }

  onMounted(async () => {
    startCounterAnimation()
    await loadRareEarthData()
    debouncedFilter()
    // mapContainerRef is set from the real map container in handleMapInit
    // (map.getContainer()). No global querySelector — fragile with modals
    // and multiple maps.

    if (restoredState.value) {
      const s = restoredState.value as Record<string, unknown>
      if (s.center) flyToTarget.value = { lng: (s.center as number[])[0], lat: (s.center as number[])[1], zoom: (s.zoom as number) ?? 6 }
      if (s.yearMin) yearMin.value = s.yearMin as number
      if (s.yearMax) yearMax.value = s.yearMax as number
      if (s.phases) selectedPhases.value = new Set(s.phases as string[])
      if (s.heatmap || s.enterprise) {
        const patch: Record<string, boolean> = {}
        if (s.heatmap) patch['heatmap'] = true
        if (s.enterprise) patch['enterprise_hq'] = true
        layerVis.value = { ...layerVis.value, ...patch }
      }
      if (s.tab) activeTab.value = s.tab as ObservatoryTabKey
      debouncedFilter()
    }

    window.addEventListener('keydown', handleKeydown)
    window.addEventListener('keydown', handleKeydownPage)

    // Cultural agents (~1MB, map overlay + sidebar browser) start as soon as the
    // claim points are interactive — first paint is never blocked, but agents
    // no longer wait on requestIdleCallback, which could stall for many
    // seconds behind map rendering (the "agents never load" report).
    void loadCulturalAgents()
  })

  onUnmounted(() => {
    detachPinClick()
    window.removeEventListener('keydown', handleKeydown)
    window.removeEventListener('keydown', handleKeydownPage)
  })

  const lastSync = computed(() => {
    const raw = deepAnalysis.value as unknown as Record<string, unknown> | undefined
    const iso = typeof raw?.last_sync === 'string' ? raw.last_sync : undefined
    if (!iso) return undefined
    try {
      return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    } catch { return iso }
  })

  /** Live foreign-holder ranking from the loaded (normalized) points. */
  const foreignHolders = computed<ForeignHolderRank[]>(() =>
    foreignHolderRanking(_rawPointsData.value as unknown as GeoJSON.FeatureCollection | undefined),
  )

  /**
   * "Watch my territory": claims within 10km of the user's pin, with the
   * nearest claim identified. Recomputed when the pin or the data changes.
   */
  const pinThreats = computed(() => {
    const pin = userPin.value
    if (!pin || !Number.isFinite(pin.lng) || !Number.isFinite(pin.lat)) return null
    let within10 = 0
    let nearest: { nearestProcesso: string; nearestHolder: string; nearestKm: number } | null = null
    for (const f of allFeatures.value as Array<{
      p: string; n: string; lo: number; la: number
    }>) {
      if (!Number.isFinite(f.lo) || !Number.isFinite(f.la)) continue
      const d = haversineKm(pin.lng, pin.lat, f.lo, f.la)
      if (d <= 10) within10++
      if (!nearest || d < nearest.nearestKm) {
        nearest = { nearestProcesso: f.p, nearestHolder: f.n, nearestKm: Math.round(d * 10) / 10 }
      }
    }
    if (!nearest) return null
    return { within10, ...nearest, pinLabel: pin.label }
  })

  /**
   * Full-Brazil escape hatch: the regional viewport lock (minZoom 8 +
   * 100km maxBounds, set at map creation) would strand the national view,
   * so expanding to full Brazil lifts the constraints and flies out.
   */
  watch(isRegional, (regional) => {
    if (regional) return
    const m = _mapRef.value as unknown as {
      setMinZoom?: (_z: number) => void
      setMaxBounds?: (_b: [[number, number], [number, number]]) => void
    } | null
    try {
      m?.setMinZoom?.(0)
      m?.setMaxBounds?.([[-180, -85], [180, 85]])
    } catch { /* ignore */ }
    flyToTarget.value = { lng: -48, lat: -15, zoom: 4 }
  })

  return {
    controls,
    stats,
    data,
    pointsData, filteredPoints, filteredPolygons, polygonsData, protectedData, waterData, culturalData,
    basinsDataL2, basinsDataL3, basinsDataL4, basinsDataL5, basinsDataL6, mogianaData,
    layerVis, flyToTarget, onMapInit: handleMapInit,
    allFeatures, speculatorIndex, deepAnalysis, layerCounts, overlapSummary,
    protectedSummary, waterThreats, waterSummary, foreignHolders, pinThreats,
    resourceErrors, lastSync,
    isLoading, loadPhase, loadProgress, error,
    loadRareEarthData, loadFullBrazil, isRegional, loadDeepBasins,
    showRedeCorporativa, showDownload, showUserContribution, showAll,
    showClaimDetail, claimDetailProps, claimDetailContext, closeClaimDetail,
    userPin, userPinShared, pinPickerMode, shareCopied,
    togglePinPicker, flyToUserPin, copyPinUrl, setUserPin, loadingMessage,
    toggleEnterpriseLayer, flyToEnterprise, zoomToDanger, flyToCoord, onGeoLocate, expandToFullBrazil,
    activeTab, activeFilterSummary, showShortcuts, showDataTable, showTimeline, showExport, showGeoLocate, showClaimReport, reportClaim,
    yearMin, yearMax, selectedPhases, searchTerm, sobDemandaOnly, filtersExpanded,
    displayCounts, startCounterAnimation, animatedCount,
    mapContainerRef, filteredCount,
    culturalTotalCount, culturalSourceCounts,
    culturalLoading, culturalError, culturalSourceErrors, loadCulturalAgents,
    debouncedFilter,
    clearPin, getShareUrl, copyShareUrl,
  }
}

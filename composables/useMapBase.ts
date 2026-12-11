/**
 * composables/useMapBase.ts
 * @why Shared map initialization logic — tile auth, layer setup, common event handlers
 * @functions useMapBase
 * @interfaces MapBaseProps, MapBaseConfig
 * @deps vue (ref, computed, nextTick, onMounted, onUnmounted, watch, type Ref); @/composables/useMediaQuery (useMediaQuery); @/composables/useI18n (useI18n); @/composables/useFocusTrap (useFocusTrap); @/composables/useMapHexGrid (useMapHexGrid); @/composables/useMapPopup (useSpeciesPopup, useProjectPopup, useCrewPopup, usePreviewCard); @/composables/useMapConnections (useMapConnections); @/composables/useMapMarker (useMapMarker); @/composables/useRareEarthController (useRareEarthController); @/composables/useCulturalLayers (getPopupContent); @/composables/useVulcanCircles (VULCAN_CENTER); @/composables/useSpeciesPanel (useSpeciesPanel); @/composables/useAdaptiveQuality (useAdaptiveQuality); @/lib/project-data (allProjectsData); @/lib/map-utils (openRareEarthOverlayPopup); @/composables/useMapLibre (detectWebGLSupport, getMapStyle); @/lib/constants (HEX_GRID)
 * @connections components/MapView2D.vue, components/MapView3D.vue
 */
import { getNamedObservatoryPoint } from '@/lib/observatory-points'
import { ref, shallowRef, computed, nextTick, onMounted, onUnmounted, watch, type Ref } from 'vue'
import maplibregl from 'maplibre-gl'
import { useRoute, useRouter } from 'vue-router'
import { useSpeciesDetails } from '@/composables/useSpeciesData'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { useI18n } from '@/composables/useI18n'
import { useFocusTrap } from '@/composables/useFocusTrap'
import { useMapHexGrid } from '@/composables/useMapHexGrid'
import { useGeoHexGrid, type HexGridMode } from '@/composables/useGeoHexGrid'
import { useMapTileStyle } from '@/composables/useMapTileStyle'
import { useSpeciesPopup, useProjectPopup, useCrewPopup, usePreviewCard } from '@/composables/useMapPopup'
import { useMapConnections } from '@/composables/useMapConnections'
import { useMapMarker } from '@/composables/useMapMarker'
import { useRareEarthController } from '@/composables/useRareEarthController'
import { getPopupContent } from '@/composables/useCulturalLayers'
import { useSpeciesPanel } from '@/composables/useSpeciesPanel'
import { useAdaptiveQuality } from '@/composables/useAdaptiveQuality'
import { useMapTileProvider } from '@/composables/useMapTileProvider'
import { useOfflineTileCache } from '@/composables/useOfflineTileCache'
import { registerOfflineTileProtocol, transformMapTileRequest } from '@/composables/useOfflineTileProtocol'
import { usePerformance } from '@/composables/usePerformance'
import { allProjectsData } from '@/lib/project-data'
import { openRareEarthOverlayPopup, MAP_GROUP_COLORS, type Species } from '@/lib/map-utils'
import { mountMapPopup, withMapPopupSafeArea } from '@/lib/map-popup-safe-area'
import { detectWebGLSupport, getMapStyle, offlineSatelliteStyle } from '@/composables/useMapLibre'
import { tileStyleDef } from '@/lib/tile-styles'
import type { GeoPoint } from '@/lib/hexbin'
import { HEX_GRID } from '@/lib/constants'
import { VULCAN_CENTER } from '@/composables/useVulcanCircles'
import type { ProjectData } from '@/lib/types'
import type { CrewRegionData, CrewLocation, CrewStatus } from '@/lib/crew-data'
import type { SpeciesIndexItem } from '@/composables/useGeoJSONMarkers'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { ParticleQualityConfig } from '@/lib/map-effects'
import { useAppRuntime } from '@/composables/useAppRuntime'
import { useEmbedMode } from '@/composables/useEmbedMode'
import { parseMapShareState, serializeMapShareState, buildMapShareUrl } from '@/lib/map-state'
import { exportMapToImage, buildMapExportCollection, downloadMapGeoJSON, mapExportFilename, type ExportLegendItem } from '@/lib/map-export'
import { getProjectMapColor } from '@/lib/colors'

/** Origins allowed to drive embed visibility pausing (same-origin always allowed). */
const HOST_VISIBILITY_TRUSTED_ORIGINS = ['https://earthguardians.org', 'https://www.earthguardians.org']

export interface ClusterResultItem {
  id: string
  title: string
  subtitle: string
  color?: string
  coordinates: [number, number]
}

/**
 * Vulcan observatory viewport lock: the 2D map is constrained to ~100km
 * around the plateau center (the "Regional Zone" circle) so users can't
 * drift out to far-field context. minZoom 8 ≈ a 100km-radius view at this
 * latitude; maxBounds hard-clamps panning. Lifted when the full-Brazil
 * dataset loads (see useVulcanObservatoryPage's isRegional watcher).
 */
export const VULCAN_MAX_BOUNDS: [[number, number], [number, number]] = [
  [VULCAN_CENTER[0] - 0.97, VULCAN_CENTER[1] - 0.9],
  [VULCAN_CENTER[0] + 0.97, VULCAN_CENTER[1] + 0.9],
]
export const VULCAN_MIN_ZOOM_2D = 8
export const VULCAN_MIN_ZOOM_GLOBE = 4

// Module-level perf-timer registry. console.time labels are global: when init
// runs more than once per page (retry button, HMR, ClientOnly remount) while
// an earlier attempt's timer never ended, re-timing the same label warns
// "Timer already exists". The guard makes repeat timings no-ops.
const activeTimers = new Set<string>()
function tStart(label: string) {
  if (activeTimers.has(label)) return
  activeTimers.add(label)
  console.time(label)
}
function tEnd(label: string) {
  if (!activeTimers.has(label)) return
  activeTimers.delete(label)
  try { console.timeEnd(label) } catch { /* already cleared */ }
}

export interface MapBaseProps {
  projects?: ProjectData[]
  species?: Species[]
  speciesIndex?: SpeciesIndexItem[]
  crews?: CrewRegionData[]
  crewLocations?: CrewLocation[]
  defaultDataset?: 'project-grants' | 'endangered-species' | 'vulcan-observatory' | 'active-crews'
  /** Override hideAll from postMessage (when embedded in Squarespace iframe). */
  hideAll?: boolean
  rareEarthPoints?: GeoJSON.FeatureCollection
  rareEarthFiltered?: GeoJSON.FeatureCollection
  rareEarthPolygons?: GeoJSON.FeatureCollection
  rareEarthPolygonsFull?: GeoJSON.FeatureCollection | null
  rareEarthProtected?: GeoJSON.FeatureCollection
  rareEarthWater?: GeoJSON.FeatureCollection | null
  rareEarthCultural?: GeoJSON.FeatureCollection | null
  rareEarthAnalysis?: Record<string, unknown>
  layerVisibility?: Record<string, boolean>
  /** MapLibre expression mirror of the claim filter (setFilter render path). */
  rareEarthFilterExpr?: unknown[] | null
  /** Stacked-popup "+N more" action (opens the data table). */
  onPopupShowAll?: () => void
  /** Do not reflect the camera in the address bar on a location-enabled embed. */
  privateCamera?: boolean
  flyToTarget?: { lng: number; lat: number; zoom?: number } | null
  // Water basins (nivel 2-6) for zoom-based rendering
  rareEarthBasinsL2?: GeoJSON.FeatureCollection | null
  rareEarthBasinsL3?: GeoJSON.FeatureCollection | null
  rareEarthBasinsL4?: GeoJSON.FeatureCollection | null
  rareEarthBasinsL5?: GeoJSON.FeatureCollection | null
  rareEarthBasinsL6?: GeoJSON.FeatureCollection | null
  // Proposed Mogiana territory (proposed by Earth Guardians Brazil)
  rareEarthMogiana?: GeoJSON.FeatureCollection | null
}

export interface MapBaseConfig {
  isGlobe: boolean
  props: MapBaseProps
  mapContainerRef: Ref<HTMLElement | null>
  hexCanvasRef: Ref<HTMLCanvasElement | null>
  onStyleLoad?: (_map: maplibregl.Map) => void
  onMapReady?: (_map: maplibregl.Map) => void
  onBeforeCleanup?: () => void
}

export function useMapBase(config: MapBaseConfig) {
  const { isGlobe, props, mapContainerRef, hexCanvasRef, onStyleLoad, onMapReady, onBeforeCleanup } = config

  const { t, locale, localeNames, setLocale } = useI18n()
  const route = useRoute()
  const router = useRouter()
  function mapQueryValue(name: string): unknown {
    const routeValue = route.query[name]
    if (routeValue !== undefined) return routeValue
    if (import.meta.client !== true) return undefined
    const liveValue = new URLSearchParams(window.location.search).get(name)
    if (liveValue !== null) return liveValue
    return new URLSearchParams(document.documentElement.dataset.egInitialMapSearch ?? '').get(name)
  }
  function mapCameraMaxZoom(resolution: string) {
    // Vector sources overzoom above their tile cap; low-quality mode must
    // still reach the zoom where street POI symbols become visible.
    if (resolution === 'low') return isVulcanLocationEmbed() ? 16 : 14
    return resolution === 'medium' ? 17 : 22
  }
  function isVulcanLocationEmbed() {
    return !isGlobe && props.defaultDataset === 'vulcan-observatory' && mapQueryValue('locate') === '1'
  }
  const initialUrlQuery: Record<string, string> = {}
  if (import.meta.client === true) {
    new URLSearchParams(document.documentElement.dataset.egInitialMapSearch ?? '').forEach((value, key) => { initialUrlQuery[key] = value })
    new URLSearchParams(window.location.search).forEach((value, key) => { initialUrlQuery[key] = value })
  }
  const speciesPanel = useSpeciesPanel()
  // Fetch full species details on demand (index items only carry coordinate+taxonomy).
  // Covers both IUCN and icmbio-brazil datasets.
  const speciesDetails = useSpeciesDetails(['iucn', 'icmbio-brazil'])
  const baseURL = useRuntimeConfig().app.baseURL
  const isMobile = useMediaQuery('(max-width: 768px)')
  const MAPTILER_API_KEY = useRuntimeConfig().public.maptilerApiKey || ''
  const offlineTiles = useOfflineTileCache()
  const initialShareState = parseMapShareState({ ...initialUrlQuery, ...route.query })
  const initialCameraState = initialShareState

  const quality = useAdaptiveQuality()
  const runtime = useAppRuntime()
  if (initialShareState.showHexGrid !== undefined) runtime.hexGridPreference.value = initialShareState.showHexGrid
  if (initialShareState.hexGridMode !== undefined) runtime.hexGridModePreference.value = initialShareState.hexGridMode
  if (initialShareState.showConnections !== undefined) runtime.connectionsPreference.value = initialShareState.showConnections
  const tileProvider = useMapTileProvider()
  const perf = usePerformance()

  const particleQuality = computed<ParticleQualityConfig>(() => ({
    particleMaxCount: quality.settings.value.particleMaxCount,
    particleFps: quality.settings.value.particleFps,
    particleTrailLength: quality.settings.value.particleTrailLength,
    particleShadowBlur: quality.settings.value.particleShadowBlur,
    particleSpawnRate: quality.settings.value.particleSpawnRate,
  }))

  const connectionBlur = computed(() => quality.settings.value.connectionLineBlur)

  const projectsData = computed(() => props.projects || allProjectsData)
  const speciesData = computed(() => props.species || [])
  const speciesIndexData = ref<SpeciesIndexItem[]>(props.speciesIndex || [])
  watch(() => props.speciesIndex, (val) => {
    if (val) speciesIndexData.value = val
  }, { immediate: false })
  const crewsData = computed(() => props.crews || [])
  const crewLocationsData = computed(() => props.crewLocations || [])
  const selectedCrewStatuses = ref<CrewStatus[]>(['active', 'inactive'])
  const visibleCrewLocations = computed(() => crewLocationsData.value.filter(location => selectedCrewStatuses.value.includes(location.status)))
  const filteredProjectsList = ref<ProjectData[] | null>(null)
  const filteredSpeciesList = ref<SpeciesIndexItem[] | null>(null)
  const visibleProjects = computed(() => filteredProjectsList.value ?? projectsData.value)
  const visibleSpecies = computed(() => {
    return filteredSpeciesList.value ?? (activeDataset.value === 'endangered-species' ? speciesIndexData.value : speciesData.value)
  })
  const activeDataset = ref<'project-grants' | 'endangered-species' | 'vulcan-observatory' | 'active-crews'>(props.defaultDataset || 'project-grants')
  const shareCopied = ref(false)
  let shareCopiedTimer: ReturnType<typeof setTimeout> | null = null
  const selectedSpeciesGroups = ref<string[]>(initialShareState.selectedSpeciesGroups ?? [])
  const clusterPanelItems = ref<ClusterResultItem[]>([])
  const clusterPanelDataset = ref(t('mapControls.clusterPanel.title'))
  const clusterPanelOpen = ref(false)
  const hasError = ref(false)
  const errorMessage = ref('')
  const noWebglSupport = ref(false)
  const isLoading = ref(true)
  const showHexGrid = runtime.hexGridPreference
  // Three-state grid: decorative (screen-fixed canvas), density (geo-anchored
  // hexbin over the basemap), off. Persisted; showHexGrid mirrors "on".
  const hexGridMode = ref<HexGridMode>(
    runtime.hexGridModePreference.value === 'density' || runtime.hexGridModePreference.value === 'off'
      ? runtime.hexGridModePreference.value
      : (showHexGrid.value ? 'decorative' : 'off'),
  )
  watch(hexGridMode, (mode) => {
    runtime.hexGridModePreference.value = mode
    showHexGrid.value = mode !== 'off'
  })
  const showHexCanvas = computed(() => hexGridMode.value === 'decorative' && quality.settings.value.showHexGrid)
  const showFilterPanel = ref(false)
  const speciesFilterPanelRef = ref<{ toggleTaxonomicGroup: (_group: string) => void } | null>(null)

  const isEmbed = computed(() => {
    if (import.meta.server) return false
    return mapQueryValue('embed') === 'true'
  })

  const noControl = computed(() => {
    if (import.meta.server) return false
    return mapQueryValue('no-control') === 'true'
  })

  const hideAll = computed(() => {
    if (props.hideAll !== undefined) return props.hideAll
    if (import.meta.server) return false
    return mapQueryValue('hideAll') === 'true'
  })

  const controlsForced = computed(() => {
    if (import.meta.server) return false
    return mapQueryValue('controls') === 'true'
  })

  const isSmallViewport = ref(false)
  let viewportResizeFrame: number | null = null
  function checkViewportSize() {
    if (import.meta.server) return
    const w = window.innerWidth
    const h = window.innerHeight
    isSmallViewport.value = w < 400 || h < 300 || (w < 500 && h < 500 && Math.abs(w - h) < 150)
  }
  function scheduleViewportCheck() {
    if (viewportResizeFrame !== null) return
    viewportResizeFrame = window.requestAnimationFrame(() => {
      viewportResizeFrame = null
      checkViewportSize()
    })
  }
  const embedMode = useEmbedMode()
  const hideControls = computed(() => {
    if (controlsForced.value) return false
    return isEmbed.value || noControl.value || isSmallViewport.value || embedMode.controlsOff.value
  })

  const hexGridPoints = computed<GeoPoint[]>(() => {
    if (activeDataset.value === 'vulcan-observatory') {
      const features = props.rareEarthFiltered?.features?.length
        ? props.rareEarthFiltered.features
        : props.rareEarthPoints?.features ?? []
      const out: GeoPoint[] = []
      for (const f of features) {
        // Observatory features are always point geometries; the union's
        // GeometryCollection member has no `coordinates`, so narrow first.
        const coords = (f as GeoJSON.Feature<GeoJSON.Point>).geometry?.coordinates
        if (coords && coords.length >= 2) out.push({ lng: Number(coords[0]), lat: Number(coords[1]) })
      }
      return out
    }
    if (activeDataset.value === 'active-crews') {
      return visibleCrewLocations.value.map(c => ({ lng: c.lng, lat: c.lat }))
    }
    if (activeDataset.value === 'endangered-species') {
      return visibleSpecies.value.map(s => ({ lng: s.lng, lat: s.lat }))
    }
    return visibleProjects.value.map(p => ({ lng: p.longitude, lat: p.latitude }))
  })

  const hexGrid = useMapHexGrid(hexCanvasRef, {
    ...(isGlobe ? {
      mobileSize: HEX_GRID.mobileSizeGlobe,
      desktopSize: HEX_GRID.desktopSizeGlobe,
      strokeColor: HEX_GRID.strokeColorGlobe,
      lineWidth: HEX_GRID.lineWidthGlobe,
    } : {}),
    qualityScale: quality.settings.value.hexGridScale,
  })
  const onResize = hexGrid.debouncedSetup

  watch(() => quality.settings.value.hexGridScale, (newScale) => {
    hexGrid.updateQualityScale(newScale)
  })

  const connections = useMapConnections(
    () => map,
    mapContainerRef,
    {
      zIndex: isGlobe ? 30 : 2,
      qualityRef: particleQuality,
      qualityBlur: connectionBlur,
      initialShowConnections: runtime.connectionsPreference.value,
    },
  )
  const { showConnections, toggleConnections } = connections

  const speciesPopup = useSpeciesPopup()
  const projectPopup = useProjectPopup()
  const crewPopup = useCrewPopup()
  const previewCard = usePreviewCard(baseURL)

  const {
    showOverlay: showSpeciesOverlay,
    species: selectedSpeciesData,
    popupLocale,
    availableLocales: availablePopupLocales,
    closeBtnRef: speciesCloseBtnRef,
    overlayRef: speciesOverlayRef,
    open: openSpeciesPopup,
    close: closeSpeciesPopup,
  } = speciesPopup
  const {
    showOverlay: showProjectOverlay,
    project: selectedProjectData,
    closeBtnRef: projectCloseBtnRef,
    overlayRef: projectOverlayRef,
    open: openProjectPopup,
    close: closeProjectPopup,
  } = projectPopup
  const {
    showOverlay: showCrewOverlay,
    crew: selectedCrewData,
    isCrewLocation: isCrewLocationData,
    closeBtnRef: crewCloseBtnRef,
    overlayRef: crewOverlayRef,
    open: openCrewPopup,
    close: closeCrewPopup,
  } = crewPopup

  const speciesOverlayActive = computed(() => showSpeciesOverlay.value)
  const projectOverlayActive = computed(() => showProjectOverlay.value)
  const crewOverlayActive = computed(() => showCrewOverlay.value)
  useFocusTrap(speciesOverlayRef, { active: speciesOverlayActive })
  useFocusTrap(projectOverlayRef, { active: projectOverlayActive })
  useFocusTrap(crewOverlayRef, { active: crewOverlayActive })

  let map: maplibregl.Map | null = null
  // Which tile provider the live map style corresponds to. Guards the
  // provider watcher + applyProviderStyle against redundant setStyle calls.
  let lastAppliedProvider: string | null = null
  // Reactive mirror of `map` — `computed(() => map)` never updates because
  // `map` is a plain closure variable. The rare-earth controller and custom
  // layer hooks depend on a reactive ref, so keep them in sync on every
  // assignment/removal (see initMap / onUnmounted).
  const mapRef = shallowRef<maplibregl.Map | null>(null)
  // Declared after `mapRef` on purpose: the grid binds through the reactive
  // mirror, and its initial (immediate) pass runs while this line executes.
  const geoHex = useGeoHexGrid(() => mapRef.value, hexGridPoints, hexGridMode)

  function flyToTargetOnMap(instance: maplibregl.Map, target: { lng: number; lat: number; zoom?: number }) {
    if (props.privateCamera && !isGlobe && activeDataset.value === 'vulcan-observatory') {
      const bounds = instance.getMaxBounds()
      if (bounds && !bounds.contains([target.lng, target.lat])) instance.setMaxBounds(null)
    }
    instance.flyTo({
      center: [target.lng, target.lat],
      zoom: target.zoom ?? 5,
      duration: runtime.reducedMotion.value ? 0 : 1500,
      essential: true,
    })
  }

  function setMapInstance(next: maplibregl.Map | null) {
    map = next
    mapRef.value = next
    publishMapBounds()
    // Dev-only handle for headless probes / debugging (never in prod).
    if (import.meta.dev) {
      try { (window as unknown as { __egMap?: unknown }).__egMap = next } catch { /* ignore */ }
    }
    // Flush any fly-to target that arrived before the map existed.
    if (next && pendingFlyToTarget) {
      const target = pendingFlyToTarget
      pendingFlyToTarget = null
      flyToTargetOnMap(next, target)
    }
  }

  function getCurrentMapCamera() {
    const center = map?.getCenter()
    const isRee = activeDataset.value === 'vulcan-observatory'
    const fallbackCenter = initialCameraState.center ?? (isRee ? (isGlobe ? [-48, -15] : [-46.533, -21.914]) : (isGlobe ? [0, 20] : [0, 0]))
    let fallbackZoom = initialCameraState.zoom ?? (isRee ? (isGlobe ? 4.2 : 9.5) : isMobile.value ? (isGlobe ? 1 : 1.2) : (isGlobe ? 1.8 : 2))
    const urlZoom = mapQueryValue('zoom')
    if (initialCameraState.zoom === undefined && urlZoom != null) {
      const tileMaxZoom = mapCameraMaxZoom(quality.settings.value.tileResolution)
      fallbackZoom = Math.max(0, Math.min(1, parseFloat(String(urlZoom)) || 0)) * tileMaxZoom
    }
    return {
      center: (center ? [center.lng, center.lat] : fallbackCenter) as [number, number],
      zoom: map?.getZoom() ?? fallbackZoom,
      bearing: map?.getBearing() ?? initialCameraState.bearing ?? 0,
      pitch: map?.getPitch() ?? initialCameraState.pitch ?? 0,
    }
  }

  /** Share the live viewport with panels outside the map (satellite downloader). */
  function publishMapBounds() {
    if (!map) {
      runtime.mapBounds.value = null
      return
    }
    const bounds = map.getBounds()
    runtime.mapBounds.value = {
      west: bounds.getWest(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      north: bounds.getNorth(),
      zoom: map.getZoom(),
    }
  }

  function syncMapCameraToUrl() {
    if (!map || !isMounted || !map.loaded() || props.privateCamera) return
    const queryState = serializeMapShareState({
      ...getCurrentMapCamera(),
      showHexGrid: showHexGrid.value,
      hexGridMode: hexGridMode.value,
      showConnections: showConnections.value,
      selectedSpeciesGroups: selectedSpeciesGroups.value,
    })
    const urlQuery: Record<string, string> = {}
    new URLSearchParams(document.documentElement.dataset.egInitialMapSearch ?? '').forEach((value, key) => { urlQuery[key] = value })
    new URLSearchParams(window.location.search).forEach((value, key) => { urlQuery[key] = value })
    const currentQuery = { ...urlQuery, ...route.query }
    const mapStateIsCurrent = Object.entries(queryState).every(([key, value]) => String(currentQuery[key] ?? '') === value)
    const routerHasUrlQuery = Object.entries(urlQuery).every(([key, value]) => String(route.query[key] ?? '') === value)
    if (mapStateIsCurrent && routerHasUrlQuery) return
    const query = { ...urlQuery, ...route.query, ...queryState }
    if (!queryState.mapGroups) delete query.mapGroups
    void router.replace({ query, hash: route.hash }).catch(() => {})
  }

  async function shareMap(): Promise<boolean> {
    if (typeof window === 'undefined') return false
    const state = {
      ...getCurrentMapCamera(),
      showHexGrid: showHexGrid.value,
      hexGridMode: hexGridMode.value,
      showConnections: showConnections.value,
      selectedSpeciesGroups: selectedSpeciesGroups.value,
    }
    const shareUrl = buildMapShareUrl(window.location.href, state)
    const queryState = serializeMapShareState(state)
    try {
      const query = { ...route.query, ...queryState }
      if (!queryState.mapGroups) delete query.mapGroups
      await router.replace({ query, hash: route.hash })
    } catch { /* the generated URL remains usable even if router replacement fails */ }

    let copied = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl)
        copied = true
      }
    } catch { /* try the older browser copy path */ }
    if (!copied) {
      const textarea = document.createElement('textarea')
      textarea.value = shareUrl
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      try { copied = document.execCommand('copy') } catch { copied = false }
      textarea.remove()
    }
    if (shareCopiedTimer) clearTimeout(shareCopiedTimer)
    shareCopied.value = copied
    if (copied) shareCopiedTimer = setTimeout(() => { shareCopied.value = false }, 2000)
    return copied
  }

  function getExportLegendItems(): ExportLegendItem[] {
    if (activeDataset.value === 'endangered-species') {
      return Object.entries(MAP_GROUP_COLORS).map(([group, color]) => ({ label: t(`taxonomy.${group}`) || group, color }))
    }
    if (activeDataset.value === 'project-grants') {
      return [
        { label: '≤100', color: getProjectMapColor(100, 0) },
        { label: '101–500', color: getProjectMapColor(101, 0) },
        { label: '501–1K', color: getProjectMapColor(501, 0) },
        { label: '>1K', color: getProjectMapColor(1001, 0) },
      ]
    }
    return [
      { label: t('stats.crewsActive20'), color: '#27ae60' },
      { label: t('stats.crewsActive5to20'), color: '#5dade2' },
      { label: t('stats.crewsActive1to5'), color: '#8e44ad' },
      { label: t('stats.crewsInactive'), color: '#f39c12' },
    ]
  }

  async function exportMapImage() {
    if (!mapContainerRef.value) return
    const datasetLabel = activeDataset.value === 'project-grants' ? t('home.projectGrantsTitle')
      : activeDataset.value === 'endangered-species' ? t('home.speciesTitle')
        : activeDataset.value === 'active-crews' ? t('home.activeCrewsTitle') : t('home.observatoryTitle')
    const featureCount = activeDataset.value === 'project-grants' ? visibleProjects.value.length
      : activeDataset.value === 'endangered-species' ? visibleSpecies.value.length
        : activeDataset.value === 'active-crews' ? crewLocationsData.value.length + crewsData.value.length
          : (props.rareEarthFiltered?.features.length || props.rareEarthPoints?.features.length || 0)
    await exportMapToImage(mapContainerRef.value, {
      format: 'png', resolution: '1x', includeLegend: true, includeTitle: true,
      legendItems: getExportLegendItems(),
      legendTitle: t('mapControls.legend'),
    }, { title: datasetLabel, filterSummary: `${featureCount} features` })
  }

  function exportVisibleData() {
    const observatory = props.rareEarthFiltered?.features?.length ? props.rareEarthFiltered : props.rareEarthPoints
    const collection = buildMapExportCollection({
      dataset: activeDataset.value,
      projects: visibleProjects.value,
      species: visibleSpecies.value,
      crews: crewsData.value,
      crewLocations: visibleCrewLocations.value,
      observatory,
    })
    downloadMapGeoJSON(collection, mapExportFilename(activeDataset.value))
  }

  // Fly-to requested before map creation (restored hash, sidebar jumps).
  // Stored here and flushed in setMapInstance + style/load handlers.
  let pendingFlyToTarget: { lng: number; lat: number; zoom?: number } | null = props.flyToTarget ?? null
  let isMounted = false
  let loadingTimeout: ReturnType<typeof setTimeout> | null = null
  let styleSwitchTimer: ReturnType<typeof setTimeout> | null = null
  let styleSwitchIdleHandler: (() => void) | null = null
  let styleSwitchGeneration = 0
  let lastFocusedEl: HTMLElement | null = null
  let rebuildPending = false
  let rebuildTimer: ReturnType<typeof setTimeout> | null = null
  let initialRebuildDone = false
  let isInitializing = false
  let mapCanvas: HTMLCanvasElement | null = null

  function clearLoadingTimeout() {
    if (loadingTimeout) { clearTimeout(loadingTimeout); loadingTimeout = null }
  }

  function clearStyleSwitchBackstop() {
    styleSwitchGeneration++
    if (styleSwitchTimer) { clearTimeout(styleSwitchTimer); styleSwitchTimer = null }
    if (styleSwitchIdleHandler && map) map.off('idle', styleSwitchIdleHandler)
    styleSwitchIdleHandler = null
  }

  const onWebglContextLost = (event: Event) => {
    event.preventDefault()
    console.error('[EG Maps] WebGL context lost during map rendering')
    isLoading.value = false
    hasError.value = true
    errorMessage.value = 'The browser lost the map graphics context. Try reloading the page or disabling hardware-intensive browser extensions.'
  }

  /* ── overlay helpers ───────────────────────────────────────────────── */

  function openSpeciesOverlay(species: Species | SpeciesIndexItem) {
    previewCard.close()
    lastFocusedEl = document.activeElement as HTMLElement
    openSpeciesPopup(species)
  }
  function closeSpeciesOverlay() {
    closeSpeciesPopup()
    nextTick(() => lastFocusedEl?.focus())
  }
  function openProjectOverlay(project: ProjectData) {
    previewCard.close()
    lastFocusedEl = document.activeElement as HTMLElement
    openProjectPopup(project)
  }
  function closeProjectOverlay() {
    closeProjectPopup()
    nextTick(() => lastFocusedEl?.focus())
  }
  function openCrewOverlay(crew: CrewRegionData | CrewLocation) {
    previewCard.close()
    lastFocusedEl = document.activeElement as HTMLElement
    openCrewPopup(crew)
  }
  function closeCrewOverlay() {
    closeCrewPopup()
    nextTick(() => lastFocusedEl?.focus())
  }
  function openCrewLocationOverlay(crew: CrewLocation) {
    lastFocusedEl = document.activeElement as HTMLElement
    crewPopup.open(crew)
  }
  function openClusterPanel(payload: { dataset: string; coordinates: [number, number]; featureIds: string[] }) {
    const ids = new Set(payload.featureIds)
    const items: ClusterResultItem[] = []
    if (payload.dataset === 'project-grants') {
      for (const project of projectsData.value) if (ids.has(project.project_title)) items.push({ id: project.project_title, title: project.project_title, subtitle: project.country_province, color: '#22d3ee', coordinates: [project.longitude, project.latitude] })
      clusterPanelDataset.value = t('home.projectGrants')
    } else if (payload.dataset === 'active-crews') {
      for (const crew of crewsData.value) if (ids.has(crew.id)) items.push({ id: crew.id, title: crew.region, subtitle: t('mapControls.clusterPanel.activeCrewsSubtitle', { crews: crew.activeCrews, countries: crew.countries }), color: '#22c55e', coordinates: [crew.longitude, crew.latitude] })
      for (const location of crewLocationsData.value) {
        const id = `${location.name}-${location.lat}-${location.lng}`
        if (ids.has(id)) items.push({ id, title: location.name, subtitle: `${location.city}, ${location.country}`, color: location.status === 'active' ? '#22c55e' : '#f59e0b', coordinates: [location.lng, location.lat] })
      }
      clusterPanelDataset.value = t('nav.activeCrews')
    } else if (payload.dataset === 'endangered-species') {
      for (const species of visibleSpecies.value) if (ids.has(species.id)) items.push({ id: species.id, title: species.commonName || species.scientificName, subtitle: species.scientificName, color: '#a855f7', coordinates: [species.lng, species.lat] })
      clusterPanelDataset.value = t('nav.endangeredSpecies')
    } else {
      clusterPanelDataset.value = t('home.observatoryOfVulcan')
    }
    clusterPanelItems.value = items
    clusterPanelOpen.value = items.length > 0
    if (items.length > 0) runtime.emit({ type: 'cluster:open', dataset: payload.dataset, count: items.length })
  }
  function closeClusterPanel() {
    clusterPanelOpen.value = false
    clusterPanelItems.value = []
  }
  async function handleSpeciesSelected(species: SpeciesIndexItem) {
    speciesPanel.closePanel()
    // Prefer cached full data; if unavailable fetch on-demand so the popup
    // has content, description, images, and translated text.
    const cached = speciesData.value.find(s => s.id === species.id)
    if (cached) {
      openSpeciesOverlay(cached)
      return
    }
    // Open immediately with index data (shows name/coords/group) so the user
    // gets instant feedback, then upgrade with full details once fetched.
    openSpeciesOverlay(species)
    const full = await speciesDetails.getSpecies(species.id)
    if (full) {
      // Re-open with full data (replaces whatever was just shown).
      openSpeciesOverlay(full)
    }
  }
  function openRareEarthOverlay(feature: GeoJSON.Feature) {
    if (map) openRareEarthOverlayPopup(map, feature)
  }

  function openProjectPreview(project: ProjectData) {
    if (!map) return
    if (isMobile.value) {
      openProjectOverlay(project)
      return
    }
    previewCard.openProject(project, map, {
      expandProject: (p) => openProjectOverlay(p),
      expandSpecies: () => {},
      expandCrew: () => {},
    })
  }
  async function openSpeciesPreview(species: Species | SpeciesIndexItem) {
    if (!map) return
    // Resolve full details before opening preview so description/images are present.
    let resolved: Species | SpeciesIndexItem = 'content' in species ? species : speciesData.value.find(s => s.id === species.id) ?? species
    if (!('content' in resolved)) {
      const full = await speciesDetails.getSpecies(resolved.id)
      if (full) resolved = full
    }
    if (isMobile.value) {
      openSpeciesOverlay(resolved)
      return
    }
    previewCard.openSpecies(resolved, map, {
      expandProject: () => {},
      expandSpecies: (s) => openSpeciesOverlay(s),
      expandCrew: () => {},
    })
  }
  function openCrewPreview(crew: CrewRegionData | CrewLocation) {
    if (!map) return
    if (isMobile.value) {
      openCrewOverlay(crew)
      return
    }
    previewCard.openCrew(crew, map, {
      expandProject: () => {},
      expandSpecies: () => {},
      expandCrew: (c) => openCrewOverlay(c),
    })
  }

  /* ── marker system ─────────────────────────────────────────────────── */

  let culturalPopup: maplibregl.Popup | null = null

  function openCulturalOverlay(feature: GeoJSON.Feature) {
    if (!map) return
    culturalPopup?.remove()
    const p = (feature.properties ?? {}) as Record<string, unknown>
    const html = getPopupContent(p)
    const coords = (feature.geometry as GeoJSON.Point).coordinates
    const popup = new maplibregl.Popup(withMapPopupSafeArea({ offset: 10, closeButton: true, className: 'cyberpunk-popup' }, map.getContainer()))
      .setLngLat([coords[0] as number, coords[1] as number])
      .setHTML(html)
      .setMaxWidth('none')
    culturalPopup = mountMapPopup(popup, map)
  }

  const marker = useMapMarker({
    openProjectOverlay,
    openSpeciesOverlay,
    openCrewOverlay,
    openCrewLocationOverlay,
    openRareEarthOverlay,
    openCulturalOverlay,
    openProjectPreview,
    openSpeciesPreview,
    openCrewPreview,
    openCluster: openClusterPanel,
  })

  const rareEarthController = useRareEarthController({
    map: mapRef,
    isActive: computed(() => activeDataset.value === 'vulcan-observatory'),
    getProps: () => ({
      rareEarthPoints: props.rareEarthPoints,
      rareEarthFiltered: props.rareEarthFiltered,
      rareEarthPolygons: props.rareEarthPolygons,
      rareEarthPolygonsFull: props.rareEarthPolygonsFull,
      rareEarthProtected: props.rareEarthProtected,
      rareEarthWater: props.rareEarthWater ?? undefined,
      rareEarthCultural: props.rareEarthCultural ?? undefined,
      // Water basins (nivel 2-6) for zoom-based rendering
      rareEarthBasinsL2: props.rareEarthBasinsL2 ?? undefined,
      rareEarthBasinsL3: props.rareEarthBasinsL3 ?? undefined,
      rareEarthBasinsL4: props.rareEarthBasinsL4 ?? undefined,
      rareEarthBasinsL5: props.rareEarthBasinsL5 ?? undefined,
      rareEarthBasinsL6: props.rareEarthBasinsL6 ?? undefined,
      // Proposed Mogiana territory (proposed by Earth Guardians Brazil)
      rareEarthMogiana: props.rareEarthMogiana ?? undefined,
      layerVisibility: props.layerVisibility,
      rareEarthFilterExpr: props.rareEarthFilterExpr,
      flyToTarget: props.flyToTarget,
    }),
    popup: { t, locale, onShowAll: props.onPopupShowAll },
  })

  function setupRareEarthLayers() {
    rareEarthController.setupLayers()
  }

  /* ── marker rebuild ────────────────────────────────────────────────── */

  function rebuildMarkers() {
    if (!map) {
      console.warn('[perf] rebuildMarkers skipped — map not ready')
      return
    }
    if (activeDataset.value === 'vulcan-observatory') return
    console.time(`[perf] rebuildMarkers ${activeDataset.value}`)
    try {
      marker.rebuild({
        dataset: activeDataset.value!,
        projects: visibleProjects.value,
        speciesIndex: visibleSpecies.value,
        species: speciesData.value,
        crews: crewsData.value,
        crewLocations: visibleCrewLocations.value,
        crewStatuses: selectedCrewStatuses.value,
        selectedSpeciesGroups: selectedSpeciesGroups.value,
        rareEarthFeatures: undefined,
        culturalFeatures: undefined,
      })
      console.log('[EG Maps] marker placement complete', { dataset: activeDataset.value })
    } catch (error) {
      console.error('[EG Maps] marker placement failed', error)
      isLoading.value = false
      hasError.value = true
      errorMessage.value = `Could not render map markers: ${error instanceof Error ? error.message : String(error)}`
    }
    console.timeEnd(`[perf] rebuildMarkers ${activeDataset.value}`)
  }

  function updateMarkerData() {
    if (!map) return
    if (activeDataset.value === 'vulcan-observatory') return
    console.time(`[perf] updateMarkerData ${activeDataset.value}`)
    marker.update({
      dataset: activeDataset.value!,
      projects: visibleProjects.value,
      speciesIndex: visibleSpecies.value,
      species: speciesData.value,
      crews: crewsData.value,
      crewLocations: visibleCrewLocations.value,
      crewStatuses: selectedCrewStatuses.value,
      selectedSpeciesGroups: selectedSpeciesGroups.value,
      rareEarthFeatures: undefined,
      culturalFeatures: undefined,
    })
    console.timeEnd(`[perf] updateMarkerData ${activeDataset.value}`)
  }

  function navigateToLocation(lat: number, lng: number) {
    if (map) {
      map.flyTo({ center: [lng, lat], zoom: isMobile.value ? (isGlobe ? 3 : 6) : (isGlobe ? 4 : 6), duration: runtime.reducedMotion.value ? 0 : 1500, essential: true })
    }
  }

  function handleFilterChange(filtered: SpeciesIndexItem[]) {
    filteredSpeciesList.value = filtered
  }

  function handleProjectFilterChange(filtered: ProjectData[]) {
    filteredProjectsList.value = filtered
  }

  function handleSearchOpenChange(open: boolean) {
    if (open && isMobile.value) {
      showFilterPanel.value = false
    }
  }

  function toggleLegendGroup(group: string | number) {
    if (speciesFilterPanelRef.value) {
      speciesFilterPanelRef.value.toggleTaxonomicGroup(String(group))
    } else {
      const g = String(group)
      const idx = selectedSpeciesGroups.value.indexOf(g)
      if (idx === -1) {
        selectedSpeciesGroups.value = [...selectedSpeciesGroups.value, g]
      } else {
        selectedSpeciesGroups.value = selectedSpeciesGroups.value.filter(x => x !== g)
      }
    }
  }

  function toggleCrewStatus(status: CrewStatus) {
    const selected = new Set(selectedCrewStatuses.value)
    if (selected.has(status)) {
      if (selected.size === 1) return
      selected.delete(status)
    } else {
      selected.add(status)
    }
    selectedCrewStatuses.value = (['active', 'inactive'] as const).filter(item => selected.has(item))
  }

  function handleSpeciesGroupSelection(groups: string[]) {
    selectedSpeciesGroups.value = groups
  }

  /* ── tile provider (MapTiler #1, local fallback on poor health) ────── */

  const tileStyle = useMapTileStyle()

  /** Resolve the MapLibre style for the current effective tile provider. */
  function currentStyle(): string | Record<string, unknown> {
    const qs = quality.settings.value
    // Offline (or no network for style.json) with a downloaded pyramid: serve
    // raster from IndexedDB via egoffline — remote MapTiler style.json cannot
    // load offline even when satellite tiles are already cached.
    const offlineOpts = () => ({
      maxzoom: offlineTiles.stats.value.maxZoom || 20,
      minzoom: offlineTiles.stats.value.minZoom || 0,
    })
    if (!offlineTiles.isOnline.value && offlineTiles.stats.value.cachedTiles > 0) {
      return offlineSatelliteStyle(MAPTILER_API_KEY, offlineOpts())
    }
    if (tileProvider.effectiveProvider.value === 'fallback' || !MAPTILER_API_KEY) {
      // Prefer real satellite backup over empty land polygons when tiles exist.
      if (offlineTiles.stats.value.cachedTiles > 0) {
        return offlineSatelliteStyle(MAPTILER_API_KEY, offlineOpts())
      }
      // Key present: live raster satellite-v2 imagery instead of the flat land polygons.
      if (MAPTILER_API_KEY) return offlineSatelliteStyle(MAPTILER_API_KEY)
      return getMapStyle('', undefined, baseURL)
    }
    // The standard satellite hybrid style has no health or amenity labels.
    const styleId = isVulcanLocationEmbed() ? 'streets' : tileStyle.styleId.value
    return getMapStyle(MAPTILER_API_KEY, qs.tileResolution, baseURL, tileStyleDef(styleId).maptilerStyle)
  }

  function applyProviderStyle(expected?: string) {
    if (!map) return
    const target = expected ?? tileProvider.effectiveProvider.value
    // Style already matches the target — setStyle would wipe all data
    // layers and reload tiles for no reason (reads as a provider flap).
    if (target === lastAppliedProvider && map.isStyleLoaded()) return
    clearStyleSwitchBackstop()
    const switchGeneration = styleSwitchGeneration
    lastAppliedProvider = target
    tileProvider.noteStyleStart()
    hasError.value = false
    errorMessage.value = ''
    isLoading.value = true
    try {
      map.setStyle(currentStyle() as maplibregl.StyleSpecification | string)
      // Recovery MUST NOT wait on 'load': MapLibre fires 'load' only once
      // per map instance (`_loaded` is never reset), so after a setStyle it
      // never fires again and the loading overlay would cover the rendered
      // map forever. 'idle' fires reliably once the swapped style settles —
      // clear the flag and re-attach the style-wiped data layers there.
      // (The style.load handler below re-attaches layers too; this is the
      // guaranteed backstop that also un-sticks the overlay.)
      styleSwitchTimer = setTimeout(() => {
        if (styleSwitchGeneration !== switchGeneration) return
        styleSwitchTimer = null
        // Backstop: never leave the overlay stuck if 'idle' is delayed
        // (e.g. a hung glyph/tile fetch on a poor link).
        if (isMounted) isLoading.value = false
      }, 20000)
      const onStyleIdle = () => {
        if (styleSwitchGeneration !== switchGeneration) return
        if (styleSwitchTimer) { clearTimeout(styleSwitchTimer); styleSwitchTimer = null }
        styleSwitchIdleHandler = null
        if (!isMounted) return
        isLoading.value = false
        resyncLayersAfterStyle()
      }
      styleSwitchIdleHandler = onStyleIdle
      map.once('idle', onStyleIdle)
    } catch (err) {
      console.error('[EG Maps] failed to switch tile provider style', err)
      clearStyleSwitchBackstop()
      isLoading.value = false
    }
  }

  // Basemap style switch (hybrid/satellite/streets/outdoors) — re-run the
  // provider-style application when the user picks another tileset.
  watch(() => tileStyle.styleId.value, () => {
    if (!map || tileProvider.effectiveProvider.value !== 'maptiler' || !MAPTILER_API_KEY) return
    // Force past applyProviderStyle's already-applied guard: the provider
    // is unchanged but the style URL is not.
    lastAppliedProvider = undefined as unknown as typeof lastAppliedProvider
    applyProviderStyle('maptiler')
  })

  let fpsReportTimer: ReturnType<typeof setInterval> | null = null
  function startFpsReporting() {
    stopFpsReporting()
    fpsReportTimer = setInterval(() => {
      if (!map || !isMounted) return
      tileProvider.reportFps(perf.fps.value)
    }, 2000)
  }
  function stopFpsReporting() {
    if (fpsReportTimer) { clearInterval(fpsReportTimer); fpsReportTimer = null }
  }

  /** Re-attach data layers wiped by a style switch (provider toggle). */
  function resyncLayersAfterStyle() {
    if (!map) return
    // Style switches wipe non-style layers — re-add the hexbin grid.
    if (hexGridMode.value === 'density') geoHex.refresh()
    if (activeDataset.value === 'vulcan-observatory') {
      setupRareEarthLayers()
      return
    }
    rebuildMarkers()
    const qNow = quality.settings.value
    if (qNow.showConnections && connections.showConnections.value) {
      if (activeDataset.value === 'active-crews') {
        connections.addConnections('active-crews', [], [], visibleCrewLocations.value)
      } else {
        connections.addConnections(activeDataset.value as 'project-grants' | 'endangered-species', visibleProjects.value, visibleSpecies.value)
      }
      if (qNow.showParticles) connections.startParticles()
    }
  }

  /* ── embed interaction gate + host visibility ─────────────────────── */

  // Click-to-activate state: `always` boots interactive; `click` waits for the
  // veil's activate event; `none` never unlocks (the veil links to full map).
  const embedActivated = ref(embedMode.interactive.value === 'always')

  function setMapInteractionLock(m: maplibregl.Map, locked: boolean) {
    const handlers = [m.scrollZoom, m.boxZoom, m.dragPan, m.dragRotate, m.keyboard, m.doubleClickZoom, m.touchZoomRotate, m.touchPitch]
    for (const h of handlers) {
      try {
        if (locked) h.disable()
        else h.enable()
      } catch { /* handler may be absent on custom builds */ }
    }
  }

  function activateEmbed() {
    if (embedActivated.value) return
    embedActivated.value = true
    if (map) setMapInteractionLock(map, false)
  }

  // Host pages (squarespace-embed.js launcher, Vulcan EgMapFrame) report
  // iframe viewport visibility so an off-screen embed stops moving/rendering.
  const hostVisible = ref(true)
  function onHostVisibilityMessage(e: MessageEvent) {
    const data = e.data as { source?: string; type?: string; payload?: { visible?: boolean } } | undefined
    if (!data || data.source !== 'eg-host' || data.type !== 'host:visibility') return
    if (typeof window === 'undefined' || e.source !== window.parent) return
    if (e.origin !== window.location.origin && !HOST_VISIBILITY_TRUSTED_ORIGINS.includes(e.origin)) return
    const visible = data.payload?.visible !== false
    hostVisible.value = visible
    if (!visible) {
      try { map?.stop() } catch { /* map may be mid-teardown */ }
    }
  }

  let embedVisibilityObserver: IntersectionObserver | null = null

  /* ── map init ─────────────────────────────────────────────────────── */

  function initMap(force = false) {
    // Error-overlay retries pass force=true: the previous attempt is
    // discarded (its flags may be stuck, e.g. isInitializing left true by
    // the load-timeout path), so clear them before re-running.
    if (force) isInitializing = false
    if (isInitializing) {
      console.warn('[EG Maps] initMap skipped — initialization already in progress')
      return
    }
    // A live map instance means init already ran for this mount. Without
    // this guard a second call (double onMounted, reactive re-trigger)
    // tears down the healthy map and builds a duplicate ("duplicated init").
    // Error-overlay retries pass force=true after the old map was removed.
    if (map && !force) {
      console.log('[EG Maps] initMap skipped — map instance already exists')
      return
    }
    if (!mapContainerRef.value) return

    if (force) {
      clearLoadingTimeout()
      clearStyleSwitchBackstop()
    }

    tStart('[perf] initMap total')
    tStart('[perf] initMap → MapLibre constructor')

    if (!detectWebGLSupport()) {
      noWebglSupport.value = true
      isLoading.value = false
      hasError.value = true
      errorMessage.value = 'WebGL is not supported in your browser. Please use a modern browser that supports WebGL.'
      return
    }

    window.removeEventListener('resize', onResize)
    if (map) {
      onBeforeCleanup?.()
      connections.cleanup()
      marker.cleanup()
      stopFpsReporting()
      try { (map as unknown as { __stopProviderWatch?: () => void }).__stopProviderWatch?.() } catch { /* ignore */ }
      try { (map as unknown as { __stopOnlineWatch?: () => void }).__stopOnlineWatch?.() } catch { /* ignore */ }
      try { map.remove() } catch { /* ignore */ }
      setMapInstance(null)
    }

    noWebglSupport.value = false
    isLoading.value = true
    isInitializing = true

    try {
      const isRee = activeDataset.value === 'vulcan-observatory'
      const qs = quality.settings.value

      // MapTiler is the default; the provider only resolves to fallback on
      // explicit choice, missing key, or poor network/health signals.
      // NOTE: SSG bakes NUXT_PUBLIC_MAPTILER_API_KEY at build time — a key
      // added only to the deploy environment after `nuxt generate` will NOT
      // reach the client bundle (it stays '' and the local fallback wins).
      tileProvider.evaluateNetworkHints(MAPTILER_API_KEY, offlineTiles.stats.value.cachedTiles > 0)
      if (!MAPTILER_API_KEY && import.meta.dev) {
        console.warn('[tile-provider] no MapTiler API key — using local fallback style. Set NUXT_PUBLIC_MAPTILER_API_KEY (or MAPTILER_API_KEY) before building.')
      }
      const mapStyle = currentStyle()
      const isMapTilerStyle = typeof mapStyle === 'string' && mapStyle.includes('maptiler.com')
      tileProvider.noteStyleStart()
      const tileMaxZoom = mapCameraMaxZoom(qs.tileResolution)

      // Read zoom param: 0..1 maps linearly to minZoom..maxZoom
      let initialZoom = isRee ? (isGlobe ? 4.2 : 9.5) : isMobile.value ? (isGlobe ? 1.0 : 1.2) : (isGlobe ? 1.8 : 2)
      const urlZoom = mapQueryValue('zoom')
      if (initialCameraState.zoom !== undefined) {
        initialZoom = initialCameraState.zoom
      } else if (urlZoom != null) {
        const t = Math.max(0, Math.min(1, parseFloat(String(urlZoom)) || 0))
        initialZoom = t * tileMaxZoom
      }

      registerOfflineTileProtocol(offlineTiles)
      const created = new maplibregl.Map({
        container: mapContainerRef.value,
        style: mapStyle,
        zoom: initialZoom,
        center: initialCameraState.center ?? (isRee ? (isGlobe ? [-48, -15] : [-46.533, -21.914]) : (isGlobe ? [0, 20] : [0, 0])),
        bearing: initialCameraState.bearing ?? 0,
        pitch: initialCameraState.pitch ?? 0,
        attributionControl: false,
        renderWorldCopies: !isGlobe,
        fadeDuration: 100,
        preserveDrawingBuffer: true,
        transformRequest: transformMapTileRequest,
        minZoom: isRee ? (isGlobe ? VULCAN_MIN_ZOOM_GLOBE : VULCAN_MIN_ZOOM_2D) : undefined,
        maxBounds: isRee && !isGlobe ? VULCAN_MAX_BOUNDS : undefined,
        maxZoom: tileMaxZoom,
        maxTileCacheSize: qs.maxTileCacheSize,
        maxTileCacheZoomLevels: qs.maxTileCacheZoomLevels,
        antialias: qs.antialiasing,
        // Mobile/embed only: cap the backing-store pixel ratio (a dpr-3 phone
        // renders 2.25x the pixels of dpr 2). Desktop keeps the native ratio.
        ...((isMobile.value || isEmbed.value) && typeof window !== 'undefined'
          ? { pixelRatio: Math.min(window.devicePixelRatio || 1, Math.max(1.5, Math.min(qs.dprCap, 2))) }
          : {}),
        preferCanvas: true,
        crossSourceCollisions: false,
        maxPitch: qs.antialiasing ? 60 : 45,
      } as maplibregl.MapOptions & { antialias?: boolean; pixelRatio?: number; preferCanvas?: boolean; crossSourceCollisions?: boolean; maxPitch?: number })
      setMapInstance(created)
      if (!isGlobe && isRee) {
        // Only named point labels trigger a camera jump. Leave polygons,
        // roads, clusters and normal background clicks to existing handlers.
        created.on('click', (event) => {
          if (!props.privateCamera || !created.isStyleLoaded()) return
          const layers = created.getStyle().layers.filter(layer => layer.type === 'symbol' && layer.layout?.['text-field']).map(layer => layer.id)
          if (!layers.length) return
          const target = getNamedObservatoryPoint(created.queryRenderedFeatures(event.point, { layers }))
          if (!target) return
          const [lng, lat] = target
          flyToTargetOnMap(created, { lng, lat, zoom: Math.min(created.getMaxZoom(), Math.max(created.getZoom(), 15)) })
        })
      }
      created.on('moveend', () => {
        publishMapBounds()
        syncMapCameraToUrl()
      })
      mapCanvas = map!.getCanvas()
      mapCanvas.addEventListener('webglcontextlost', onWebglContextLost, { passive: false })

      tEnd('[perf] initMap → MapLibre constructor')
      tStart('[perf] initMap → style.load')
      tStart('[perf] initMap → map.load (tiles)')

      created.addControl(
        new maplibregl.AttributionControl({
          customAttribution: [
            `EARTH GUARDIANS @ ${new Date().getFullYear()}`,
            '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">Geocoding: © OpenStreetMap contributors (ODbL 1.0)</a>',
          ],
        })
      )

      if (!isGlobe && !isMobile.value && !hideAll.value && !embedMode.controlsOff.value) {
        created.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-left')
      }

      // Click-to-activate embeds (?interactive=click|none) boot with every
      // gesture handler disabled; EmbedGate lifts the veil on activation.
      if (!embedActivated.value) setMapInteractionLock(created, true)

      let styleLoadFired = false
      // The watcher skips echoes of the applied style so a single toggle
      // can't ping-pong maptiler → fallback → maptiler.
      lastAppliedProvider = tileProvider.effectiveProvider.value
      // Watch for manual header toggles / auto-degradation while this map lives.
      const stopProviderWatch = watch(() => tileProvider.effectiveProvider.value, (next, prev) => {
        if (!created || !isMounted || next === prev) return
        // Initial style still loading: the constructor style already targets
        // the current provider — swapping now would restart the load and
        // read as a provider flap.
        if (isInitializing && !created.loaded()) return
        // Auto-fallback engaged during initial load: never restyle a map
        // that hasn't finished its first load. The health state applies on
        // next init; only explicit user toggle (preference !== 'auto')
        // restyles a loaded map.
        if (isInitializing && tileProvider.autoFallback.value && tileProvider.autoReason.value !== 'manual') return
        if (next === lastAppliedProvider) return
        // Posterior health-based flips must NEVER restyle a live map. A
        // setStyle wipes every data source and flashes the loading overlay,
        // which reads as the map "rebuilding out of blue" (the low-FPS auto
        // fallback fires exactly on heavy observatory scenes). The auto
        // health state still records and applies on the next init; only an
        // explicit user toggle (preference !== 'auto') restyles a loaded map.
        // lastAppliedProvider is intentionally left untouched on skip so a
        // later manual toggle still diffs and applies.
        if (created.loaded() && tileProvider.preference.value === 'auto') return
        console.warn(`[tile-provider] switching style ${prev} → ${next}`)
        applyProviderStyle(next)
      })
      // Owned here (not onUnmounted) so re-init doesn't leak watchers.
      ;(created as unknown as { __stopProviderWatch?: () => void }).__stopProviderWatch = stopProviderWatch
      // Offline ↔ online: re-resolve the style (offlineSatelliteStyle ↔ MapTiler)
      // without waiting for a manual provider toggle.
      const stopOnlineWatch = watch(() => offlineTiles.isOnline.value, (online, wasOnline) => {
        if (!created || !isMounted || online === wasOnline) return
        if (isInitializing && !created.loaded()) return
        if (created.loaded() && tileProvider.preference.value === 'auto' && online) {
          // Coming back online in auto mode: clear offline-forced fallback and restyle.
          if (tileProvider.autoReason.value === 'offline') tileProvider.clearAutoFallback()
        }
        lastAppliedProvider = undefined as unknown as typeof lastAppliedProvider
        applyProviderStyle(tileProvider.effectiveProvider.value)
      })
      ;(created as unknown as { __stopOnlineWatch?: () => void }).__stopOnlineWatch = stopOnlineWatch
      startFpsReporting()
      created.on('style.load', () => {
        if (!styleLoadFired) {
          styleLoadFired = true
          tEnd('[perf] initMap → style.load')
        }
        onStyleLoad?.(map!)
        if (activeDataset.value === 'vulcan-observatory') {
          setupRareEarthLayers()
        } else if (initialRebuildDone) {
          // Provider style switch wiped sources — re-attach connection lines.
          resyncLayersAfterStyle()
        }
      })

      let idleReported = false
      created.on('idle', () => {
        if (!idleReported) {
          idleReported = true
          tileProvider.noteStyleReady()
        }
      })

      created.on('load', () => {
        if (!isMounted) return
        isInitializing = false
        tEnd('[perf] initMap → map.load (tiles)')
        tStart('[perf] initMap → rebuildMarkers')
        if (import.meta.dev) console.warn(`[useMapBase] map.on('load'): dataset=${activeDataset.value}`)
        isLoading.value = false
        clearLoadingTimeout()
        marker.init(map!)
        if (activeDataset.value === 'vulcan-observatory') {
          setupRareEarthLayers()
        }
        const shouldRebuild = activeDataset.value !== 'endangered-species' || speciesIndexData.value.length > 0
        if (shouldRebuild) {
          rebuildMarkers()
        }
        initialRebuildDone = true
        tEnd('[perf] initMap → rebuildMarkers')
        tStart('[perf] initMap → connections+hexGrid')
        const qNow = quality.settings.value
        if (activeDataset.value !== 'vulcan-observatory') {
          if (qNow.showConnections) {
            if (activeDataset.value === 'active-crews') {
              connections.addConnections('active-crews', [], [], visibleCrewLocations.value)
            } else {
              connections.addConnections(activeDataset.value as 'project-grants' | 'endangered-species', visibleProjects.value, visibleSpecies.value)
            }
            if (qNow.showParticles) {
              connections.startParticles()
            }
          }
        }
        if (qNow.showHexGrid) {
          hexGrid.setupHexGrid()
        }
        geoHex.refresh()
        tEnd('[perf] initMap → connections+hexGrid')
        tEnd('[perf] initMap total')
        onMapReady?.(map!)
      })

      created.on('resize', () => {
        hexGrid.debouncedSetup()
      })

      let errorCount = 0

      created.on('error', (err) => {
        console.error(`[${isGlobe ? 'MapView3D' : 'MapView2D'}] MapLibre error:`, err)
        errorCount++
        // Only pre-load errors count toward auto-degradation. Once the map
        // is loaded, transient tile failures (a single 404/403 tile, glyph
        // fetch hiccup) are normal — yanking the whole basemap to the
        // fallback over them is what produced the maptiler ⇄ fallback flap.
        if (!created.loaded()) tileProvider.noteTileError()
        // Auto-degradation to the local fallback may have engaged above; the
        // provider watcher swaps the style without a full re-init.
        if (tileProvider.effectiveProvider.value === 'fallback' && isMapTilerStyle) return
        if (errorCount >= 2 && !created.loaded() && isMapTilerStyle && tileProvider.preference.value === 'auto') {
          tileProvider.forceAutoFallback('tile-errors')
          return
        }
        if (!created.loaded()) {
          isInitializing = false
          isLoading.value = false
          hasError.value = true
          const errObj = err as { error?: { status?: number; message?: string } }
          if (errObj?.error?.status === 403) {
            errorMessage.value = 'MapTiler API key is invalid or restricted. Please update your API key in the .env file.'
          } else if (errObj?.error?.message) {
            errorMessage.value = errObj.error.message
          } else {
            errorMessage.value = `Failed to load ${isGlobe ? 'globe' : 'map'} tiles. Please check your network connection and try again.`
          }
        }
      })

      loadingTimeout = setTimeout(() => {
        loadingTimeout = null
        if (isLoading.value) {
          // Tiles/style never became ready — degrade to the local fallback in
          // auto mode (MapTiler stays the default everywhere else). Only when
          // the map never loaded: a working MapTiler map must not be yanked
          // because the loading flag got stuck for another reason.
          if (!created.loaded() && isMapTilerStyle && tileProvider.preference.value === 'auto' && tileProvider.effectiveProvider.value === 'maptiler') {
            console.warn('[tile-provider] style load timeout — switching to fallback')
            tileProvider.forceAutoFallback('slow-style-load')
            return
          }
          isLoading.value = false
          if (!hasError.value) {
            hasError.value = true
            errorMessage.value = `${isGlobe ? 'Globe' : 'Map'} tiles took too long to load. Your MapTiler API key may be invalid, expired, or rate-limited. You can also check your network connection.`
          }
          // Release the init gate so the error-overlay retry can re-run.
          isInitializing = false
        }
      }, 30000)

      window.addEventListener('resize', onResize)
    } catch (err) {
      isInitializing = false
      tEnd('[perf] initMap → MapLibre constructor')
      tEnd('[perf] initMap → style.load')
      tEnd('[perf] initMap → map.load (tiles)')
      tEnd('[perf] initMap → rebuildMarkers')
      tEnd('[perf] initMap → connections+hexGrid')
      tEnd('[perf] initMap total')
      console.error(`[${isGlobe ? 'MapView3D' : 'MapView2D'}] Failed to initialize map:`, err)
      isLoading.value = false
      hasError.value = true
    }
  }

  /* ── lifecycle ────────────────────────────────────────────────────── */

  onMounted(async () => {
    isMounted = true
    checkViewportSize()
    window.addEventListener('resize', scheduleViewportCheck, { passive: true })

    // Embed boot params: theme/lang override the stored preference so hosts
    // control the embedded look (?theme=light|dark|auto, ?lang=<locale>).
    if (embedMode.theme.value) runtime.setTheme(embedMode.theme.value as 'auto' | 'light' | 'dark')
    if (embedMode.lang.value) setLocale(embedMode.lang.value as never)

    // Off-screen embeds stop moving/rendering: same-origin hosts are covered
    // by IntersectionObserver, cross-origin hosts by the visibility message.
    window.addEventListener('message', onHostVisibilityMessage)
    if (typeof IntersectionObserver !== 'undefined' && mapContainerRef.value) {
      embedVisibilityObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            try { map?.stop() } catch { /* map may be mid-teardown */ }
          }
        }
      }, { threshold: 0 })
      embedVisibilityObserver.observe(mapContainerRef.value)
    }

    await offlineTiles.init()
    if (!isMounted) return
    showFilterPanel.value = false
    initMap()
  })

  onUnmounted(() => {
    isMounted = false
    isInitializing = false
    onBeforeCleanup?.()
    clearLoadingTimeout()
    clearStyleSwitchBackstop()
    if (rebuildTimer) { clearTimeout(rebuildTimer); rebuildTimer = null }
    if (shareCopiedTimer) { clearTimeout(shareCopiedTimer); shareCopiedTimer = null }
    stopFpsReporting()
    connections.cleanup()
    previewCard.close()
    marker.cleanup()
    window.removeEventListener('resize', onResize)
    window.removeEventListener('resize', scheduleViewportCheck)
    window.removeEventListener('message', onHostVisibilityMessage)
    embedVisibilityObserver?.disconnect()
    embedVisibilityObserver = null
    if (viewportResizeFrame !== null) {
      window.cancelAnimationFrame(viewportResizeFrame)
      viewportResizeFrame = null
    }
    if (map) {
      mapCanvas?.removeEventListener('webglcontextlost', onWebglContextLost)
      mapCanvas = null
      try { (map as unknown as { __stopProviderWatch?: () => void }).__stopProviderWatch?.() } catch { /* ignore */ }
      try { (map as unknown as { __stopOnlineWatch?: () => void }).__stopOnlineWatch?.() } catch { /* ignore */ }
      try { map.remove() } catch { /* ignore */ }
      setMapInstance(null)
    }
  })

  /* ── watchers ─────────────────────────────────────────────────────── */

  // Popup/UI composables react to locale changes themselves. Marker GeoJSON
  // contains locale-independent data, so do not reserialize large sources here.

  watch([crewLocationsData, selectedCrewStatuses], () => {
    if (!map || activeDataset.value !== 'active-crews') return
    rebuildMarkers()
    connections.addConnections('active-crews', [], [], visibleCrewLocations.value)
    if (connections.showConnections.value && quality.settings.value.showParticles) connections.startParticles()
  })

  watch([visibleSpecies, visibleProjects, selectedSpeciesGroups, speciesIndexData], () => {
    if (!map) return
    if (rebuildTimer) clearTimeout(rebuildTimer)
    rebuildPending = true
    rebuildTimer = setTimeout(() => {
      rebuildPending = false
      rebuildTimer = null
      rebuildMarkers()
    }, 60)
  })

  watch([visibleSpecies, visibleProjects], () => {
    if (!map || activeDataset.value === 'vulcan-observatory') return
    if (activeDataset.value === 'active-crews') {
      connections.addConnections('active-crews', [], [], visibleCrewLocations.value)
    } else {
      connections.addConnections(activeDataset.value as 'project-grants' | 'endangered-species', visibleProjects.value, visibleSpecies.value)
    }
    if (connections.showConnections.value && quality.settings.value.showParticles) connections.startParticles()
  })

  // NOTE: no structural REE watcher here on purpose. useRareEarthController
  // owns the single debounced reconcile for ALL observatory inputs
  // (points/filtered/polys/protected/water/cultural + map arrival) with
  // retry-while-reloading. A second watcher here would fire a redundant
  // immediate reconcile for every change (double layer churn per filter
  // keystroke, double full-bootstrap on late arrivals).

  watch(showHexGrid, async (visible) => {
    runtime.hexGridPreference.value = visible
    if (!visible || hexGridMode.value !== 'decorative') return
    await nextTick()
    hexGrid.setupHexGrid()
  })

  function toggleHexGridMode() {
    hexGridMode.value = hexGridMode.value === 'decorative' ? 'density'
      : hexGridMode.value === 'density' ? 'off'
        : 'decorative'
    if (hexGridMode.value === 'decorative') nextTick(() => hexGrid.setupHexGrid())
  }

  watch(connections.showConnections, () => {
    runtime.connectionsPreference.value = connections.showConnections.value
    if (activeDataset.value === 'active-crews') {
      connections.addConnections('active-crews', [], [], visibleCrewLocations.value)
    } else {
      connections.addConnections(activeDataset.value as 'project-grants' | 'endangered-species', visibleProjects.value, visibleSpecies.value)
    }
    if (connections.showConnections.value && quality.settings.value.showParticles) connections.startParticles()
  })

  watch([showHexGrid, connections.showConnections, selectedSpeciesGroups], syncMapCameraToUrl, { deep: true })

  watch(() => props.flyToTarget, (target) => {
    if (!target) return
    if (!map) {
      // Map not ready yet (restored hash / early sidebar jump) — flush on creation.
      pendingFlyToTarget = target
      return
    }
    flyToTargetOnMap(map, target)
  })

  watch([showSpeciesOverlay, showProjectOverlay, showCrewOverlay], ([speciesOpen, projectOpen, crewOpen]) => {
    if (speciesOpen || projectOpen || crewOpen) {
      connections.cleanupParticles()
    } else if (connections.showConnections.value && quality.settings.value.showParticles) {
      connections.startParticles()
    }
  })

  /* ── return ───────────────────────────────────────────────────────── */

  return {
    t, locale, localeNames, baseURL, isMobile, isEmbed, hideControls, noControl, hideAll,
    embedMode, embedActivated, activateEmbed, hostVisible,
    speciesPanel,
    projectsData, speciesIndexData, crewsData, crewLocationsData, visibleCrewLocations,
    filteredProjectsList, filteredSpeciesList, visibleProjects, visibleSpecies,
    activeDataset, selectedSpeciesGroups, selectedCrewStatuses, toggleCrewStatus,
    hasError, errorMessage, noWebglSupport, isLoading,
    clusterPanelItems, clusterPanelDataset, clusterPanelOpen, closeClusterPanel,
    showHexGrid, showHexCanvas, hexGridMode, toggleHexGridMode, geoHexStats: geoHex.geoHexStats, showGeoHexGrid: geoHex.showGeoHexGrid, geoHex,
    showFilterPanel, speciesFilterPanelRef,
    connections, showConnections, toggleConnections,
    hexGrid, onResize,
    rebuildMarkers, updateMarkerData, navigateToLocation,
    rareEarthController, setupRareEarthLayers,
    showSpeciesOverlay, showProjectOverlay, showCrewOverlay,
    speciesData: selectedSpeciesData, projectData: selectedProjectData, crewData: selectedCrewData, isCrewLocationData,
    popupLocale, availablePopupLocales,
    speciesCloseBtnRef, speciesOverlayRef,
    projectCloseBtnRef, projectOverlayRef,
    crewCloseBtnRef, crewOverlayRef,
    openSpeciesOverlay, closeSpeciesOverlay,
    openProjectOverlay, closeProjectOverlay,
    openCrewOverlay, closeCrewOverlay, openCrewLocationOverlay,
    handleSpeciesSelected, openRareEarthOverlay,
    handleFilterChange, handleProjectFilterChange,
    handleSearchOpenChange, handleSpeciesGroupSelection, toggleLegendGroup,
    shareCopied, shareMap, exportMapImage, exportVisibleData, offlineTiles,
    initMap, mapRef,
    // Back-compat: `map` was a null snapshot. Expose a live getter.
    get map() { return mapRef.value },
    isMounted,
    quality,
    tileProvider,
  }
}

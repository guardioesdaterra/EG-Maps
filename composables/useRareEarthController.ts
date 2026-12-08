/**
 * composables/useRareEarthController.ts
 * @why Rare earth elements 3D controller — orbit, zoom, and selection in the 3D scene
 * @functions useRareEarthController
 * @interfaces RareEarthControllerProps, RareEarthPopupConfig, RareEarthControllerOptions
 * @deps vue (watch, onScopeDispose, type Ref); @/composables/useRareEarthLayers (syncObservatoryLayers, syncRareEarthLayerVisibility); @/lib/enterprise-data (buildEnterpriseNetworkLines)
 * @connections composables/useMapBase.ts
 */
import { watch, onScopeDispose, type Ref } from 'vue'
import type { Map as MapLibreMap } from 'maplibre-gl'
import maplibregl from 'maplibre-gl'
import {
  syncObservatoryLayers,
  syncRareEarthLayerVisibility as syncRareEarthLayerVisibilityInternal,
} from '@/composables/useRareEarthLayers'
import { buildEnterpriseNetworkLines } from '@/lib/enterprise-data'
import { requestBasinLevel } from '@/composables/useRareEarthData'

export interface RareEarthControllerProps {
  rareEarthPoints?: GeoJSON.FeatureCollection
  rareEarthFiltered?: GeoJSON.FeatureCollection
  rareEarthPolygons?: GeoJSON.FeatureCollection
  /** Full (unfiltered) polygon set — used as source data with filterExpr. */
  rareEarthPolygonsFull?: GeoJSON.FeatureCollection | null
  rareEarthProtected?: GeoJSON.FeatureCollection
  rareEarthWater?: GeoJSON.FeatureCollection | null
  /** Cultural agents overlay (Mapa Cultura + Floresta Ativista) rendered via useCulturalLayers. */
  rareEarthCultural?: GeoJSON.FeatureCollection | null
  // Water basins (nivel 2-6) for zoom-based rendering
  rareEarthBasinsL2?: GeoJSON.FeatureCollection | null
  rareEarthBasinsL3?: GeoJSON.FeatureCollection | null
  rareEarthBasinsL4?: GeoJSON.FeatureCollection | null
  rareEarthBasinsL5?: GeoJSON.FeatureCollection | null
  rareEarthBasinsL6?: GeoJSON.FeatureCollection | null
  // Proposed Mogiana territory (proposed by Earth Guardians Brazil)
  rareEarthMogiana?: GeoJSON.FeatureCollection | null
  layerVisibility?: Record<string, boolean>
  /**
   * MapLibre expression mirror of the JS claim filter. When set, sources
   * receive the FULL datasets (one setData) and layers filter via setFilter
   * — keystrokes stop re-uploading 20k features.
   */
  rareEarthFilterExpr?: unknown[] | null
  flyToTarget?: { lng: number; lat: number; zoom?: number } | null
}

export interface RareEarthPopupConfig {
  t: (_key: string, _params?: Record<string, unknown>) => string
  locale: { value: string }
  onSidebarOpen?: (_payload: { processo: string; nome: string; tab: string; coords: [number, number] }) => void
  /** "+N more" overflow action of the stacked popup. */
  onShowAll?: () => void
}

export interface RareEarthControllerOptions {
  /** Map instance (null until ready) */
  map: Ref<MapLibreMap | null>
  /** True when REE dataset is active (drives whether watchers do anything) */
  isActive: Ref<boolean> | (() => boolean)
  /** Reactive props getter (so watchers re-fire when upstream changes) */
  getProps: () => RareEarthControllerProps
  /** Popup configuration for i18n-aware popup rendering */
  popup?: RareEarthPopupConfig
}

/**
 * Owns the Rare Earth Observatory layers, watchers, and fly-to highlight marker
 * for a MapLibre map instance. Encapsulates what was previously inlined in
 * UnifiedMap.vue so the parent component stays focused on general map wiring.
 *
 * All watchers gate on `isActive` so the watchers do not fire work for unrelated
 * datasets. Cleanup is registered via `onScopeDispose` so the lifecycle is
 * tied to the parent effect scope (component or composable).
 */
export function useRareEarthController(options: RareEarthControllerOptions) {
  const { map, isActive, getProps } = options
  const isActiveGetter = typeof isActive === 'function' ? isActive : () => isActive.value

  let flyToHighlightMarker: maplibregl.Marker | null = null
  let flyToHighlightTimer: ReturnType<typeof setTimeout> | null = null
  let reconcileTimer: ReturnType<typeof setTimeout> | null = null
  let setupRetryTimer: ReturnType<typeof setTimeout> | null = null
  let netResyncTimer: ReturnType<typeof setTimeout> | null = null
  let retryCount = 0
  // Generous budget: on slow links the 7MB water + 1MB cultural payloads can
  // take well over the first seconds; retries are cheap no-ops once live.
  const MAX_RETRIES = 40
  // Enterprise-network rebuild throttle: hub-spoke construction over 20k
  // full-Brazil claims is the heaviest per-keystroke cost. Rebuild at most
  // once per 2s; filtered churn inside the window reuses on-map lines, and a
  // delayed pass picks up the latest data.
  let lastNetBuiltPoints: unknown = null
  let lastNetBuildAt = 0
  const NET_THROTTLE_MS = 2000

  function addFlyToHighlight(lng: number, lat: number) {
    const m = map.value
    if (!m) return
    if (flyToHighlightTimer) clearTimeout(flyToHighlightTimer)
    if (flyToHighlightMarker) { flyToHighlightMarker.remove(); flyToHighlightMarker = null }

    const el = document.createElement('div')
    el.style.width = '40px'
    el.style.height = '40px'
    el.style.borderRadius = '50%'
    el.style.background = 'rgba(231,76,60,0.15)'
    el.style.border = '2px solid rgba(231,76,60,0.6)'
    el.style.boxShadow = '0 0 20px rgba(231,76,60,0.3), inset 0 0 12px rgba(231,76,60,0.15)'
    el.style.animation = 'flyto-pulse 1.5s ease-out 3'
    el.style.pointerEvents = 'none'

    flyToHighlightMarker = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([lng, lat])
      .addTo(m)

    flyToHighlightTimer = setTimeout(() => {
      if (flyToHighlightMarker) { flyToHighlightMarker.remove(); flyToHighlightMarker = null }
      flyToHighlightTimer = null
    }, 5000)
  }

  function scheduleSetupRetry() {
    if (setupRetryTimer || retryCount >= MAX_RETRIES) return
    retryCount++
    setupRetryTimer = setTimeout(() => {
      setupRetryTimer = null
      setupLayers()
    }, 350)
  }

  /**
   * Single reconcile entry point: push the latest props into the map via
   * `syncObservatoryLayers` (setData-first, setup-if-missing). Retries while
   * the style is not ready so late-arriving data can never be dropped when
   * a style switch is mid-flight — the failure mode that blanked polygons.
   */
  function setupLayers() {
    const m = map.value
    if (!m || !isActiveGetter()) return
    if (!m.isStyleLoaded()) {
      try { m.once('idle', () => setupLayers()) } catch { /* ignore */ }
      scheduleSetupRetry()
      return
    }
    const p = getProps()
    // Effective claim set: live filters win, raw points are the fallback.
    // An explicitly empty filtered set means "no matches" (render empty),
    // while undefined means "not filtered" (render raw).
    const effectivePoints = p.rareEarthFiltered ?? p.rareEarthPoints
    // setFilter rendering path: with an expression available, the sources
    // carry the FULL datasets (stable identity, no per-keystroke setData)
    // and the layers do the filtering on the GPU side.
    const filterExpr = Array.isArray(p.rareEarthFilterExpr) ? p.rareEarthFilterExpr : null
    const useExprFilter = filterExpr !== null && Boolean(p.rareEarthPoints?.features?.length)
    const sourcePoints = useExprFilter ? (p.rareEarthPoints ?? effectivePoints) : effectivePoints
    const sourcePolys = useExprFilter
      ? (p.rareEarthPolygonsFull ?? p.rareEarthPolygons ?? null)
      : (p.rareEarthPolygons ?? null)
    let networkFeatures: GeoJSON.FeatureCollection | null | undefined
    if (!effectivePoints?.features?.length) {
      // Genuine empty (no matches yet / filtered out): clear lines.
      networkFeatures = { type: 'FeatureCollection', features: [] }
      lastNetBuiltPoints = effectivePoints
    } else if (effectivePoints !== lastNetBuiltPoints || Date.now() - lastNetBuildAt > NET_THROTTLE_MS) {
      networkFeatures = buildEnterpriseNetworkLines(effectivePoints)
      lastNetBuiltPoints = effectivePoints
      lastNetBuildAt = Date.now()
    } else {
      // Filtered churn inside the throttle window: keep on-map lines, and
      // schedule a delayed pass so the latest data still lands.
      networkFeatures = undefined
      if (!netResyncTimer) {
        netResyncTimer = setTimeout(() => {
          netResyncTimer = null
          scheduleReconcile()
        }, NET_THROTTLE_MS + 100)
      }
    }
    const ok = syncObservatoryLayers(m, {
      points: sourcePoints ?? null,
      polys: sourcePolys,
      protected: p.rareEarthProtected ?? null,
      water: p.rareEarthWater ?? null,
      cultural: p.rareEarthCultural ?? null,
      basinsL2: p.rareEarthBasinsL2 ?? null,
      basinsL3: p.rareEarthBasinsL3 ?? null,
      basinsL4: p.rareEarthBasinsL4 ?? null,
      basinsL5: p.rareEarthBasinsL5 ?? null,
      basinsL6: p.rareEarthBasinsL6 ?? null,
      mogiana: p.rareEarthMogiana ?? null,
      networkFeatures,
      visibility: p.layerVisibility,
      filterExpr: useExprFilter ? filterExpr : undefined,
      popup: options.popup,
    })
    if (ok) {
      retryCount = 0
      if (setupRetryTimer) { clearTimeout(setupRetryTimer); setupRetryTimer = null }
    } else {
      scheduleSetupRetry()
    }
  }

  function scheduleReconcile() {
    if (reconcileTimer) return
    reconcileTimer = setTimeout(() => {
      reconcileTimer = null
      setupLayers()
    }, 32)
  }

  // Visibility-only toggles apply instantly without touching sources.
  const stopVisWatch = watch(
    () => getProps().layerVisibility,
    () => {
      if (!isActiveGetter()) return
      const m = map.value
      if (!m || !m.isStyleLoaded()) return
      syncRareEarthLayerVisibilityInternal(m, getProps().layerVisibility || {})
    },
  )

  // Lazy basin levels: L5 fades in from zoom ~10 and L6 from ~13, and their
  // files (7.3MB + 15MB regional) are the heaviest observatory data. They
  // are fetched only when the zoom approaches their range, with a small
  // prefetch margin so the layer is ready by the time it becomes visible.
  const BASIN_L5_PREFETCH_ZOOM = 9.8
  const BASIN_L6_PREFETCH_ZOOM = 12.5
  let basinZoomMap: MapLibreMap | null = null
  function onBasinZoomCheck() {
    const m = basinZoomMap
    if (!m) return
    const z = m.getZoom()
    if (z >= BASIN_L5_PREFETCH_ZOOM) requestBasinLevel(5)
    if (z >= BASIN_L6_PREFETCH_ZOOM) requestBasinLevel(6)
  }
  function attachBasinZoomCheck(m: MapLibreMap) {
    if (basinZoomMap === m) return
    detachBasinZoomCheck()
    basinZoomMap = m
    m.on('zoom', onBasinZoomCheck)
    m.on('zoomend', onBasinZoomCheck)
    onBasinZoomCheck()
  }
  function detachBasinZoomCheck() {
    if (!basinZoomMap) return
    try { basinZoomMap.off('zoom', onBasinZoomCheck) } catch { /* ignore */ }
    try { basinZoomMap.off('zoomend', onBasinZoomCheck) } catch { /* ignore */ }
    basinZoomMap = null
  }

  // Late map arrival (reactive mapRef now updates) — bootstrap layers.
  const stopMapWatch = watch(
    () => map.value,
    (m) => {
      if (!m || !isActiveGetter()) return
      attachBasinZoomCheck(m)
      scheduleReconcile()
    },
  )

  // One debounced reconcile for ALL structural inputs. Previously five
  // independent watchers each early-returned while the style was reloading
  // and dropped their update forever (the polygon blanking). Funneling
  // through setupLayers() gives every input the same retry-while-reloading
  // guarantee.
  const stopDataWatch = watch(
    () => [
      getProps().rareEarthPoints,
      getProps().rareEarthFiltered,
      getProps().rareEarthPolygons,
      getProps().rareEarthPolygonsFull,
      getProps().rareEarthProtected,
      getProps().rareEarthWater,
      getProps().rareEarthCultural,
      getProps().rareEarthBasinsL2,
      getProps().rareEarthBasinsL3,
      getProps().rareEarthBasinsL4,
      getProps().rareEarthBasinsL5,
      getProps().rareEarthBasinsL6,
      getProps().rareEarthMogiana,
      getProps().rareEarthFilterExpr,
    ] as const,
    () => {
      if (!isActiveGetter() || !map.value) return
      scheduleReconcile()
    },
  )

  let pendingFlyHighlight: { lng: number; lat: number } | null = null
  const stopFlyToWatch = watch(
    () => getProps().flyToTarget,
    (target) => {
      if (!target) return
      const m = map.value
      if (!m) {
        pendingFlyHighlight = { lng: target.lng, lat: target.lat }
        return
      }
      try {
        m.once('moveend', () => addFlyToHighlight(target.lng, target.lat))
      } catch {
        addFlyToHighlight(target.lng, target.lat)
      }
    },
  )
  // Flush highlight if target arrived before the map.
  const stopPendingFlyWatch = watch(() => map.value, (m) => {
    if (m && pendingFlyHighlight) {
      const t = pendingFlyHighlight
      pendingFlyHighlight = null
      try { m.once('moveend', () => addFlyToHighlight(t.lng, t.lat)) } catch { /* ignore */ }
    }
  })

  onScopeDispose(() => {
    detachBasinZoomCheck()
    stopVisWatch()
    stopMapWatch()
    stopDataWatch()
    stopFlyToWatch()
    stopPendingFlyWatch()
    if (reconcileTimer) { clearTimeout(reconcileTimer); reconcileTimer = null }
    if (netResyncTimer) { clearTimeout(netResyncTimer); netResyncTimer = null }
    if (setupRetryTimer) { clearTimeout(setupRetryTimer); setupRetryTimer = null }
    if (flyToHighlightTimer) clearTimeout(flyToHighlightTimer)
    if (flyToHighlightMarker) { flyToHighlightMarker.remove(); flyToHighlightMarker = null }
  })

  return { setupLayers, addFlyToHighlight }
}

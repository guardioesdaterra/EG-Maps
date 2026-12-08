/**
 * composables/useAnmRegisterLayer.ts
 * @why Optional map layer with the full ANM register of the region (every substance), plus a "rare earths only" filter
 * @functions syncAnmRegisterLayer, cleanupAnmRegisterLayer
 * @consts ANM_REGISTER_SOURCE, ANM_REGISTER_LAYER_IDS
 * @connections pages/vulcan-observatory/index.vue
 *
 * Light on purpose: the 2 MB GeoJSON is fetched once, only when the layer is
 * first switched on. Toggling the rare-earth filter is a setFilter call, so
 * it never re-uploads data.
 */
import type { Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl'
import maplibregl from 'maplibre-gl'

export const ANM_REGISTER_SOURCE = 'anm-register'
export const ANM_REGISTER_LAYER_IDS = ['anm-register-fill', 'anm-register-line'] as const

export interface AnmRegisterMeta {
  count?: number
  ree_count?: number
  fetched_at?: string
}

const cache = new Map<string, Promise<GeoJSON.FeatureCollection & { meta?: AnmRegisterMeta }>>()
const clickBound = new WeakSet<MapLibreMap>()

function load(url: string) {
  let p = cache.get(url)
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`ANM register HTTP ${r.status}`)
      return r.json()
    })
    p.catch(() => cache.delete(url)) // allow a retry after a failure
    cache.set(url, p)
  }
  return p
}

function bindPopup(map: MapLibreMap) {
  if (clickBound.has(map)) return
  clickBound.add(map)
  map.on('click', 'anm-register-fill', (e: MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }) => {
    // The REE claim layer has its own popup; do not stack two.
    if (map.getLayer('ree-poly-fill') && map.queryRenderedFeatures(e.point, { layers: ['ree-poly-fill'] }).length) return
    const p = e.features?.[0]?.properties
    if (!p) return
    const box = document.createElement('div')
    box.style.cssText = 'font:12px/1.4 system-ui,sans-serif;color:#111;max-width:240px'
    const rows: Array<[string, unknown]> = [['', p.processo], ['', p.substancia], ['', p.fase], ['', p.nome]]
    rows.forEach(([, v], i) => {
      const el = document.createElement(i === 0 ? 'strong' : 'div')
      el.textContent = String(v ?? '')
      box.appendChild(el)
    })
    new maplibregl.Popup({ closeButton: true, maxWidth: '260px' }).setLngLat(e.lngLat).setDOMContent(box).addTo(map)
  })
  map.on('mouseenter', 'anm-register-fill', () => { map.getCanvas().style.cursor = 'pointer' })
  map.on('mouseleave', 'anm-register-fill', () => { map.getCanvas().style.cursor = '' })
}

/**
 * Show/hide the register layer and apply the REE filter. Safe to call often.
 * Returns the register meta once loaded (for counts/date), or null.
 */
export async function syncAnmRegisterLayer(
  map: MapLibreMap,
  opts: { visible: boolean; reeOnly: boolean; url: string },
): Promise<AnmRegisterMeta | null> {
  const setVis = (show: boolean) => {
    for (const id of ANM_REGISTER_LAYER_IDS) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none')
    }
  }
  if (!opts.visible) { setVis(false); return null }

  const data = await load(opts.url)
  if (!map.isStyleLoaded()) await new Promise<void>(r => map.once('idle', () => r()))
  if (!map.getSource(ANM_REGISTER_SOURCE)) {
    map.addSource(ANM_REGISTER_SOURCE, { type: 'geojson', data })
    const before = map.getLayer('ree-poly-fill') ? 'ree-poly-fill' : undefined
    map.addLayer({
      id: 'anm-register-fill', type: 'fill', source: ANM_REGISTER_SOURCE,
      paint: {
        'fill-color': ['case', ['==', ['get', 'ree'], true], '#ef4444', '#94a3b8'],
        'fill-opacity': ['case', ['==', ['get', 'ree'], true], 0.35, 0.14],
      },
    }, before)
    map.addLayer({
      id: 'anm-register-line', type: 'line', source: ANM_REGISTER_SOURCE,
      paint: {
        'line-color': ['case', ['==', ['get', 'ree'], true], '#ef4444', '#94a3b8'],
        'line-width': 0.8,
        'line-opacity': 0.7,
      },
    }, before)
    bindPopup(map)
  }
  const filter = opts.reeOnly ? ['==', ['get', 'ree'], true] : null
  for (const id of ANM_REGISTER_LAYER_IDS) map.setFilter(id, filter as never)
  setVis(true)
  return data.meta ?? null
}

export function cleanupAnmRegisterLayer(map: MapLibreMap) {
  for (const id of ANM_REGISTER_LAYER_IDS) if (map.getLayer(id)) map.removeLayer(id)
  if (map.getSource(ANM_REGISTER_SOURCE)) map.removeSource(ANM_REGISTER_SOURCE)
}

import type { MapGeoJSONFeature } from 'maplibre-gl'

type RenderedPointCandidate = Pick<MapGeoJSONFeature, 'geometry' | 'properties' | 'sourceLayer'> & { layer: { id: string } }

export function getNamedObservatoryPoint(features: readonly RenderedPointCandidate[]): [number, number] | null {
  for (const feature of features) {
    if (feature.geometry.type !== 'Point' || feature.properties?.point_count) continue
    if (!/^(?:poi|place|town|city)(?:_|$)/i.test(feature.sourceLayer ?? '') && !feature.layer.id.startsWith('ree-cultural-label-')) continue
    const named = Object.entries(feature.properties ?? {}).some(([key, value]) => /^(name|label)(?:[:_]|$)/i.test(key) && typeof value === 'string' && value.trim())
    if (!named) continue
    const [lng, lat] = feature.geometry.coordinates
    if (typeof lng === 'number' && Number.isFinite(lng) && typeof lat === 'number' && Number.isFinite(lat)) return [lng, lat]
  }
  return null
}

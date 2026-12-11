import { describe, expect, it } from 'vitest'
import { getNamedObservatoryPoint } from '../lib/observatory-points'

const coordinate = [-46.5654, -21.7859]
const namedPoint = { geometry: { type: 'Point' as const, coordinates: coordinate }, properties: { name: 'Posto de Saúde' }, layer: { id: 'Healthcare' }, sourceLayer: 'poi' }

describe('clickable names on the embedded Observatory map', () => {
  it('uses the exact coordinate of a named healthcare POI', () => {
    expect(getNamedObservatoryPoint([namedPoint])).toEqual(coordinate)
  })
  it('includes named Observatory cultural points with no vector source layer', () => {
    expect(getNamedObservatoryPoint([{ ...namedPoint, sourceLayer: undefined, layer: { id: 'ree-cultural-label-major' } }])).toEqual(coordinate)
  })
  it('ignores clusters, roads, unnamed features, polygon labels and invalid coordinates', () => {
    expect(getNamedObservatoryPoint([
      { ...namedPoint, properties: { ...namedPoint.properties, point_count: 5 } },
      { ...namedPoint, sourceLayer: 'road_label' },
      { ...namedPoint, properties: { name: '' } },
      { ...namedPoint, geometry: { type: 'Polygon', coordinates: [] } },
      { ...namedPoint, geometry: { type: 'Point', coordinates: [NaN, -21] } },
    ])).toBeNull()
  })
})

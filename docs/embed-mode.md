# EG-Maps embed mode

How to embed a lean EG-Maps map in another site (earthguardians.org Squarespace
blocks, the Vulcan Observatory, any host page) and control exactly what loads.

The map routes (`/active-crews`, `/project-grants`, `/endangered-species`,
`/vulcan-observatory`, and their `/3d` variants) read these URL parameters.
Parsing lives in `composables/useEmbedMode.ts`; the gesture gate lives in
`components/EmbedGate.vue`; the Squarespace launcher is
`public/squarespace-embed.js`.

## URL parameters

| Param | Values | Default | Effect |
|-------|--------|---------|--------|
| `embed` | `1`/`true` | off | Marks the page as embedded; controls switch to compact mode. |
| `hideAll` | `true` | off | Hides all chrome (header, dock, controls, legend, panels). |
| `no-control` | `true` | off | Hides the unified header and map controls. |
| `controls` | `true` / `0` | auto | `true` forces controls on; `0` hides the control bar and zoom control entirely. |
| `header` | `0` | shown | Hides the unified header (view toggle, nav, theme toggle). |
| `panels` | `0` | shown | Hides filter panels, the species panel and the import widget. |
| `legend` | `0` | shown | Hides the data legend bubble. |
| `interactive` | `click` / `none` | `always` | `click`: gestures unlock after the first tap on the veil; `none`: gestures stay locked and the veil links to the full map. |
| `lang` | `en`, `es`, `pt`, `fr`, `ja`, `zh`, `ar`, `hi`, `nl`, `de`, `it`, `ko`, `pl`, `ru`, `sv`, `tr` | stored/browser | Boot locale. |
| `theme` | `light` / `dark` / `auto` | stored/system | Boot theme. |
| `locate` | `1` | off | Vulcan Observatory 2D: starts the browser location dialog and uses a labeled street basemap. Confirming centers the camera; detected coordinates are not reverse geocoded, saved as a pin, or reflected in the URL. Set `allow="geolocation"` on the host iframe. |
| `region` | region slug | none | Initial crew region filter (`south-america`, `europe`, …), crews map only. Applied without reload, same as the postMessage filter. |
| `zoom` | `0`–`1` | auto | Initial zoom fraction of max zoom (crews map). |

Existing `embed=true&hideAll=true` embeds on earthguardians.org are unaffected:
the new params only add behavior when present.

## Recommended recipes

Lean map inside a scrolling page (no chrome, no scroll trap):

```html
<iframe
  src="https://guardioesdaterra.github.io/EG-Maps/active-crews?embed=true&header=0&panels=0&controls=0&legend=0&interactive=click&lang=pt"
  style="width:100%; height:480px; border:0"
  loading="lazy"
  title="Earth Guardians crews map"
></iframe>
```

Static poster that only links out (cheapest possible embed):

```
…/active-crews?embed=true&hideAll=true&interactive=none
```

## What "lean" means here

- `header=0` / `panels=0` / `controls=0` / `legend=0` stop the matching chrome
  from rendering at all; only the map and the data it shows are loaded.
- `interactive=click` mounts the map with every gesture handler (scroll zoom,
  drag pan, rotate, keyboard) disabled behind an activation veil, so wheel and
  touch gestures over the iframe never hijack the host page's scroll. The first
  tap unlocks the map; a "open full map" link is always available.
- `loading="lazy"` on the iframe (or the Squarespace launcher's IntersectionObserver
  mount) defers the whole embed until it approaches the viewport.
- While the iframe is outside the host viewport the launcher posts
  `{source:'eg-host', type:'host:visibility', payload:{visible}}`; the map stops
  camera motion and rendering work until it is visible again. Same-origin hosts
  get the same pause from an IntersectionObserver inside the embed.

## Host-side launcher option

`squarespace-embed.js` accepts `data-interactive="click"` on the container to
forward the gesture gate:

```html
<div data-eg-embed="active-crews" data-interactive="click" style="min-height:480px"></div>
<script src="https://guardioesdaterra.github.io/EG-Maps/squarespace-embed.js" defer></script>
```

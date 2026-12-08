/**
 * composables/useThreeGlobe.ts
 * @why Three.js globe — spherical geometry, texture mapping, rotation, raycasting for interaction
 * @functions latLngToVector3, useThreeGlobe
 * @interfaces GlobeProject
 * @deps vue (onBeforeUnmount)
 */
import { onBeforeUnmount } from 'vue'
import type { Ref } from 'vue'
import { watchVisibility } from '~/lib/visibility-pause'

interface ThreeChild {
  userData?: { baseOpacity?: number; phase?: number }
  material?: { opacity: number }
}

export interface GlobeProject {
  latitude: number
  longitude: number
  direct_beneficiaries?: number
  indirect_beneficiaries?: number
}

export function latLngToVector3(lat: number, lng: number, radius: number) {
  const phi = (90 - lat) * (Math.PI / 180)
  const theta = (lng + 180) * (Math.PI / 180)
  const x = -(radius * Math.sin(phi) * Math.cos(theta))
  const z = radius * Math.sin(phi) * Math.sin(theta)
  const y = radius * Math.cos(phi)
  return { x, y, z }
}

export function useThreeGlobe(
  canvasRef: Ref<HTMLCanvasElement | null>,
  projects: GlobeProject[] = [],
) {
  const baseURL = (useRuntimeConfig().app?.baseURL as string) || '/'
  let cleanup: (() => void) | null = null
  let resolveReady: (() => void) | null = null
  let rejectReady: ((_reason?: unknown) => void) | null = null
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })

  function loadScript(src: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`)
      if (existing) { resolve(); return }
      const s = document.createElement('script')
      s.src = src
      s.onload = () => resolve()
      s.onerror = () => reject(new Error(`[useThreeGlobe] Failed to load script: ${src}`))
      document.head.appendChild(s)
    })
  }

  async function init() {
    const SCRIPTS = [
      'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/ScrollTrigger.min.js',
    ]
    try {
      await Promise.all(SCRIPTS.map(loadScript))
    } catch (err) {
      console.warn('[useThreeGlobe] CDN scripts unavailable, globe hero disabled:', err)
      rejectReady?.(err)
      return
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- external globals loaded via CDN scripts
    const win = window as unknown as { THREE: any; gsap: any; ScrollTrigger: any }
    const THREE = win.THREE
    const gsap = win.gsap
    const ScrollTrigger = win.ScrollTrigger
    if (!THREE || !gsap || !ScrollTrigger) {
      const err = new Error('[useThreeGlobe] THREE/gsap globals missing after script load')
      console.warn(err)
      rejectReady?.(err)
      return
    }

    gsap.registerPlugin(ScrollTrigger)

    const canvas = canvasRef.value
    if (!canvas) { resolveReady?.(); return }

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x08080a)
    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000)
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    renderer.setSize(window.innerWidth, window.innerHeight)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor(0x08080a, 1)

    const loader = new THREE.TextureLoader()
    const earthMap = loader.load('https://threejs.org/examples/textures/planets/earth_atmos_2048.jpg')
    earthMap.anisotropy = renderer.capabilities.getMaxAnisotropy()
    earthMap.minFilter = THREE.LinearMipmapLinearFilter
    earthMap.magFilter = THREE.LinearFilter

    const GLOBE_RADIUS = 2
    const geo = new THREE.SphereGeometry(GLOBE_RADIUS, 64, 64)
    const mat = new THREE.MeshPhongMaterial({ map: earthMap, specular: new THREE.Color('#111111'), shininess: 10 })
    const globe = new THREE.Mesh(geo, mat)
    scene.add(globe)

    const NEON_COLOR = 0x00ff85
    const markerGroup = new THREE.Group()
    globe.add(markerGroup)

    const maxBeneficiaries = projects.reduce(
      (max, p) => Math.max(max, (p.direct_beneficiaries || 0) + (p.indirect_beneficiaries || 0)),
      1,
    )

    projects.forEach((project) => {
      const pos = latLngToVector3(project.latitude, project.longitude, GLOBE_RADIUS)
      const total = (project.direct_beneficiaries || 0) + (project.indirect_beneficiaries || 0)
      const intensity = Math.max(0.3, Math.min(1, total / maxBeneficiaries))

      const dotGeo = new THREE.SphereGeometry(0.018 * (0.6 + intensity * 0.8), 12, 12)
      const dotMat = new THREE.MeshBasicMaterial({ color: NEON_COLOR })
      const dot = new THREE.Mesh(dotGeo, dotMat)
      dot.position.set(pos.x, pos.y, pos.z)
      markerGroup.add(dot)

      const ringGeo = new THREE.RingGeometry(0.025 * (0.6 + intensity * 0.8), 0.04 * (0.6 + intensity * 0.8), 24)
      const ringMat = new THREE.MeshBasicMaterial({
        color: NEON_COLOR,
        transparent: true,
        opacity: 0.35 * intensity,
        side: THREE.DoubleSide,
      })
      const ring = new THREE.Mesh(ringGeo, ringMat)
      ring.position.set(pos.x, pos.y, pos.z)
      ring.lookAt(0, 0, 0)
      markerGroup.add(ring)

      const pulseGeo = new THREE.RingGeometry(0.04 * (0.6 + intensity * 0.8), 0.06 * (0.6 + intensity * 0.8), 24)
      const pulseMat = new THREE.MeshBasicMaterial({
        color: NEON_COLOR,
        transparent: true,
        opacity: 0.15 * intensity,
        side: THREE.DoubleSide,
      })
      const pulse = new THREE.Mesh(pulseGeo, pulseMat)
      pulse.position.set(pos.x, pos.y, pos.z)
      pulse.lookAt(0, 0, 0)
      pulse.userData = { baseOpacity: 0.15 * intensity, phase: Math.random() * Math.PI * 2 }
      markerGroup.add(pulse)
    })

    const PANEL_COUNT = 21
    const panelGroup = new THREE.Group()
    globe.add(panelGroup)

    const GRANT_IMAGES = [
      { src: `${baseURL}images/grant-1.jpg`, w: 931, h: 620 },
      { src: `${baseURL}images/grant-1.webp`, w: 931, h: 620 },
      { src: `${baseURL}images/grant-2.jpg`, w: 1440, h: 1800 },
      { src: `${baseURL}images/grant-2.webp`, w: 1440, h: 1800 },
      { src: `${baseURL}images/grant-3.jpg`, w: 1024, h: 683 },
      { src: `${baseURL}images/grant-3.webp`, w: 1024, h: 683 },
      { src: `${baseURL}images/grant-4.jpg`, w: 959, h: 640 },
      { src: `${baseURL}images/grant-4.webp`, w: 959, h: 640 },
      { src: `${baseURL}images/grant-5.jpg`, w: 1024, h: 683 },
    ]

    const panelImages: { src: string; w: number; h: number }[] = []
    while (panelImages.length < PANEL_COUNT) {
      panelImages.push(...GRANT_IMAGES)
    }
    panelImages.length = PANEL_COUNT

    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- THREE.js Mesh objects with dynamic properties
    const panels: any[] = []
    const MAX_PANEL_W = 0.4
    const MAX_PANEL_H = 0.35
    for (let i = 0; i < PANEL_COUNT; i++) {
      const imgInfo = panelImages[i]
      const aspect = imgInfo.w / imgInfo.h
      let w: number
      let h: number
      if (aspect >= 1) {
        w = MAX_PANEL_W
        h = w / aspect
      } else {
        h = MAX_PANEL_H
        w = h * aspect
      }
      const panelGeo = new THREE.PlaneGeometry(w, h)
      const texture = loader.load(imgInfo.src)
      texture.minFilter = THREE.LinearFilter
      texture.magFilter = THREE.LinearFilter
      const panelMat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
      const mesh = new THREE.Mesh(panelGeo, panelMat)

      const lat = (Math.random() - 0.5) * 160
      const lng = Math.random() * 360 - 180
      const initialRadius = GLOBE_RADIUS * (0.15 + Math.random() * 0.25)
      const targetRadius = GLOBE_RADIUS * (0.5 + Math.random() * 0.4)
      const pos = latLngToVector3(lat, lng, initialRadius)
      mesh.position.set(pos.x, pos.y, pos.z)
      mesh.lookAt(0, 0, 0)

      const dir = new THREE.Vector3(pos.x, pos.y, pos.z).normalize()
      mesh.userData = {
        baseOpacity: 0.6 + Math.random() * 0.4,
        phase: Math.random() * Math.PI * 2,
        targetRadius,
        initialRadius,
        direction: dir,
      }
      panelGroup.add(mesh)
      panels.push(mesh)
    }

    const starGeo = new THREE.BufferGeometry()
    const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.015 })
    const starVerts: number[] = []
    for (let i = 0; i < 6000; i++) starVerts.push((Math.random() - 0.5) * 2000, (Math.random() - 0.5) * 2000, (Math.random() - 0.5) * 2000)
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starVerts, 3))
    scene.add(new THREE.Points(starGeo, starMat))

    scene.add(new THREE.AmbientLight(0xffffff, 0.3))
    const mainLight = new THREE.DirectionalLight(0xffffff, 1.5)
    mainLight.position.set(5, 3, 5)
    scene.add(mainLight)
    const rimLight = new THREE.PointLight(0x00ff85, 0.6)
    rimLight.position.set(-5, -3, -5)
    scene.add(rimLight)
    const fillLight = new THREE.DirectionalLight(0xffffff, 0.4)
    fillLight.position.set(-3, 1, 2)
    scene.add(fillLight)
    camera.position.z = 10

    let mouseX = 0, mouseY = 0
    let isDragging = false
    let lastTouchX = 0, lastTouchY = 0

    const mouseHandler = (e: MouseEvent) => {
      mouseX = (e.clientX / window.innerWidth - 0.5) * 0.2
      mouseY = (e.clientY / window.innerHeight - 0.5) * 0.2
    }
    window.addEventListener('mousemove', mouseHandler)

    const touchStartHandler = (e: TouchEvent) => {
      const t = e.touches[0]
      if (!t) return
      isDragging = true
      lastTouchX = t.clientX
      lastTouchY = t.clientY
    }

    const touchMoveHandler = (e: TouchEvent) => {
      const t = e.touches[0]
      if (!t) return
      if (isDragging) {
        e.preventDefault()
        const dx = t.clientX - lastTouchX
        const dy = t.clientY - lastTouchY
        scene.rotation.y += dx * 0.005
        scene.rotation.x += dy * 0.005
        lastTouchX = t.clientX
        lastTouchY = t.clientY
      }
      mouseX = (t.clientX / window.innerWidth - 0.5) * 0.2
      mouseY = (t.clientY / window.innerHeight - 0.5) * 0.2
    }

    const touchEndHandler = () => {
      isDragging = false
    }

    canvas.addEventListener('touchstart', touchStartHandler, { passive: true })
    canvas.addEventListener('touchmove', touchMoveHandler, { passive: false })
    canvas.addEventListener('touchend', touchEndHandler, { passive: true })

    let targetX = 3
    let currentX = 3

    const ctx = gsap.context(() => {
      gsap.to(globe.rotation, { y: Math.PI * 2, scrollTrigger: { trigger: '#ui-overlay', start: 'top top', end: 'bottom bottom', scrub: 1.5 } })
      gsap.to(globe.scale, { x: 2.5, y: 2.5, z: 2.5, ease: 'power2.out', scrollTrigger: { trigger: '#details', start: 'bottom center', endTrigger: '#grants-portal', end: 'bottom bottom', scrub: 3, invalidateOnRefresh: true } })
      gsap.to(camera.position, { z: 2.8, ease: 'power2.out', scrollTrigger: { trigger: '#details', start: 'bottom center', endTrigger: '#grants-portal', end: 'bottom bottom', scrub: 3, invalidateOnRefresh: true } })

      ScrollTrigger.create({
        trigger: '#hero',
        start: 'top top',
        end: 'bottom bottom',
        scrub: 1.5,
        onUpdate: (self: { progress: number }) => { targetX = 3 - 3 * self.progress },
      })
      ScrollTrigger.create({
        trigger: '#details',
        start: 'top top',
        end: 'bottom bottom',
        scrub: 1.5,
        onUpdate: (self: { progress: number }) => { targetX = -3 * self.progress },
      })
      ScrollTrigger.create({
        trigger: '#join',
        start: 'top top',
        end: 'bottom bottom',
        scrub: 1.5,
        onUpdate: (self: { progress: number }) => { targetX = -3 + 3 * self.progress },
      })

      gsap.from('.impact-card', { opacity: 0, x: -50, duration: 1, stagger: 0.1, scrollTrigger: { trigger: '#details', start: 'top center' } })
      gsap.from('.grants-body', { opacity: 0, y: 80, duration: 1.2, force3D: true, scrollTrigger: { trigger: '#join', start: 'top 75%', toggleActions: 'play none none none' } })
      gsap.from('.dash-card', { opacity: 0, y: 60, duration: 1, stagger: 0.1, force3D: true, scrollTrigger: { trigger: '#grants-portal', start: 'top 75%', toggleActions: 'play none none none' } })

      ScrollTrigger.create({
        trigger: '#grants-portal',
        start: 'top bottom',
        end: 'bottom top',
        scrub: 1.5,
        onUpdate: (self: { progress: number }) => {
          panels.forEach((panel, i) => {
            const stagger = (i / PANEL_COUNT) * 0.4
            const panelProgress = Math.max(0, Math.min(1, (self.progress - 0.2 - stagger) / (0.6 - stagger)))
            panel.material.opacity = panelProgress * panel.userData.baseOpacity

            const currentRadius = panel.userData.initialRadius +
              (panel.userData.targetRadius - panel.userData.initialRadius) * panelProgress
            const dir = panel.userData.direction
            panel.position.set(
              dir.x * currentRadius,
              dir.y * currentRadius,
              dir.z * currentRadius,
            )
          })
        },
      })
    })

    let time = 0
    let pausedByVisibility = false
    const animate = () => {
      if (pausedByVisibility) { rafId = 0; return }
      rafId = requestAnimationFrame(animate)
      time += 0.016
      scene.rotation.y += (mouseX - scene.rotation.y) * 0.05
      scene.rotation.x += (mouseY - scene.rotation.x) * 0.05

      targetX = Math.max(-4, Math.min(4, targetX))
      currentX += (targetX - currentX) * 0.08
      globe.position.x = currentX

      markerGroup.children.forEach((child: ThreeChild) => {
        if (child.userData?.baseOpacity != null) {
          const { baseOpacity, phase } = child.userData
          child.material!.opacity = baseOpacity * (0.5 + 0.5 * Math.sin(time * 2 + phase!))
        }
      })

      panels.forEach((panel) => {
        if (panel.userData?.phase != null) {
          panel.rotation.z = Math.sin(time * 0.5 + panel.userData.phase) * 0.1
        }
      })

      renderer.render(scene, camera)
    }
    let rafId = requestAnimationFrame(animate)

    // Pause the render loop while the canvas cannot be seen (tab hidden or
    // scrolled out of the viewport); resume without touching any state.
    const stopVisibilityWatch = watchVisibility(canvas, (visible) => {
      if (!visible) {
        pausedByVisibility = true
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0 }
      } else if (pausedByVisibility) {
        pausedByVisibility = false
        if (!rafId) rafId = requestAnimationFrame(animate)
      }
    })

    const resizeHandler = () => {
      camera.aspect = window.innerWidth / window.innerHeight
      camera.updateProjectionMatrix()
      renderer.setSize(window.innerWidth, window.innerHeight)
    }
    window.addEventListener('resize', resizeHandler)

    cleanup = () => {
      window.removeEventListener('resize', resizeHandler)
      window.removeEventListener('mousemove', mouseHandler)
      canvas.removeEventListener('touchstart', touchStartHandler)
      canvas.removeEventListener('touchmove', touchMoveHandler)
      canvas.removeEventListener('touchend', touchEndHandler)
      stopVisibilityWatch()
      if (rafId) cancelAnimationFrame(rafId)
      ctx.revert()
      panels.forEach((p) => {
        p.geometry.dispose()
        p.material.dispose()
      })
      globe.remove(panelGroup)
      renderer.dispose()
    }

    resolveReady?.()
  }

  async function initSafe() {
    try {
      await init()
    } catch (err) {
      console.warn('[useThreeGlobe] init failed:', err)
      rejectReady?.(err)
      throw err
    }
  }

  onBeforeUnmount(() => cleanup?.())

  return { init: initSafe, ready }
}

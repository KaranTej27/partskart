'use client'

/**
 * The signature move: a real engine assembly (a CAD two-cylinder engine, loaded as glTF) sits in
 * the middle of the pinned act and comes apart as the visitor scrolls. Every part is re-finished
 * in polished metal and lit by a studio of strip lights so it reads as shiny steel and chrome.
 *
 * Reads the act's --sc-p (published by the scroll-craft engine). Works with any multi-part
 * glTF: swap MODEL_URL for a licensed model and the explode adapts to its parts.
 */

import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type * as THREE_NS from 'three'

const MODEL_URL = '/models/2-cylinder-engine.glb'

// Act progress window over which the engine comes apart.
const EXPLODE_FROM = 0.08
const EXPLODE_TO = 0.86

type Props = { actRef: RefObject<HTMLElement | null> }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

export default function EngineExplode({ actRef }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'nogl'>('loading')

  useEffect(() => {
    const stage = stageRef.current
    const canvas = canvasRef.current
    const act = actRef.current
    if (!stage || !canvas || !act) return

    let disposed = false
    let frame = 0
    let cleanup = () => {}
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    ;(async () => {
      const THREE = await import('three')
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
      if (disposed) return

      let renderer: THREE_NS.WebGLRenderer
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' })
      } catch {
        setState('nogl')
        return
      }
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      renderer.toneMappingExposure = 1.0
      renderer.shadowMap.enabled = true
      renderer.shadowMap.type = THREE.PCFShadowMap
      renderer.setClearColor(0x000000, 0)

      // ── A photo studio for the metal to reflect: a dim room and a few bright strip lights.
      const studio = new THREE.Scene()
      const room = new THREE.Mesh(
        new THREE.BoxGeometry(30, 18, 30),
        new THREE.MeshBasicMaterial({ color: 0x9a9a9a, side: THREE.BackSide })
      )
      room.position.y = 4
      studio.add(room)
      const floorGlow = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshBasicMaterial({ color: 0x7c7c7c }))
      floorGlow.rotation.x = -Math.PI / 2
      floorGlow.position.y = -4.9
      studio.add(floorGlow)
      const panel = (w: number, h: number, power: number, pos: [number, number, number], look: [number, number, number]) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power) }))
        m.position.set(...pos)
        m.lookAt(...look)
        studio.add(m)
      }
      panel(14, 5, 5, [0, 12.5, 0], [0, 0, 0]) // overhead softbox
      panel(1.6, 12, 8, [-13, 4, 3], [0, 2, 0]) // tall strip, left
      panel(1.6, 12, 7, [13, 4, -3], [0, 2, 0]) // tall strip, right
      panel(18, 1.2, 9, [0, 6, -14.5], [0, 3, 0]) // rim strip behind
      panel(8, 3, 2.5, [6, 3, 14], [0, 2, 0]) // soft fill in front
      // Black flags: dark bands in the reflections are what make polished metal read as polished.
      panel(5, 14, 0.02, [-9, 4, -11], [0, 2, 0])
      panel(5, 14, 0.02, [10, 4, 10], [0, 2, 0])
      const pmrem = new THREE.PMREMGenerator(renderer)
      const envTex = pmrem.fromScene(studio, 0.02).texture

      const scene = new THREE.Scene()
      scene.environment = envTex
      scene.environmentIntensity = 1.0

      const key = new THREE.DirectionalLight(0xffffff, 1.4)
      key.position.set(-6, 14, 8)
      key.castShadow = true
      key.shadow.mapSize.set(2048, 2048)
      Object.assign(key.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 50 })
      key.shadow.bias = -0.0004
      key.shadow.normalBias = 0.02
      key.shadow.radius = 6
      scene.add(key)

      // ── Polished metals, all black-and-white: one per original paint colour so parts stay distinct.
      const metal = (color: number, roughness: number) =>
        new THREE.MeshPhysicalMaterial({ color, metalness: 1, roughness, clearcoat: 0.35, clearcoatRoughness: 0.08 })
      const finishes = [
        metal(0xf4f4f4, 0.04), // chrome
        metal(0xdedede, 0.1), // polished steel
        metal(0xbebebe, 0.2), // satin steel
        metal(0x8c8c8c, 0.16), // dark steel
        metal(0x575757, 0.13), // gunmetal
        metal(0x2c2c2c, 0.08) // black chrome
      ]
      // Map a part's original paint to a finish by its hue and lightness.
      const finishFor = (c: THREE_NS.Color) => {
        const hsl = { h: 0, s: 0, l: 0 }
        c.getHSL(hsl)
        if (hsl.s < 0.1) return hsl.l > 0.5 ? finishes[1] : finishes[4]
        const h = hsl.h * 360
        if (h < 20 || h > 340) return finishes[5] // red
        if (h < 60) return finishes[0] // orange
        if (h < 190) return finishes[2] // teal
        if (h < 215) return finishes[1] // light blue
        return finishes[3] // blue
      }

      // ── Load the engine and flatten it: every mesh becomes a direct child, world transform kept.
      let gltf: { scene: THREE_NS.Group }
      try {
        gltf = await new GLTFLoader().loadAsync(MODEL_URL)
      } catch {
        if (!disposed) setState('nogl')
        renderer.dispose()
        return
      }
      if (disposed) {
        renderer.dispose()
        return
      }

      const model = gltf.scene
      model.updateMatrixWorld(true)
      const meshes: THREE_NS.Mesh[] = []
      model.traverse(o => {
        if ((o as THREE_NS.Mesh).isMesh) meshes.push(o as THREE_NS.Mesh)
      })

      const root = new THREE.Group()
      const assembly = new THREE.Group() // centred and scaled; the parts live in here
      root.add(assembly)
      scene.add(root)
      meshes.forEach(m => {
        assembly.attach(m)
        const src = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE_NS.MeshStandardMaterial
        m.material = finishFor(src.color ?? new THREE.Color(0.85, 0.85, 0.85))
        m.castShadow = true
        m.receiveShadow = true
      })

      // Centre on the origin and scale so the engine's longest side is 6 units.
      const box = new THREE.Box3().setFromObject(assembly)
      const size = box.getSize(new THREE.Vector3())
      const centre = box.getCenter(new THREE.Vector3())
      const scale = 6 / Math.max(size.x, size.y, size.z)
      assembly.scale.setScalar(scale)
      assembly.position.copy(centre).multiplyScalar(-scale)
      assembly.updateMatrixWorld(true)

      // Each part flies outward from the centre of the engine, further the further out it sits,
      // so it comes apart like an exploded drawing. Outer parts leave first.
      const local = new THREE.Box3()
      // Along the engine's long axis parts already spread far; lift and drop them more instead,
      // so the open engine fans out into a full shape rather than a long thin line.
      const longX = size.x >= size.z
      const raw = meshes.map(m => {
        local.setFromObject(m)
        const c = local.getCenter(new THREE.Vector3()) // world space (assembly at the origin)
        const dir = c.clone()
        let len = dir.length()
        if (len < 0.05) {
          dir.set(0, 1, 0)
          len = 0
        }
        dir.normalize()
        // Square-root growth keeps the outermost parts from flying so far that the rest look tiny.
        const travel = 0.75 + Math.sqrt(len) * 1.05
        // A part's height on the engine decides whether it lifts or drops; parts on the centre
        // line alternate so the stack opens both ways.
        const side = Math.abs(dir.y) > 0.15 ? Math.sign(dir.y) : meshes.indexOf(m) % 2 ? 1 : -1
        const lift = (Math.abs(dir.y) * 1.6 + 0.55) * travel * side
        const offsetWorld = new THREE.Vector3(
          dir.x * travel * (longX ? 0.72 : 1.05),
          lift,
          dir.z * travel * (longX ? 1.05 : 0.72)
        )
        // Offsets are applied in assembly-local units.
        const offset = offsetWorld.divideScalar(scale)
        return { mesh: m, base: m.position.clone(), offset, dist: len }
      })
      const maxDist = Math.max(...raw.map(p => p.dist), 0.001)
      const span = EXPLODE_TO - EXPLODE_FROM
      const timed = raw.map(p => {
        const order = 1 - p.dist / maxDist // 0 for the outermost part, which leaves first
        return { ...p, start: EXPLODE_FROM + order * span * 0.45, dur: span * 0.55 }
      })

      const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.14 }))
      floor.rotation.x = -Math.PI / 2
      floor.receiveShadow = true
      scene.add(floor)

      // The camera looks from a fixed direction; these are its axes in world space.
      const camera = new THREE.PerspectiveCamera(24, 1, 0.5, 400)
      const viewDir = new THREE.Vector3(0.78, 0.5, 1.0).normalize()
      const fwd = viewDir.clone().negate()
      const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize()
      const up = new THREE.Vector3().crossVectors(right, fwd)
      const target = new THREE.Vector3()
      const tan = Math.tan(THREE.MathUtils.degToRad(24 / 2))

      // Every part's box corners, so the frame can be fitted to where the parts actually are.
      timed.forEach(p => p.mesh.geometry.computeBoundingBox())
      const corner = new THREE.Vector3()
      const CORNERS = [0, 1, 2, 3, 4, 5, 6, 7]

      let W = 1, H = 1, desktop = true
      const resize = () => {
        W = stage.clientWidth
        H = stage.clientHeight
        desktop = W >= 900
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
        renderer.setSize(W, H, false)
        camera.aspect = W / H
        dirty = true
      }

      const draw = (p: number) => {
        timed.forEach(part => {
          const t = easeInOut(clamp01((p - part.start) / part.dur))
          part.mesh.position.copy(part.base).addScaledVector(part.offset, t)
        })
        root.rotation.y = THREE.MathUtils.lerp(-0.35, 0.45, clamp01(p))
        root.updateMatrixWorld(true)

        // Measure the parts as they are now, along the camera's own axes.
        let r0 = Infinity, r1 = -Infinity, u0 = Infinity, u1 = -Infinity, f0 = Infinity, f1 = -Infinity, y0 = Infinity
        for (const part of timed) {
          const bb = part.mesh.geometry.boundingBox!
          for (const k of CORNERS) {
            corner
              .set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z)
              .applyMatrix4(part.mesh.matrixWorld)
            const r = corner.dot(right), u = corner.dot(up), f = corner.dot(fwd)
            if (r < r0) r0 = r
            if (r > r1) r1 = r
            if (u < u0) u0 = u
            if (u > u1) u1 = u
            if (f < f0) f0 = f
            if (f > f1) f1 = f
            if (corner.y < y0) y0 = corner.y
          }
        }

        // Fit that box into the middle of the stage, centred on it.
        const regionW = desktop ? W * 0.42 : W * 0.94
        const regionH = desktop ? H * 0.78 : H * 0.5
        const halfW = (r1 - r0) / 2, halfH = (u1 - u0) / 2, halfD = (f1 - f0) / 2
        const dist =
          Math.max(halfH / tan / (regionH / H), halfW / (tan * camera.aspect) / (regionW / W)) + halfD
        target
          .copy(right).multiplyScalar((r0 + r1) / 2)
          .addScaledVector(up, (u0 + u1) / 2)
          .addScaledVector(fwd, (f0 + f1) / 2)
        camera.position.copy(target).addScaledVector(viewDir, dist)
        camera.lookAt(target)
        const cx = W / 2
        const cy = desktop ? H * 0.52 : H * 0.4
        camera.setViewOffset(W, H, W / 2 - cx, H / 2 - cy, W, H)
        camera.updateProjectionMatrix()

        floor.position.y = y0 - 0.04
        renderer.render(scene, camera)
      }

      const readP = () => {
        const v = parseFloat(act.style.getPropertyValue('--sc-p'))
        return Number.isFinite(v) ? v : 0
      }

      let cur = -1
      let last = -1
      let dirty = true
      let then = performance.now()
      let visible = true

      // Ease toward the scroll; snap after a long gap (background tab, throttled pane).
      const loop = () => {
        cancelAnimationFrame(frame)
        if (disposed || !visible) return
        const now = performance.now()
        const gap = now - then
        then = now
        const goal = readP()
        if (cur < 0 || reduce || gap > 120) cur = goal
        else cur += (goal - cur) * 0.14
        if (Math.abs(goal - cur) < 0.0004) cur = goal
        if (dirty || Math.abs(cur - last) > 0.00005) {
          draw(cur)
          dirty = false
          last = cur
        }
        frame = requestAnimationFrame(loop)
      }

      const io = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting
        if (visible) {
          then = performance.now()
          loop()
        }
      }, { rootMargin: '200px 0px' })
      io.observe(act)
      const ro = new ResizeObserver(resize)
      ro.observe(stage)
      resize()
      loop()
      setState('ready')

      cleanup = () => {
        cancelAnimationFrame(frame)
        ro.disconnect()
        io.disconnect()
        renderer.dispose()
        envTex.dispose()
        pmrem.dispose()
        finishes.forEach(f => f.dispose())
        scene.traverse(o => {
          const m = o as THREE_NS.Mesh
          if (m.isMesh) m.geometry.dispose()
        })
      }
    })()

    return () => {
      disposed = true
      cleanup()
    }
  }, [actRef])

  return (
    <div ref={stageRef} className='engine' data-state={state}>
      <canvas ref={canvasRef} className='engine__canvas' role='img' aria-label='A two-cylinder engine that comes apart into its parts as you scroll' />
      {state === 'nogl' && <p className='engine__nogl'>This browser can’t draw the 3D engine.</p>}
    </div>
  )
}

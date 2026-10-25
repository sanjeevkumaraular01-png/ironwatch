'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { cn } from '@/lib/utils';

export interface SceneDevice {
  id: string;
  hostname: string | null;
  status: string;
  type: string;
  model: string;
  customer: string | null;
  powerW: number | null;
  inletC: number | null;
  bottom?: number;
  units?: number;
  conflict?: boolean;
}
export interface SceneRack {
  id: string;
  name: string;
  room: string | null;
  heightU: number;
  usedU: number;
  devices: Array<SceneDevice & { bottom: number; units: number; conflict: boolean }>;
  unplaced: SceneDevice[];
}
export interface Scene {
  id: string;
  name: string;
  racks: SceneRack[];
}

type Mode = 'status' | 'temperature' | 'power';

// Real-world proportions (metres): 1U = 44.45 mm, 600 mm wide, 1 m deep racks
const U = 0.04445;
const RACK_W = 0.6;
const RACK_D = 1.0;
const GAP = 0.08;
const AISLE = 1.4;

const STATUS_COLOR: Record<string, string> = {
  ONLINE: '#22e3a0',
  DEGRADED: '#f5a524',
  CRITICAL: '#ff3b5c',
  OFFLINE: '#5b6577',
  MAINTENANCE: '#8b5cf6',
  UNKNOWN: '#5b6577',
};

/** Blue (cool) → green → amber → red (hot) for 0..1. */
function heat(t: number) {
  const c = new THREE.Color();
  c.setHSL((1 - Math.min(1, Math.max(0, t))) * 0.62, 0.95, 0.55);
  return c;
}

function colorFor(d: SceneDevice, mode: Mode, maxW: number) {
  if (mode === 'temperature') return d.inletC == null ? new THREE.Color('#3a4352') : heat((d.inletC - 18) / 17);
  if (mode === 'power') return d.powerW == null ? new THREE.Color('#3a4352') : heat(d.powerW / Math.max(1, maxW));
  return new THREE.Color(STATUS_COLOR[d.status] ?? STATUS_COLOR.UNKNOWN);
}

/** A text label drawn on a canvas, always facing the camera. */
function label(text: string, color = '#7dd3fc') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.font = '600 30px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(0.8, 0.2, 1);
  return sprite;
}

/**
 * The location as a 3D room: racks in rows by hall, every server a lit block at its U position, coloured by
 * status, intake temperature or power. Drag to turn, scroll to zoom, click a server to open it.
 */
export function Datacenter3D({ scene, className }: { scene: Scene; className?: string }) {
  const router = useRouter();
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>('status');
  const modeRef = useRef<Mode>('status');
  const recolor = useRef<() => void>(() => undefined);
  const [hover, setHover] = useState<{ d: SceneDevice; rack: string; x: number; y: number } | null>(null);

  useEffect(() => {
    modeRef.current = mode;
    recolor.current();
  }, [mode]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const lite = document.documentElement.hasAttribute('data-lite');
    const width = el.clientWidth;
    const height = el.clientHeight;

    const renderer = new THREE.WebGLRenderer({ antialias: !lite, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(lite ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const world = new THREE.Scene();
    world.fog = new THREE.FogExp2(0x050a18, 0.06);
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 200);

    world.add(new THREE.HemisphereLight(0x8fd8ff, 0x0b1020, 0.9));
    const cyan = new THREE.PointLight(0x22d3ee, 18, 30);
    cyan.position.set(-4, 5, 4);
    const violet = new THREE.PointLight(0xa78bfa, 14, 30);
    violet.position.set(5, 4, -4);
    world.add(cyan, violet);

    // Layout: one row per hall, racks side by side, cold aisle between rows
    const rows = new Map<string, SceneRack[]>();
    for (const r of scene.racks) rows.set(r.room ?? '', [...(rows.get(r.room ?? '') ?? []), r]);
    const rowList = [...rows.values()];
    const longest = Math.max(1, ...rowList.map((r) => r.length));
    const totalW = longest * (RACK_W + GAP);
    const totalD = rowList.length * (RACK_D + AISLE);
    const maxW = Math.max(1, ...scene.racks.flatMap((r) => r.devices.map((d) => d.powerW ?? 0)));

    // Floor: glowing grid and a soft pool of light
    const span = Math.max(totalW, totalD) + 6;
    const grid = new THREE.GridHelper(span, Math.round(span / 0.6), 0x22d3ee, 0x0e3a52);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.35;
    world.add(grid);
    const pool = new THREE.Mesh(
      new THREE.CircleGeometry(span / 2, 64),
      new THREE.MeshBasicMaterial({ color: 0x0891b2, transparent: true, opacity: 0.08, depthWrite: false }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.002;
    world.add(pool);

    const pickables: THREE.Mesh[] = [];
    const leds: Array<{ mesh: THREE.Mesh; device: SceneDevice }> = [];
    const disposables: Array<{ dispose: () => void }> = [];
    const track = <T extends { dispose: () => void }>(x: T) => (disposables.push(x), x);

    const frameMat = track(new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.85 }));
    const shellMat = track(new THREE.MeshPhysicalMaterial({ color: 0x0b1424, transparent: true, opacity: 0.35, roughness: 0.4, metalness: 0.6, transmission: 0.2 }));
    const bodyMat = track(new THREE.MeshStandardMaterial({ color: 0x111a2b, roughness: 0.45, metalness: 0.8 }));

    rowList.forEach((row, ri) => {
      const z = ri * (RACK_D + AISLE) - totalD / 2 + RACK_D / 2;
      row.forEach((rack, ci) => {
        const x = ci * (RACK_W + GAP) - totalW / 2 + RACK_W / 2;
        const h = rack.heightU * U + 0.12;
        const group = new THREE.Group();
        group.position.set(x, 0, z);

        const shellGeo = track(new THREE.BoxGeometry(RACK_W, h, RACK_D));
        const shell = new THREE.Mesh(shellGeo, shellMat);
        shell.position.y = h / 2;
        group.add(shell);
        const edges = new THREE.LineSegments(track(new THREE.EdgesGeometry(shellGeo)), frameMat);
        edges.position.y = h / 2;
        group.add(edges);

        const tag = label(rack.name);
        tag.position.set(0, h + 0.18, 0);
        disposables.push(tag.material, (tag.material as THREE.SpriteMaterial).map!);
        group.add(tag);

        for (const d of rack.devices) {
          const units = Math.max(1, Math.min(d.units, rack.heightU - d.bottom + 1));
          const bh = units * U - 0.004;
          const y = 0.06 + (d.bottom - 1) * U + bh / 2;
          const body = new THREE.Mesh(track(new THREE.BoxGeometry(RACK_W - 0.06, bh, RACK_D - 0.08)), bodyMat);
          body.position.set(0, y, 0);
          body.userData = { device: d, rack: rack.name };
          pickables.push(body);
          group.add(body);
          // Front LED strip: the coloured face
          const ledMat = track(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: colorFor(d, 'status', maxW), emissiveIntensity: 1.6 }));
          const led = new THREE.Mesh(track(new THREE.BoxGeometry(RACK_W - 0.1, Math.max(0.008, bh * 0.55), 0.01)), ledMat);
          led.position.set(0, y, (RACK_D - 0.08) / 2 + 0.006);
          led.userData = body.userData;
          pickables.push(led);
          leds.push({ mesh: led, device: d });
          group.add(led);
          if (d.conflict) {
            const warn = new THREE.LineSegments(track(new THREE.EdgesGeometry(body.geometry)), track(new THREE.LineBasicMaterial({ color: 0xff3b5c })));
            warn.position.copy(body.position);
            group.add(warn);
          }
        }
        world.add(group);
      });
    });

    recolor.current = () => {
      for (const { mesh, device } of leds) (mesh.material as THREE.MeshStandardMaterial).emissive = colorFor(device, modeRef.current, maxW);
    };
    recolor.current();

    // Camera: a three-quarter view from the front that just fits the room
    const sphere = 0.5 * Math.hypot(totalW, totalD, 2.2);
    const radius = Math.max(2.6, (sphere / Math.sin((camera.fov * Math.PI) / 360)) * 0.8);
    camera.position.set(radius * 0.55, radius * 0.45, radius * 0.75);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.9, 0);
    controls.enableDamping = true;
    // The page scrolls normally; Ctrl / ⌘ + scroll zooms the room
    controls.enableZoom = false;
    const zoomKey = (e: KeyboardEvent) => (controls.enableZoom = e.ctrlKey || e.metaKey);
    window.addEventListener('keydown', zoomKey);
    window.addEventListener('keyup', zoomKey);
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 1.2;
    controls.maxDistance = radius * 3;
    controls.autoRotate = !lite;
    controls.autoRotateSpeed = 0.6;
    controls.addEventListener('start', () => (controls.autoRotate = false));

    let composer: EffectComposer | null = null;
    if (!lite) {
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(world, camera));
      composer.addPass(new UnrealBloomPass(new THREE.Vector2(width, height), 0.9, 0.55, 0.25));
    }

    // Hover and click
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let hovered: THREE.Mesh | null = null;
    const pick = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(pointer, camera);
      return { hit: ray.intersectObjects(pickables, false)[0]?.object as THREE.Mesh | undefined, rect };
    };
    const onMove = (e: PointerEvent) => {
      const { hit, rect } = pick(e);
      if (hovered && hovered !== hit) hovered.scale.set(1, 1, 1);
      hovered = hit ?? null;
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      if (hit) {
        hit.scale.set(1.02, 1.15, 1.02);
        setHover({ d: hit.userData.device, rack: hit.userData.rack, x: e.clientX - rect.left, y: e.clientY - rect.top });
      } else setHover(null);
    };
    let downAt = { x: 0, y: 0 };
    const onDown = (e: PointerEvent) => (downAt = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) return; // a drag, not a click
      const { hit } = pick(e);
      if (hit) router.push(`/assets/${(hit.userData.device as SceneDevice).id}`);
    };
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('pointerleave', () => setHover(null));

    const resize = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer?.setSize(w, h);
    });
    resize.observe(el);

    // Critical servers pulse
    let raf = 0;
    const clock = new THREE.Clock();
    const loop = () => {
      const t = clock.getElapsedTime();
      for (const { mesh, device } of leds) {
        const m = mesh.material as THREE.MeshStandardMaterial;
        m.emissiveIntensity = modeRef.current === 'status' && device.status === 'CRITICAL' ? 1.2 + Math.sin(t * 5) * 0.9 : 1.6;
      }
      controls.update();
      if (composer) composer.render();
      else renderer.render(world, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
      controls.dispose();
      window.removeEventListener('keydown', zoomKey);
      window.removeEventListener('keyup', zoomKey);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      for (const d of disposables) d.dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      pool.geometry.dispose();
      (pool.material as THREE.Material).dispose();
      composer?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [scene, router]);

  const unplaced = scene.racks.reduce((s, r) => s + r.unplaced.length, 0);

  return (
    <div className={cn('holo-panel hud-corners relative overflow-hidden', className)}>
      <div ref={host} className="absolute inset-0" />
      {/* Controls and legend */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="pointer-events-auto flex gap-1 rounded-lg border border-cyan-400/20 bg-slate-950/60 p-1 backdrop-blur" role="tablist" aria-label="Colour servers by">
          {(
            [
              ['status', 'Status'],
              ['temperature', 'Intake temperature'],
              ['power', 'Power'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={cn('rounded-md px-3 py-1.5 text-xs', mode === k ? 'bg-cyan-400/20 text-cyan-100' : 'text-cyan-100/60 hover:text-cyan-50')}>
              {l}
            </button>
          ))}
        </div>
        <div className="rounded-lg border border-cyan-400/20 bg-slate-950/60 px-3 py-2 text-[11px] text-cyan-100/80 backdrop-blur">
          {mode === 'status' ? (
            <span className="flex flex-wrap gap-3">
              {Object.entries({ Online: STATUS_COLOR.ONLINE, Degraded: STATUS_COLOR.DEGRADED, Critical: STATUS_COLOR.CRITICAL, Offline: STATUS_COLOR.OFFLINE, Maintenance: STATUS_COLOR.MAINTENANCE }).map(([n, c]) => (
                <span key={n} className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: c, boxShadow: `0 0 6px ${c}` }} /> {n}
                </span>
              ))}
            </span>
          ) : (
            <span className="flex items-center gap-2">
              {mode === 'temperature' ? '18 °C' : 'low'}
              <span className="h-2 w-28 rounded-full" style={{ background: 'linear-gradient(90deg, hsl(223 95% 55%), hsl(120 95% 50%), hsl(45 95% 55%), hsl(0 95% 55%))' }} />
              {mode === 'temperature' ? '35 °C' : 'high'} · grey = no reading
            </span>
          )}
        </div>
      </div>
      <p className="pointer-events-none absolute bottom-3 left-4 text-[11px] text-cyan-100/50">
        Drag to turn · Ctrl + scroll to zoom · click a server to open it{unplaced ? ` · ${unplaced} server${unplaced === 1 ? '' : 's'} without a U position not shown` : ''}
      </p>
      {hover && (
        <div className="pointer-events-none absolute z-10 min-w-[200px] rounded-lg border border-cyan-400/30 bg-slate-950/90 px-3 py-2 text-xs shadow-[0_0_20px_-4px_hsl(var(--neon-cyan)/0.6)] backdrop-blur" style={{ left: Math.min(hover.x + 14, (host.current?.clientWidth ?? 600) - 220), top: hover.y + 14 }}>
          <p className="font-semibold text-cyan-50">{hover.d.hostname}</p>
          <p className="text-cyan-100/60">
            Rack {hover.rack}
            {hover.d.bottom ? ` · U${hover.d.bottom}${(hover.d.units ?? 1) > 1 ? `–${hover.d.bottom + (hover.d.units ?? 1) - 1}` : ''}` : ''}
          </p>
          {hover.d.model && <p className="text-cyan-100/60">{hover.d.model}</p>}
          <p className="mt-1 flex gap-3">
            <span style={{ color: STATUS_COLOR[hover.d.status] ?? STATUS_COLOR.UNKNOWN }}>{hover.d.status.toLowerCase()}</span>
            {hover.d.powerW != null && <span className="text-amber-300">{Math.round(hover.d.powerW)} W</span>}
            {hover.d.inletC != null && <span className="text-sky-300">{hover.d.inletC} °C in</span>}
          </p>
          {hover.d.customer && <p className="text-cyan-100/60">Customer: {hover.d.customer}</p>}
        </div>
      )}
    </div>
  );
}

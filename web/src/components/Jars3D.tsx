// Landing hero scene: the family's jars as real 3D glass jars on a shelf.
// Amber coins drop in, each lid tips open to take its coin, and the emerald
// liquid rises to the level the rate planner computes. The shelf follows
// the pointer a little.
//
// Cost control: three.js loads only with the landing page (this file is a
// lazy chunk), the loop stops when the scene is off screen or the tab is
// hidden, and the pixel ratio is capped at 2. Reduced motion: no coins, no
// sway; levels jump straight to their value. No WebGL: the caller's 2D
// fallback is shown instead.

import { useEffect, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { useTheme } from "../lib/theme";

export type Jar3DTier = "Locked" | "Everyday" | "Emergency";

export interface Jar3DSpec {
  label: string;
  tier: Jar3DTier;
  /** 0..1 */
  fill: number;
}

interface SceneApi {
  setFills: (fills: number[]) => void;
  setPouring: (pouring: boolean) => void;
  setColors: () => void;
  dispose: () => void;
}

const SPACING = 1.38;
export const LIQUID_BASE = 0.04;
export const LIQUID_MAX = 0.8; // the straight wall of the jar
export const NECK_Y = 1.16;
const CAMERA_Z = 7.4;
const COIN_START_Y = 2.35;
const LOOK_Y = 1.72; // aim above the jars so they sit low, under the rate overlay

// Half-profile of the jar (radius, height), turned into a solid by LatheGeometry.
export const PROFILE: [number, number][] = [
  [0, 0],
  [0.4, 0],
  [0.47, 0.035],
  [0.5, 0.12],
  [0.5, 0.86],
  [0.46, 0.97],
  [0.34, 1.05],
  [0.3, 1.08],
  [0.3, NECK_Y],
];

export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888888";
}

function createScene(host: HTMLElement, canvas: HTMLCanvasElement, count: number, tiers: Jar3DTier[]): SceneApi {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(pointer: fine)").matches;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(27, 2, 0.1, 50);
  camera.position.set(0, 2.6, CAMERA_Z);
  camera.lookAt(0, LOOK_Y, 0);

  // Lights: a soft sky/ground fill, a key light and a rim light for the glass edges.
  const hemi = new THREE.HemisphereLight(0xffffff, 0x445a52, 1.25);
  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.position.set(3, 5, 4);
  const rim = new THREE.DirectionalLight(0xffffff, 0.9);
  rim.position.set(-4, 2.5, -4);
  scene.add(hemi, key, rim);

  // ----- Materials (colours come from the theme tokens) -----
  const glass = new THREE.MeshPhysicalMaterial({
    roughness: 0.06,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    transparent: true,
    opacity: 0.2,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const outline = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.45, side: THREE.BackSide, depthWrite: false });
  const rimMat = new THREE.MeshStandardMaterial({ roughness: 0.3 });
  const liquid = new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0.05, transparent: true, opacity: 0.94 });
  const surface = new THREE.MeshStandardMaterial({ roughness: 0.2 });
  const lidMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.05 });
  const sealMat = new THREE.MeshStandardMaterial({ roughness: 0.5 });
  const shelfMat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.14, depthWrite: false });
  const coinMat = new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0.65 });

  const setColors = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    glass.color.set(dark ? "#cfe3da" : "#9fb5ab");
    outline.color.set(token("--rj-glass-line"));
    outline.opacity = dark ? 0.55 : 0.5;
    rimMat.color.set(token("--rj-glass-line"));
    liquid.color.set(token("--rj-liquid"));
    surface.color.set(token("--rj-liquid-top"));
    lidMat.color.set(token("--rj-lid"));
    coinMat.color.set(token("--rj-lid"));
    sealMat.color.set(token("--rj-seal"));
    shelfMat.color.set(token("--rj-line"));
    shadowMat.opacity = dark ? 0.35 : 0.12;
    hemi.groundColor.set(dark ? "#0d1714" : "#8aa39a");
  };
  setColors();

  // ----- Geometry (shared by all jars) -----
  const jarGeo = new THREE.LatheGeometry(
    PROFILE.map(([x, y]) => new THREE.Vector2(x, y)),
    56,
  );
  const rimGeo = new THREE.TorusGeometry(0.3, 0.022, 12, 48);
  const liquidGeo = new THREE.CylinderGeometry(0.47, 0.44, 1, 48);
  liquidGeo.translate(0, 0.5, 0);
  const surfaceGeo = new THREE.CircleGeometry(0.468, 48);
  const lidGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.13, 48);
  const strapGeo = new THREE.BoxGeometry(0.1, 0.035, 0.78);
  const shadowGeo = new THREE.CircleGeometry(0.55, 32);
  const coinGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.04, 32);

  const shelf = new THREE.Group();
  scene.add(shelf);

  const shelfBoard = new THREE.Mesh(new THREE.BoxGeometry(SPACING * count + 0.7, 0.09, 1.5), shelfMat);
  shelfBoard.position.y = -0.05;
  shelf.add(shelfBoard);

  interface JarParts {
    x: number;
    liquid: THREE.Mesh;
    surface: THREE.Mesh;
    lid: THREE.Group;
    level: number;
    target: number;
    open: number;
    openTarget: number;
    wobble: number;
  }

  const jars: JarParts[] = [];
  for (let i = 0; i < count; i++) {
    const x = (i - (count - 1) / 2) * SPACING;
    const group = new THREE.Group();
    group.position.x = x;

    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.002;
    group.add(shadow);

    const liquidMesh = new THREE.Mesh(liquidGeo, liquid);
    liquidMesh.position.y = LIQUID_BASE;
    liquidMesh.renderOrder = 1;
    const surfaceMesh = new THREE.Mesh(surfaceGeo, surface);
    surfaceMesh.rotation.x = -Math.PI / 2;
    surfaceMesh.renderOrder = 1;
    group.add(liquidMesh, surfaceMesh);

    const outlineMesh = new THREE.Mesh(jarGeo, outline);
    outlineMesh.scale.setScalar(1.012);
    const glassMesh = new THREE.Mesh(jarGeo, glass);
    glassMesh.renderOrder = 2;
    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    rimMesh.rotation.x = Math.PI / 2;
    rimMesh.position.y = NECK_Y;
    group.add(outlineMesh, glassMesh, rimMesh);

    // The lid hinges on its left edge so it can tip open for a coin.
    const hinge = new THREE.Group();
    hinge.position.set(-0.37, NECK_Y + 0.04, 0);
    const lid = new THREE.Mesh(lidGeo, lidMat);
    lid.position.set(0.37, 0.065, 0);
    hinge.add(lid);
    if (tiers[i] === "Locked") {
      const strap = new THREE.Mesh(strapGeo, sealMat);
      strap.position.set(0.37, 0.15, 0);
      hinge.add(strap);
    }
    group.add(hinge);

    shelf.add(group);
    jars.push({ x, liquid: liquidMesh, surface: surfaceMesh, lid: hinge, level: 0, target: 0, open: 0, openTarget: 0, wobble: 0 });
  }

  // ----- Coins -----
  interface Coin {
    mesh: THREE.Mesh;
    jar: number;
    vy: number;
    wait: number;
    active: boolean;
  }
  const coins: Coin[] = Array.from({ length: 3 }, (_, i) => {
    const mesh = new THREE.Mesh(coinGeo, coinMat);
    mesh.visible = false;
    shelf.add(mesh);
    return { mesh, jar: 0, vy: 0, wait: 0.35 + i * 0.55, active: false };
  });

  let pouring = false;

  const pickJar = () => {
    const weights = jars.map((j) => Math.max(0.02, j.target));
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i]!;
      if (r <= 0) return i;
    }
    return weights.length - 1;
  };

  const surfaceY = (j: JarParts) => LIQUID_BASE + Math.max(0.001, j.level) * LIQUID_MAX;

  // ----- Pointer parallax -----
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const onMove = (e: PointerEvent) => {
    const r = host.getBoundingClientRect();
    pointer.tx = ((e.clientX - r.left) / r.width) * 2 - 1;
    pointer.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
  };
  const onLeave = () => {
    pointer.tx = 0;
    pointer.ty = 0;
  };
  if (finePointer && !reduced) {
    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerleave", onLeave);
  }

  // ----- Size -----
  const resize = () => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Keep all jars in frame on narrow screens by stepping the camera back.
    camera.position.z = camera.aspect < 1.9 ? CAMERA_Z * (1.9 / camera.aspect) ** 0.85 : CAMERA_Z;
    camera.lookAt(0, LOOK_Y, 0);
    camera.updateProjectionMatrix();
    dirty = true;
  };
  const sizeObserver = new ResizeObserver(resize);
  sizeObserver.observe(host);

  // ----- Loop: runs only while visible -----
  let visible = true;
  let dirty = true;
  const viewObserver = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
  });
  viewObserver.observe(host);

  const clock = new THREE.Clock();
  let frame = 0;
  let elapsed = 0;

  const tick = () => {
    frame = requestAnimationFrame(tick);
    const dt = Math.min(clock.getDelta(), 0.05);
    if (!visible || document.hidden) return;
    elapsed += dt;

    let moving = false;

    // Liquid levels ease toward their targets; a landed coin makes them ripple.
    for (const j of jars) {
      const diff = j.target - j.level;
      if (reduced) j.level = j.target;
      else if (Math.abs(diff) > 0.0005) {
        j.level += diff * Math.min(1, dt * 3.2);
        moving = true;
      }
      const show = j.level > 0.004;
      j.liquid.visible = show;
      j.surface.visible = show;
      j.liquid.scale.y = Math.max(0.001, j.level) * LIQUID_MAX;
      j.surface.position.y = surfaceY(j) + 0.002;

      if (j.wobble > 0.001) {
        j.wobble *= Math.exp(-dt * 4);
        const s = 1 + Math.sin(elapsed * 22) * 0.018 * j.wobble;
        j.surface.scale.set(s, s, 1);
        j.surface.position.y += Math.sin(elapsed * 18) * 0.012 * j.wobble;
        moving = true;
      }

      j.open += (j.openTarget - j.open) * Math.min(1, dt * 9);
      j.lid.rotation.z = j.open * 0.72;
      if (Math.abs(j.openTarget - j.open) > 0.002) moving = true;
    }

    // Coins: fall from above, open the lid as they arrive, splash into the liquid.
    if (!reduced) {
      for (const c of coins) {
        if (!c.active) {
          if (!pouring) continue;
          c.wait -= dt;
          if (c.wait > 0) continue;
          c.jar = pickJar();
          const j = jars[c.jar]!;
          // Appear just above the lid (below the rate overlay) and grow in.
          c.mesh.position.set(j.x + (Math.random() - 0.5) * 0.08, COIN_START_Y, (Math.random() - 0.5) * 0.06);
          c.mesh.rotation.set(Math.random() * Math.PI, 0, 0.3);
          c.mesh.scale.setScalar(0.01);
          c.vy = -0.2;
          c.active = true;
          c.mesh.visible = true;
        }
        const j = jars[c.jar]!;
        c.vy -= 5.2 * dt;
        c.mesh.position.y += c.vy * dt;
        c.mesh.rotation.x += dt * 7;
        c.mesh.scale.setScalar(Math.min(1, c.mesh.scale.x + dt * 6));
        const above = c.mesh.position.y - NECK_Y;
        j.openTarget = above < 1.1 && above > -0.25 ? 1 : 0;
        if (c.mesh.position.y <= surfaceY(j)) {
          c.active = false;
          c.mesh.visible = false;
          c.wait = 0.25 + Math.random() * 0.7;
          j.wobble = 1;
          j.openTarget = 0;
        }
        moving = true;
      }

      // Gentle sway plus pointer parallax.
      pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 4);
      pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 4);
      shelf.rotation.y = Math.sin(elapsed * 0.35) * 0.1 + pointer.x * 0.28;
      shelf.rotation.x = pointer.y * 0.07;
      moving = true;
    }

    if (moving || dirty) {
      renderer.render(scene, camera);
      dirty = false;
    }
  };
  resize();
  frame = requestAnimationFrame(tick);

  return {
    setFills(fills) {
      fills.forEach((f, i) => {
        const j = jars[i];
        if (j) j.target = Math.max(0, Math.min(1, f));
      });
      dirty = true;
    },
    setPouring(next) {
      pouring = next;
    },
    setColors() {
      setColors();
      dirty = true;
    },
    dispose() {
      cancelAnimationFrame(frame);
      sizeObserver.disconnect();
      viewObserver.disconnect();
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
      [glass, outline, rimMat, liquid, surface, lidMat, sealMat, shelfMat, shadowMat, coinMat].forEach((m) => m.dispose());
      renderer.dispose();
    },
  };
}

export default function Jars3D({
  jars,
  pouring,
  fallback,
  className = "",
}: {
  jars: Jar3DSpec[];
  pouring: boolean;
  /** Shown when WebGL isn't available. */
  fallback: ReactNode;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const apiRef = useRef<SceneApi | null>(null);
  const [failed, setFailed] = useState(false);
  const theme = useTheme();
  const tierKey = jars.map((j) => j.tier).join(",");

  useEffect(() => {
    if (!hostRef.current || !canvasRef.current) return;
    try {
      apiRef.current = createScene(hostRef.current, canvasRef.current, jars.length, tierKey.split(",") as Jar3DTier[]);
    } catch {
      setFailed(true);
      return;
    }
    return () => {
      apiRef.current?.dispose();
      apiRef.current = null;
    };
    // The scene is rebuilt only if the jar set itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jars.length, tierKey]);

  useEffect(() => {
    apiRef.current?.setFills(jars.map((j) => j.fill));
  }, [jars]);

  useEffect(() => {
    apiRef.current?.setPouring(pouring);
  }, [pouring]);

  useEffect(() => {
    apiRef.current?.setColors();
  }, [theme]);

  if (failed) return <>{fallback}</>;
  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={`Family jars: ${jars.map((j) => `${j.label} ${Math.round(j.fill * 100)}% full`).join(", ")}`}
      className={`relative ${className}`}
    >
      <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full" />
    </div>
  );
}

// The moment money leaves a jar: one 3D glass jar turns toward you, its lid
// flips open and amber coins burst out in arcs while the liquid drops a
// little. Plays once (about 2.5 s) and then rests on the open jar.
//
// Lazy chunk (three.js is shared with the landing scene). The loop stops as
// soon as the burst settles. Reduced motion: a single still frame with the
// lid open. No WebGL: the caller's 2D fallback is shown instead.

import { useEffect, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { LIQUID_BASE, LIQUID_MAX, NECK_Y, PROFILE, token } from "./Jars3D";

const COINS = 16;
const DURATION = 2.6;

interface Coin {
  mesh: THREE.Mesh;
  delay: number;
  vx: number;
  vy: number;
  vz: number;
  spin: number;
}

function createBurst(host: HTMLElement, canvas: HTMLCanvasElement, fill: number, locked: boolean) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);

  const dark = document.documentElement.dataset.theme === "dark";
  scene.add(new THREE.HemisphereLight(0xffffff, dark ? 0x0d1714 : 0x8aa39a, 1.3));
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(3, 5, 4);
  const rim = new THREE.DirectionalLight(0xffffff, 0.8);
  rim.position.set(-4, 2, -3);
  scene.add(key, rim);

  const glass = new THREE.MeshPhysicalMaterial({
    color: dark ? "#cfe3da" : "#9fb5ab",
    roughness: 0.06,
    clearcoat: 1,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const outline = new THREE.MeshBasicMaterial({ color: token("--rj-glass-line"), transparent: true, opacity: 0.5, side: THREE.BackSide, depthWrite: false });
  const liquidMat = new THREE.MeshStandardMaterial({ color: token("--rj-liquid"), roughness: 0.28, transparent: true, opacity: 0.94 });
  const surfaceMat = new THREE.MeshStandardMaterial({ color: token("--rj-liquid-top"), roughness: 0.2 });
  const lidMat = new THREE.MeshStandardMaterial({ color: token("--rj-lid"), roughness: 0.42 });
  const sealMat = new THREE.MeshStandardMaterial({ color: token("--rj-seal"), roughness: 0.5 });
  const coinMat = new THREE.MeshStandardMaterial({ color: token("--rj-lid"), roughness: 0.25, metalness: 0.7 });
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: dark ? 0.35 : 0.12, depthWrite: false });

  const jar = new THREE.Group();
  scene.add(jar);

  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.6, 32), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;
  jar.add(shadow);

  const liquidGeo = new THREE.CylinderGeometry(0.47, 0.44, 1, 48);
  liquidGeo.translate(0, 0.5, 0);
  const liquid = new THREE.Mesh(liquidGeo, liquidMat);
  liquid.position.y = LIQUID_BASE;
  liquid.renderOrder = 1;
  const surface = new THREE.Mesh(new THREE.CircleGeometry(0.468, 48), surfaceMat);
  surface.rotation.x = -Math.PI / 2;
  surface.renderOrder = 1;
  jar.add(liquid, surface);

  const jarGeo = new THREE.LatheGeometry(PROFILE.map(([x, y]) => new THREE.Vector2(x, y)), 56);
  const outlineMesh = new THREE.Mesh(jarGeo, outline);
  outlineMesh.scale.setScalar(1.012);
  const glassMesh = new THREE.Mesh(jarGeo, glass);
  glassMesh.renderOrder = 2;
  jar.add(outlineMesh, glassMesh);

  const hinge = new THREE.Group();
  hinge.position.set(-0.37, NECK_Y + 0.04, 0);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.13, 48), lidMat);
  lid.position.set(0.37, 0.065, 0);
  hinge.add(lid);
  if (locked) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.035, 0.78), sealMat);
    strap.position.set(0.37, 0.15, 0);
    hinge.add(strap);
  }
  jar.add(hinge);

  const coinGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.035, 28);
  const coins: Coin[] = Array.from({ length: COINS }, (_, i) => {
    const mesh = new THREE.Mesh(coinGeo, coinMat);
    mesh.visible = false;
    jar.add(mesh);
    const angle = (i / COINS) * Math.PI * 2 + Math.random() * 0.4;
    const spread = 0.55 + Math.random() * 0.7;
    return {
      mesh,
      delay: 0.42 + (i / COINS) * 0.75,
      vx: Math.cos(angle) * spread,
      vz: Math.sin(angle) * spread * 0.6 + 0.35, // lean toward the camera
      vy: 3.1 + Math.random() * 1.1,
      spin: 6 + Math.random() * 8,
    };
  });

  const start = Math.max(0.12, Math.min(1, fill));
  const end = Math.max(0.06, start * 0.72);
  const setLevel = (level: number) => {
    liquid.scale.y = level * LIQUID_MAX;
    surface.position.y = LIQUID_BASE + level * LIQUID_MAX + 0.002;
  };
  setLevel(start);

  const resize = () => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.position.set(0, 2.5, 6.6);
    camera.lookAt(0, 1.35, 0);
    camera.updateProjectionMatrix();
  };
  resize();

  const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

  const draw = (t: number) => {
    // Turn toward the camera, then a slow settle.
    jar.rotation.y = -0.9 + ease(t / 0.9) * 0.9 + Math.sin(t * 1.6) * 0.06;
    // Lid flips open with a small overshoot, a beat before the coins.
    const open = ease((t - 0.25) / 0.35);
    hinge.rotation.z = open * 1.35 + Math.sin(Math.min(1, open) * Math.PI) * 0.15;
    setLevel(start + (end - start) * ease((t - 0.45) / 1.2));
    for (const c of coins) {
      const ct = t - c.delay;
      if (ct <= 0) {
        c.mesh.visible = false;
        continue;
      }
      c.mesh.visible = ct < 2;
      c.mesh.position.set(c.vx * ct, NECK_Y + 0.1 + c.vy * ct - 4.6 * ct * ct, c.vz * ct);
      c.mesh.rotation.set(ct * c.spin, ct * c.spin * 0.4, 0.4);
      c.mesh.scale.setScalar(Math.min(1, ct * 6) * Math.max(0, 1 - Math.max(0, ct - 1.2) / 0.6));
    }
    renderer.render(scene, camera);
  };

  let frame = 0;
  if (reduced) {
    hinge.rotation.z = 1.35;
    setLevel(end);
    renderer.render(scene, camera);
  } else {
    const t0 = performance.now();
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      draw(t);
      if (t < DURATION + 1.2) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }

  return () => {
    cancelAnimationFrame(frame);
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    [glass, outline, liquidMat, surfaceMat, lidMat, sealMat, coinMat, shadowMat].forEach((m) => m.dispose());
    renderer.dispose();
  };
}

export default function ClaimBurst3D({
  fill,
  locked = false,
  fallback,
  className = "",
}: {
  /** How full the jar was before the claim, 0..1. */
  fill: number;
  locked?: boolean;
  fallback: ReactNode;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!hostRef.current || !canvasRef.current) return;
    try {
      return createBurst(hostRef.current, canvasRef.current, fill, locked);
    } catch {
      setFailed(true);
    }
    // Plays once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (failed) return <>{fallback}</>;
  return (
    <div ref={hostRef} aria-hidden className={`relative ${className}`}>
      <canvas ref={canvasRef} className="absolute inset-0 size-full" />
    </div>
  );
}

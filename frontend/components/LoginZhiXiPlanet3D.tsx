"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { PlanetThemePreset } from "@/lib/features";
import { createSparkleParticleCanvas } from "@/lib/planetTextures";

export interface LoginZhiXiPlanet3DProps {
  mood: PlanetThemePreset;
  breezeSeq: number;
}

const MOOD_HALO: Record<PlanetThemePreset, { primary: THREE.Color; secondary: THREE.Color }> = {
  aurora: {
    primary: new THREE.Color("#10b981"),
    secondary: new THREE.Color("#38bdf8"),
  },
  terra: {
    primary: new THREE.Color("#38bdf8"),
    secondary: new THREE.Color("#fbbf24"),
  },
  solar: {
    primary: new THREE.Color("#f59e0b"),
    secondary: new THREE.Color("#fb7185"),
  },
  nebula: {
    primary: new THREE.Color("#a78bfa"),
    secondary: new THREE.Color("#f472b6"),
  },
};

function seededRand(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export default function LoginZhiXiPlanet3D({
  mood,
  breezeSeq,
}: LoginZhiXiPlanet3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const moodRef = useRef<PlanetThemePreset>(mood);
  const breezeBoostRef = useRef<number>(0);
  const prevBreezeRef = useRef<number>(breezeSeq);
  const [dragging, setDragging] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    moodRef.current = mood;
  }, [mood]);

  useEffect(() => {
    if (breezeSeq > prevBreezeRef.current) {
      prevBreezeRef.current = breezeSeq;
      breezeBoostRef.current = 1.0;
    }
  }, [breezeSeq]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      queueMicrotask(() => setWebglFailed(true));
      return;
    }

    const width = Math.max(320, host.clientWidth || 509);
    const height = Math.max(220, host.clientHeight || 292);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    host.innerHTML = "";
    host.appendChild(renderer.domElement);

    const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy() || 1);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 80);
    camera.position.set(0, 0, 7.25);
    camera.lookAt(0, 0, 0);

    const disposables: Array<{ dispose: () => void }> = [];
    const track = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    // Studio IBL environment for crisp live clearcoat glass reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = track(pmrem.fromScene(roomEnv, 0.04));
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.52;
    roomEnv.dispose();
    pmrem.dispose();

    const sparkleTex = track(new THREE.CanvasTexture(createSparkleParticleCanvas(64)));
    sparkleTex.colorSpace = THREE.SRGBColorSpace;
    sparkleTex.anisotropy = maxAniso;
    sparkleTex.needsUpdate = true;

    const initHalo = MOOD_HALO[moodRef.current];

    // 1. Deep 3D Parallax Starfield (500 twinkling stars)
    const starCount = 500;
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    const starPalette = [
      new THREE.Color("#ffffff"),
      new THREE.Color("#dbeafe"),
      new THREE.Color("#fde68a"),
      new THREE.Color("#a7f3d0"),
      new THREE.Color("#e9d5ff"),
    ];
    for (let i = 0; i < starCount; i += 1) {
      const r1 = seededRand(i * 1.13 + 1.3);
      const r2 = seededRand(i * 2.71 + 4.7);
      const r3 = seededRand(i * 3.97 + 2.1);

      starPos[i * 3] = (r1 - 0.5) * 18;
      starPos[i * 3 + 1] = (r2 - 0.5) * 11;
      starPos[i * 3 + 2] = -12 + r3 * 13.4;

      const c = starPalette[i % starPalette.length];
      starCol[i * 3] = c.r;
      starCol[i * 3 + 1] = c.g;
      starCol[i * 3 + 2] = c.b;
    }
    const starGeo = track(new THREE.BufferGeometry());
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(starCol, 3));
    const starMat = track(
      new THREE.PointsMaterial({
        size: 0.14,
        map: sparkleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const starField = new THREE.Points(starGeo, starMat);
    scene.add(starField);

    // 2. Oversized Zero-Edge Nebula Halo Behind Crystal Sphere
    const haloGeo = track(new THREE.PlaneGeometry(14.0, 9.0));
    const haloMat = track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uPrimary: { value: initHalo.primary.clone() },
          uSecondary: { value: initHalo.secondary.clone() },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uPrimary;
          uniform vec3 uSecondary;
          varying vec2 vUv;
          void main() {
            vec2 p = vUv - vec2(0.5);
            float d = length(p * vec2(1.1, 1.0));
            float edgeFade = smoothstep(0.48, 0.12, d);
            float glow = exp(-d * d * 18.0) * 0.34 * edgeFade;
            vec3 col = mix(uPrimary, uSecondary, clamp(vUv.x * 1.2 - 0.1, 0.0, 1.0));
            gl_FragColor = vec4(col, glow);
          }
        `,
      })
    );
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.position.set(0, 0, -1.5);
    scene.add(haloMesh);

    // 3. Crystal Stardust Sphere + Cinema-Grade Illustrated Academy Girl & ZhiXi Robot Diorama
    const globeRoot = new THREE.Group();
    scene.add(globeRoot);

    const loader = new THREE.TextureLoader();
    const dioramaTex = track(
      loader.load("/zhixi-academy-planet.png", (loaded) => {
        loaded.colorSpace = THREE.SRGBColorSpace;
        loaded.anisotropy = maxAniso;
        loaded.needsUpdate = true;
      })
    );
    dioramaTex.colorSpace = THREE.SRGBColorSpace;

    const dioramaGeo = track(new THREE.PlaneGeometry(3.34, 3.34));
    const dioramaMat = track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: true,
        uniforms: {
          uMap: { value: dioramaTex },
          uMoodColor: { value: initHalo.primary.clone() },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          uniform vec3 uMoodColor;
          varying vec2 vUv;
          void main() {
            vec4 texel = texture2D(uMap, vUv);
            if (texel.a < 0.06) discard;

            // Gentle atmospheric mood rim warmth on sunlit diorama surfaces
            float luma = dot(texel.rgb, vec3(0.2126, 0.7152, 0.0722));
            vec3 tinted = texel.rgb + uMoodColor * (smoothstep(0.10, 0.85, luma) * 0.06);
            gl_FragColor = vec4(tinted, texel.a);
          }
        `,
      })
    );
    const dioramaMesh = new THREE.Mesh(dioramaGeo, dioramaMat);
    dioramaMesh.position.set(0, -0.04, 0);
    dioramaMesh.renderOrder = 2;
    globeRoot.add(dioramaMesh);

    // 4. 150 Swirling 3D Stardust / Snow Particles Inside Crystal Sphere (front & back of artwork)
    const innerSnowCount = 150;
    const innerSnowPos = new Float32Array(innerSnowCount * 3);
    const innerSnowCol = new Float32Array(innerSnowCount * 3);
    const innerSnowMeta: Array<{ r: number; angle: number; yOffset: number; speed: number; vy: number }> = [];
    const snowPalette = [
      new THREE.Color("#ffffff"),
      new THREE.Color("#fef3c7"),
      new THREE.Color("#a5f3fc"),
      new THREE.Color("#d1fae5"),
    ];
    for (let i = 0; i < innerSnowCount; i += 1) {
      const r = 0.28 + seededRand(i * 6.3 + 1.9) * 1.34;
      const angle = seededRand(i * 9.1 + 4.2) * Math.PI * 2;
      const maxH = Math.sqrt(Math.max(0.08, 1.66 * 1.66 - r * r));
      const yOffset = (seededRand(i * 3.7 + 8.3) * 2 - 1) * maxH;
      innerSnowMeta.push({
        r,
        angle,
        yOffset,
        speed: (0.28 + seededRand(i * 2.3) * 0.42) * (i % 2 === 0 ? 1 : -1),
        vy: 0.16 + seededRand(i * 5.1) * 0.22,
      });
      innerSnowPos[i * 3] = Math.cos(angle) * r;
      innerSnowPos[i * 3 + 1] = yOffset;
      innerSnowPos[i * 3 + 2] = Math.sin(angle) * r;

      const sc = snowPalette[i % snowPalette.length];
      innerSnowCol[i * 3] = sc.r;
      innerSnowCol[i * 3 + 1] = sc.g;
      innerSnowCol[i * 3 + 2] = sc.b;
    }
    const innerSnowGeo = track(new THREE.BufferGeometry());
    innerSnowGeo.setAttribute("position", new THREE.BufferAttribute(innerSnowPos, 3));
    innerSnowGeo.setAttribute("color", new THREE.BufferAttribute(innerSnowCol, 3));
    const innerSnowMat = track(
      new THREE.PointsMaterial({
        size: 0.085,
        map: sparkleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        depthTest: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const innerSnowPoints = new THREE.Points(innerSnowGeo, innerSnowMat);
    innerSnowPoints.renderOrder = 5;
    globeRoot.add(innerSnowPoints);

    // 5. Crystal-Clear 3D Glass Stardust Sphere Shell (zero center haze, luminous Fresnel rim)
    const crystalRadius = 1.82;
    const crystalFresnelGeo = track(new THREE.SphereGeometry(crystalRadius, 64, 48));
    const crystalFresnelMat = track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
        uniforms: {
          uMoodColor: { value: initHalo.primary.clone() },
        },
        vertexShader: `
          varying vec3 vNormalW;
          varying vec3 vViewDir;
          void main() {
            vec4 worldPos = modelMatrix * vec4(position, 1.0);
            vNormalW = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - worldPos.xyz);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
        fragmentShader: `
          uniform vec3 uMoodColor;
          varying vec3 vNormalW;
          varying vec3 vViewDir;
          void main() {
            vec3 N = normalize(vNormalW);
            vec3 V = normalize(vViewDir);
            float ndv = clamp(dot(N, V), 0.0, 1.0);
            float fresnel = pow(1.0 - ndv, 3.2);

            vec3 irid = vec3(
              0.55 + 0.45 * sin(fresnel * 7.0),
              0.76 + 0.24 * sin(fresnel * 7.0 + 2.1),
              0.96
            );
            vec3 rimCol = mix(uMoodColor, irid, 0.46);

            vec3 L1 = normalize(vec3(-0.52, 0.66, 0.54));
            vec3 H1 = normalize(L1 + V);
            float spec1 = pow(max(dot(N, H1), 0.0), 140.0) * 1.05;

            vec3 L2 = normalize(vec3(0.55, -0.48, 0.62));
            vec3 H2 = normalize(L2 + V);
            float spec2 = pow(max(dot(N, H2), 0.0), 48.0) * 0.34;

            float alpha = 0.015 + fresnel * 0.44 + spec1 * 0.78 + spec2 * 0.32;
            vec3 col = rimCol * (0.14 + fresnel * 0.86) + vec3(1.0) * (spec1 + spec2);
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
          }
        `,
      })
    );
    const crystalFresnelMesh = new THREE.Mesh(crystalFresnelGeo, crystalFresnelMat);
    crystalFresnelMesh.renderOrder = 10;
    globeRoot.add(crystalFresnelMesh);

    const crystalCoatGeo = track(new THREE.SphereGeometry(crystalRadius + 0.004, 64, 48));
    const crystalCoatMat = track(
      new THREE.MeshPhysicalMaterial({
        color: "#ffffff",
        transparent: true,
        opacity: 0.04,
        roughness: 0.02,
        metalness: 0.05,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        envMapIntensity: 1.45,
        depthWrite: false,
      })
    );
    const crystalCoatMesh = new THREE.Mesh(crystalCoatGeo, crystalCoatMat);
    crystalCoatMesh.renderOrder = 11;
    globeRoot.add(crystalCoatMesh);

    // 6. Subtle 3D Orbiting Mini Star-Satellite Outside the Crystal Sphere
    const satellitePivot = new THREE.Group();
    satellitePivot.rotation.set(0.24, 0.4, 0.14);
    scene.add(satellitePivot);
    const orbCore = new THREE.Mesh(
      track(new THREE.OctahedronGeometry(0.066, 1)),
      track(
        new THREE.MeshStandardMaterial({
          color: "#a7f3d0",
          emissive: "#38bdf8",
          emissiveIntensity: 1.6,
          roughness: 0.18,
          metalness: 0.25,
        })
      )
    );
    orbCore.position.set(2.18, 0.18, 0);
    const orbRing = new THREE.Mesh(
      track(new THREE.TorusGeometry(0.112, 0.008, 8, 24)),
      track(new THREE.MeshStandardMaterial({ color: "#fde68a", emissive: "#fbbf24", emissiveIntensity: 0.8 }))
    );
    orbRing.rotation.x = 1.1;
    orbCore.add(orbRing);
    satellitePivot.add(orbCore);

    // 7. Gentle Outer Ambient Stardust (200 particles around globe)
    const breezeCount = 200;
    const breezePos = new Float32Array(breezeCount * 3);
    const breezeCol = new Float32Array(breezeCount * 3);
    const breezeMeta: Array<{ x: number; y: number; z: number; vx: number; vy: number; phase: number }> = [];
    const breezeColors = [
      new THREE.Color("#fff7ed"),
      new THREE.Color("#fde68a"),
      new THREE.Color("#e0f2fe"),
      new THREE.Color("#d1fae5"),
    ];
    for (let i = 0; i < breezeCount; i += 1) {
      const x = (seededRand(i * 4.1 + 2.1) - 0.5) * 9.0;
      const y = (seededRand(i * 5.7 + 6.7) - 0.5) * 5.2;
      const z = -2.2 + seededRand(i * 7.3 + 1.1) * 3.6;
      breezeMeta.push({
        x,
        y,
        z,
        vx: 0.16 + (i % 5) * 0.05,
        vy: -0.12 - (i % 4) * 0.035,
        phase: i * 0.61,
      });
      breezePos[i * 3] = x;
      breezePos[i * 3 + 1] = y;
      breezePos[i * 3 + 2] = z;

      const c = breezeColors[i % breezeColors.length];
      breezeCol[i * 3] = c.r;
      breezeCol[i * 3 + 1] = c.g;
      breezeCol[i * 3 + 2] = c.b;
    }
    const breezeGeo = track(new THREE.BufferGeometry());
    breezeGeo.setAttribute("position", new THREE.BufferAttribute(breezePos, 3));
    breezeGeo.setAttribute("color", new THREE.BufferAttribute(breezeCol, 3));
    const breezeMat = track(
      new THREE.PointsMaterial({
        size: 0.1,
        map: sparkleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const breezePoints = new THREE.Points(breezeGeo, breezeMat);
    scene.add(breezePoints);

    // 8. Shooting Star Accent
    const shootGeo = track(new THREE.BufferGeometry());
    const shootPos = new Float32Array(6);
    shootGeo.setAttribute("position", new THREE.BufferAttribute(shootPos, 3));
    const shootMat = track(
      new THREE.LineBasicMaterial({
        color: "#fef08a",
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
      })
    );
    const shootLine = new THREE.Line(shootGeo, shootMat);
    scene.add(shootLine);

    // Smooth Interactive Drag Parallax (3D glass shell spins with pointer; artwork tilts smoothly without edge-on flattening)
    let shellYaw = 0;
    let parallaxYaw = 0;
    let targetParallaxYaw = 0;
    let parallaxPitch = 0;
    let targetParallaxPitch = 0;
    let velYaw = 0;
    let isDragging = false;
    let lastClientX = 0;
    let lastClientY = 0;

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      setDragging(true);
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      velYaw = 0;
      try {
        host.setPointerCapture(e.pointerId);
      } catch {
        // Safe fallback
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - lastClientX;
      const dy = e.clientY - lastClientY;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      const dYaw = dx * 0.01;
      shellYaw += dYaw;
      velYaw = dYaw * 0.85;
      targetParallaxYaw = THREE.MathUtils.clamp(targetParallaxYaw + dx * 0.0045, -0.34, 0.34);
      targetParallaxPitch = THREE.MathUtils.clamp(targetParallaxPitch + dy * 0.004, -0.24, 0.24);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!isDragging) return;
      isDragging = false;
      setDragging(false);
      try {
        if (host.hasPointerCapture(e.pointerId)) {
          host.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Safe fallback
      }
    };

    host.addEventListener("pointerdown", onPointerDown);
    host.addEventListener("pointermove", onPointerMove);
    host.addEventListener("pointerup", onPointerUp);
    host.addEventListener("pointercancel", onPointerUp);

    const onResize = () => {
      const w = Math.max(320, host.clientWidth || 509);
      const h = Math.max(220, host.clientHeight || 292);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(host);

    let rafId = 0;
    const startTime = performance.now();
    let prevTime = startTime;
    const targetPrimary = new THREE.Color();
    const targetSecondary = new THREE.Color();

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) * 0.001));
      prevTime = now;
      const t = (now - startTime) * 0.001;

      breezeBoostRef.current = Math.max(0, breezeBoostRef.current - dt * 0.52);
      const boost = breezeBoostRef.current;

      if (!isDragging) {
        shellYaw += velYaw;
        velYaw *= 0.94;
        targetParallaxYaw *= 0.94;
        targetParallaxPitch *= 0.94;
      }

      const idleYaw = Math.sin(t * 0.65) * 0.085;
      const idlePitch = Math.cos(t * 0.5) * 0.04;
      parallaxYaw += (targetParallaxYaw + idleYaw - parallaxYaw) * 0.1;
      parallaxPitch += (targetParallaxPitch + idlePitch - parallaxPitch) * 0.1;

      // Gentle levitation bob + parallax tilt on artwork inside the sphere
      globeRoot.position.y = Math.sin(t * 1.15) * 0.032;
      dioramaMesh.rotation.y = parallaxYaw;
      dioramaMesh.rotation.x = parallaxPitch;
      dioramaMesh.rotation.z = Math.sin(t * 0.95) * (0.018 + boost * 0.03);

      // Rotate outer clearcoat glass reflection & orbiting satellite smoothly
      crystalCoatMesh.rotation.y = shellYaw + t * 0.06;
      crystalFresnelMesh.rotation.y = shellYaw;
      satellitePivot.rotation.y = shellYaw * 0.4 + t * 0.36;
      orbCore.rotation.y = t * 1.4;

      // Swirling Interior 3D Stardust inside Crystal Sphere
      const swirlEnergy = 1 + boost * 3.8 + Math.min(2.8, Math.abs(velYaw) * 18.0);
      const isAttr = innerSnowGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < innerSnowCount; i += 1) {
        const m = innerSnowMeta[i];
        m.angle += m.speed * swirlEnergy * dt;
        m.yOffset += (-m.vy * (0.65 + boost * 1.5) + boost * 0.85 * Math.sin(t * 4.0 + i)) * dt;
        const maxH = Math.sqrt(Math.max(0.08, 1.64 * 1.64 - m.r * m.r));
        if (m.yOffset < -maxH) m.yOffset = maxH * 0.92;
        if (m.yOffset > maxH) m.yOffset = -maxH * 0.92;
        isAttr.setXYZ(i, Math.cos(m.angle) * m.r, m.yOffset, Math.sin(m.angle) * m.r);
      }
      isAttr.needsUpdate = true;

      // Smooth Mood Color Transitions
      const preset = MOOD_HALO[moodRef.current];
      targetPrimary.copy(preset.primary);
      targetSecondary.copy(preset.secondary);
      (haloMat.uniforms.uPrimary.value as THREE.Color).lerp(targetPrimary, 0.05);
      (haloMat.uniforms.uSecondary.value as THREE.Color).lerp(targetSecondary, 0.05);
      (dioramaMat.uniforms.uMoodColor.value as THREE.Color).lerp(targetPrimary, 0.06);
      (crystalFresnelMat.uniforms.uMoodColor.value as THREE.Color).lerp(targetPrimary, 0.06);

      starField.rotation.y = t * 0.015 - parallaxYaw * 0.12;
      starField.rotation.x = parallaxPitch * 0.1;

      // Outer ambient stardust drift
      const speedMult = 1 + boost * 2.8;
      const bAttr = breezeGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < breezeCount; i += 1) {
        const m = breezeMeta[i];
        m.x += (m.vx * speedMult + Math.sin(t * 1.4 + m.phase) * 0.07) * dt;
        m.y += (m.vy * (1 + boost * 1.1) + Math.cos(t * 1.2 + m.phase) * 0.04) * dt;
        if (m.x > 4.6) m.x = -4.6;
        if (m.y < -2.7) m.y = 2.7;
        bAttr.setXYZ(i, m.x, m.y, m.z);
      }
      bAttr.needsUpdate = true;

      // Periodic Shooting Star (~every 5.5s)
      const cycle = t % 5.5;
      if (cycle < 0.72) {
        const p = cycle / 0.72;
        const sx = -3.4 + p * 6.8;
        const sy = 2.1 - p * 1.5;
        const sAttr = shootGeo.attributes.position as THREE.BufferAttribute;
        sAttr.setXYZ(0, sx, sy, -3.5);
        sAttr.setXYZ(1, sx - 0.65, sy + 0.16, -3.5);
        sAttr.needsUpdate = true;
        shootMat.opacity = Math.sin(p * Math.PI) * 0.75;
      } else {
        shootMat.opacity = 0;
      }

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      host.removeEventListener("pointerdown", onPointerDown);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerup", onPointerUp);
      host.removeEventListener("pointercancel", onPointerUp);
      disposables.forEach((d) => {
        try {
          d.dispose();
        } catch {
          // Ignore disposal errors
        }
      });
      renderer.dispose();
      host.innerHTML = "";
    };
  }, []);

  if (webglFailed) {
    return (
      <div className="login-core-fallback">
        <span>3D 透明星尘球（当前浏览器未启用 WebGL）</span>
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      data-testid="login-zhixi-planet-webgl"
      aria-label="知析 3D 透明星尘球（原创学院少女与知析小机械人共荡秋千）"
      style={{
        width: "100%",
        height: "100%",
        cursor: dragging ? "grabbing" : "grab",
        touchAction: "none",
      }}
    />
  );
}

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";

export type QualityTier = "high" | "medium" | "low";

export interface AudioLevels {
  /** 0..1 low-frequency energy */
  bass: number;
  /** 0..1 mid-frequency energy */
  mid: number;
  /** 0..1 high-frequency energy */
  treble: number;
}

export interface OrbSceneApi {
  /** Rotate the camera around the orb by the given angles (radians). */
  rotateBy(deltaTheta: number, deltaPhi: number): void;
  /** Multiply the camera distance by `factor` (<1 zooms in, >1 zooms out). */
  zoomBy(factor: number): void;
  zoomIn(): void;
  zoomOut(): void;
  resetView(): void;
  /** One-shot dramatic energy discharge: lightning arcs + camera punch. */
  pulseBurst(strength?: number): void;
  /** Feed live microphone-derived frequency energy into the scene each frame. */
  setAudioLevels(levels: AudioLevels): void;
  getQualityTier(): QualityTier;
  onQualityChange(cb: (tier: QualityTier) => void): () => void;
  dispose(): void;
}

const HOME_POSITION = new THREE.Vector3(0, 0.5, 5.5);
const MIN_DISTANCE = 0.6;
const MAX_DISTANCE = 40;
const BASE_FOV = 55;

export function createOrbScene(container: HTMLElement): OrbSceneApi {
  const width = container.clientWidth;
  const height = container.clientHeight;

  // ——— SCENE ———
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(BASE_FOV, width / height, 0.1, 500);
  camera.position.copy(HOME_POSITION);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(width, height);
  const basePixelRatio = Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(basePixelRatio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.8;
  container.appendChild(renderer.domElement);

  // ——— POST PROCESSING ———
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    1.8, // strength
    0.4, // radius
    0.2, // threshold
  );
  composer.addPass(bloom);

  // Chromatic aberration + color grade + screen-shake shader
  const chromaticShader = {
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uIntensity: { value: 0.003 },
      uShake: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform float uIntensity;
      uniform float uShake;
      varying vec2 vUv;

      float rand(vec2 co) {
        return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
      }

      void main() {
        vec2 shakeOffset = uShake * 0.01 * (vec2(rand(vUv + uTime), rand(vUv - uTime)) - 0.5);
        vec2 uv = vUv + shakeOffset;
        vec2 dir = uv - vec2(0.5);
        float d = length(dir);
        float offset = uIntensity * d;
        // Slight flicker
        float flicker = 1.0 + 0.02 * sin(uTime * 30.0) * sin(uTime * 7.3);
        vec4 cr = texture2D(tDiffuse, uv + dir * offset);
        vec4 cg = texture2D(tDiffuse, uv);
        vec4 cb = texture2D(tDiffuse, uv - dir * offset * 0.5);
        gl_FragColor = vec4(cr.r, cg.g * 1.05, cb.b * 0.6, 1.0) * flicker;
        // Push towards amber/orange tone
        gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * vec3(1.15, 0.85, 0.55), 0.3);
      }
    `,
  };
  const chromaticPass = new ShaderPass(chromaticShader);
  composer.addPass(chromaticPass);

  // Controls
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.04;
  controls.minDistance = MIN_DISTANCE;
  controls.maxDistance = MAX_DISTANCE;
  controls.zoomSpeed = 1.4;
  controls.enablePan = false;

  // ——— COLORS ———
  const C_BRIGHT = 0xffaa30;
  const C_MID = 0xdd7700;
  const C_DIM = 0x884400;
  const C_FAINT = 0x553300;
  const C_HOT = 0xffcc66;

  // ——— ORB ROOT ———
  // Every part of the orb (shells, core, orbiting debris, text, dust, rings)
  // lives under this group.
  const orbGroup = new THREE.Group();
  scene.add(orbGroup);

  // ——— MATERIAL HELPERS ———
  function lineMat(color: number, opacity = 1) {
    return new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }

  // ——— UTILITY: Create ring at latitude ———
  function latRing(radius: number, lat: number, segs = 120) {
    const r = radius * Math.cos(lat);
    const y = radius * Math.sin(lat);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)));
    }
    return new THREE.BufferGeometry().setFromPoints(pts);
  }

  // ——— UTILITY: Create meridian ———
  function meridian(radius: number, lon: number, segs = 120) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segs; i++) {
      const lat = (i / segs) * Math.PI - Math.PI / 2;
      pts.push(
        new THREE.Vector3(
          radius * Math.cos(lat) * Math.cos(lon),
          radius * Math.sin(lat),
          radius * Math.cos(lat) * Math.sin(lon),
        ),
      );
    }
    return new THREE.BufferGeometry().setFromPoints(pts);
  }

  // ═══════════════════════════════════════════════
  // LAYER 1: OUTER SHELL — dense wireframe grid
  // ═══════════════════════════════════════════════
  const outerShell = new THREE.Group();
  const R1 = 2.0;

  // Dense latitude rings (30+)
  for (let i = -15; i <= 15; i++) {
    const lat = (i / 15) * (Math.PI / 2) * 0.95;
    const opacity = i % 3 === 0 ? 0.5 : 0.12;
    const color = i % 3 === 0 ? C_MID : C_FAINT;
    outerShell.add(new THREE.Line(latRing(R1, lat), lineMat(color, opacity)));
  }

  // Dense meridians (24)
  for (let i = 0; i < 24; i++) {
    const lon = (i / 24) * Math.PI * 2;
    const isMajor = i % 6 === 0;
    outerShell.add(
      new THREE.Line(
        meridian(R1, lon),
        lineMat(isMajor ? C_MID : C_FAINT, isMajor ? 0.6 : 0.1),
      ),
    );
  }

  // 4 bright cross meridians (the "plus" shape) — wide bands
  const CROSS_LINES = 18;
  const CROSS_SPREAD = 0.25; // radians total width
  for (let i = 0; i < 4; i++) {
    const lon = (i / 4) * Math.PI * 2;
    for (let j = 0; j < CROSS_LINES; j++) {
      const t = (j / (CROSS_LINES - 1)) * 2 - 1; // -1 to 1
      const offset = (t * CROSS_SPREAD) / 2;
      const falloff = 1 - Math.abs(t) * 0.7; // brighter at center, dimmer at edges
      const opacity = 0.85 * falloff;
      const color = Math.abs(t) < 0.3 ? C_BRIGHT : C_MID;
      outerShell.add(
        new THREE.Line(meridian(R1, lon + offset, 200), lineMat(color, opacity)),
      );
    }
  }

  // Bright equator band — wide
  const EQ_LINES = 20;
  const EQ_SPREAD = 0.35;
  for (let j = 0; j < EQ_LINES; j++) {
    const t = (j / (EQ_LINES - 1)) * 2 - 1;
    const offset = (t * EQ_SPREAD) / 2;
    const falloff = 1 - Math.abs(t) * 0.65;
    const opacity = 0.8 * falloff;
    const color = Math.abs(t) < 0.3 ? C_BRIGHT : C_MID;
    outerShell.add(
      new THREE.Line(latRing(R1, offset, 200), lineMat(color, opacity)),
    );
  }

  orbGroup.add(outerShell);

  // ═══════════════════════════════════════════════
  // LAYER 2: GRID PANELS on the sphere surface
  // ═══════════════════════════════════════════════
  const panelGroup = new THREE.Group();

  function createSpherePanel(
    latCenter: number,
    lonCenter: number,
    latSpan: number,
    lonSpan: number,
    radius: number,
    divisions = 4,
  ) {
    const group = new THREE.Group();
    const mat = lineMat(C_DIM, 0.25);

    // horizontal lines
    for (let i = 0; i <= divisions; i++) {
      const lat = latCenter - latSpan / 2 + (i / divisions) * latSpan;
      const pts: THREE.Vector3[] = [];
      for (let j = 0; j <= divisions * 4; j++) {
        const lon = lonCenter - lonSpan / 2 + (j / (divisions * 4)) * lonSpan;
        pts.push(
          new THREE.Vector3(
            radius * Math.cos(lat) * Math.cos(lon),
            radius * Math.sin(lat),
            radius * Math.cos(lat) * Math.sin(lon),
          ),
        );
      }
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    }

    // vertical lines
    for (let j = 0; j <= divisions; j++) {
      const lon = lonCenter - lonSpan / 2 + (j / divisions) * lonSpan;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= divisions * 4; i++) {
        const lat = latCenter - latSpan / 2 + (i / (divisions * 4)) * latSpan;
        pts.push(
          new THREE.Vector3(
            radius * Math.cos(lat) * Math.cos(lon),
            radius * Math.sin(lat),
            radius * Math.cos(lat) * Math.sin(lon),
          ),
        );
      }
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    }

    return group;
  }

  // Scatter panels across the sphere
  for (let i = 0; i < 30; i++) {
    const lat = (Math.random() - 0.5) * Math.PI * 0.8;
    const lon = Math.random() * Math.PI * 2;
    const size = 0.15 + Math.random() * 0.25;
    const panel = createSpherePanel(
      lat,
      lon,
      size,
      size,
      R1 + 0.01,
      3 + Math.floor(Math.random() * 3),
    );
    panelGroup.add(panel);
  }
  orbGroup.add(panelGroup);

  // ═══════════════════════════════════════════════
  // LAYER 3: SECONDARY SHELL — offset, partial arcs
  // ═══════════════════════════════════════════════
  const shell2 = new THREE.Group();
  const R2 = 2.12;

  // Partial arcs at random latitudes
  for (let i = 0; i < 16; i++) {
    const lat = (Math.random() - 0.5) * Math.PI * 0.85;
    const startLon = Math.random() * Math.PI * 2;
    const arcLen = 0.3 + Math.random() * 1.2;
    const pts: THREE.Vector3[] = [];
    const segs = 60;
    const r = R2 * Math.cos(lat);
    const y = R2 * Math.sin(lat);
    for (let j = 0; j <= segs; j++) {
      const a = startLon + (j / segs) * arcLen;
      pts.push(new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)));
    }
    shell2.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        lineMat(C_MID, 0.2 + Math.random() * 0.3),
      ),
    );
  }

  // Partial meridian arcs
  for (let i = 0; i < 12; i++) {
    const lon = Math.random() * Math.PI * 2;
    const startLat = (Math.random() - 0.5) * Math.PI * 0.8;
    const arcLen = 0.3 + Math.random() * 0.8;
    const pts: THREE.Vector3[] = [];
    const segs = 40;
    for (let j = 0; j <= segs; j++) {
      const lat = startLat + (j / segs) * arcLen;
      pts.push(
        new THREE.Vector3(
          R2 * Math.cos(lat) * Math.cos(lon),
          R2 * Math.sin(lat),
          R2 * Math.cos(lat) * Math.sin(lon),
        ),
      );
    }
    shell2.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        lineMat(C_DIM, 0.15 + Math.random() * 0.2),
      ),
    );
  }
  orbGroup.add(shell2);

  // ═══════════════════════════════════════════════
  // LAYER 4: INNER CORE — spiral geodesic
  // ═══════════════════════════════════════════════
  const innerCore = new THREE.Group();
  const R3 = 0.9;

  // Dense spirals
  for (let s = 0; s < 8; s++) {
    const pts: THREE.Vector3[] = [];
    const turns = 3 + Math.random() * 2;
    const segs = 300;
    const phase = (s / 8) * Math.PI * 2;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const lat = t * Math.PI - Math.PI / 2;
      const lon = t * turns * Math.PI * 2 + phase;
      pts.push(
        new THREE.Vector3(
          R3 * Math.cos(lat) * Math.cos(lon),
          R3 * Math.sin(lat),
          R3 * Math.cos(lat) * Math.sin(lon),
        ),
      );
    }
    innerCore.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        lineMat(C_BRIGHT, 0.3 + Math.random() * 0.2),
      ),
    );
  }

  // Inner latitude rings
  for (let i = -6; i <= 6; i++) {
    const lat = (i / 6) * (Math.PI / 2) * 0.9;
    innerCore.add(new THREE.Line(latRing(R3, lat, 80), lineMat(C_DIM, 0.2)));
  }

  // Inner meridians
  for (let i = 0; i < 12; i++) {
    const lon = (i / 12) * Math.PI * 2;
    innerCore.add(new THREE.Line(meridian(R3, lon, 80), lineMat(C_DIM, 0.15)));
  }

  orbGroup.add(innerCore);

  // ═══════════════════════════════════════════════
  // LAYER 5: INNERMOST CORE — bright hot center
  // ═══════════════════════════════════════════════
  const coreR = 0.25;

  // Icosahedron wireframe core
  const icoGeo = new THREE.IcosahedronGeometry(coreR, 1);
  const icoEdges = new THREE.EdgesGeometry(icoGeo);
  const icoWireMat = lineMat(C_HOT, 0.9);
  const icoWire = new THREE.LineSegments(icoEdges, icoWireMat);
  orbGroup.add(icoWire);

  // Glowing center sphere — subtle, see-through
  const coreSphereMat = new THREE.MeshBasicMaterial({
    color: C_HOT,
    transparent: true,
    opacity: 0.15,
    blending: THREE.AdditiveBlending,
  });
  const coreSphere = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 16), coreSphereMat);
  orbGroup.add(coreSphere);

  // Larger faint glow — very subtle
  const glowSphereMat = new THREE.MeshBasicMaterial({
    color: C_MID,
    transparent: true,
    opacity: 0.04,
    blending: THREE.AdditiveBlending,
  });
  const glowSphere = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 16), glowSphereMat);
  orbGroup.add(glowSphere);

  // Fresnel rim glow — true "arc reactor" edge brightening, view-dependent
  const fresnelShader = {
    uniforms: {
      uColor: { value: new THREE.Color(C_HOT) },
      uIntensity: { value: 0.8 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float fresnel = pow(1.0 - max(dot(normalize(vNormal), normalize(vViewDir)), 0.0), 2.5);
        gl_FragColor = vec4(uColor * fresnel * uIntensity, fresnel * uIntensity);
      }
    `,
  };
  const fresnelMat = new THREE.ShaderMaterial({
    ...fresnelShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const fresnelGlow = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 24), fresnelMat);
  orbGroup.add(fresnelGlow);

  // ═══════════════════════════════════════════════
  // ENERGY ARCS — procedural lightning between core and shell,
  // dormant until a surge/pulseBurst fires them
  // ═══════════════════════════════════════════════
  const ARC_POOL_SIZE = 8;
  const ARC_SEGMENTS = 22;
  interface ArcState {
    life: number; // 0..1, drives opacity/visibility
  }
  const arcPool: { line: THREE.Line; geo: THREE.BufferGeometry; state: ArcState }[] = [];
  for (let i = 0; i < ARC_POOL_SIZE; i++) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array((ARC_SEGMENTS + 1) * 3), 3),
    );
    const mat = lineMat(C_HOT, 0);
    const line = new THREE.Line(geo, mat);
    orbGroup.add(line);
    arcPool.push({ line, geo, state: { life: 0 } });
  }

  function reshapeArc(arc: (typeof arcPool)[number]) {
    const dir = new THREE.Vector3(
      Math.random() - 0.5,
      Math.random() - 0.5,
      Math.random() - 0.5,
    ).normalize();
    // perpendicular basis for jitter
    const up = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const perpA = new THREE.Vector3().crossVectors(dir, up).normalize();
    const perpB = new THREE.Vector3().crossVectors(dir, perpA).normalize();

    const posAttr = arc.geo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i <= ARC_SEGMENTS; i++) {
      const t = i / ARC_SEGMENTS;
      const radius = R3 + (R1 - R3) * t;
      const jitterAmount = Math.sin(t * Math.PI) * 0.18;
      const jitterA = (Math.random() - 0.5) * jitterAmount;
      const jitterB = (Math.random() - 0.5) * jitterAmount;
      const p = dir
        .clone()
        .multiplyScalar(radius)
        .addScaledVector(perpA, jitterA)
        .addScaledVector(perpB, jitterB);
      posAttr.setXYZ(i, p.x, p.y, p.z);
    }
    posAttr.needsUpdate = true;
    arc.geo.computeBoundingSphere();
  }

  function fireArc(count = 1) {
    let fired = 0;
    for (const arc of arcPool) {
      if (fired >= count) break;
      if (arc.state.life > 0.05) continue;
      reshapeArc(arc);
      arc.state.life = 1;
      fired++;
    }
  }

  // ═══════════════════════════════════════════════
  // CODE TEXT — instanced billboarded quads sampling a shared texture atlas
  // (previously ~1700 individual sprites, each with its own canvas/texture —
  // this collapses that to one shared atlas texture + 3 draw calls total)
  // ═══════════════════════════════════════════════
  const codeSnippets = [
    "sys.init()", "0xFF3A", "malloc()", ">> SCAN", "void*", "ACK",
    "SYNC OK", "ptr_ref", "exec()", "hash256", "::bind", "core.0",
    "01101001", "10110100", ">>> RDY", "HEAP 4K", "TCP/SYN",
    "mutex.lk", "IRQ 0x7", "DMA xfer", "REG EAX", "FAULT 0",
    "kernel.d", "pipe |>", "chmod +x", "fork()", "SIGTERM",
    "eth0: UP", "AES-256", "RSA 4096", "TLS 1.3", "HTTP/2",
    "latency", "200 OK", "PATCH /", "fn main", "use std",
    "impl Orb", "async {}", "spawn()", "arc::new", ".unwrap",
  ];

  const ATLAS_COLS = 8;
  const ATLAS_ROWS = Math.ceil(codeSnippets.length / ATLAS_COLS);
  const CELL_W = 256;
  const CELL_H = 40;

  function buildTextAtlas(): THREE.CanvasTexture {
    const c = document.createElement("canvas");
    c.width = CELL_W * ATLAS_COLS;
    c.height = CELL_H * ATLAS_ROWS;
    const ctx = c.getContext("2d")!;
    ctx.font = "bold 20px Courier New";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffffff";
    codeSnippets.forEach((text, i) => {
      const col = i % ATLAS_COLS;
      const row = Math.floor(i / ATLAS_COLS);
      const cx = col * CELL_W + CELL_W / 2;
      const cy = row * CELL_H + CELL_H / 2;
      ctx.fillText(text, cx, cy);
    });
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }
  const textAtlasTexture = buildTextAtlas();

  const textInstanceShader = {
    uniforms: {
      map: { value: textAtlasTexture },
    },
    vertexShader: `
      attribute vec2 instanceUvOffset;
      attribute vec2 instanceUvScale;
      attribute vec3 instanceColor;
      attribute float instanceAlpha;
      attribute float instanceSize;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vUv = instanceUvOffset + uv * instanceUvScale;
        vColor = instanceColor;
        vAlpha = instanceAlpha;

        // Billboard: take only the instance's translation (matrix scale/rotation
        // vanish when transforming the origin), then add the quad offset directly
        // in view space, sized per-instance via instanceSize, so every quad
        // faces the camera regardless of orbit rotation.
        vec4 instancePos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec4 mvPosition = modelViewMatrix * instancePos;
        mvPosition.xy += position.xy * vec2(2.5, 0.35) * instanceSize;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D map;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec4 tex = texture2D(map, vUv);
        gl_FragColor = vec4(vColor, tex.a * vAlpha);
      }
    `,
  };

  interface SpriteDrift {
    phi: number;
    theta: number;
    r: number;
    speed: number;
  }

  function makeTextInstances(
    count: number,
    sizeFn: () => number,
    rFn: () => number,
    speedScale: [number, number],
  ) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(
      [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0],
      3,
    ));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(
      [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
      2,
    ));

    const uvOffset = new Float32Array(count * 2);
    const uvScale = new Float32Array(count * 2);
    const instColor = new Float32Array(count * 3);
    const instAlpha = new Float32Array(count);
    const drift: SpriteDrift[] = [];
    const sizes = new Float32Array(count);

    const scaleU = 1 / ATLAS_COLS;
    const scaleV = 1 / ATLAS_ROWS;
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const snippetIndex = Math.floor(Math.random() * codeSnippets.length);
      const col = snippetIndex % ATLAS_COLS;
      const row = Math.floor(snippetIndex / ATLAS_COLS);
      uvOffset[i * 2] = col * scaleU;
      uvOffset[i * 2 + 1] = 1 - (row + 1) * scaleV; // canvas textures are Y-flipped
      uvScale[i * 2] = scaleU;
      uvScale[i * 2 + 1] = scaleV;

      const alpha = 0.35 + Math.random() * 0.55;
      instAlpha[i] = alpha;
      color.setRGB(1, (130 + Math.random() * 80) / 255, (20 + Math.random() * 30) / 255);
      instColor[i * 3] = color.r;
      instColor[i * 3 + 1] = color.g;
      instColor[i * 3 + 2] = color.b;

      sizes[i] = sizeFn();

      const phi = Math.acos(2 * Math.random() - 1);
      const theta = Math.random() * Math.PI * 2;
      const r = rFn();
      drift.push({
        phi,
        theta,
        r,
        speed:
          (speedScale[0] + Math.random() * speedScale[1]) *
          (Math.random() > 0.5 ? 1 : -1),
      });
    }

    geo.setAttribute("instanceUvOffset", new THREE.InstancedBufferAttribute(uvOffset, 2));
    geo.setAttribute("instanceUvScale", new THREE.InstancedBufferAttribute(uvScale, 2));
    geo.setAttribute("instanceColor", new THREE.InstancedBufferAttribute(instColor, 3));
    geo.setAttribute("instanceAlpha", new THREE.InstancedBufferAttribute(instAlpha, 1));
    geo.setAttribute("instanceSize", new THREE.InstancedBufferAttribute(sizes, 1));

    const mat = new THREE.ShaderMaterial({
      ...textInstanceShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const d = drift[i];
      dummy.position.set(
        d.r * Math.sin(d.phi) * Math.cos(d.theta),
        d.r * Math.cos(d.phi),
        d.r * Math.sin(d.phi) * Math.sin(d.theta),
      );
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;

    return { mesh, drift, sizes };
  }

  // On outer sphere — dense text coverage
  const textOuter = makeTextInstances(
    1200,
    () => 0.04 + Math.random() * 0.04,
    () => R1 + 0.03 + Math.random() * 0.08,
    [0.0002, 0.0008],
  );
  orbGroup.add(textOuter.mesh);

  // On inner core — more text
  const textInner = makeTextInstances(
    100,
    () => 0.03 + Math.random() * 0.03,
    () => R3 + 0.02,
    [0.0005, 0.001],
  );
  orbGroup.add(textInner.mesh);

  // Floating ambient text between shells
  const textAmbient = makeTextInstances(
    400,
    () => 0.03,
    () => R3 + 0.2 + Math.random() * (R1 - R3 - 0.3),
    [0.0003, 0.0006],
  );
  orbGroup.add(textAmbient.mesh);

  const textGroups = [
    { inst: textOuter, mult: 1 },
    { inst: textInner, mult: 2 },
    { inst: textAmbient, mult: 1.2 },
  ];

  const textDummy = new THREE.Object3D();
  function updateTextDrift(speedMultiplier: number) {
    for (const { inst, mult } of textGroups) {
      const n = inst.mesh.count;
      if (n <= 0) continue;
      for (let i = 0; i < n; i++) {
        const d = inst.drift[i];
        d.theta += d.speed * mult * speedMultiplier;
        textDummy.position.set(
          d.r * Math.sin(d.phi) * Math.cos(d.theta),
          d.r * Math.cos(d.phi),
          d.r * Math.sin(d.phi) * Math.sin(d.theta),
        );
        textDummy.updateMatrix();
        inst.mesh.setMatrixAt(i, textDummy.matrix);
      }
      inst.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ═══════════════════════════════════════════════
  // ORBITING DEBRIS / ROCKS — instanced per geometry type
  // (previously 250 individual Mesh objects/materials — collapsed to
  // one InstancedMesh per geometry, ~6 draw calls total)
  // ═══════════════════════════════════════════════
  const debrisGeos = [
    new THREE.IcosahedronGeometry(0.012, 0),
    new THREE.IcosahedronGeometry(0.02, 0),
    new THREE.IcosahedronGeometry(0.03, 1),
    new THREE.IcosahedronGeometry(0.008, 0),
    new THREE.TetrahedronGeometry(0.015, 0),
    new THREE.OctahedronGeometry(0.018, 0),
  ];

  interface DebrisState {
    orbitR: number;
    speed: number;
    tiltX: number;
    tiltZ: number;
    phase: number;
    rotX: number;
    rotZ: number;
    trail?: THREE.Object3D;
  }

  const DEBRIS_TOTAL = 250;
  const debrisGroups: { mesh: THREE.InstancedMesh; states: DebrisState[] }[] = [];

  debrisGeos.forEach((geo) => {
    // roughly even split, matching the original random geometry pick
    const count = Math.round(DEBRIS_TOTAL / debrisGeos.length);
    const mat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const colorArray = new Float32Array(count * 3);
    const color = new THREE.Color();
    const states: DebrisState[] = [];

    for (let i = 0; i < count; i++) {
      const baseColor = Math.random() > 0.7 ? C_BRIGHT : C_MID;
      const opacity = 0.3 + Math.random() * 0.6;
      color.set(baseColor).multiplyScalar(opacity);
      colorArray[i * 3] = color.r;
      colorArray[i * 3 + 1] = color.g;
      colorArray[i * 3 + 2] = color.b;

      const orbitR = 1.2 + Math.random() * 4.0;
      const speed = (0.08 + Math.random() * 0.6) * (Math.random() > 0.5 ? 1 : -1);
      const tiltX = (Math.random() - 0.5) * Math.PI * 0.9;
      const tiltZ = (Math.random() - 0.5) * Math.PI * 0.5;
      const phase = Math.random() * Math.PI * 2;
      const state: DebrisState = { orbitR, speed, tiltX, tiltZ, phase, rotX: 0, rotZ: 0 };

      // ~15% get a faint trailing line, positioned via its own dummy object
      if (Math.random() > 0.85) {
        const trailPts: THREE.Vector3[] = [];
        for (let j = 0; j <= 15; j++) {
          const a = -(j / 15) * 0.3;
          trailPts.push(
            new THREE.Vector3(
              orbitR * Math.cos(a + phase),
              orbitR * 0.08 * Math.sin(a * 3),
              orbitR * Math.sin(a + phase),
            ),
          );
        }
        const trail = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(trailPts),
          lineMat(C_FAINT, 0.08),
        );
        orbGroup.add(trail);
        state.trail = trail;
      }

      states.push(state);
    }

    // InstancedMesh reads per-instance color via instanceColor (not a geometry attribute)
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colorArray, 3);
    orbGroup.add(mesh);
    debrisGroups.push({ mesh, states });
  });

  const debrisDummy = new THREE.Object3D();
  function updateDebris(t: number) {
    for (const { mesh, states } of debrisGroups) {
      const n = Math.min(mesh.count, states.length);
      for (let i = 0; i < n; i++) {
        const u = states[i];
        const a = t * u.speed + u.phase;
        const x = u.orbitR * Math.cos(a) * Math.cos(u.tiltX);
        const y = u.orbitR * Math.sin(u.tiltX) * Math.sin(a * 0.8) + Math.sin(a * 0.3 + u.tiltZ) * 0.2;
        const z = u.orbitR * Math.sin(a) * Math.cos(u.tiltZ);
        u.rotX += 0.015;
        u.rotZ += 0.01;

        debrisDummy.position.set(x, y, z);
        debrisDummy.rotation.set(u.rotX, 0, u.rotZ);
        debrisDummy.updateMatrix();
        mesh.setMatrixAt(i, debrisDummy.matrix);

        if (u.trail) u.trail.position.set(x, y, z);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ═══════════════════════════════════════════════
  // DUST PARTICLES — lots of them
  // ═══════════════════════════════════════════════
  const dustCount = 2000;
  const dustPos = new Float32Array(dustCount * 3);

  for (let i = 0; i < dustCount; i++) {
    // Concentrate near the sphere, sparse further out
    const rr = 0.5 + Math.pow(Math.random(), 0.6) * 7;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    dustPos[i * 3] = rr * Math.sin(phi) * Math.cos(theta);
    dustPos[i * 3 + 1] = rr * Math.cos(phi);
    dustPos[i * 3 + 2] = rr * Math.sin(phi) * Math.sin(theta);
  }

  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.Float32BufferAttribute(dustPos, 3));

  // Soft dot texture
  const dotC = document.createElement("canvas");
  dotC.width = dotC.height = 64;
  const dCtx = dotC.getContext("2d")!;
  const g = dCtx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,170,48,1)");
  g.addColorStop(0.2, "rgba(255,120,20,0.6)");
  g.addColorStop(0.5, "rgba(200,80,0,0.15)");
  g.addColorStop(1, "rgba(100,40,0,0)");
  dCtx.fillStyle = g;
  dCtx.fillRect(0, 0, 64, 64);

  const dustMat = new THREE.PointsMaterial({
    map: new THREE.CanvasTexture(dotC),
    size: 0.04,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    color: C_BRIGHT,
  });
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  orbGroup.add(dustPoints);

  // ═══════════════════════════════════════════════
  // SCANNING RINGS
  // ═══════════════════════════════════════════════
  function makeScanRing(radius: number, thickness = 0.015) {
    const geo = new THREE.RingGeometry(radius - thickness, radius + thickness, 120);
    const mat = new THREE.MeshBasicMaterial({
      color: C_BRIGHT,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = Math.PI / 2;
    return mesh;
  }

  const scanRing1 = makeScanRing(R1, 0.01);
  const scanRing2 = makeScanRing(R1 * 0.7, 0.008);
  orbGroup.add(scanRing1, scanRing2);

  // ═══════════════════════════════════════════════
  // HEXAGONAL NODES — small tech details
  // ═══════════════════════════════════════════════
  for (let i = 0; i < 15; i++) {
    const phi = Math.acos(2 * Math.random() - 1);
    const theta = Math.random() * Math.PI * 2;
    const r = R1 + 0.02;
    const hexGeo = new THREE.CircleGeometry(0.03 + Math.random() * 0.02, 6);
    const hexEdges = new THREE.EdgesGeometry(hexGeo);
    const hex = new THREE.LineSegments(hexEdges, lineMat(C_MID, 0.5));
    hex.position.set(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.cos(phi),
      r * Math.sin(phi) * Math.sin(theta),
    );
    hex.lookAt(0, 0, 0);
    outerShell.add(hex);
  }

  // ═══════════════════════════════════════════════
  // GESTURE / PROGRAMMATIC CAMERA CONTROL
  // ═══════════════════════════════════════════════
  const sphericalScratch = new THREE.Spherical();
  const offsetScratch = new THREE.Vector3();

  function rotateBy(deltaTheta: number, deltaPhi: number) {
    offsetScratch.copy(camera.position).sub(controls.target);
    sphericalScratch.setFromVector3(offsetScratch);
    sphericalScratch.theta -= deltaTheta;
    sphericalScratch.phi = THREE.MathUtils.clamp(
      sphericalScratch.phi - deltaPhi,
      0.05,
      Math.PI - 0.05,
    );
    sphericalScratch.makeSafe();
    offsetScratch.setFromSpherical(sphericalScratch);
    camera.position.copy(controls.target).add(offsetScratch);
    camera.lookAt(controls.target);
  }

  function zoomBy(factor: number) {
    offsetScratch.copy(camera.position).sub(controls.target);
    const dist = THREE.MathUtils.clamp(
      offsetScratch.length() * factor,
      MIN_DISTANCE,
      MAX_DISTANCE,
    );
    offsetScratch.setLength(dist);
    camera.position.copy(controls.target).add(offsetScratch);
  }

  function resetView() {
    camera.position.copy(HOME_POSITION);
    controls.target.set(0, 0, 0);
    camera.lookAt(controls.target);
    controls.update();
  }

  // ═══════════════════════════════════════════════
  // CAMERA PUNCH — FOV kick + screen-shake for surges/pulses
  // ═══════════════════════════════════════════════
  let punchAmount = 0; // 0..~1.5, decays each frame

  function triggerPunch(strength: number) {
    punchAmount = Math.min(1.5, punchAmount + strength);
  }

  function pulseBurst(strength = 1) {
    fireArc(3 + Math.floor(strength * 2));
    triggerPunch(0.8 * strength);
  }

  // ═══════════════════════════════════════════════
  // AUDIO REACTIVITY — external caller feeds live mic levels in
  // ═══════════════════════════════════════════════
  let audioLevels: AudioLevels = { bass: 0, mid: 0, treble: 0 };
  let smoothedBass = 0;
  let prevBassHit = 0;

  function setAudioLevels(levels: AudioLevels) {
    audioLevels = levels;
  }

  // ═══════════════════════════════════════════════
  // ADAPTIVE QUALITY — steps down/up based on measured frame time
  // ═══════════════════════════════════════════════
  let qualityTier: QualityTier = "high";
  const qualityListeners = new Set<(tier: QualityTier) => void>();
  let fpsAccumTime = 0;
  let fpsAccumFrames = 0;
  let tierStableTime = 0;

  function applyQualityTier(tier: QualityTier) {
    qualityTier = tier;
    if (tier === "high") {
      renderer.setPixelRatio(basePixelRatio);
      chromaticPass.enabled = true;
      bloom.enabled = true;
      dustPoints.geometry.setDrawRange(0, dustCount);
      for (const { mesh } of debrisGroups) mesh.count = mesh.instanceMatrix.count;
      textOuter.mesh.count = textOuter.drift.length;
    } else if (tier === "medium") {
      renderer.setPixelRatio(Math.min(basePixelRatio, 1.5));
      chromaticPass.enabled = true;
      bloom.enabled = true;
      dustPoints.geometry.setDrawRange(0, Math.floor(dustCount * 0.6));
      for (const { mesh } of debrisGroups) mesh.count = Math.floor(mesh.instanceMatrix.count * 0.8);
      textOuter.mesh.count = Math.floor(textOuter.drift.length * 0.7);
    } else {
      renderer.setPixelRatio(1);
      chromaticPass.enabled = false;
      bloom.enabled = true;
      dustPoints.geometry.setDrawRange(0, Math.floor(dustCount * 0.3));
      for (const { mesh } of debrisGroups) mesh.count = Math.floor(mesh.instanceMatrix.count * 0.5);
      textOuter.mesh.count = Math.floor(textOuter.drift.length * 0.4);
    }
    onResize();
    for (const cb of qualityListeners) cb(tier);
  }

  function evaluateQuality(dt: number) {
    fpsAccumTime += dt;
    fpsAccumFrames++;
    if (fpsAccumTime < 1) return;
    const avgFps = fpsAccumFrames / fpsAccumTime;
    fpsAccumTime = 0;
    fpsAccumFrames = 0;
    tierStableTime++;

    if (tierStableTime < 2) return; // let things settle after any tier change

    if (qualityTier === "high" && avgFps < 40) {
      applyQualityTier("medium");
      tierStableTime = 0;
    } else if (qualityTier === "medium") {
      if (avgFps < 25) {
        applyQualityTier("low");
        tierStableTime = 0;
      } else if (avgFps > 57) {
        applyQualityTier("high");
        tierStableTime = 0;
      }
    } else if (qualityTier === "low" && avgFps > 45) {
      applyQualityTier("medium");
      tierStableTime = 0;
    }
  }

  // ═══════════════════════════════════════════════
  // ANIMATION
  // ═══════════════════════════════════════════════
  const clock = new THREE.Clock();
  let flickerTimer = 0;
  let rafId = 0;
  let disposed = false;

  function animate() {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);
    const dt = Math.min(0.1, clock.getDelta());
    const t = clock.getElapsedTime();

    evaluateQuality(dt);

    // Audio-reactive smoothing + kick detection
    smoothedBass += (audioLevels.bass - smoothedBass) * 0.25;
    if (smoothedBass > 0.6 && prevBassHit < 0.6) {
      fireArc(1);
      triggerPunch(0.25 * smoothedBass);
    }
    prevBassHit = smoothedBass;
    const speedMultiplier = 1 + audioLevels.treble * 1.5;

    // Outer shell rotation
    outerShell.rotation.y += 0.0015 * speedMultiplier;
    outerShell.rotation.x = Math.sin(t * 0.08) * 0.05;

    // Panel group follows shell but with slight offset
    panelGroup.rotation.y += 0.0018 * speedMultiplier;
    panelGroup.rotation.x = Math.sin(t * 0.08 + 0.5) * 0.04;

    // Secondary shell counter-rotates slowly
    shell2.rotation.y -= 0.001;
    shell2.rotation.z = Math.sin(t * 0.12) * 0.03;

    // Inner core — opposite, faster
    innerCore.rotation.y -= 0.005;
    innerCore.rotation.z += 0.002;
    innerCore.rotation.x = Math.cos(t * 0.1) * 0.08;

    // Innermost wireframe
    icoWire.rotation.x += 0.008;
    icoWire.rotation.y += 0.012;

    // Core pulse — dramatic surges but mostly transparent
    const wave1 = Math.sin(t * 1.2);
    const wave3 = Math.pow(Math.max(0, Math.sin(t * 0.4)), 5); // rare big surge
    const wave4 = Math.pow(Math.max(0, Math.sin(t * 0.7 + 2)), 8); // mega surge
    const fadeOut = Math.pow(Math.max(0, Math.sin(t * 0.25)), 3); // periodic full transparency
    const audioSurge = smoothedBass * 0.9 + audioLevels.mid * 0.3;
    const surge = wave3 * 1.5 + wave4 * 2.0 + audioSurge;
    const coreScale = 1 + surge + Math.sin(t * 5) * 0.05;
    coreSphere.scale.setScalar(coreScale);
    // Opacity: mostly very low (0-0.15), sometimes fully transparent, brief bright on surge
    const coreOpacity = Math.max(
      0,
      (0.08 + wave1 * 0.05 + surge * 0.2) * (1 - fadeOut * 0.95),
    );
    coreSphereMat.opacity = Math.min(0.6, coreOpacity);
    glowSphere.scale.setScalar(1 + surge * 0.8);
    glowSphereMat.opacity = Math.max(0, (0.03 + surge * 0.08) * (1 - fadeOut * 0.9));
    // Icosahedron wireframe stays visible even when glow fades
    icoWire.scale.setScalar(1 + surge * 0.6);
    icoWireMat.opacity = Math.min(1, 0.5 + surge * 0.4);

    // Fresnel rim glow follows the same surge envelope
    fresnelGlow.scale.setScalar(1 + surge * 0.7);
    fresnelMat.uniforms.uIntensity.value = 0.6 + surge * 0.8 + audioLevels.treble * 0.4;

    // Energy arcs — fade out their life, flash brightly while alive
    for (const arc of arcPool) {
      if (arc.state.life <= 0) continue;
      arc.state.life = Math.max(0, arc.state.life - dt * 1.8);
      const mat = arc.line.material as THREE.LineBasicMaterial;
      mat.opacity = arc.state.life * arc.state.life * 0.9;
    }

    // Debris orbits (instanced)
    updateDebris(t);

    // Text drift (instanced, audio-reactive speed)
    updateTextDrift(speedMultiplier);

    // Scan rings sweeping
    const scanY1 = Math.sin(t * 0.4) * R1;
    scanRing1.position.y = scanY1;
    const scanS1 = Math.sqrt(Math.max(0, R1 * R1 - scanY1 * scanY1)) / R1;
    scanRing1.scale.set(scanS1, scanS1, 1);
    (scanRing1.material as THREE.MeshBasicMaterial).opacity = 0.2 * scanS1;

    const scanY2 = Math.sin(t * 0.6 + 2) * R3;
    scanRing2.position.y = scanY2;
    const scanS2 = Math.sqrt(Math.max(0, R3 * R3 - scanY2 * scanY2)) / R3;
    scanRing2.scale.set(scanS2, scanS2, 1);
    (scanRing2.material as THREE.MeshBasicMaterial).opacity = 0.15 * scanS2;

    // Dust rotation
    dustPoints.rotation.y += 0.0002;

    // Random flicker on some panels
    flickerTimer += dt;
    if (flickerTimer > 0.1) {
      flickerTimer = 0;
      panelGroup.children.forEach((p) => {
        if (Math.random() > 0.95) {
          p.visible = !p.visible;
        }
      });
    }

    // Bloom pulse (+ audio mids)
    bloom.strength = 1.6 + Math.sin(t * 0.8) * 0.3 + audioLevels.mid * 1.2;

    // Camera punch: FOV kick decaying back to base, plus shader screen-shake
    if (punchAmount > 0.001) {
      camera.fov = BASE_FOV + punchAmount * 8;
      camera.updateProjectionMatrix();
      punchAmount *= Math.max(0, 1 - dt * 4);
    } else if (camera.fov !== BASE_FOV) {
      camera.fov = BASE_FOV;
      camera.updateProjectionMatrix();
    }
    chromaticPass.uniforms.uShake.value = punchAmount;

    // Update chromatic aberration time
    chromaticPass.uniforms.uTime.value = t;

    controls.update();
    composer.render();
  }

  animate();

  // ——— RESIZE ———
  function onResize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
  }
  window.addEventListener("resize", onResize);

  // ——— CLEANUP ———
  function dispose() {
    disposed = true;
    cancelAnimationFrame(rafId);
    window.removeEventListener("resize", onResize);
    controls.dispose();
    textAtlasTexture.dispose();
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat) continue;
        const anyMat = mat as THREE.Material & { map?: THREE.Texture };
        anyMat.map?.dispose();
        mat.dispose();
      }
    });
    composer.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  }

  return {
    rotateBy,
    zoomBy,
    zoomIn: () => zoomBy(0.65),
    zoomOut: () => zoomBy(1.55),
    resetView,
    pulseBurst,
    setAudioLevels,
    getQualityTier: () => qualityTier,
    onQualityChange: (cb) => {
      qualityListeners.add(cb);
      return () => qualityListeners.delete(cb);
    },
    dispose,
  };
}

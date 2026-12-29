import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

// ---------------------------------------------------------------------------
// Configuration & seeded PRNG
// ---------------------------------------------------------------------------
const SLOT_ANCHOR_BOTTOM = [
  false, false, false, false, // 0 rose, 1 peony, 2 ranunculus, 3 marigold
  true,  true,  false, true,  // 4 cosmos, 5 tulip, 6 lotus_blue, 7 jasmine
  true,  true,  false, true,  // 8 lavender, 9 fern, 10 lotus_pink, 11 daisy_yellow
  true,  true,  true,  false, // 12 poppy_coral, 13 cornflower_blue, 14 meadow_white, 15 peony_fuchsia
];

const HOME_POS = new THREE.Vector3(0.0, 1.38, 4.15);
const HOME_TARGET = new THREE.Vector3(0.0, 0.56, -0.3);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function vnoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x, z) {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += amp * vnoise(x * freq, z * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return v;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Rolling meadow heightfield + winding S-curve grassy walkway
function pathCenterX(z) {
  return Math.sin(z * 0.068 + 0.35) * 4.8 + Math.sin(z * 0.025) * 3.0;
}

function pathMask(x, z) {
  if (z > -2.5) return 0;
  const dist = Math.abs(x - pathCenterX(z));
  const width = 1.65 + 0.45 * Math.sin(z * 0.14);
  const fade = smoothstep(-2.5, -6.5, z);
  return (1 - smoothstep(width * 0.45, width * 1.15, dist)) * fade;
}

function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const flatCenter = smoothstep(2.0, 9.5, r);
  const hills =
    (fbm(x * 0.032 + 12.1, z * 0.032 - 5.4) - 0.46) * 2.8 +
    (fbm(x * 0.09 - 3.3, z * 0.09 + 7.2) - 0.5) * 0.55;
  const dip = pathMask(x, z) * -0.14;
  return hills * flatCenter + dip;
}

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const canvas = document.getElementById("scene");
const loaderEl = document.getElementById("loader");
const introScreenEl = document.getElementById("intro-screen");
const btnEnterGarden = document.getElementById("btn-enter-garden");

let gardenEntered = false;
let introAutoTimer = null;
function enterGarden(e) {
  if (gardenEntered) return;
  if (e && e.stopPropagation) e.stopPropagation();
  gardenEntered = true;
  clearTimeout(introAutoTimer);
  if (introScreenEl) introScreenEl.classList.add("dismissed");
  if (!userMutedAudio && bgAudio && bgAudio.paused) startBgAudio();
}
if (introScreenEl) {
  introScreenEl.addEventListener("click", enterGarden);
  introScreenEl.addEventListener("touchstart", enterGarden, { passive: true });
}
if (btnEnterGarden) {
  btnEnterGarden.addEventListener("click", enterGarden);
}
// Softly open the garden automatically after reading the poetic line (~5.2s)
introAutoTimer = setTimeout(enterGarden, 5200);
const clockTimeEl = document.getElementById("clock-time");
const iconSunEl = document.getElementById("icon-sun");
const iconMoonEl = document.getElementById("icon-moon");
const btnTogglePanel = document.getElementById("btn-toggle-panel");
const timeSlider = document.getElementById("time-slider");
const windSlider = document.getElementById("wind-slider");
const presetBtns = Array.from(document.querySelectorAll(".pill-btn[data-tod]"));
const btnFireflies = document.getElementById("btn-fireflies");
const btnText = document.getElementById("btn-text");
const btnPlant = document.getElementById("btn-plant");
const btnTour = document.getElementById("btn-tour");
const btnMusic = document.getElementById("btn-music");
const svgSoundOn = document.getElementById("svg-sound-on");
const svgSoundOff = document.getElementById("svg-sound-off");
const bgAudio = document.getElementById("bg-audio");
const btnReset = document.getElementById("btn-reset");
const plantBar = document.getElementById("plant-bar");
const speciesBtns = Array.from(document.querySelectorAll(".sp-btn[data-slot]"));
const btnUndoPlant = document.getElementById("btn-undo-plant");
const plantedCountEl = document.getElementById("planted-count");
const msgModal = document.getElementById("msg-modal");
const msgInput = document.getElementById("msg-input");
const msgPresetBtns = Array.from(document.querySelectorAll(".msg-presets button[data-msg]"));

// ---------------------------------------------------------------------------
// Renderer, Scene, Camera, OrbitControls (enabled IMMEDIATELY!)
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color("#e8b88c");

const initialAspect = window.innerWidth / window.innerHeight;
const camera = new THREE.PerspectiveCamera(
  initialAspect < 1 ? 62 : 48,
  initialAspect,
  0.08,
  260
);
camera.position.copy(HOME_POS);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 0.9;
controls.maxDistance = 42;
controls.maxPolarAngle = Math.PI * 0.492;
controls.target.copy(HOME_TARGET);
controls.enabled = true;
controls.update();

const composer = new EffectComposer(renderer);
composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
composer.setSize(window.innerWidth, window.innerHeight);
composer.addPass(new RenderPass(scene, camera));

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.14,
  0.48,
  0.88
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

// ---------------------------------------------------------------------------
// Shared Shader Uniforms
// ---------------------------------------------------------------------------
const sharedUniforms = {
  uTime: { value: 0 },
  uWindTime: { value: 0 },
  uWindStrength: { value: 1.0 },
  uDusk: { value: 0 },
  uNight: { value: 0 },
  uMoonRise: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.30, 0.22, -0.92).normalize() },
  uFogColor: { value: new THREE.Color("#e8b88c") },
  uFogDensity: { value: 0.016 },
};

// ---------------------------------------------------------------------------
// Sky Dome (Golden Hour -> Sunset -> Dusk -> Starry Night + Moon)
// ---------------------------------------------------------------------------
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: {
    uTime: sharedUniforms.uTime,
    uDusk: sharedUniforms.uDusk,
    uNight: sharedUniforms.uNight,
    uMoonRise: sharedUniforms.uMoonRise,
    uSunDir: sharedUniforms.uSunDir,
  },
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform float uDusk;
    uniform float uNight;
    uniform float uMoonRise;
    uniform vec3 uSunDir;
    varying vec3 vDir;

    float hash31(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    float starLayer(vec3 d, float scale, float density) {
      vec3 g = d * scale;
      vec3 id = floor(g);
      vec3 f = fract(g) - 0.5;
      float r = hash31(id);
      if (r < density) return 0.0;
      vec3 off = vec3(hash31(id + 1.3), hash31(id + 2.7), hash31(id + 4.1)) - 0.5;
      float dist = length(f - off * 0.55);
      float twinkle = 0.65 + 0.35 * sin(uTime * (2.0 + r * 4.5) + r * 31.4);
      float s = smoothstep(0.085, 0.008, dist);
      return s * twinkle * smoothstep(density, 1.0, r);
    }

    void main() {
      vec3 d = normalize(vDir);
      float h = clamp(d.y, 0.0, 1.0);

      vec3 goldenHor = pow(vec3(0.95, 0.72, 0.44), vec3(2.2));
      vec3 goldenMid = pow(vec3(0.84, 0.62, 0.42), vec3(2.2));
      vec3 goldenTop = pow(vec3(0.55, 0.44, 0.36), vec3(2.2));
      vec3 goldenSky = mix(goldenHor, goldenMid, smoothstep(0.0, 0.28, h));
      goldenSky = mix(goldenSky, goldenTop, smoothstep(0.24, 0.82, h));

      vec3 sunHor = pow(vec3(0.96, 0.39, 0.26), vec3(2.2));
      vec3 sunMid = pow(vec3(0.76, 0.32, 0.44), vec3(2.2));
      vec3 sunTop = pow(vec3(0.30, 0.19, 0.34), vec3(2.2));
      vec3 sunsetSky = mix(sunHor, sunMid, smoothstep(0.0, 0.30, h));
      sunsetSky = mix(sunsetSky, sunTop, smoothstep(0.28, 0.85, h));

      vec3 nightHor = pow(vec3(0.30, 0.31, 0.40), vec3(2.2));
      vec3 nightMid = pow(vec3(0.17, 0.19, 0.29), vec3(2.2));
      vec3 nightTop = pow(vec3(0.08, 0.10, 0.18), vec3(2.2));
      vec3 nightSky = mix(nightHor, nightMid, smoothstep(0.0, 0.30, h));
      nightSky = mix(nightSky, nightTop, smoothstep(0.28, 0.88, h));

      vec3 sky = mix(goldenSky, sunsetSky, uDusk);
      sky = mix(sky, nightSky, uNight);

      float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
      vec3 sunGlow = pow(mix(vec3(1.0, 0.80, 0.50), vec3(1.0, 0.44, 0.28), uDusk), vec3(2.2));
      sky += sunGlow * (pow(sunAmt, 6.0) * 0.35 + pow(sunAmt, 42.0) * 0.42) * (1.0 - uNight);

      float mist = exp(-abs(d.y) * 9.0);
      vec3 mistCol = mix(pow(vec3(0.95, 0.75, 0.50), vec3(2.2)), pow(vec3(0.92, 0.46, 0.38), vec3(2.2)), uDusk);
      mistCol = mix(mistCol, pow(vec3(0.35, 0.35, 0.45), vec3(2.2)), uNight);
      sky = mix(sky, mistCol, mist * mix(0.65, 0.42, uNight));

      float starVis = smoothstep(0.35, 1.0, uDusk) * 0.32 + smoothstep(0.0, 0.85, uNight) * 0.96;
      float horizonFade = smoothstep(0.02, 0.18, d.y);
      float stars = starLayer(d, 56.0, 0.925) * 1.1 + starLayer(d, 118.0, 0.96) * 0.85;
      vec3 starCol = mix(vec3(1.0, 0.92, 0.84), vec3(0.84, 0.92, 1.0), hash31(floor(d * 60.0)));
      sky += starCol * stars * starVis * horizonFade * 0.85;

      vec3 moonDir = normalize(vec3(0.24, mix(-0.08, 0.36, uMoonRise), -0.94));
      float mDot = dot(d, moonDir);
      float mAng = acos(clamp(mDot, -1.0, 1.0));
      float moonDisc = smoothstep(0.036, 0.033, mAng);
      float moonHalo = exp(-mAng * 16.0) * 0.34 + exp(-mAng * 4.8) * 0.12;
      float moonVis = smoothstep(0.08, 0.55, uNight) * smoothstep(-0.02, 0.06, d.y);
      float crater = 0.94 + 0.06 * sin(d.x * 110.0) * cos(d.y * 95.0);
      vec3 moonCol = vec3(1.0, 0.97, 0.90) * crater;
      sky += vec3(0.62, 0.66, 0.82) * moonHalo * moonVis;
      sky = mix(sky, moonCol * 1.45, moonDisc * moonVis);

      gl_FragColor = vec4(sky, 1.0);
    }
  `,
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(180, 48, 32), skyMat));

// ---------------------------------------------------------------------------
// Meadow Ground Terrain
// ---------------------------------------------------------------------------
const groundGeo = new THREE.PlaneGeometry(170, 170, 110, 110);
groundGeo.rotateX(-Math.PI / 2);
const gPos = groundGeo.attributes.position;
const gPath = new Float32Array(gPos.count);
for (let i = 0; i < gPos.count; i++) {
  const x = gPos.getX(i);
  const z = gPos.getZ(i);
  gPos.setY(i, terrainHeight(x, z));
  gPath[i] = pathMask(x, z);
}
groundGeo.setAttribute("aPath", new THREE.BufferAttribute(gPath, 1));
groundGeo.computeVertexNormals();

const groundMat = new THREE.ShaderMaterial({
  uniforms: {
    uDusk: sharedUniforms.uDusk,
    uNight: sharedUniforms.uNight,
    uFogColor: sharedUniforms.uFogColor,
    uFogDensity: sharedUniforms.uFogDensity,
  },
  vertexShader: /* glsl */ `
    attribute float aPath;
    varying vec3 vWorld;
    varying float vPath;
    varying float vFogDepth;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorld = wp.xyz;
      vPath = aPath;
      vec4 mv = viewMatrix * wp;
      vFogDepth = -mv.z;
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uDusk;
    uniform float uNight;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    varying vec3 vWorld;
    varying float vPath;
    varying float vFogDepth;

    float h21(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    float vn(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
        mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }

    void main() {
      float n1 = vn(vWorld.xz * 0.22);
      float n2 = vn(vWorld.xz * 1.15);
      vec3 deepMoss = pow(vec3(0.09, 0.17, 0.05), vec3(2.2));
      vec3 meadow   = pow(vec3(0.18, 0.30, 0.09), vec3(2.2));
      vec3 pathCol  = pow(vec3(0.22, 0.33, 0.12), vec3(2.2));

      vec3 col = mix(deepMoss, meadow, n1 * 0.72 + n2 * 0.28);
      col = mix(col, pathCol, vPath * 0.82);

      float centerAO = smoothstep(0.5, 4.5, length(vWorld.xz));
      col *= mix(0.52, 1.0, centerAO);

      float distHint = smoothstep(14.0, 56.0, length(vWorld.xz));
      float pPatch = vn(vWorld.xz * 0.09 + 3.2);
      vec3 hintWarm = pow(mix(vec3(0.46, 0.24, 0.20), vec3(0.52, 0.42, 0.18), pPatch), vec3(2.2));
      col = mix(col, hintWarm, distHint * 0.28 * (1.0 - vPath));

      vec3 goldenTint = vec3(1.16, 0.90, 0.64);
      vec3 sunsetTint = vec3(1.00, 0.56, 0.48);
      vec3 nightTint  = vec3(0.18, 0.24, 0.24);
      vec3 lightTint = mix(goldenTint, sunsetTint, uDusk);
      lightTint = mix(lightTint, nightTint, uNight);
      col *= lightTint;

      float fogFactor = 1.0 - exp(-pow(vFogDepth * uFogDensity, 1.85));
      col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const groundMesh = new THREE.Mesh(groundGeo, groundMat);
scene.add(groundMesh);

// ---------------------------------------------------------------------------
// Instanced 3D Curved Grass Blades (slim & naturally swaying)
// ---------------------------------------------------------------------------
function createGrassBladeGeometry() {
  const geo = new THREE.BufferGeometry();
  const segs = 4;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const width = (1 - Math.pow(t, 1.25)) * 0.0115;
    const y = t;
    const bend = t * t * 0.22;
    positions.push(-width, y, bend);
    positions.push(width, y, bend);
    uvs.push(0, t, 1, t);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const grassMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  uniforms: {
    uWindTime: sharedUniforms.uWindTime,
    uWindStrength: sharedUniforms.uWindStrength,
    uDusk: sharedUniforms.uDusk,
    uNight: sharedUniforms.uNight,
    uSunDir: sharedUniforms.uSunDir,
    uFogColor: sharedUniforms.uFogColor,
    uFogDensity: sharedUniforms.uFogDensity,
  },
  vertexShader: /* glsl */ `
    attribute vec4 aInstance;
    attribute vec3 aParams;
    uniform float uWindTime;
    uniform float uWindStrength;
    varying float vT;
    varying float vSeed;
    varying float vFogDepth;
    varying vec3 vWorldPos;

    void main() {
      float t = uv.y;
      vT = t;
      vSeed = aParams.z;
      float h = aParams.x;
      float lean = aParams.y;

      // Smoothly clear blades very close to the camera lens while exploring
      float camDist = length(cameraPosition - aInstance.xyz);
      float lensClear = smoothstep(0.65, 1.65, camDist);

      vec3 p = position;
      p.x *= mix(0.75, 1.3, fract(aParams.z * 7.13));
      p.y *= h * mix(0.18, 1.0, lensClear);
      p.z = p.z * h * (0.55 + lean * 1.4) * mix(0.22, 1.0, lensClear);

      float c = cos(aInstance.w);
      float s = sin(aInstance.w);
      vec3 rot = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);

      vec3 wp = aInstance.xyz + rot;
      float wave = sin(uWindTime * 1.45 + aInstance.x * 0.48 + aInstance.z * 0.36 + aParams.z * 6.28)
                 + 0.45 * sin(uWindTime * 2.65 + aInstance.x * 1.1 - aInstance.z * 0.8);
      float bendAmt = t * t * (0.055 + 0.08 * h) * uWindStrength;
      wp.x += wave * bendAmt;
      wp.z += wave * bendAmt * 0.52;

      vWorldPos = wp;
      vec4 mv = viewMatrix * vec4(wp, 1.0);
      vFogDepth = -mv.z;
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uDusk;
    uniform float uNight;
    uniform vec3 uSunDir;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    varying float vT;
    varying float vSeed;
    varying float vFogDepth;
    varying vec3 vWorldPos;

    void main() {
      vec3 rootDeep = pow(vec3(0.08, 0.16, 0.04), vec3(2.2));
      vec3 freshTip = pow(vec3(0.26, 0.50, 0.13), vec3(2.2));
      vec3 yellowTip = pow(vec3(0.42, 0.54, 0.16), vec3(2.2));
      vec3 strawTip = pow(vec3(0.56, 0.48, 0.22), vec3(2.2));

      vec3 tipCol = mix(freshTip, yellowTip, smoothstep(0.18, 0.72, vSeed));
      tipCol = mix(tipCol, strawTip, smoothstep(0.84, 1.0, vSeed) * 0.85);
      vec3 col = mix(rootDeep, tipCol, smoothstep(0.0, 0.92, vT));
      col *= mix(0.38, 1.06, vT);

      vec3 viewDir = normalize(cameraPosition - vWorldPos);
      float sss = pow(clamp(dot(viewDir, -normalize(uSunDir)), 0.0, 1.0), 2.5);
      vec3 sunWarm = mix(vec3(1.14, 0.88, 0.58), vec3(1.02, 0.52, 0.44), uDusk);
      col *= mix(sunWarm, vec3(0.16, 0.24, 0.23), uNight);
      col += pow(mix(vec3(0.65, 0.52, 0.18), vec3(0.72, 0.34, 0.22), uDusk), vec3(2.2)) * sss * vT * 0.55 * (1.0 - uNight);

      float moonRim = smoothstep(0.55, 1.0, vT) * uNight;
      col += pow(vec3(0.24, 0.38, 0.30), vec3(2.2)) * moonRim * (0.45 + 0.55 * vSeed);

      float fogFactor = 1.0 - exp(-pow(vFogDepth * uFogDensity, 1.85));
      col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

function buildGrassField() {
  const rng = mulberry32(421337);
  const heroCount = 32000;
  const meadowCount = 24000;
  const total = heroCount + meadowCount;

  const instGeo = new THREE.InstancedBufferGeometry();
  const base = createGrassBladeGeometry();
  instGeo.setAttribute("position", base.attributes.position);
  instGeo.setAttribute("uv", base.attributes.uv);
  instGeo.setIndex(base.index);

  const aInst = new Float32Array(total * 4);
  const aParam = new Float32Array(total * 3);

  let idx = 0;
  const tufts = 1800;
  const perTuft = Math.floor(heroCount / tufts);
  for (let t = 0; t < tufts; t++) {
    const angle = rng() * Math.PI * 2;
    const rad = Math.pow(rng(), 0.72) * 8.4;
    const tx = Math.cos(angle) * rad;
    const tz = Math.sin(angle) * rad;
    const ty = terrainHeight(tx, tz);
    const tuftH = 0.40 + rng() * 0.48;
    for (let b = 0; b < perTuft && idx < heroCount; b++) {
      const oa = rng() * Math.PI * 2;
      const or = rng() * 0.26;
      const x = tx + Math.cos(oa) * or;
      const z = tz + Math.sin(oa) * or;
      aInst[idx * 4 + 0] = x;
      aInst[idx * 4 + 1] = terrainHeight(x, z) - 0.02;
      aInst[idx * 4 + 2] = z;
      aInst[idx * 4 + 3] = rng() * Math.PI * 2;
      aParam[idx * 3 + 0] = tuftH * (0.58 + rng() * 0.62);
      aParam[idx * 3 + 1] = 0.14 + rng() * 0.68;
      aParam[idx * 3 + 2] = rng();
      idx++;
    }
  }
  while (idx < total) {
    const angle = rng() * Math.PI * 2;
    const rad = 5.5 + Math.pow(rng(), 0.78) * 34.0;
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    const pm = pathMask(x, z);
    aInst[idx * 4 + 0] = x;
    aInst[idx * 4 + 1] = terrainHeight(x, z) - 0.03;
    aInst[idx * 4 + 2] = z;
    aInst[idx * 4 + 3] = rng() * Math.PI * 2;
    aParam[idx * 3 + 0] = (0.46 + rng() * 0.62) * lerp(1.0, 0.36, pm);
    aParam[idx * 3 + 1] = 0.22 + rng() * 0.65;
    aParam[idx * 3 + 2] = rng();
    idx++;
  }

  instGeo.setAttribute("aInstance", new THREE.InstancedBufferAttribute(aInst, 4));
  instGeo.setAttribute("aParams", new THREE.InstancedBufferAttribute(aParam, 3));
  instGeo.instanceCount = total;

  const mesh = new THREE.Mesh(instGeo, grassMat);
  mesh.frustumCulled = false;
  return mesh;
}
scene.add(buildGrassField());

// ---------------------------------------------------------------------------
// Photorealistic Flower Atlas System (+ expandable user planting slots!)
// ---------------------------------------------------------------------------
function makeFlowerMaterial(dayTex, nightTex) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDayAtlas: { value: dayTex },
      uNightAtlas: { value: nightTex },
      uTime: sharedUniforms.uTime,
      uWindTime: sharedUniforms.uWindTime,
      uWindStrength: sharedUniforms.uWindStrength,
      uDusk: sharedUniforms.uDusk,
      uNight: sharedUniforms.uNight,
      uFogColor: sharedUniforms.uFogColor,
      uFogDensity: sharedUniforms.uFogDensity,
    },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 aPosScale;
      attribute vec4 aMeta;
      uniform float uWindTime;
      uniform float uWindStrength;
      varying vec2 vUv;
      varying float vSlot;
      varying float vSeed;
      varying float vLocalY;
      varying float vFogDepth;

      void main() {
        vUv = uv;
        vSlot = aMeta.x;
        vSeed = aMeta.y;
        vLocalY = uv.y;

        float scale = aPosScale.w;
        float tilt = aMeta.z;
        float anchorBottom = aMeta.w;

        vec3 center = aPosScale.xyz;
        vec3 toCam = cameraPosition - center;
        vec3 forward = normalize(vec3(toCam.x, toCam.y * 0.42, toCam.z));
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), forward));
        vec3 up = normalize(cross(forward, right));

        float ct = cos(tilt);
        float st = sin(tilt);
        vec2 p = position.xy * scale;
        if (anchorBottom > 0.5) p.y += scale * 0.46;
        vec2 tilted = vec2(p.x * ct - p.y * st, p.x * st + p.y * ct);

        float swayAmt = (anchorBottom > 0.5 ? uv.y * uv.y : (0.35 + uv.y * 0.65)) * 0.048 * scale * uWindStrength;
        float gust = sin(uWindTime * 1.25 + center.x * 0.55 + center.z * 0.4 + vSeed * 6.2831);
        tilted.x += gust * swayAmt;

        vec3 worldPos = center + right * tilted.x + up * tilted.y;
        vec4 mv = viewMatrix * vec4(worldPos, 1.0);
        vFogDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDayAtlas;
      uniform sampler2D uNightAtlas;
      uniform float uTime;
      uniform float uDusk;
      uniform float uNight;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying float vSlot;
      varying float vSeed;
      varying float vLocalY;
      varying float vFogDepth;

      void main() {
        float colIdx = mod(floor(vSlot + 0.5), 4.0);
        float rowIdx = floor((floor(vSlot + 0.5)) / 4.0);
        vec2 uvAtlas = (vec2(colIdx, 3.0 - rowIdx) + vUv) * 0.25;

        vec4 daySample = texture2D(uDayAtlas, uvAtlas);
        if (daySample.a < 0.42) discard;

        vec4 nightSample = texture2D(uNightAtlas, uvAtlas);

        vec3 goldenGrade = mix(vec3(1.04, 0.90, 0.78), vec3(1.06, 0.62, 0.56), uDusk);
        float shadeVar = 0.88 + 0.20 * fract(vSeed * 17.3);
        vec3 dayCol = daySample.rgb * goldenGrade * shadeVar;
        dayCol *= mix(0.68, 1.04, smoothstep(0.05, 0.62, vLocalY));

        float k = smoothstep(0.0, 1.0, (uNight - 0.12 - vSeed * 0.44) / 0.28);
        float pulse = 0.94 + 0.10 * sin(uTime * 1.4 + vSeed * 25.0);
        vec3 nightCol = nightSample.rgb * (0.98 + 0.18 * smoothstep(0.45, 1.0, uNight)) * pulse;
        vec3 col = mix(dayCol, nightCol, k);

        float fogMul = mix(1.0, 0.70, uNight);
        float fogFactor = 1.0 - exp(-pow(vFogDepth * uFogDensity * fogMul, 1.85));
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.92));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

let flowerGeo = null;
let flowerBaseCount = 0;
let plantedCount = 0;
const MAX_PLANTABLE = 400;

function buildFlowerInstances(dayTex, nightTex) {
  const rng = mulberry32(99021);
  const items = [];
  const pushFlower = (x, y, z, scale, slot, tilt, seed) => {
    items.push({ x, y, z, scale, slot, tilt, seed, anchorBottom: SLOT_ANCHOR_BOTTOM[slot] ? 1.0 : 0.0 });
  };

  // Curated hero bouquet
  const heroCurated = [
    [-0.22, 0.48,  1.28, 0.80, 0,  0.04],
    [ 0.56, 0.42,  1.12, 0.78, 3, -0.05],
    [-0.88, 0.45,  1.05, 0.74, 2,  0.06],
    [ 1.08, 0.50,  0.66, 0.80, 1, -0.08],
    [-1.25, 0.44,  0.48, 0.74, 6,  0.05],
    [ 0.16, 0.24,  1.54, 0.68, 4, -0.03],
    [-0.60, 0.28,  1.56, 0.70, 10, 0.04],
    [ 1.40, 0.28,  1.18, 0.70, 7, -0.04],
    [-1.44, 0.28,  1.16, 0.70, 5,  0.06],
    [ 0.86, 0.20,  1.58, 0.68, 9,  0.14],
    [-0.96, 0.22,  1.46, 0.66, 8, -0.07],
    [ 0.06, 0.60,  0.52, 0.82, 15,  0.02],
    [-0.58, 0.56,  0.42, 0.76, 2,  -0.06],
    [ 0.62, 0.60,  0.34, 0.78, 0,   0.05],
    [ 0.02, 0.52,  0.94, 0.70, 2,  -0.04],
    [-0.35, 0.66, -0.10, 0.78, 1,   0.04],
    [ 0.45, 0.62, -0.22, 0.74, 3,  -0.04],
    [ 1.02, 0.58, -0.16, 0.78, 0,  -0.05],
    [-0.98, 0.58, -0.26, 0.80, 15,  0.06],
    [-0.08, 0.44, -0.58, 0.82, 6,  -0.02],
    [ 0.72, 0.44, -0.68, 0.76, 7,   0.05],
    [-0.65, 0.46, -0.68, 0.78, 10, -0.05],
    [ 1.48, 0.46,  0.12, 0.74, 5,   0.08],
    [-1.56, 0.46,  0.08, 0.74, 4,  -0.08],
    [ 1.32, 0.34, -0.55, 0.74, 9,  -0.16],
    [-1.25, 0.34, -0.52, 0.72, 9,   0.18],
  ];
  for (const [x, y, z, s, slot, tilt] of heroCurated) {
    pushFlower(x, terrainHeight(x, z) + y, z, s, slot, tilt, 0.04 + rng() * 0.45);
  }

  const heroPool = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  const heroWeights = [1.5, 1.4, 1.35, 1.25, 1.3, 1.0, 0.85, 0.95, 1.0, 1.15, 0.85, 0.65, 0.75, 0.6, 0.7, 1.3];
  const wSum = heroWeights.reduce((a, b) => a + b, 0);
  const pickWeighted = () => {
    let r = rng() * wSum;
    for (let i = 0; i < heroPool.length; i++) {
      r -= heroWeights[i];
      if (r <= 0) return heroPool[i];
    }
    return 0;
  };

  for (let i = 0; i < 660; i++) {
    const angle = rng() * Math.PI * 2;
    const rad = 0.85 + Math.pow(rng(), 0.72) * 8.6;
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    if (pathMask(x, z) > 0.62 && rng() < 0.88) continue;
    const slot = pickWeighted();
    const ty = terrainHeight(x, z);
    const isStem = SLOT_ANCHOR_BOTTOM[slot];
    const scale = (0.46 + rng() * 0.42) * (rad < 3.2 ? 1.02 : 0.95 + rng() * 0.25);
    pushFlower(x, ty + (isStem ? 0.04 + rng() * 0.14 : 0.26 + rng() * 0.34), z, scale, slot, (rng() - 0.5) * 0.3, rng());
  }

  const patchSlots = [12, 11, 1, 15, 13, 14, 4, 2, 3, 0];
  for (let i = 0; i < 3650; i++) {
    const angle = rng() * Math.PI * 2;
    const rad = 7.2 + Math.pow(rng(), 0.68) * 52.0;
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    if (pathMask(x, z) > 0.38) continue;
    const wx = x * 0.095 + Math.sin(z * 0.07) * 0.85;
    const wz = z * 0.095 + Math.cos(x * 0.07) * 0.85;
    const pn = fbm(wx + 4.3, wz - 2.1);
    const pn2 = fbm(wx * 1.4 - 9.0, wz * 1.4 + 6.5);
    const patchIdx = Math.floor(((pn * 0.72 + pn2 * 0.28) * patchSlots.length * 1.35)) % patchSlots.length;
    const slot = rng() < 0.82 ? patchSlots[patchIdx] : pickWeighted();
    const ty = terrainHeight(x, z);
    const isStem = SLOT_ANCHOR_BOTTOM[slot];
    const scale = 0.46 + rng() * 0.40 + smoothstep(20, 54, rad) * 0.28;
    pushFlower(x, ty + (isStem ? 0.05 + rng() * 0.16 : 0.24 + rng() * 0.28), z, scale, slot, (rng() - 0.5) * 0.3, rng());
  }

  flowerBaseCount = items.length;
  const capacity = flowerBaseCount + MAX_PLANTABLE;

  flowerGeo = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1);
  flowerGeo.setAttribute("position", plane.attributes.position);
  flowerGeo.setAttribute("uv", plane.attributes.uv);
  flowerGeo.setIndex(plane.index);

  const aPosScale = new Float32Array(capacity * 4);
  const aMeta = new Float32Array(capacity * 4);
  for (let i = 0; i < flowerBaseCount; i++) {
    const it = items[i];
    aPosScale[i * 4 + 0] = it.x;
    aPosScale[i * 4 + 1] = it.y;
    aPosScale[i * 4 + 2] = it.z;
    aPosScale[i * 4 + 3] = it.scale;
    aMeta[i * 4 + 0] = it.slot;
    aMeta[i * 4 + 1] = it.seed;
    aMeta[i * 4 + 2] = it.tilt;
    aMeta[i * 4 + 3] = it.anchorBottom;
  }

  flowerGeo.setAttribute("aPosScale", new THREE.InstancedBufferAttribute(aPosScale, 4));
  flowerGeo.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
  flowerGeo.instanceCount = flowerBaseCount;

  const mesh = new THREE.Mesh(flowerGeo, makeFlowerMaterial(dayTex, nightTex));
  mesh.frustumCulled = false;
  return mesh;
}

function plantFlowerAt(x, z, slotChoice) {
  if (!flowerGeo || plantedCount >= MAX_PLANTABLE) return;
  const idx = flowerBaseCount + plantedCount;
  const slot = slotChoice >= 0 ? slotChoice : Math.floor(Math.random() * 16);
  const isStem = SLOT_ANCHOR_BOTTOM[slot];
  const scale = 0.62 + Math.random() * 0.30;
  const y = terrainHeight(x, z) + (isStem ? 0.06 : 0.32);

  const ps = flowerGeo.attributes.aPosScale.array;
  const mt = flowerGeo.attributes.aMeta.array;
  ps[idx * 4 + 0] = x;
  ps[idx * 4 + 1] = y;
  ps[idx * 4 + 2] = z;
  ps[idx * 4 + 3] = scale;

  mt[idx * 4 + 0] = slot;
  mt[idx * 4 + 1] = Math.random();
  mt[idx * 4 + 2] = (Math.random() - 0.5) * 0.24;
  mt[idx * 4 + 3] = isStem ? 1.0 : 0.0;

  flowerGeo.attributes.aPosScale.needsUpdate = true;
  flowerGeo.attributes.aMeta.needsUpdate = true;
  plantedCount++;
  flowerGeo.instanceCount = flowerBaseCount + plantedCount;
  plantedCountEl.textContent = String(plantedCount);
}

// ---------------------------------------------------------------------------
// Fireflies, Hearts & Cursive Sky Writing ("for you" or custom text)
// ---------------------------------------------------------------------------
function sampleTextPoints(text, maxPoints = 1280) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 360;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  const fontSize = Math.min(220, Math.floor(860 / Math.max(4, text.length * 0.62)));
  ctx.font = `${fontSize}px "Great Vibes", "Brush Script MT", cursive`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(text, c.width / 2, c.height / 2 + 6);

  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  const hits = [];
  for (let y = 0; y < c.height; y += 2) {
    for (let x = 0; x < c.width; x += 2) {
      if (data[(y * c.width + x) * 4 + 3] > 110) hits.push([x, y]);
    }
  }
  if (!hits.length) return [];

  const rng = mulberry32(7733);
  const out = [];
  for (let i = 0; i < maxPoints; i++) {
    const p = hits[Math.floor(rng() * hits.length)];
    out.push([
      ((p[0] + (rng() - 0.5) * 2.0) / c.width - 0.5) * 8.6,
      -((p[1] + (rng() - 0.5) * 2.0) / c.height - 0.5) * 3.05,
    ]);
  }
  return out;
}

function sampleHeartCurve(count, cx, cy, scale, rotZ = 0) {
  const pts = [];
  const cr = Math.cos(rotZ);
  const sr = Math.sin(rotZ);
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2;
    const hx = 16 * Math.pow(Math.sin(t), 3);
    const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    const lx = (hx / 16) * scale;
    const ly = (hy / 16) * scale;
    pts.push([cx + lx * cr - ly * sr, cy + lx * sr + ly * cr]);
  }
  return pts;
}

const FIREFLY_COUNT = 2400;
let fireflyGeo = null;
const fireflyTargets = new Float32Array(FIREFLY_COUNT * 3);
const SKY_WRITING_CENTER = new THREE.Vector3(0.0, 2.85, -5.6);

const HEART_SPECS = [
  { cx: -3.25, cy: 3.15, scale: 0.72, rot: -0.08, count: 80 },
  { cx:  0.88, cy: 3.15, scale: 0.66, rot:  0.07, count: 72 },
  { cx: -4.25, cy: 0.55, scale: 0.44, rot: -0.14, count: 52 },
  { cx: -4.05, cy: -0.58, scale: 0.50, rot: 0.08, count: 56 },
  { cx:  3.95, cy: 0.30, scale: 0.58, rot:  0.12, count: 64 },
  { cx: -1.95, cy: -1.25, scale: 0.46, rot: -0.05, count: 54 },
  { cx:  2.28, cy: -1.30, scale: 0.50, rot:  0.06, count: 56 },
];

function computeFireflyTargets(messageText) {
  const textPts = sampleTextPoints(messageText || "for you", 1280);
  const all2D = [...textPts];
  for (const h of HEART_SPECS) all2D.push(...sampleHeartCurve(h.count, h.cx, h.cy, h.scale, h.rot));
  const rng = mulberry32(314159);
  for (let i = 0; i < FIREFLY_COUNT; i++) {
    if (i < all2D.length) {
      fireflyTargets[i * 3 + 0] = SKY_WRITING_CENTER.x + all2D[i][0];
      fireflyTargets[i * 3 + 1] = SKY_WRITING_CENTER.y + all2D[i][1];
      fireflyTargets[i * 3 + 2] = SKY_WRITING_CENTER.z + (rng() - 0.5) * 0.42;
    } else {
      const ang = rng() * Math.PI * 2;
      const rad = 1.6 + rng() * 14.0;
      fireflyTargets[i * 3 + 0] = Math.cos(ang) * rad;
      fireflyTargets[i * 3 + 1] = 0.6 + rng() * 6.8;
      fireflyTargets[i * 3 + 2] = Math.sin(ang) * rad - 2.0;
    }
  }
  if (fireflyGeo && fireflyGeo.attributes.aTarget) {
    fireflyGeo.attributes.aTarget.array.set(fireflyTargets);
    fireflyGeo.attributes.aTarget.needsUpdate = true;
  }
}

const fireflyUniforms = {
  uTime: sharedUniforms.uTime,
  uForm: { value: 0 },
  uNight: sharedUniforms.uNight,
  uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
};

function buildFireflies() {
  const rng = mulberry32(202612);
  fireflyGeo = new THREE.BufferGeometry();
  const starts = new Float32Array(FIREFLY_COUNT * 3);
  const seeds = new Float32Array(FIREFLY_COUNT);
  const roles = new Float32Array(FIREFLY_COUNT);
  for (let i = 0; i < FIREFLY_COUNT; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = Math.pow(rng(), 0.72) * 16.5;
    starts[i * 3 + 0] = Math.cos(ang) * rad;
    starts[i * 3 + 1] = 0.35 + rng() * 5.2;
    starts[i * 3 + 2] = Math.sin(ang) * rad;
    seeds[i] = rng();
    roles[i] = i < 1714 ? 1.0 : 0.0;
  }
  computeFireflyTargets("for you");

  fireflyGeo.setAttribute("position", new THREE.BufferAttribute(starts, 3));
  fireflyGeo.setAttribute("aStart", new THREE.BufferAttribute(starts, 3));
  fireflyGeo.setAttribute("aTarget", new THREE.BufferAttribute(fireflyTargets, 3));
  fireflyGeo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
  fireflyGeo.setAttribute("aRole", new THREE.BufferAttribute(roles, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: fireflyUniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aStart;
      attribute vec3 aTarget;
      attribute float aSeed;
      attribute float aRole;
      uniform float uTime;
      uniform float uForm;
      uniform float uNight;
      uniform float uPixelRatio;
      varying float vAlpha;
      varying float vWarm;
      varying float vRole;

      void main() {
        vRole = aRole;
        float delay = (1.0 - aSeed) * 0.28 + (aTarget.x + 5.0) * 0.022;
        float f = smoothstep(0.0, 1.0, (uForm * 1.48 - delay) / 0.78);
        float ease = f * f * (3.0 - 2.0 * f);

        vec3 drift = aStart;
        drift.x += sin(uTime * 0.48 + aSeed * 19.0) * 1.15;
        drift.y += sin(uTime * 0.72 + aSeed * 27.0) * 0.55;
        drift.z += cos(uTime * 0.44 + aSeed * 13.0) * 1.15;

        float arc = sin(ease * 3.14159);
        vec3 pos = mix(drift, aTarget, ease * aRole);
        if (aRole > 0.5) {
          pos.y += arc * (0.8 + aSeed * 1.4);
          pos.x += sin(ease * 6.283 + aSeed * 12.0) * arc * 0.45;
          pos.x += sin(uTime * 1.6 + aSeed * 31.0) * 0.015 * ease;
          pos.y += cos(uTime * 1.3 + aSeed * 23.0) * 0.018 * ease;
        } else {
          pos.y += uNight * 1.45;
        }

        vec4 mv = viewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;

        float twinkle = 0.65 + 0.35 * sin(uTime * (2.6 + aSeed * 4.5) + aSeed * 42.0);
        float daySize = 3.6 + aSeed * 3.2;
        float msgSize = 6.2 + aSeed * 3.0;
        float ambSize = 5.2 + aSeed * 5.0;
        float baseSize = aRole > 0.5 ? mix(daySize, msgSize, ease) : mix(daySize, ambSize, uNight);
        gl_PointSize = clamp(baseSize * uPixelRatio * (11.0 / max(-mv.z, 2.0)), 1.6, 16.0);

        float daySparkle = 0.14 + 0.52 * smoothstep(0.32, 0.92, uNight);
        vAlpha = twinkle * mix(daySparkle, 0.95, ease * aRole);
        vWarm = aSeed;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      varying float vWarm;
      varying float vRole;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float core = exp(-d * d * 48.0);
        float halo = exp(-d * d * 12.0) * 0.36;
        vec3 gold = pow(vec3(1.0, 0.86, 0.64), vec3(2.2));
        vec3 rose = pow(vec3(1.0, 0.66, 0.84), vec3(2.2));
        vec3 col = mix(gold, rose, smoothstep(0.25, 0.85, vWarm));
        if (vRole > 0.5) col = mix(col, vec3(1.0, 0.88, 0.92), core * 0.55);
        gl_FragColor = vec4(col * 1.12, (core + halo) * vAlpha);
      }
    `,
  });
  const pts = new THREE.Points(fireflyGeo, mat);
  pts.frustumCulled = false;
  return pts;
}
scene.add(buildFireflies());

// Soft drifting meadow petals
function buildFloatingPetals() {
  const count = 85;
  const rng = mulberry32(55123);
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3 + 0] = (rng() - 0.5) * 18;
    pos[i * 3 + 1] = 0.6 + rng() * 12;
    pos[i * 3 + 2] = (rng() - 0.5) * 18;
    seed[i] = rng();
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uWindTime: sharedUniforms.uWindTime,
      uNight: sharedUniforms.uNight,
      uPixelRatio: fireflyUniforms.uPixelRatio,
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uWindTime;
      uniform float uPixelRatio;
      varying float vSeed;
      void main() {
        vSeed = aSeed;
        vec3 p = position;
        p.x += sin(uWindTime * 0.35 + aSeed * 18.0) * 1.6;
        p.z += cos(uWindTime * 0.28 + aSeed * 11.0) * 1.2;
        p.y = mod(p.y - uWindTime * (0.28 + aSeed * 0.22), 12.0) + 0.4;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((6.5 + aSeed * 7.0) * uPixelRatio * (10.0 / max(-mv.z, 1.5)), 2.0, 16.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      varying float vSeed;
      void main() {
        vec2 u = gl_PointCoord - 0.5;
        u.x *= 1.45;
        float d = length(u);
        if (d > 0.45) discard;
        vec3 col = pow(mix(vec3(0.96, 0.52, 0.62), vec3(0.75, 0.58, 0.94), vSeed), vec3(2.2));
        col *= mix(1.0, 0.5, uNight);
        gl_FragColor = vec4(col, smoothstep(0.45, 0.12, d) * 0.72 * (1.0 - uNight * 0.45));
      }
    `,
  });
  return new THREE.Points(geo, mat);
}
scene.add(buildFloatingPetals());

// ---------------------------------------------------------------------------
// Interactive State (100% USER CONTROLLED by default!)
// ---------------------------------------------------------------------------
let timeOfDay = 0.06;        // 0 = golden hour, 0.4 = sunset, 1 = full night
let targetTimeOfDay = 0.06;
let firefliesOn = false;
let fireflyFormCurrent = 0;
let windStrength = 1.0;
let plantMode = false;
let selectedSlot = -1;       // -1 = random mixed flowers
let tourOn = false;
let tourPhase = 0;

// Smooth camera goal animation (e.g. Reset or looking up at sky writing)
let camGoalPos = null;
let camGoalTarget = null;

// WASD / Arrow free walking
const keys = new Set();
window.addEventListener("keydown", (e) => {
  if (document.activeElement === msgInput) return;
  keys.add(e.code);
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
    cancelTourAndGoals();
  }
});
window.addEventListener("keyup", (e) => keys.delete(e.code));

function cancelTourAndGoals() {
  if (tourOn) {
    tourOn = false;
    btnTour.classList.remove("active");
  }
  camGoalPos = null;
  camGoalTarget = null;
}

controls.addEventListener("start", () => {
  cancelTourAndGoals();
  document.body.classList.add("hint-hidden");
});

// Raycasting for Click-to-Plant mode
const raycaster = new THREE.Raycaster();
const ptrNdc = new THREE.Vector2();
let ptrDownX = 0;
let ptrDownY = 0;

canvas.addEventListener("pointerdown", (e) => {
  ptrDownX = e.clientX;
  ptrDownY = e.clientY;
});

canvas.addEventListener("pointerup", (e) => {
  if (!plantMode) return;
  if (Math.hypot(e.clientX - ptrDownX, e.clientY - ptrDownY) > 6) return;
  ptrNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  ptrNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(ptrNdc, camera);
  const hits = raycaster.intersectObject(groundMesh);
  if (hits.length > 0) {
    const p = hits[0].point;
    plantFlowerAt(p.x, p.z, selectedSlot);
  }
});

// ---------------------------------------------------------------------------
// Time-of-Day Visuals & Clock
// ---------------------------------------------------------------------------
const cGoldenFog = new THREE.Color("#e8b88c");
const cSunsetFog = new THREE.Color("#e37360");
const cNightFog  = new THREE.Color("#2b2c3d");
const tmpCol = new THREE.Color();

function applyTimeOfDay(tod) {
  const dusk = smoothstep(0.08, 0.44, tod);
  const night = smoothstep(0.42, 0.86, tod);
  const moonRise = smoothstep(0.48, 0.92, tod);

  sharedUniforms.uDusk.value = dusk;
  sharedUniforms.uNight.value = night;
  sharedUniforms.uMoonRise.value = moonRise;

  tmpCol.copy(cGoldenFog).lerp(cSunsetFog, dusk).lerp(cNightFog, night);
  sharedUniforms.uFogColor.value.copy(tmpCol);
  scene.background.copy(tmpCol);
  sharedUniforms.uFogDensity.value = lerp(0.016, 0.019, dusk) * (1 - night) + 0.014 * night;
  sharedUniforms.uSunDir.value.set(-0.30, lerp(0.24, 0.01, dusk), -0.92).normalize();

  bloomPass.strength = lerp(0.08, 0.24, night);
  renderer.toneMappingExposure = lerp(1.03, 1.00, night);

  const totalMin = Math.round(lerp(18 * 60 + 30, 20 * 60 + 55, tod));
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  clockTimeEl.textContent = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  const isMoon = totalMin >= 19 * 60 + 38;
  iconSunEl.style.display = isMoon ? "none" : "block";
  iconMoonEl.style.display = isMoon ? "block" : "none";

  // Highlight nearest preset button
  let bestIdx = 0;
  let bestDiff = 9;
  presetBtns.forEach((b, i) => {
    const d = Math.abs(Number(b.dataset.tod) - tod);
    if (d < bestDiff) {
      bestDiff = d;
      bestIdx = i;
    }
  });
  presetBtns.forEach((b, i) => b.classList.toggle("active", i === bestIdx));
}

// ---------------------------------------------------------------------------
// Wire Up Interactive Controls
// ---------------------------------------------------------------------------
timeSlider.addEventListener("input", () => {
  targetTimeOfDay = Number(timeSlider.value) / 1000;
});

presetBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    targetTimeOfDay = Number(btn.dataset.tod);
    timeSlider.value = Math.round(targetTimeOfDay * 1000);
  });
});

windSlider.addEventListener("input", () => {
  windStrength = Number(windSlider.value) / 100;
  sharedUniforms.uWindStrength.value = windStrength;
});

function setFireflies(on, autoFrameSky = false) {
  firefliesOn = on;
  btnFireflies.classList.toggle("active", on);
  if (on && targetTimeOfDay < 0.72) {
    targetTimeOfDay = 0.96;
    timeSlider.value = 960;
  }
  if (on && autoFrameSky && !tourOn) {
    camGoalPos = new THREE.Vector3(0.0, 0.96, 3.85);
    camGoalTarget = new THREE.Vector3(0.0, 1.56, -2.0);
  }
}

btnFireflies.addEventListener("click", () => {
  setFireflies(!firefliesOn, !firefliesOn);
});

btnText.addEventListener("click", () => {
  const open = !msgModal.hidden;
  msgModal.hidden = open;
  plantBar.hidden = true;
  if (plantMode) {
    plantMode = false;
    btnPlant.classList.remove("active");
    document.body.classList.remove("plant-mode");
  }
  if (!open) msgInput.focus();
});

msgPresetBtns.forEach((b) => {
  b.addEventListener("click", () => {
    msgInput.value = b.dataset.msg;
    computeFireflyTargets(msgInput.value);
    setFireflies(true, true);
    msgModal.hidden = true;
  });
});

msgModal.addEventListener("submit", (e) => {
  e.preventDefault();
  computeFireflyTargets(msgInput.value.trim() || "for you");
  setFireflies(true, true);
  msgModal.hidden = true;
});

btnPlant.addEventListener("click", () => {
  plantMode = !plantMode;
  btnPlant.classList.toggle("active", plantMode);
  plantBar.hidden = !plantMode;
  document.body.classList.toggle("plant-mode", plantMode);
  if (plantMode) msgModal.hidden = true;
});

speciesBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedSlot = Number(btn.dataset.slot);
    speciesBtns.forEach((b) => b.classList.toggle("active", b === btn));
  });
});

btnUndoPlant.addEventListener("click", () => {
  if (plantedCount <= 0 || !flowerGeo) return;
  plantedCount--;
  flowerGeo.instanceCount = flowerBaseCount + plantedCount;
  plantedCountEl.textContent = String(plantedCount);
});

btnTour.addEventListener("click", () => {
  tourOn = !tourOn;
  btnTour.classList.toggle("active", tourOn);
  camGoalPos = null;
  camGoalTarget = null;
});

btnReset.addEventListener("click", () => {
  cancelTourAndGoals();
  camGoalPos = HOME_POS.clone();
  camGoalTarget = HOME_TARGET.clone();
});

btnTogglePanel.addEventListener("click", () => {
  document.body.classList.toggle("panel-hidden");
  msgModal.hidden = true;
});

// ---------------------------------------------------------------------------
// Background Audio (extracted from the user's reference video, smooth loop)
// ---------------------------------------------------------------------------
let userMutedAudio = false;
let fadeAudioTimer = null;

function syncAudioUi() {
  const playing = bgAudio && !bgAudio.paused;
  btnMusic.classList.toggle("active", playing);
  svgSoundOn.style.display = playing ? "block" : "none";
  svgSoundOff.style.display = playing ? "none" : "block";
}

function fadeAudioTo(targetVol, durationMs = 750) {
  if (!bgAudio) return;
  clearInterval(fadeAudioTimer);
  const startVol = bgAudio.volume;
  const startTime = performance.now();
  fadeAudioTimer = setInterval(() => {
    const k = Math.min(1, (performance.now() - startTime) / durationMs);
    bgAudio.volume = Math.max(0, Math.min(1, lerp(startVol, targetVol, k)));
    if (k >= 1) {
      clearInterval(fadeAudioTimer);
      if (targetVol === 0) {
        bgAudio.pause();
        syncAudioUi();
      }
    }
  }, 30);
}

async function startBgAudio() {
  if (!bgAudio || userMutedAudio) return;
  try {
    if (bgAudio.paused) {
      bgAudio.volume = 0.02;
      await bgAudio.play();
      syncAudioUi();
      fadeAudioTo(0.75, 850);
    }
  } catch {
    // Browser blocked autoplay until first user gesture; listener below will start it
    syncAudioUi();
  }
}

function toggleBgAudio() {
  if (!bgAudio) return;
  if (bgAudio.paused) {
    userMutedAudio = false;
    startBgAudio();
  } else {
    userMutedAudio = true;
    fadeAudioTo(0, 320);
  }
}

btnMusic.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleBgAudio();
});

// Try starting immediately; if browser blocks autoplay, start on very first user interaction
const unlockAudioOnce = (e) => {
  if (e && e.target && e.target.closest && e.target.closest("#btn-music")) return;
  if (!userMutedAudio && bgAudio && bgAudio.paused) {
    startBgAudio();
  }
  window.removeEventListener("pointerdown", unlockAudioOnce);
  window.removeEventListener("keydown", unlockAudioOnce);
};
window.addEventListener("pointerdown", unlockAudioOnce, { passive: true });
window.addEventListener("keydown", unlockAudioOnce, { passive: true });

window.addEventListener("keydown", (e) => {
  if (document.activeElement === msgInput) return;
  if (e.key === "m" || e.key === "M") toggleBgAudio();
});

bgAudio.addEventListener("play", syncAudioUi);
bgAudio.addEventListener("pause", syncAudioUi);
syncAudioUi();
startBgAudio();

window.addEventListener("resize", () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.fov = camera.aspect < 1 ? 62 : 48;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  fireflyUniforms.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 2);
});

// Helper for automated screenshot verification
window.__gardenDebug = {
  setState({ tod, fireflies, pos, target, msg } = {}) {
    if (typeof msg === "string") computeFireflyTargets(msg);
    if (typeof tod === "number") {
      timeOfDay = targetTimeOfDay = tod;
      timeSlider.value = Math.round(tod * 1000);
      applyTimeOfDay(tod);
    }
    if (typeof fireflies === "boolean") {
      firefliesOn = fireflies;
      fireflyFormCurrent = fireflies ? 1 : 0;
      fireflyUniforms.uForm.value = fireflyFormCurrent;
      btnFireflies.classList.toggle("active", fireflies);
    }
    if (pos) camera.position.set(pos[0], pos[1], pos[2]);
    if (target) controls.target.set(target[0], target[1], target[2]);
    controls.update();
    composer.render();
  },
};

// ---------------------------------------------------------------------------
// Load Atlas Textures & Start Interactive Loop
// ---------------------------------------------------------------------------
function loadTex(url) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      url,
      (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = THREE.ClampToEdgeWrapping;
        t.wrapT = THREE.ClampToEdgeWrapping;
        t.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
        resolve(t);
      },
      undefined,
      reject
    );
  });
}

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _move = new THREE.Vector3();

async function init() {
  try {
    const [dayTex, nightTex] = await Promise.all([
      loadTex("./assets/atlas_day.webp"),
      loadTex("./assets/atlas_night.webp"),
      document.fonts ? document.fonts.ready : Promise.resolve(),
    ]);

    computeFireflyTargets(msgInput.value.trim() || "for you");
    // If opened with a customer order link (?id=...), load her custom sky message from Supabase
    const orderId = new URLSearchParams(location.search).get("id");
    if (orderId) {
      import("./supabase-config.js")
        .then((m) => m.fetchOrderBySlug(orderId))
        .then((order) => {
          if (order && order.sky_text) {
            msgInput.value = order.sky_text;
            computeFireflyTargets(order.sky_text);
          }
        })
        .catch(() => {});
    }
    scene.add(buildFlowerInstances(dayTex, nightTex));
    applyTimeOfDay(timeOfDay);
    loaderEl.classList.add("hidden");

    let last = performance.now();
    const animate = (now) => {
      requestAnimationFrame(animate);
      const dt = Math.min((now - last) * 0.001, 0.05);
      last = now;

      sharedUniforms.uTime.value += dt;
      sharedUniforms.uWindTime.value += dt * (0.45 + 0.55 * windStrength);

      // Smoothly glide time of day & firefly formation
      timeOfDay = lerp(timeOfDay, targetTimeOfDay, Math.min(1, dt * 3.8));
      applyTimeOfDay(timeOfDay);

      const ffTarget = firefliesOn ? 1 : 0;
      fireflyFormCurrent = lerp(fireflyFormCurrent, ffTarget, Math.min(1, dt * 1.6));
      fireflyUniforms.uForm.value = fireflyFormCurrent;

      // Keyboard WASD / Arrow walking across the meadow
      if (keys.size > 0 && !tourOn) {
        const speed = (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 6.5 : 3.2) * dt;
        camera.getWorldDirection(_fwd);
        _fwd.y = 0;
        if (_fwd.lengthSq() > 1e-5) _fwd.normalize();
        _right.crossVectors(_fwd, THREE.Object3D.DEFAULT_UP).normalize();
        _move.set(0, 0, 0);
        if (keys.has("KeyW") || keys.has("ArrowUp")) _move.add(_fwd);
        if (keys.has("KeyS") || keys.has("ArrowDown")) _move.sub(_fwd);
        if (keys.has("KeyD") || keys.has("ArrowRight")) _move.add(_right);
        if (keys.has("KeyA") || keys.has("ArrowLeft")) _move.sub(_right);
        if (_move.lengthSq() > 0) {
          _move.normalize().multiplyScalar(speed);
          camera.position.add(_move);
          controls.target.add(_move);
          const groundY = terrainHeight(camera.position.x, camera.position.z);
          if (camera.position.y < groundY + 0.55) {
            camera.position.y = groundY + 0.55;
          }
          // Keep within lush meadow bounds
          camera.position.x = Math.max(-42, Math.min(42, camera.position.x));
          camera.position.z = Math.max(-42, Math.min(42, camera.position.z));
          controls.target.x = Math.max(-42, Math.min(42, controls.target.x));
          controls.target.z = Math.max(-42, Math.min(42, controls.target.z));
        }
      }

      // Optional gentle auto-tour (OFF by default!)
      if (tourOn) {
        tourPhase += dt * 0.22;
        const rad = 4.0 + Math.sin(tourPhase * 0.6) * 1.1;
        camera.position.set(
          Math.sin(tourPhase) * rad,
          1.25 + Math.sin(tourPhase * 1.3) * 0.35,
          Math.cos(tourPhase) * rad
        );
        controls.target.set(0, 0.6 + (firefliesOn ? 0.55 : 0), firefliesOn ? -1.0 : 0.0);
      } else if (camGoalPos && camGoalTarget) {
        const k = Math.min(1, dt * 3.5);
        camera.position.lerp(camGoalPos, k);
        controls.target.lerp(camGoalTarget, k);
        if (camera.position.distanceTo(camGoalPos) < 0.03) {
          camGoalPos = null;
          camGoalTarget = null;
        }
      }

      controls.update();
      composer.render();
    };
    requestAnimationFrame(animate);
  } catch (err) {
    console.error("Failed to load garden:", err);
    loaderEl.querySelector(".loader-text").textContent = "gullar yuklanmadi — sahifani yangilang";
  }
}

init();

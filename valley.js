import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

// ---------------------------------------------------------------------------
// Config & Seeded PRNG
// ---------------------------------------------------------------------------
const HOME_POS = new THREE.Vector3(0.0, 2.05, 16.2);
const HOME_TARGET = new THREE.Vector3(0.0, 3.05, -24.0);
const DIVE_POS = new THREE.Vector3(0.0, -3.2, 10.5);
const DIVE_TARGET = new THREE.Vector3(0.0, -3.4, -14.0);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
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
  let v = 0, a = 0.5, f = 1;
  for (let i = 0; i < 4; i++) {
    v += a * vnoise(x * f, z * f);
    f *= 2.04;
    a *= 0.5;
  }
  return v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

// Gentle natural curving river width along Z
function riverCenterX(z) {
  return Math.sin(z * 0.036 + 0.25) * 2.2;
}

function riverHalfWidth(z) {
  return 7.6 + 1.4 * Math.sin(z * 0.05 + 1.0);
}

function bankHeight(x, z) {
  const cx = riverCenterX(z);
  const hw = riverHalfWidth(z);
  const dist = Math.abs(x - cx) - hw;
  if (dist <= 0) return -0.35;
  const slope = Math.pow(dist / 34.0, 1.38) * 10.5;
  const undul = (fbm(x * 0.09 + 4.1, z * 0.09 - 2.3) - 0.45) * 1.65 * smoothstep(0, 6, dist);
  return Math.max(0.02, slope + undul);
}

// ---------------------------------------------------------------------------
// DOM Refs
// ---------------------------------------------------------------------------
const canvas = document.getElementById("scene");
const loaderEl = document.getElementById("loader");
const timeSlider = document.getElementById("time-slider");
const presetBtns = Array.from(document.querySelectorAll(".pill-btn[data-tod]"));
const btnLanterns = document.getElementById("btn-lanterns");
const btnButterflies = document.getElementById("btn-butterflies");
const btnDive = document.getElementById("btn-dive");
const btnReveal = document.getElementById("btn-reveal");
const btnTour = document.getElementById("btn-tour");
const btnMusic = document.getElementById("btn-music");
const svgSoundOn = document.getElementById("svg-sound-on");
const svgSoundOff = document.getElementById("svg-sound-off");
const btnReset = document.getElementById("btn-reset");
const btnTogglePanel = document.getElementById("btn-toggle-panel");
const diveVeil = document.getElementById("dive-veil");
const bgAudio = document.getElementById("bg-audio");
const emptyBadge = document.getElementById("empty-slot-badge");
const captionEl = document.getElementById("valley-caption");

// ---------------------------------------------------------------------------
// Renderer, Scene, Camera, OrbitControls
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.localClippingEnabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color("#6b3f5b");

const initialAspect = window.innerWidth / window.innerHeight;
const camera = new THREE.PerspectiveCamera(initialAspect < 1 ? 60 : 46, initialAspect, 0.12, 340);
camera.position.copy(HOME_POS);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 2.0;
controls.maxDistance = 46.0;
controls.maxPolarAngle = Math.PI * 0.92; // allow gentle dive below horizon!
controls.target.copy(HOME_TARGET);
controls.update();

// Real planar reflection render target for the mirror river!
const reflWidth = Math.min(1024, Math.max(512, Math.floor(window.innerWidth * 0.65)));
const reflHeight = Math.min(512, Math.max(256, Math.floor(window.innerHeight * 0.65)));
const reflectionRT = new THREE.WebGLRenderTarget(reflWidth, reflHeight, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  format: THREE.RGBAFormat,
});
const reflCamera = new THREE.PerspectiveCamera();
const reflClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.02);
const waterTexMatrix = new THREE.Matrix4();

// Shared shader uniforms
const shared = {
  uTime: { value: 0 },
  uTod: { value: 0.44 }, // 0 = golden hour, 0.44 = rich lavender sunset, 1 = starry night
  uSunDir: { value: new THREE.Vector3(0.0, 0.085, -0.996).normalize() },
  uMistColor: { value: new THREE.Color("#e8a27d") },
};

// World groups so reflection pass can cleanly hide the water plane & underwater world
const aboveGroup = new THREE.Group();
const underGroup = new THREE.Group();
scene.add(aboveGroup);
scene.add(underGroup);

// ---------------------------------------------------------------------------
// Sky Dome (Warm Golden-Apricot Sunset -> Lavender-Rose -> Starry Night)
// ---------------------------------------------------------------------------
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    uTime: shared.uTime,
    uTod: shared.uTod,
    uSunDir: shared.uSunDir,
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
    uniform float uTod;
    uniform vec3 uSunDir;
    varying vec3 vDir;

    float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
    float vn(vec2 p) {
      vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.0; float a = 0.5;
      for (int i = 0; i < 5; i++) { v += a * vn(p); p *= 2.04; a *= 0.5; }
      return v;
    }

    void main() {
      vec3 d = normalize(vDir);
      float h = clamp(d.y, 0.0, 1.0);
      float sK = smoothstep(0.0, 0.48, uTod);
      float nK = smoothstep(0.46, 1.0, uTod);

      // Authored in sRGB then converted to linear for ACESFilmic + OutputColorSpace!
      vec3 gHor = pow(vec3(1.00, 0.78, 0.36), vec3(2.2));
      vec3 gMid = pow(vec3(0.96, 0.56, 0.46), vec3(2.2));
      vec3 gTop = pow(vec3(0.56, 0.38, 0.54), vec3(2.2));

      vec3 sHor = pow(vec3(0.99, 0.62, 0.32), vec3(2.2));
      vec3 sMid = pow(vec3(0.76, 0.36, 0.52), vec3(2.2));
      vec3 sTop = pow(vec3(0.32, 0.19, 0.40), vec3(2.2));

      vec3 nHor = pow(vec3(0.34, 0.23, 0.40), vec3(2.2));
      vec3 nMid = pow(vec3(0.15, 0.12, 0.28), vec3(2.2));
      vec3 nTop = pow(vec3(0.07, 0.06, 0.16), vec3(2.2));

      vec3 hor = mix(mix(gHor, sHor, sK), nHor, nK);
      vec3 mid = mix(mix(gMid, sMid, sK), nMid, nK);
      vec3 top = mix(mix(gTop, sTop, sK), nTop, nK);

      vec3 col = mix(hor, mid, smoothstep(0.0, 0.28, h));
      col = mix(col, top, smoothstep(0.24, 0.80, h));

      // Warm golden solar glow nestled right in the valley gap
      float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
      float sunDisc = smoothstep(0.9968, 0.9985, sunDot);
      vec3 sunGlowCol = pow(mix(vec3(1.0, 0.88, 0.48), vec3(1.0, 0.64, 0.34), nK * 0.7), vec3(2.2));
      col += sunGlowCol * (pow(sunDot, 10.0) * 0.55 + pow(sunDot, 48.0) * 0.72) * (1.0 - nK * 0.72);
      col = mix(col, vec3(1.0, 0.96, 0.76) * 1.35, sunDisc * (1.0 - nK * 0.82));

      // Painted warm peach-gold & dusty rose-violet sunset clouds
      if (d.y > 0.025) {
        vec2 cuv = d.xz / (d.y + 0.16) * 1.15 + vec2(uTime * 0.006, 0.2);
        float c1 = fbm(cuv);
        float c2 = fbm(cuv * 2.1 + vec2(3.1, -1.7));
        float cloud = smoothstep(0.45, 0.78, c1 * 0.72 + c2 * 0.28);
        float rim = smoothstep(0.42, 0.74, c1) * (0.4 + 0.6 * pow(sunDot, 2.2));
        vec3 cloudBase = pow(mix(vec3(0.66, 0.36, 0.50), vec3(0.32, 0.21, 0.38), nK), vec3(2.2));
        vec3 cloudLit  = pow(mix(vec3(1.00, 0.78, 0.46), vec3(0.86, 0.48, 0.44), nK), vec3(2.2));
        vec3 cloudCol  = mix(cloudBase, cloudLit, clamp(rim * 1.2 + (1.0 - h) * 0.45, 0.0, 1.0));
        col = mix(col, cloudCol, cloud * 0.62 * smoothstep(0.025, 0.14, d.y) * (1.0 - nK * 0.32));
      }

      // Crisp round twinkling stars at twilight/night (no square grid pixels!)
      float starVis = smoothstep(0.35, 0.95, uTod) * smoothstep(0.10, 0.30, d.y);
      if (starVis > 0.01) {
        vec2 sg = d.xz / (d.y + 0.22) * 58.0;
        vec2 sid = floor(sg);
        vec2 sf = fract(sg) - 0.5;
        float r = h21(sid);
        if (r > 0.945) {
          vec2 off = vec2(h21(sid + 1.3), h21(sid + 2.7)) - 0.5;
          float sd = length(sf - off * 0.55);
          float dotStar = smoothstep(0.14, 0.015, sd);
          float tw = 0.58 + 0.42 * sin(uTime * (2.2 + r * 4.5) + r * 40.0);
          col += vec3(1.0, 0.93, 0.86) * dotStar * tw * starVis * 0.9;
        }
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(240, 48, 32), skyMat);
aboveGroup.add(skyMesh);

// ---------------------------------------------------------------------------
// Atmospheric Shaded Lavender-Gold Mountain Peaks (custom directional sunset shader!)
// ---------------------------------------------------------------------------
function addMountainMesh(zPos, width, heightScale, gapWidth, seed, shadeBaseHex, shadeLitHex, mistAmt) {
  const segsX = 110;
  const segsY = 18;
  const geo = new THREE.PlaneGeometry(width, heightScale, segsX, segsY);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const ty = (pos.getY(i) + heightScale * 0.5) / heightScale; // 0 bottom .. 1 ridge
    const gap = smoothstep(gapWidth * 0.22, gapWidth * 1.38, Math.abs(x));
    const n1 = Math.abs(Math.sin(x * 0.042 + seed * 1.3));
    const n2 = fbm(x * 0.068 + seed * 3.7, seed * 0.7);
    const n3 = fbm(x * 0.19 - seed * 1.2, 2.5);
    const ridgeH = (0.08 + 0.92 * gap) * (0.32 + n1 * 0.42 + n2 * 0.44 + n3 * 0.16) * heightScale;
    const zSculpt = (n2 - 0.5) * 14.0 * ty + (1.0 - ty) * 6.0;
    pos.setY(i, ty * ridgeH - 1.5);
    pos.setZ(i, zSculpt);
  }
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTod: shared.uTod,
      uMistColor: shared.uMistColor,
      uShadeBase: { value: new THREE.Color(shadeBaseHex) },
      uShadeLit: { value: new THREE.Color(shadeLitHex) },
      uMistAmt: { value: mistAmt },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTod;
      uniform vec3 uMistColor;
      uniform vec3 uShadeBase;
      uniform vec3 uShadeLit;
      uniform float uMistAmt;
      varying vec3 vNormalW;
      varying vec3 vWorld;

      void main() {
        float nK = smoothstep(0.46, 1.0, uTod);
        // Sun shines strongly from center gap (x=0, deep z) grazing inward mountain flanks!
        vec3 toSun = normalize(vec3(-vWorld.x * 0.08, 0.24, -1.0));
        float ndl = clamp(dot(vNormalW, toSun) * 0.5 + 0.5, 0.0, 1.0);
        float gapGlow = exp(-abs(vWorld.x) * 0.048);

        vec3 base = mix(uShadeBase, uShadeBase * 0.38, nK);
        vec3 lit  = mix(uShadeLit, uShadeLit * 0.48, nK);
        vec3 col = mix(base, lit, ndl * 0.72 + gapGlow * 0.45);

        // Warm golden atmospheric haze hugging the mountain base & valley gap
        float baseMist = smoothstep(22.0, 0.0, vWorld.y);
        float rimMist = gapGlow * smoothstep(28.0, 2.0, vWorld.y);
        vec3 mistCol = mix(uMistColor, pow(vec3(0.32, 0.22, 0.38), vec3(2.2)), nK * 0.85);
        col = mix(col, mistCol, clamp(uMistAmt + baseMist * 0.52 + rimMist * 0.42, 0.0, 0.88));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0, zPos);
  aboveGroup.add(mesh);
  return mesh;
}

// 3 layered lavender-rose mountain ranges bathed in golden mist
addMountainMesh(-132, 260, 56, 26, 11.4, "#8a5a74", "#e5a080", 0.38);
addMountainMesh(-96,  210, 44, 21, 27.8, "#6a415b", "#ca8070", 0.26);
addMountainMesh(-66,  165, 30, 17, 43.2, "#4b2c43", "#9b6064", 0.16);

// ---------------------------------------------------------------------------
// Velvety Curved Riverbanks Covered with Pink Blossoms & Wild Grass
// ---------------------------------------------------------------------------
function makeBankTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#4d2f3c";
  ctx.fillRect(0, 0, 512, 512);
  const rng = mulberry32(9911);
  // Subtle grassy moss tufts
  for (let i = 0; i < 650; i++) {
    ctx.fillStyle = rng() > 0.5 ? "rgba(74, 88, 52, 0.45)" : "rgba(56, 68, 42, 0.42)";
    ctx.beginPath();
    ctx.ellipse(rng() * 512, rng() * 512, 5 + rng() * 14, 3 + rng() * 6, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // Thousands of lush pink, blush, peach, and white petal drifts
  for (let i = 0; i < 2400; i++) {
    const p = rng();
    ctx.fillStyle =
      p < 0.30 ? "rgba(235, 146, 178, 0.72)" :
      p < 0.62 ? "rgba(202, 110, 148, 0.65)" :
      p < 0.84 ? "rgba(255, 198, 216, 0.78)" :
                 "rgba(244, 162, 152, 0.62)";
    ctx.beginPath();
    ctx.ellipse(rng() * 512, rng() * 512, 2 + rng() * 5, 1.5 + rng() * 3.5, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 14);
  return tex;
}

const bankTex = makeBankTexture();
const bankGeo = new THREE.PlaneGeometry(118, 150, 100, 96);
bankGeo.rotateX(-Math.PI / 2);
const bPos = bankGeo.attributes.position;
for (let i = 0; i < bPos.count; i++) {
  const x = bPos.getX(i);
  const z = bPos.getZ(i) - 34;
  bPos.setZ(i, z);
  bPos.setY(i, bankHeight(x, z));
}
bankGeo.computeVertexNormals();

const bankMat = new THREE.ShaderMaterial({
  uniforms: {
    uTex: { value: bankTex },
    uTod: shared.uTod,
    uMistColor: shared.uMistColor,
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = uv;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorld = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D uTex;
    uniform float uTod;
    uniform vec3 uMistColor;
    varying vec2 vUv;
    varying vec3 vWorld;
    void main() {
      float nK = smoothstep(0.46, 1.0, uTod);
      vec3 texCol = texture2D(uTex, vUv * vec2(8.0, 12.0)).rgb;
      // Dark grassy shoreline edge right near water level
      float shore = smoothstep(-0.15, 0.55, vWorld.y);
      vec3 shoreGrass = pow(vec3(0.20, 0.25, 0.14), vec3(2.2));
      vec3 col = mix(shoreGrass, texCol * vec3(1.12, 0.94, 0.98), shore);
      // Warm golden sunset light grading + distance atmospheric haze
      col *= mix(vec3(1.14, 0.92, 0.84), vec3(0.42, 0.30, 0.42), nK);
      float mist = smoothstep(10.0, 68.0, -vWorld.z);
      col = mix(col, mix(uMistColor, pow(vec3(0.28, 0.20, 0.34), vec3(2.2)), nK * 0.85), mist * 0.65);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const bankMesh = new THREE.Mesh(bankGeo, bankMat);
aboveGroup.add(bankMesh);

// ---------------------------------------------------------------------------
// Dense Hazy Pine Forest Lining Both Sloping Mountain Banks (~420 trees!)
// ---------------------------------------------------------------------------
const pineCount = 420;
const pineGeo = new THREE.ConeGeometry(1.15, 5.4, 6);
pineGeo.translate(0, 2.7, 0);
const pineMat = new THREE.ShaderMaterial({
  uniforms: {
    uTod: shared.uTod,
    uMistColor: shared.uMistColor,
  },
  vertexShader: /* glsl */ `
    varying vec3 vWorld;
    varying float vH;
    void main() {
      vH = clamp(position.y / 5.4, 0.0, 1.0);
      vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
      vWorld = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTod;
    uniform vec3 uMistColor;
    varying vec3 vWorld;
    varying float vH;
    void main() {
      float nK = smoothstep(0.46, 1.0, uTod);
      // Natural warm olive-charcoal pines dusted with golden sunset haze
      vec3 base = pow(vec3(0.18, 0.14, 0.17), vec3(2.2));
      vec3 top  = pow(vec3(0.32, 0.25, 0.24), vec3(2.2));
      vec3 col = mix(base, top, vH) * mix(1.0, 0.52, nK);
      float distMist = smoothstep(-8.0, -76.0, vWorld.z);
      float gapGlow = exp(-abs(vWorld.x) * 0.065);
      vec3 mistCol = mix(uMistColor, pow(vec3(0.28, 0.19, 0.34), vec3(2.2)), nK * 0.88);
      col = mix(col, mistCol, clamp(distMist * 0.58 + gapGlow * 0.30, 0.0, 0.82));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const pineInst = new THREE.InstancedMesh(pineGeo, pineMat, pineCount);
const pRng = mulberry32(4407);
const dummy = new THREE.Object3D();
let pIdx = 0;
for (let i = 0; i < pineCount; i++) {
  const side = i % 2 === 0 ? -1 : 1;
  const z = 14 - Math.pow(pRng(), 0.9) * 86;
  const cx = riverCenterX(z);
  const hw = riverHalfWidth(z);
  const x = cx + side * (hw + 7.5 + pRng() * 28.0);
  const y = bankHeight(x, z);
  const sc = 0.72 + pRng() * 1.15;
  dummy.position.set(x, y - 0.15, z);
  dummy.rotation.set(0, pRng() * Math.PI * 2, (pRng() - 0.5) * 0.05);
  dummy.scale.set(sc * (0.72 + pRng() * 0.35), sc * (1.0 + pRng() * 0.55), sc);
  dummy.updateMatrix();
  pineInst.setMatrixAt(pIdx++, dummy.matrix);
}
pineInst.instanceMatrix.needsUpdate = true;
aboveGroup.add(pineInst);

// ---------------------------------------------------------------------------
// Lush Sculpted Cherry Blossom (Sakura) Trees Lining the Riverbanks
// ---------------------------------------------------------------------------
function makeSakuraCrownTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  const rng = mulberry32(8123);

  // Darker dusty-rose underside for painterly 3D volume
  for (let i = 0; i < 65; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.pow(rng(), 0.7) * 165;
    ctx.fillStyle = "rgba(172, 88, 124, 0.72)";
    ctx.beginPath();
    ctx.arc(256 + Math.cos(a) * r, 290 + Math.sin(a) * r * 0.65, 22 + rng() * 28, 0, Math.PI * 2);
    ctx.fill();
  }
  // Fine tiny blossom tufts creating natural delicate sakura silhouette!
  for (let i = 0; i < 520; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.pow(rng(), 0.62) * 195;
    const x = 256 + Math.cos(a) * r;
    const y = 248 + Math.sin(a) * r * 0.68;
    const rad = 6 + rng() * 14;
    const p = rng();
    ctx.fillStyle =
      p > 0.70 ? "rgba(255, 224, 232, 0.94)" :
      p > 0.34 ? "rgba(246, 168, 198, 0.92)" :
                 "rgba(216, 126, 162, 0.88)";
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const sakuraTex = makeSakuraCrownTexture();
const barkMat = new THREE.MeshBasicMaterial({ color: "#341e22" });
const sakuraMatList = [];

function addSakuraTree(x, y, z, scale, seed) {
  const rng = mulberry32(seed);
  const g = new THREE.Group();
  g.position.set(x, y, z);

  // Curved natural tapering trunk + 3 graceful spreading branches
  const trunkH = 2.6 * scale;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11 * scale, 0.28 * scale, trunkH, 7),
    barkMat
  );
  trunk.position.y = trunkH * 0.5;
  trunk.rotation.z = (rng() - 0.5) * 0.14;
  g.add(trunk);

  const branches = [
    { ang: -0.68, len: 1.9, y: 2.0 },
    { ang:  0.65, len: 1.85, y: 2.05 },
    { ang:  0.08, len: 1.35, y: 2.25 },
  ];
  for (const br of branches) {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045 * scale, 0.095 * scale, br.len * scale, 5),
      barkMat
    );
    m.position.set(Math.sin(br.ang) * br.len * 0.36 * scale, br.y * scale, (rng() - 0.5) * 0.3 * scale);
    m.rotation.z = -br.ang;
    g.add(m);
  }

  // Multi-layered soft blossom canopy right above the branches
  const mat = new THREE.SpriteMaterial({ map: sakuraTex, transparent: true, depthWrite: false });
  sakuraMatList.push(mat);
  const puffs = [
    [0.0,  3.15, 0.0,  6.4, 4.4],
    [-1.7, 2.75, 0.35, 4.4, 3.2],
    [1.75, 2.82, -0.25, 4.6, 3.3],
    [0.2,  3.65, 0.2,  4.2, 3.0],
  ];
  for (const [ox, oy, oz, sx, sy] of puffs) {
    const sp = new THREE.Sprite(mat);
    sp.position.set(ox * scale, oy * scale, oz * scale);
    sp.scale.set(sx * scale, sy * scale, 1);
    g.add(sp);
  }
  aboveGroup.add(g);
}

const sRng = mulberry32(6612);
for (let i = 0; i < 20; i++) {
  const side = i % 2 === 0 ? -1 : 1;
  const z = 8.5 - i * 3.15 + (sRng() - 0.5) * 1.8;
  const cx = riverCenterX(z);
  const hw = riverHalfWidth(z);
  const x = cx + side * (hw + 1.8 + sRng() * 5.2);
  const y = bankHeight(x, z);
  addSakuraTree(x, y - 0.08, z, 0.85 + sRng() * 0.55, 1000 + i * 17);
}

// ---------------------------------------------------------------------------
// REAL Planar Mirror River (reflects mountains, sakura, lanterns & portrait!)
// ---------------------------------------------------------------------------
const waterMat = new THREE.ShaderMaterial({
  uniforms: {
    uTime: shared.uTime,
    uTod: shared.uTod,
    uReflTex: { value: reflectionRT.texture },
    uTexMatrix: { value: waterTexMatrix },
  },
  vertexShader: /* glsl */ `
    uniform mat4 uTexMatrix;
    varying vec4 vReflUv;
    varying vec3 vWorld;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorld = wp.xyz;
      vReflUv = uTexMatrix * wp;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform float uTod;
    uniform sampler2D uReflTex;
    varying vec4 vReflUv;
    varying vec3 vWorld;

    void main() {
      float nK = smoothstep(0.46, 1.0, uTod);

      // Gentle horizontal animated mirror ripples (just like frames 11.8s & 21.3s!)
      float dist = length(cameraPosition - vWorld);
      float r1 = sin(vWorld.z * 2.2 + uTime * 1.15 + sin(vWorld.x * 0.65) * 1.6);
      float r2 = cos(vWorld.z * 4.4 - uTime * 0.82 + vWorld.x * 1.05);
      float ripple = (r1 * 0.62 + r2 * 0.38);

      vec2 uv = vReflUv.xy / max(vReflUv.w, 0.0001);
      // Slight wavy horizontal shimmer strongest in midground ripples
      float waveAmt = (0.0028 + 0.0022 * sin(vWorld.z * 0.3 + uTime * 0.6)) * smoothstep(2.0, 22.0, dist);
      uv.x += ripple * waveAmt;
      uv.y += r2 * 0.0014;
      uv = clamp(uv, vec2(0.002), vec2(0.998));

      vec3 refl = texture2D(uReflTex, uv).rgb;

      // Subtle deep teal-mauve river absorption + Fresnel mirror gleam
      vec3 viewDir = normalize(cameraPosition - vWorld);
      float fresnel = pow(1.0 - max(viewDir.y, 0.0), 2.4);
      vec3 deepWater = pow(mix(vec3(0.24, 0.16, 0.24), vec3(0.10, 0.08, 0.16), nK), vec3(2.2));
      vec3 col = mix(deepWater, refl, clamp(0.68 + fresnel * 0.30, 0.0, 0.96));

      // Shimmering golden sunset column along river center
      float sunX = vWorld.x + ripple * 0.12;
      float pillar = exp(-sunX * sunX * 0.42);
      float spark = 0.82 + 0.18 * sin(vWorld.z * 3.8 + uTime * 2.0);
      vec3 sunCol = pow(mix(vec3(1.0, 0.86, 0.46), vec3(1.0, 0.64, 0.36), nK * 0.6), vec3(2.2));
      col += sunCol * pillar * spark * (0.48 - nK * 0.18);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(46, 150, 1, 1), waterMat);
waterMesh.rotation.x = -Math.PI / 2;
waterMesh.position.set(0, 0, -34);
scene.add(waterMesh);

// ---------------------------------------------------------------------------
// Floating Photorealistic Pink Lotuses & Veined Green Lily Pads!
// ---------------------------------------------------------------------------
function makeLilyPadTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  // Notched green lotus leaf pad with radial veins & raised sunlit rim
  ctx.save();
  ctx.translate(128, 128);
  const g = ctx.createRadialGradient(0, 0, 8, 0, 0, 114);
  g.addColorStop(0, "#5e8f48");
  g.addColorStop(0.75, "#3d6b34");
  g.addColorStop(0.95, "#6b9950");
  g.addColorStop(1, "rgba(61,107,52,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 110, 0.18, Math.PI * 2 - 0.18);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "rgba(155, 198, 115, 0.38)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 14; i++) {
    const a = 0.25 + (i / 13) * (Math.PI * 2 - 0.5);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * 102, Math.sin(a) * 102);
    ctx.stroke();
  }
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const padTex = makeLilyPadTexture();
const padMat = new THREE.MeshBasicMaterial({ map: padTex, transparent: true, alphaTest: 0.25 });
const padGeo = new THREE.PlaneGeometry(1.4, 1.4);
padGeo.rotateX(-Math.PI / 2);

function addForegroundLotuses(lotusTex) {
  const rng = mulberry32(2209);
  const lotusMat = new THREE.SpriteMaterial({
    map: lotusTex,
    transparent: true,
    alphaTest: 0.3,
    depthWrite: true,
  });

  // Curated hero foreground lily pads & pink lotuses framing the bottom edges (like frame 4.7s!)
  const heroPads = [
    [-3.6, 11.4, 1.65, true],
    [-2.4, 10.6, 1.45, true],
    [-4.8,  9.8, 1.85, false],
    [-3.1,  8.6, 1.35, true],
    [ 3.4, 11.2, 1.70, true],
    [ 2.2, 10.2, 1.40, true],
    [ 4.6,  9.4, 1.75, false],
    [ 3.0,  8.2, 1.30, true],
  ];
  for (const [x, z, sc, hasFlower] of heroPads) {
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(x, 0.03, z);
    pad.rotation.y = rng() * Math.PI * 2;
    pad.scale.set(sc, 1, sc);
    aboveGroup.add(pad);
    if (hasFlower) {
      const sp = new THREE.Sprite(lotusMat);
      sp.position.set(x + (rng() - 0.5) * 0.22, 0.32 * sc, z - 0.05);
      sp.scale.set(0.95 * sc, 0.72 * sc, 1);
      aboveGroup.add(sp);
    }
  }

  // Scattered floating lotuses trailing up both riverbanks into the distance
  for (let i = 0; i < 65; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = 7.5 - rng() * 52.0;
    const cx = riverCenterX(z);
    const hw = riverHalfWidth(z);
    const x = cx + side * (hw - 1.1 - rng() * 3.8);
    const sc = 0.72 + rng() * 0.95;
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(x, 0.025, z);
    pad.rotation.y = rng() * Math.PI * 2;
    pad.scale.set(sc, 1, sc);
    aboveGroup.add(pad);
    if (rng() > 0.28) {
      const sp = new THREE.Sprite(lotusMat);
      sp.position.set(x, 0.28 * sc, z);
      sp.scale.set(0.75 * sc, 0.58 * sc, 1);
      aboveGroup.add(sp);
    }
  }
}

new THREE.TextureLoader().load("./assets/lotus_pink.png", (t) => {
  t.colorSpace = THREE.SRGBColorSpace;
  addForegroundLotuses(t);
});

// ---------------------------------------------------------------------------
// Real 3D Glowing Tapered Paper Sky Lanterns (reflected in the river!)
// ---------------------------------------------------------------------------
const lanternCount = 110;
const lanternGroup = new THREE.Group();
aboveGroup.add(lanternGroup);

function makeLanternGeo() {
  const pts = [
    new THREE.Vector2(0.01, -0.28),
    new THREE.Vector2(0.16, -0.26),
    new THREE.Vector2(0.24,  0.14),
    new THREE.Vector2(0.14,  0.30),
    new THREE.Vector2(0.01,  0.32),
  ];
  return new THREE.LatheGeometry(pts, 12);
}

const lanternMat = new THREE.ShaderMaterial({
  vertexShader: /* glsl */ `
    varying float vY;
    void main() {
      vY = clamp((position.y + 0.30) / 0.62, 0.0, 1.0);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    varying float vY;
    void main() {
      // Warm incandescent bottom flame -> amber middle -> blush pink top
      vec3 bot = vec3(1.0, 0.96, 0.68) * 1.45;
      vec3 mid = vec3(1.0, 0.64, 0.26) * 1.25;
      vec3 top = vec3(0.95, 0.42, 0.56);
      vec3 col = mix(bot, mid, smoothstep(0.0, 0.55, vY));
      col = mix(col, top, smoothstep(0.50, 1.0, vY));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

const lanternGeo = makeLanternGeo();
const lRng = mulberry32(7071);
const lanterns = [];
for (let i = 0; i < lanternCount; i++) {
  const mesh = new THREE.Mesh(lanternGeo, lanternMat);
  const sz = 0.45 + Math.pow(lRng(), 1.6) * 1.15;
  mesh.scale.setScalar(sz);
  const obj = {
    mesh,
    x: (lRng() - 0.5) * 48,
    y: 1.2 + lRng() * 24,
    z: -4 - lRng() * 72,
    speed: 0.28 + lRng() * 0.48,
    phase: lRng() * Math.PI * 2,
  };
  mesh.position.set(obj.x, obj.y, obj.z);
  lanternGroup.add(mesh);
  lanterns.push(obj);
}

// ---------------------------------------------------------------------------
// 3D Flapping Winged Butterflies & Drifting Sakura Petals
// ---------------------------------------------------------------------------
const bflyCount = 85;
function makeButterflyGeo() {
  // Simple V-shaped double wing hinged along X=0 so vertex shader flaps smoothly!
  const geo = new THREE.BufferGeometry();
  const verts = new Float32Array([
    // Left wing
    0, 0, -0.04,   -0.22, 0, 0.14,   -0.16, 0, -0.18,
    // Right wing
    0, 0, -0.04,    0.16, 0, -0.18,   0.22, 0, 0.14,
  ]);
  geo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

const bflyMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  transparent: true,
  uniforms: { uTime: shared.uTime },
  vertexShader: /* glsl */ `
    attribute vec4 aMeta; // x, y, z base, phase
    uniform float uTime;
    varying float vPhase;
    void main() {
      vPhase = aMeta.w;
      vec3 p = position;
      float flap = sin(uTime * 11.0 + aMeta.w * 12.0) * 0.85;
      float side = sign(p.x);
      p.y += abs(p.x) * sin(flap) * 1.1;
      p.x *= cos(flap);

      vec3 center = aMeta.xyz;
      center.x += sin(uTime * 0.65 + aMeta.w * 9.0) * 1.8;
      center.y += sin(uTime * 1.15 + aMeta.w * 15.0) * 0.6;
      center.z += cos(uTime * 0.52 + aMeta.w * 7.0) * 1.2;

      gl_Position = projectionMatrix * modelViewMatrix * vec4(center + p * 0.85, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    varying float vPhase;
    void main() {
      vec3 col = mix(vec3(1.0, 0.86, 0.90), vec3(1.0, 0.96, 0.84), fract(vPhase * 5.0));
      gl_FragColor = vec4(col * 1.25, 0.92);
    }
  `,
});

const bflyGeo = new THREE.InstancedBufferGeometry();
const bBase = makeButterflyGeo();
bflyGeo.setAttribute("position", bBase.attributes.position);
const bMeta = new Float32Array(bflyCount * 4);
const bfRng = mulberry32(3105);
for (let i = 0; i < bflyCount; i++) {
  bMeta[i * 4 + 0] = (bfRng() - 0.5) * 20;
  bMeta[i * 4 + 1] = 1.2 + bfRng() * 9.5;
  bMeta[i * 4 + 2] = 6.0 - bfRng() * 34.0;
  bMeta[i * 4 + 3] = bfRng();
}
bflyGeo.setAttribute("aMeta", new THREE.InstancedBufferAttribute(bMeta, 4));
bflyGeo.instanceCount = bflyCount;
const bflyMesh = new THREE.Mesh(bflyGeo, bflyMat);
bflyMesh.frustumCulled = false;

const petalGroup = new THREE.Group();
petalGroup.add(bflyMesh);

const petalPts = new THREE.Points(
  (() => {
    const count = 380;
    const rng = mulberry32(1919);
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3 + 0] = (rng() - 0.5) * 32;
      pos[i * 3 + 1] = 0.6 + rng() * 14;
      pos[i * 3 + 2] = 12 - rng() * 44;
      seed[i] = rng();
    }
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    return geo;
  })(),
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: shared.uTime },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      varying float vSeed;
      void main() {
        vSeed = aSeed;
        vec3 p = position;
        p.x += sin(uTime * 0.45 + aSeed * 18.0) * 1.8;
        p.z += cos(uTime * 0.30 + aSeed * 11.0) * 1.1;
        p.y = mod(p.y - uTime * (0.34 + aSeed * 0.25), 14.0) + 0.5;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((6.0 + aSeed * 6.0) * (12.0 / max(-mv.z, 2.0)), 2.0, 12.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vSeed;
      void main() {
        vec2 u = gl_PointCoord - 0.5;
        u.x *= 1.5;
        float d = length(u);
        if (d > 0.45) discard;
        vec3 col = mix(vec3(1.0, 0.78, 0.88), vec3(1.0, 0.90, 0.72), smoothstep(0.65, 1.0, vSeed));
        gl_FragColor = vec4(col, smoothstep(0.45, 0.14, d) * 0.78);
      }
    `,
  })
);
petalGroup.add(petalPts);
aboveGroup.add(petalGroup);

// ---------------------------------------------------------------------------
// Crystal-Clear Underwater Koi Fish River Dive World (matches frame 9.5s!)
// ---------------------------------------------------------------------------
const uwBg = new THREE.Mesh(
  new THREE.SphereGeometry(68, 28, 20),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { uTime: shared.uTime },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vDir;
      void main() {
        float up = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        // Crystal-clear sunlit turquoise-emerald mountain spring water (linear space!)
        vec3 deep = pow(vec3(0.05, 0.22, 0.22), vec3(2.2));
        vec3 mid  = pow(vec3(0.14, 0.42, 0.39), vec3(2.2));
        vec3 surf = pow(vec3(0.42, 0.74, 0.64), vec3(2.2));
        vec3 col = mix(deep, mid, smoothstep(0.15, 0.62, up));
        col = mix(col, surf, smoothstep(0.58, 0.98, up));

        // Crisp volumetric golden-aqua sunbeams streaming down diagonally through clear water
        float beam1 = pow(max(0.0, sin(vDir.x * 11.0 + vDir.y * 4.5 + uTime * 0.55) * cos(vDir.z * 8.0 - uTime * 0.4)), 4.0);
        float beam2 = pow(max(0.0, sin(vDir.x * 22.0 - vDir.y * 6.0 - uTime * 0.8)), 5.0);
        col += pow(vec3(0.68, 0.95, 0.84), vec3(2.2)) * (beam1 * 0.55 + beam2 * 0.25) * smoothstep(0.28, 0.96, up);

        // Soft warm sunlit golden aperture directly overhead
        float snell = pow(clamp(vDir.y, 0.0, 1.0), 3.6);
        col += pow(vec3(0.95, 0.92, 0.72), vec3(2.2)) * snell * 0.42;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
underGroup.add(uwBg);

// Shimmering glowing underside water surface ceiling looking slightly upward
const uwSurface = new THREE.Mesh(
  new THREE.PlaneGeometry(80, 90, 1, 1),
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uTime: shared.uTime },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorld;
      void main() {
        float c1 = sin(vWorld.x * 0.95 + uTime * 1.4 + cos(vWorld.z * 0.8) * 1.5);
        float c2 = cos(vWorld.z * 1.25 - uTime * 1.1 + sin(vWorld.x * 0.7) * 1.4);
        float caustic = pow(clamp((c1 * c2) * 0.5 + 0.5, 0.0, 1.0), 3.2);
        vec3 col = mix(pow(vec3(0.28, 0.62, 0.56), vec3(2.2)), pow(vec3(1.0, 0.95, 0.78), vec3(2.2)), caustic);
        float edge = smoothstep(38.0, 10.0, length(vWorld.xz));
        gl_FragColor = vec4(col, (0.45 + 0.35 * caustic) * edge);
      }
    `,
  })
);
uwSurface.rotation.x = Math.PI / 2;
uwSurface.position.set(0, -0.05, -8);
underGroup.add(uwSurface);

// Sandy sunlit pebble riverbed with animated caustic web
const uwFloor = new THREE.Mesh(
  new THREE.PlaneGeometry(85, 95, 1, 1),
  new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorld;
      void main() {
        float c = pow(clamp(sin(vWorld.x * 1.2 + uTime * 1.1) * cos(vWorld.z * 1.1 - uTime * 0.9) * 0.5 + 0.5, 0.0, 1.0), 3.0);
        vec3 sand = pow(vec3(0.11, 0.25, 0.22), vec3(2.2));
        vec3 light = pow(vec3(0.45, 0.78, 0.68), vec3(2.2));
        vec3 col = sand + light * c * 0.38;
        float fog = smoothstep(8.0, 42.0, length(cameraPosition.xz - vWorld.xz));
        col = mix(col, pow(vec3(0.06, 0.22, 0.22), vec3(2.2)), fog * 0.85);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
uwFloor.rotation.x = -Math.PI / 2;
uwFloor.position.set(0, -8.5, -8);
underGroup.add(uwFloor);

// Floating sparkling underwater bubbles rising gracefully toward the surface
const bubbleCount = 240;
const bubbleGeo = new THREE.BufferGeometry();
const bbPos = new Float32Array(bubbleCount * 3);
const bbSeed = new Float32Array(bubbleCount);
const bbRng = mulberry32(8221);
for (let i = 0; i < bubbleCount; i++) {
  bbPos[i * 3 + 0] = (bbRng() - 0.5) * 26;
  bbPos[i * 3 + 1] = -8.0 + bbRng() * 7.8;
  bbPos[i * 3 + 2] = 12 - bbRng() * 34;
  bbSeed[i] = bbRng();
}
bubbleGeo.setAttribute("position", new THREE.BufferAttribute(bbPos, 3));
bubbleGeo.setAttribute("aSeed", new THREE.BufferAttribute(bbSeed, 1));
const bubblePts = new THREE.Points(
  bubbleGeo,
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: shared.uTime },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      varying float vSeed;
      void main() {
        vSeed = aSeed;
        vec3 p = position;
        p.y = mod(p.y + uTime * (0.65 + aSeed * 0.95) + 8.0, 7.8) - 8.0;
        p.x += sin(uTime * 1.4 + aSeed * 20.0) * 0.28;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((4.5 + aSeed * 7.5) * (10.0 / max(-mv.z, 1.8)), 2.0, 18.0);
      }
    `,
    fragmentShader: /* glsl */ `
      void main() {
        vec2 u = gl_PointCoord - 0.5;
        float d = length(u);
        if (d > 0.48) discard;
        float rim = smoothstep(0.46, 0.30, d) - smoothstep(0.32, 0.14, d) * 0.72;
        float spec = exp(-dot(u - vec2(-0.14, 0.14), u - vec2(-0.14, 0.14)) * 65.0);
        vec3 col = pow(vec3(0.84, 1.0, 0.96), vec3(2.2));
        gl_FragColor = vec4(col, clamp(rim * 0.65 + spec * 0.85, 0.0, 0.92));
      }
    `,
  })
);
underGroup.add(bubblePts);

// Swaying underwater waterweeds/reeds
const reedGeo = new THREE.PlaneGeometry(0.14, 8.8, 1, 10);
reedGeo.translate(0, 4.4, 0);
const reedMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  uniforms: { uTime: shared.uTime },
  vertexShader: /* glsl */ `
    uniform float uTime;
    varying float vT;
    void main() {
      vT = position.y / 8.8;
      vec3 p = position;
      vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
      wp.x += sin(uTime * 1.15 + wp.z * 0.5 + wp.x * 0.4) * vT * vT * 0.48;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    varying float vT;
    void main() {
      vec3 col = mix(pow(vec3(0.06, 0.18, 0.14), vec3(2.2)), pow(vec3(0.24, 0.50, 0.38), vec3(2.2)), vT);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const reedInst = new THREE.InstancedMesh(reedGeo, reedMat, 110);
const rRng = mulberry32(5011);
for (let i = 0; i < 110; i++) {
  const rx = (rRng() - 0.5) * 30;
  const rz = 12 - rRng() * 38;
  // Keep a clear swimming corridor in front of the diving camera
  if (Math.hypot(rx, rz - 7.5) < 3.8) {
    dummy.position.set(rx + (rx >= 0 ? 4.2 : -4.2), -8.8, rz);
  } else {
    dummy.position.set(rx, -8.8, rz);
  }
  dummy.rotation.set(0, rRng() * Math.PI, 0);
  dummy.scale.set(0.75 + rRng() * 0.75, 0.65 + rRng() * 0.65, 1);
  dummy.updateMatrix();
  reedInst.setMatrixAt(i, dummy.matrix);
}
reedInst.instanceMatrix.needsUpdate = true;
underGroup.add(reedInst);

// 36 Crystal-Clear Animated Swimming Butterfly Calico Koi Fish (512x256 w/ delicate fin rays & scales!)
function makeKoiTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d");

  // Flowing feathery translucent butterfly tail fin (left) with delicate ray lines
  const tailGrad = ctx.createLinearGradient(132, 128, 10, 128);
  tailGrad.addColorStop(0, "rgba(255, 232, 212, 0.94)");
  tailGrad.addColorStop(0.5, "rgba(255, 188, 162, 0.68)");
  tailGrad.addColorStop(1, "rgba(255, 232, 224, 0.04)");
  ctx.fillStyle = tailGrad;
  ctx.beginPath();
  ctx.moveTo(136, 128);
  ctx.bezierCurveTo(92, 62, 48, 22, 12, 34);
  ctx.quadraticCurveTo(48, 128, 12, 222);
  ctx.bezierCurveTo(48, 234, 92, 194, 136, 128);
  ctx.fill();

  ctx.strokeStyle = "rgba(255, 250, 244, 0.35)";
  ctx.lineWidth = 1.4;
  for (let i = -5; i <= 5; i++) {
    ctx.beginPath();
    ctx.moveTo(126, 128 + i * 3);
    ctx.quadraticCurveTo(72, 128 + i * 11, 20, 128 + i * 16);
    ctx.stroke();
  }

  // Flowing silky butterfly pectoral side fins w/ subtle fin rays
  for (const dir of [-1, 1]) {
    ctx.save();
    ctx.translate(322, 128 + dir * 28);
    ctx.rotate(dir * 0.56);
    const fg = ctx.createRadialGradient(0, dir * 18, 4, 0, dir * 38, 80);
    fg.addColorStop(0, "rgba(255, 238, 226, 0.90)");
    fg.addColorStop(0.58, "rgba(255, 182, 154, 0.48)");
    fg.addColorStop(1, "rgba(255, 220, 210, 0.0)");
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.ellipse(-10, dir * 42, 74, 34, dir * 0.22, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 248, 242, 0.30)";
    ctx.lineWidth = 1.2;
    for (let r = -3; r <= 3; r++) {
      ctx.beginPath();
      ctx.moveTo(6, dir * 8);
      ctx.quadraticCurveTo(-10 + r * 6, dir * 34, -22 + r * 14, dir * 68);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Graceful tapered Koi body with pearlescent 3D belly shading & subtle scale mesh
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(462, 128);
  ctx.bezierCurveTo(436, 74, 336, 62, 234, 86);
  ctx.bezierCurveTo(174, 102, 134, 114, 114, 128);
  ctx.bezierCurveTo(134, 142, 174, 154, 234, 170);
  ctx.bezierCurveTo(336, 194, 436, 182, 462, 128);
  ctx.closePath();
  ctx.clip();

  const bodyGrad = ctx.createLinearGradient(0, 64, 0, 192);
  bodyGrad.addColorStop(0, "#fff8f2");
  bodyGrad.addColorStop(0.42, "#fceee4");
  bodyGrad.addColorStop(0.82, "#e8cfc0");
  bodyGrad.addColorStop(1, "#c8a99a");
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(100, 50, 380, 160);

  // Painterly soft-blended vermilion-orange Kohaku marbling patches
  const patches = [
    [392, 112, 58, 32, 0.14, "#eb4d20"],
    [352, 142, 42, 24, -0.22, "#f4702c"],
    [274, 104, 62, 34, -0.16, "#e3461e"],
    [222, 138, 44, 24, 0.25, "#f26a2a"],
    [156, 124, 36, 20, 0.04, "#e64a22"],
  ];
  ctx.filter = "blur(4px)";
  for (const [px, py, rx, ry, rot, col] of patches) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.filter = "none";

  // Subtle pearlescent Koi scale arcs for crisp macro clarity
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = 1.3;
  for (let gx = 160; gx < 395; gx += 16) {
    for (let gy = 86; gy < 172; gy += 14) {
      ctx.beginPath();
      ctx.arc(gx + ((gy / 14) % 2) * 7, gy, 8, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.stroke();
    }
  }

  // Luminous sunlit dorsal highlight & dorsal fin line
  ctx.fillStyle = "rgba(255, 255, 255, 0.36)";
  ctx.beginPath();
  ctx.ellipse(315, 96, 90, 12, -0.05, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "rgba(255, 246, 236, 0.65)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(340, 94);
  ctx.quadraticCurveTo(255, 84, 165, 114);
  ctx.stroke();
  ctx.restore();

  // Crisp glossy eye + delicate whiskers
  ctx.fillStyle = "#18100e";
  ctx.beginPath(); ctx.arc(428, 108, 5.2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.beginPath(); ctx.arc(430, 106, 1.8, 0, Math.PI * 2); ctx.fill();

  ctx.strokeStyle = "rgba(255, 232, 210, 0.72)";
  ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.moveTo(458, 124); ctx.quadraticCurveTo(476, 118, 482, 106); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(458, 134); ctx.quadraticCurveTo(474, 142, 480, 154); ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const koiTex = makeKoiTexture();
const koiGeo = new THREE.PlaneGeometry(2.3, 1.15, 14, 1);
const koiList = [];
const kRng = mulberry32(3636);
for (let i = 0; i < 36; i++) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    uniforms: {
      uTex: { value: koiTex },
      uTime: shared.uTime,
      uPhase: { value: kRng() * Math.PI * 2 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPhase;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float tailK = 1.0 - uv.x;
        // Natural fluid S-curve body swim from head toward flowing tail
        p.z += sin(uTime * 4.2 + uPhase - tailK * 5.2) * (0.04 + tailK * tailK * 0.30);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(uTex, vUv);
        if (c.a < 0.08) discard;
        // Luminous sunlit crisp Koi colors cleanly popping against emerald water!
        gl_FragColor = vec4(c.rgb * vec3(1.12, 1.06, 1.02), c.a);
      }
    `,
  });
  const m = new THREE.Mesh(koiGeo, mat);
  const sc = 0.62 + kRng() * 0.85;
  m.scale.setScalar(sc);
  const entry = {
    mesh: m,
    rad: 3.8 + kRng() * 11.5,
    ang: kRng() * Math.PI * 2,
    spd: (0.14 + kRng() * 0.16) * (kRng() > 0.5 ? 1 : -1),
    y: -1.4 - kRng() * 4.6,
    zOff: -3.5 - kRng() * 13.0,
  };
  underGroup.add(m);
  koiList.push(entry);
}
underGroup.visible = false;

// ---------------------------------------------------------------------------
// Sky Portrait Plane (BLANK until uploaded from admin.php! Reflected automatically in the mirror river!)
// ---------------------------------------------------------------------------
const portraitUniforms = {
  uPortraitTex: { value: null },
  uHasPortrait: { value: 0.0 },
  uPortraitAlpha: { value: 0.0 },
  uTime: shared.uTime,
};

const portraitMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: portraitUniforms,
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D uPortraitTex;
    uniform float uHasPortrait;
    uniform float uPortraitAlpha;
    uniform float uTime;
    varying vec2 vUv;

    void main() {
      if (uHasPortrait < 0.5 || uPortraitAlpha < 0.005) discard;
      vec4 tex = texture2D(uPortraitTex, vUv);

      // Feathered golden-hour portrait silhouette dissolving naturally into the sky & mist
      vec2 p = (vUv - vec2(0.5, 0.50)) * vec2(1.10, 1.04);
      float dist = length(p);
      float feather = smoothstep(0.49, 0.25, dist);
      float bottomFade = smoothstep(0.03, 0.22, vUv.y);
      float alpha = feather * bottomFade * uPortraitAlpha * tex.a;

      float rim = exp(-pow((dist - 0.34) * 7.2, 2.0)) * 0.30 * (0.9 + 0.1 * sin(uTime * 1.4));
      vec3 col = tex.rgb * vec3(1.06, 0.96, 0.90) + vec3(1.0, 0.64, 0.34) * rim;
      gl_FragColor = vec4(col, alpha * 0.96);
    }
  `,
});
const portraitPlane = new THREE.Mesh(new THREE.PlaneGeometry(11.6, 11.6), portraitMat);
portraitPlane.position.set(0, 6.2, -26.0);
aboveGroup.add(portraitPlane);

// Golden river-light particle swarm rising to materialize the uploaded portrait
const SWARM_COUNT = 1600;
const swarmUniforms = { uTime: shared.uTime, uReveal: { value: 0 } };
const swarmGeo = new THREE.BufferGeometry();
const sStart = new Float32Array(SWARM_COUNT * 3);
const sEnd = new Float32Array(SWARM_COUNT * 3);
const sSeed = new Float32Array(SWARM_COUNT);
const swRng = mulberry32(9119);
for (let i = 0; i < SWARM_COUNT; i++) {
  sStart[i * 3 + 0] = (swRng() - 0.5) * 14.0;
  sStart[i * 3 + 1] = 0.25 + swRng() * 1.4;
  sStart[i * 3 + 2] = -24.0 + (swRng() - 0.5) * 12.0;
  const ang = swRng() * Math.PI * 2;
  const r = Math.pow(swRng(), 0.58) * 5.0;
  sEnd[i * 3 + 0] = Math.cos(ang) * r;
  sEnd[i * 3 + 1] = 6.2 + Math.sin(ang) * r * 0.9;
  sEnd[i * 3 + 2] = -25.4 + (swRng() - 0.5) * 1.0;
  sSeed[i] = swRng();
}
swarmGeo.setAttribute("position", new THREE.BufferAttribute(sStart, 3));
swarmGeo.setAttribute("aStart", new THREE.BufferAttribute(sStart, 3));
swarmGeo.setAttribute("aEnd", new THREE.BufferAttribute(sEnd, 3));
swarmGeo.setAttribute("aSeed", new THREE.BufferAttribute(sSeed, 1));
const swarmPts = new THREE.Points(
  swarmGeo,
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: swarmUniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aStart;
      attribute vec3 aEnd;
      attribute float aSeed;
      uniform float uTime;
      uniform float uReveal;
      varying float vAlpha;
      void main() {
        float k = smoothstep(0.0, 1.0, (uReveal * 1.35 - aSeed * 0.35));
        vec3 p = mix(aStart, aEnd, k);
        float arc = sin(k * 3.14159);
        p.x += sin(k * 6.283 + aSeed * 15.0) * arc * 2.2;
        p.y += sin(uTime * 1.3 + aSeed * 20.0) * 0.22;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((6.5 + aSeed * 6.0) * (15.0 / max(-mv.z, 2.0)), 2.0, 14.0);
        vAlpha = (0.18 + 0.72 * arc) * (0.6 + 0.4 * sin(uTime * 3.5 + aSeed * 35.0));
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        vec3 col = mix(vec3(1.0, 0.85, 0.55), vec3(1.0, 0.66, 0.78), d * 1.8);
        gl_FragColor = vec4(col, exp(-d * d * 24.0) * vAlpha);
      }
    `,
  })
);
aboveGroup.add(swarmPts);

let revealProgress = 0, revealTarget = 0, hasPortrait = false;
let currentPortraitUrl = null;
function loadActivePortrait(data) {
  if (data.caption) captionEl.textContent = data.caption;
  if (!data.has_photo || !data.url) {
    currentPortraitUrl = null;
    hasPortrait = false;
    portraitUniforms.uHasPortrait.value = 0.0;
    portraitUniforms.uPortraitAlpha.value = 0.0;
    emptyBadge.hidden = dived;
    return;
  }
  if (data.url === currentPortraitUrl && hasPortrait) return;
  currentPortraitUrl = data.url;
  emptyBadge.hidden = true;
  const tl = new THREE.TextureLoader();
  tl.setCrossOrigin("anonymous");
  tl.load(
    data.url,
    (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      const img = tex.image;
      const aspect = img && img.height ? img.width / img.height : 1.0;
      portraitPlane.scale.set(aspect >= 1 ? Math.min(aspect, 1.45) : aspect, 1.0, 1.0);
      portraitUniforms.uPortraitTex.value = tex;
      portraitUniforms.uHasPortrait.value = 1.0;
      hasPortrait = true;
      revealProgress = 0.0;
      revealTarget = 1.0;
    },
    undefined,
    () => {
      // Fallback cleanly if external image URL blocks CORS or fails to load
      hasPortrait = false;
      portraitUniforms.uHasPortrait.value = 0.0;
      portraitUniforms.uPortraitAlpha.value = 0.0;
      emptyBadge.hidden = dived;
    }
  );
}

// ---------------------------------------------------------------------------
// Interactive Controls & State
// ---------------------------------------------------------------------------
let tod = 0.44, targetTod = 0.44;
let tourOn = false, tourT = 0;
let dived = false;
let wantDive = false;
let camGoalPos = null, camGoalTarget = null;
let prevCamY = HOME_POS.y;
let meniscusFlash = 0;

function syncWorldByCameraY() {
  const isUnder = camera.position.y < -0.02;
  // Smooth water-surface splash/meniscus shimmer right when crossing y = 0!
  if ((prevCamY >= -0.02 && camera.position.y < -0.02) || (prevCamY < -0.02 && camera.position.y >= -0.02)) {
    meniscusFlash = 1.0;
  }
  prevCamY = camera.position.y;

  if (isUnder !== dived) {
    dived = isUnder;
    aboveGroup.visible = !dived;
    waterMesh.visible = !dived;
    underGroup.visible = dived;
    btnDive.classList.toggle("active", dived);
    emptyBadge.hidden = dived || hasPortrait;
  }
}

function startSmoothDive(goDown) {
  wantDive = goDown;
  tourOn = false;
  btnTour.classList.remove("active");
  if (goDown) {
    camGoalPos = DIVE_POS.clone();
    camGoalTarget = DIVE_TARGET.clone();
  } else {
    camGoalPos = HOME_POS.clone();
    camGoalTarget = HOME_TARGET.clone();
  }
}

function easeInOut(t) {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

// Cinematic full journey matching the reference video when Sayohat is pressed!
function applyTourChoreography(t) {
  const cycle = 22.0;
  const u = t % cycle;
  if (u < 5.2) {
    // 1) Scenic glide down the lavender valley toward the golden sunset gap
    const k = easeInOut(u / 5.2);
    camera.position.set(lerp(-3.5, 0.4, k), lerp(6.8, 2.2, k), lerp(20.5, 13.5, k));
    controls.target.set(0.0, lerp(1.5, 2.5, k), -24.0);
  } else if (u < 8.6) {
    // 2) Swoop low across floating pink lotuses & lily pads right above the river
    const k = easeInOut((u - 5.2) / 3.4);
    camera.position.set(lerp(0.4, 0.0, k), lerp(2.2, 0.85, k), lerp(13.5, 11.2, k));
    controls.target.set(0.0, lerp(2.5, 0.3, k), lerp(-24.0, -14.0, k));
  } else if (u < 10.6) {
    // 3) Smooth natural plunge straight down through the mirror river surface!
    const k = easeInOut((u - 8.6) / 2.0);
    camera.position.set(0.0, lerp(0.85, -3.1, k), lerp(11.2, 10.2, k));
    controls.target.set(0.0, lerp(0.3, -3.2, k), -14.0);
  } else if (u < 15.2) {
    // 4) Drift gently underwater surrounded by crystal-clear Koi fish & sunbeams!
    const k = (u - 10.6) / 4.6;
    const sw = Math.sin(k * Math.PI * 2) * 2.2;
    camera.position.set(sw, -3.1 + Math.sin(k * Math.PI * 3) * 0.35, lerp(10.2, 5.2, k));
    controls.target.set(Math.sin(k * Math.PI) * 1.2, -3.2, -14.0);
  } else if (u < 17.4) {
    // 5) Smoothly surface back up out of the water!
    const k = easeInOut((u - 15.2) / 2.2);
    camera.position.set(lerp(0.0, 0.0, k), lerp(-3.1, 2.05, k), lerp(5.2, 16.2, k));
    controls.target.set(0.0, lerp(-3.2, 3.05, k), lerp(-14.0, -24.0, k));
    // Trigger portrait reveal right as we rise back out if a photo is uploaded!
    if (hasPortrait && k > 0.45 && revealProgress < 0.15) {
      revealTarget = 1.0;
    }
  } else {
    // 6) Peaceful rest right over the mirror river framing sakura, lanterns & portrait reflection
    const k = (u - 17.4) / 4.6;
    camera.position.set(Math.sin(k * Math.PI) * 1.1, 2.05 + Math.sin(k * Math.PI * 2) * 0.12, 16.2);
    controls.target.set(0.0, 3.05 + (hasPortrait ? 0.65 : 0.0), -24.0);
  }
}

function applyTod(v) {
  shared.uTod.value = v;
  const nK = smoothstep(0.46, 1.0, v);
  shared.uMistColor.value.set("#e8a27d").lerp(new THREE.Color("#3b2646"), nK * 0.85);
  const sakuraCol = new THREE.Color("#ffeaf0").lerp(new THREE.Color("#7f5270"), nK * 0.78);
  for (const sm of sakuraMatList) sm.color.copy(sakuraCol);
  let best = 0, diff = 9;
  presetBtns.forEach((b, i) => {
    const d = Math.abs(Number(b.dataset.tod) - v);
    if (d < diff) { diff = d; best = i; }
  });
  presetBtns.forEach((b, i) => b.classList.toggle("active", i === best));
}

timeSlider.addEventListener("input", () => { targetTod = Number(timeSlider.value) / 1000; });
presetBtns.forEach((b) => b.addEventListener("click", () => {
  targetTod = Number(b.dataset.tod);
  timeSlider.value = Math.round(targetTod * 1000);
}));

btnLanterns.addEventListener("click", () => {
  lanternGroup.visible = !lanternGroup.visible;
  btnLanterns.classList.toggle("active", lanternGroup.visible);
});
btnButterflies.addEventListener("click", () => {
  petalGroup.visible = !petalGroup.visible;
  btnButterflies.classList.toggle("active", petalGroup.visible);
});

btnDive.addEventListener("click", () => {
  startSmoothDive(!dived);
});

btnReveal.addEventListener("click", () => {
  if (!hasPortrait) {
    window.location.href = window.VALLEY_STATIC ? "admin.html" : "admin.php";
    return;
  }
  if (dived) startSmoothDive(false);
  revealProgress = 0.0;
  revealTarget = 1.0;
});

btnTour.addEventListener("click", () => {
  tourOn = !tourOn;
  btnTour.classList.toggle("active", tourOn);
  camGoalPos = null;
  camGoalTarget = null;
  if (tourOn) {
    tourT = 0;
  }
});

btnReset.addEventListener("click", () => {
  tourOn = false;
  btnTour.classList.remove("active");
  startSmoothDive(false);
});

btnTogglePanel.addEventListener("click", () => document.body.classList.toggle("panel-hidden"));
controls.addEventListener("start", () => {
  tourOn = false;
  btnTour.classList.remove("active");
  camGoalPos = null;
  camGoalTarget = null;
});

// Keyboard WASD / Arrow walking
const keys = new Set();
window.addEventListener("keydown", (e) => {
  keys.add(e.code);
  if (e.key === "m" || e.key === "M") toggleAudio();
});
window.addEventListener("keyup", (e) => keys.delete(e.code));

// Audio player
let userMuted = false;
function syncAudioUi() {
  const playing = !bgAudio.paused;
  btnMusic.classList.toggle("active", playing);
  svgSoundOn.style.display = playing ? "block" : "none";
  svgSoundOff.style.display = playing ? "none" : "block";
}
async function startAudio() {
  if (userMuted) return;
  try { bgAudio.volume = 0.72; await bgAudio.play(); syncAudioUi(); } catch { syncAudioUi(); }
}
function toggleAudio() {
  if (bgAudio.paused) { userMuted = false; startAudio(); }
  else { userMuted = true; bgAudio.pause(); syncAudioUi(); }
}
btnMusic.addEventListener("click", (e) => { e.stopPropagation(); toggleAudio(); });
const unlockOnce = (e) => {
  if (e?.target?.closest?.("#btn-music")) return;
  if (!userMuted && bgAudio.paused) startAudio();
  window.removeEventListener("pointerdown", unlockOnce);
  window.removeEventListener("keydown", unlockOnce);
};
window.addEventListener("pointerdown", unlockOnce, { passive: true });
window.addEventListener("keydown", unlockOnce, { passive: true });
bgAudio.addEventListener("play", syncAudioUi);
bgAudio.addEventListener("pause", syncAudioUi);
startAudio();

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.fov = camera.aspect < 1 ? 60 : 46;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Debug helper for screenshot verification
window.__valleyDebug = {
  setMode({ tod: t, dive, tourTime } = {}) {
    if (typeof t === "number") { tod = targetTod = t; applyTod(t); }
    if (typeof tourTime === "number") {
      applyTourChoreography(tourTime);
      syncWorldByCameraY();
    } else if (typeof dive === "boolean") {
      camera.position.copy(dive ? DIVE_POS : HOME_POS);
      controls.target.copy(dive ? DIVE_TARGET : HOME_TARGET);
      syncWorldByCameraY();
    }
    controls.update();
    renderFrame();
  },
};

// ---------------------------------------------------------------------------
// Planar Mirror Reflection Pass + Main Render
// ---------------------------------------------------------------------------
const biasMat = new THREE.Matrix4().set(
  0.5, 0.0, 0.0, 0.5,
  0.0, 0.5, 0.0, 0.5,
  0.0, 0.0, 0.5, 0.5,
  0.0, 0.0, 0.0, 1.0
);
const _look = new THREE.Vector3();

function renderFrame() {
  if (!dived && waterMesh.visible) {
    // Mirror camera cleanly across y = 0 water plane
    camera.getWorldDirection(_look);
    reflCamera.copy(camera);
    reflCamera.position.set(camera.position.x, -camera.position.y, camera.position.z);
    reflCamera.up.set(0, 1, 0);
    reflCamera.lookAt(
      camera.position.x + _look.x * 10,
      -(camera.position.y + _look.y * 10),
      camera.position.z + _look.z * 10
    );
    reflCamera.updateMatrixWorld();
    reflCamera.updateProjectionMatrix();

    waterTexMatrix.copy(biasMat)
      .multiply(reflCamera.projectionMatrix)
      .multiply(reflCamera.matrixWorldInverse);

    waterMesh.visible = false;
    renderer.clippingPlanes = [reflClipPlane];
    renderer.setRenderTarget(reflectionRT);
    renderer.clear();
    renderer.render(scene, reflCamera);
    renderer.setRenderTarget(null);
    renderer.clippingPlanes = [];
    waterMesh.visible = true;
  }
  renderer.render(scene, camera);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
if (window.VALLEY_INIT) loadActivePortrait(window.VALLEY_INIT);
if (window.VALLEY_STATIC) {
  (async () => {
    const params = new URLSearchParams(location.search);
    const orderId = params.get("id");
    const urlImg = params.get("img");
    const urlCap = params.get("cap");

    // 0) Multi-customer Supabase order: ?id=123 (live cloud storage + auto-update!)
    if (orderId) {
      try {
        const supa = await import("./supabase-config.js");
        const pollOrder = async () => {
          const order = await supa.fetchOrderBySlug(orderId);
          if (order && order.image_url) {
            // Bust cache smoothly when image is replaced under the same slug
            const sep = order.image_url.includes("?") ? "&" : "?";
            const versionedUrl = `${order.image_url}${sep}v=${encodeURIComponent(order.updated_at || "")}`;
            loadActivePortrait({
              has_photo: true,
              url: versionedUrl,
              caption: urlCap || order.caption || window.VALLEY_INIT?.caption,
            });
            return true;
          }
          return false;
        };
        const found = await pollOrder();
        setInterval(pollOrder, 15000);
        if (found) return;
      } catch {}
    }

    // 1) Instant share link: ?img=https://...&cap=...
    if (urlImg && /^https?:\/\//i.test(urlImg)) {
      loadActivePortrait({
        has_photo: true,
        url: urlImg,
        caption: urlCap || window.VALLEY_INIT?.caption,
      });
      return;
    }

    // 2) Permanent published portrait from repo (./portrait.json — works on every phone!)
    const checkPublishedJson = async () => {
      try {
        const res = await fetch(`./portrait.json?t=${Date.now()}`, { cache: "no-store" });
        if (res.ok) {
          const pub = await res.json();
          if (pub && pub.has_photo && pub.url) {
            loadActivePortrait({
              has_photo: true,
              url: pub.url,
              caption: urlCap || pub.caption || window.VALLEY_INIT?.caption,
            });
            return true;
          }
          if (pub && pub.has_photo === false) {
            if (pub.caption && !urlCap) captionEl.textContent = pub.caption;
            if (currentPortraitUrl && currentPortraitUrl.startsWith("./")) {
              loadActivePortrait({ has_photo: false, url: null, caption: pub.caption });
            }
          }
        }
      } catch {}
      return false;
    };

    const foundPub = await checkPublishedJson();
    // Auto-check every 20s so when the owner replaces the photo, open phones update automatically!
    setInterval(checkPublishedJson, 20000);
    if (foundPub) return;

    // 3) Local browser preview fallback (IndexedDB from admin.html)
    try {
      const mod = await import("./static-store.js");
      const local = await mod.getActivePortrait();
      if (local) {
        if (urlCap) local.caption = urlCap;
        loadActivePortrait(local);
      }
    } catch {}
  })();
} else {
  const pollPhp = () =>
    fetch(`./api/portrait.php?t=${Date.now()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) loadActivePortrait(data);
      })
      .catch(() => {});
  pollPhp();
  // Auto-check every 15s so replacing a photo in admin.php updates open phones live!
  setInterval(pollPhp, 15000);
}

applyTod(tod);
loaderEl.classList.add("hidden");

const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _move = new THREE.Vector3();
let last = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - last) * 0.001, 0.05);
  last = now;

  shared.uTime.value += dt;
  tod = lerp(tod, targetTod, Math.min(1, dt * 3.5));
  applyTod(tod);

  for (const l of lanterns) {
    l.mesh.position.y += l.speed * dt;
    l.mesh.position.x = l.x + Math.sin(shared.uTime.value * 0.45 + l.phase) * 0.8;
    if (l.mesh.position.y > 28) l.mesh.position.y = 0.8;
  }

  for (const k of koiList) {
    k.ang += k.spd * dt;
    const x = Math.cos(k.ang) * k.rad;
    const z = k.zOff + Math.sin(k.ang) * k.rad * 0.65;
    k.mesh.position.set(x, k.y + Math.sin(shared.uTime.value * 1.1 + k.ang) * 0.16, z);
    k.mesh.rotation.y = -k.ang + (k.spd > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
  }

  if (hasPortrait) {
    revealProgress = lerp(revealProgress, revealTarget, Math.min(1, dt * 0.92));
    swarmUniforms.uReveal.value = revealProgress;
    portraitUniforms.uPortraitAlpha.value = smoothstep(0.18, 0.92, revealProgress);
  }

  if (keys.size > 0 && !tourOn) {
    const speed = (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 12 : 6) * dt;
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
      if (!dived) camera.position.y = Math.max(0.75, camera.position.y);
    }
  }

  if (tourOn) {
    tourT += dt;
    applyTourChoreography(tourT);
  } else if (camGoalPos && camGoalTarget) {
    // Smooth organic camera glide (smooth vertical dive plunge / surface rise!)
    const speed = camGoalPos.y < 0 || dived ? 2.15 : 3.0;
    const k = Math.min(1, dt * speed);
    camera.position.lerp(camGoalPos, k);
    controls.target.lerp(camGoalTarget, k);
    if (camera.position.distanceTo(camGoalPos) < 0.04) {
      camGoalPos = null;
      camGoalTarget = null;
    }
  }

  // Gentle organic underwater buoyancy camera sway when submerged!
  if (dived && !tourOn) {
    camera.position.y += Math.sin(shared.uTime.value * 0.9) * 0.0022;
    camera.position.x += Math.cos(shared.uTime.value * 0.65) * 0.0018;
  }

  syncWorldByCameraY();

  // Animate brief turquoise water meniscus shimmer when plunging in or surfacing!
  if (meniscusFlash > 0.005) {
    meniscusFlash = Math.max(0, meniscusFlash - dt * 1.65);
    diveVeil.style.opacity = String(meniscusFlash * 0.85);
    const blurPx = (meniscusFlash * 6).toFixed(1);
    diveVeil.style.backdropFilter = `blur(${blurPx}px)`;
    diveVeil.style.webkitBackdropFilter = `blur(${blurPx}px)`;
  } else if (diveVeil.style.opacity !== "0") {
    diveVeil.style.opacity = "0";
    diveVeil.style.backdropFilter = "blur(0px)";
    diveVeil.style.webkitBackdropFilter = "blur(0px)";
  }

  controls.update();
  renderFrame();
}
requestAnimationFrame(animate);

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

// Standalone real-time view of the Blender-built cover scene.
// The GLB is exported Y-up, so Blender's +Z (up) is three.js +Y and
// Blender's +Y (into the painting) is three.js -Z.

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04060d);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 4000);
camera.position.set(0.0, 14.0, 32.0);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 5.0, -20.0);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 2;
controls.maxDistance = 220;
controls.update();

// Lights: the GLB carries emissive materials, these lights shape the hulls.
scene.add(new THREE.HemisphereLight(0x8fb6ff, 0x1a0f0a, 0.85));

const key = new THREE.DirectionalLight(0xfff0dd, 3.0);
key.position.set(-30, 40, 20);
scene.add(key);

const rim = new THREE.DirectionalLight(0x6fb8ff, 2.2);
rim.position.set(30, 20, -30);
scene.add(rim);

const fill = new THREE.DirectionalLight(0x9fc8ff, 1.0);
fill.position.set(10, 6, 30);
scene.add(fill);

const starLight = new THREE.PointLight(0xff3a12, 900, 220, 2);
starLight.position.set(-22, 27, -52);
scene.add(starLight);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.28, // strength
  0.5, // radius
  0.92, // threshold
);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const loading = document.getElementById('loading');

const modelUrl = new URLSearchParams(window.location.search).get('model') || '/models/space-cover-scene.glb';

new GLTFLoader().load(
  modelUrl,
  (gltf) => {
    scene.add(gltf.scene);
    loading.classList.add('hidden');
    // Expose a tiny handle for screenshots / automation.
    window.__spaceBattle = { scene, camera, controls, renderer };
  },
  undefined,
  (err) => {
    console.error('[space-battle] GLB load failed', err);
    loading.innerHTML = '<div id="error">Could not load /models/space-cover-scene.glb.<br>Run the Blender build first.</div>';
  },
);

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
}
window.addEventListener('resize', resize);

function tick() {
  requestAnimationFrame(tick);
  controls.update();
  composer.render();
}
tick();

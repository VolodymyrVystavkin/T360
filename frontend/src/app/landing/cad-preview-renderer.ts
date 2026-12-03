import {
  ACESFilmicToneMapping,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  GridHelper,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PCFShadowMap,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  Spherical,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

type CadMesh = Array<[positions: Float32Array, indices: Uint16Array]>;

const surfaceMaterials = [
  { color: 0xbfc8d0, metalness: 0.83, roughness: 0.28 },
  { color: 0xdfebf5, metalness: 0.94, roughness: 0.22 },
  { color: 0x283137, metalness: 0.2, roughness: 0.46 },
  { color: 0x8f9eac, metalness: 0.93, roughness: 0.25 },
];

export function decodeCadMesh(buffer: ArrayBuffer): CadMesh {
  const view = new DataView(buffer);
  let offset = 0;
  const groups = surfaceMaterials.map((): CadMesh[number] => {
    // Each group stores vertex and index counts, signed hundredths of a millimeter,
    // and unsigned triangle indices. All values are 16-bit little-endian words.
    const vertexCount = view.getUint16(offset, true);
    const indexCount = view.getUint16(offset + 2, true);
    offset += 4;
    const coordinates = new Float32Array(vertexCount * 3);
    const indices = new Uint16Array(indexCount);
    for (let index = 0; index < coordinates.length; index++, offset += 2) {
      coordinates[index] = view.getInt16(offset, true) / 100;
    }
    for (let index = 0; index < indices.length; index++, offset += 2) {
      const vertex = view.getUint16(offset, true);
      if (vertex >= vertexCount) throw new Error('Invalid model index');
      indices[index] = vertex;
    }
    return [coordinates, indices];
  });
  if (offset !== buffer.byteLength) throw new Error('Invalid model size');
  return groups;
}

function studioEnvironment(renderer: WebGLRenderer) {
  const map = document.createElement('canvas');
  map.width = 512;
  map.height = 256;
  const surface = map.getContext('2d');
  if (!surface) throw new Error('Cannot initialize studio lighting');

  surface.fillStyle = '#747d89';
  surface.fillRect(0, 0, map.width, map.height);
  surface.fillStyle = '#d5dde3';
  surface.fillRect(0, 0, map.width, 65);
  surface.fillStyle = '#3c4450';
  surface.fillRect(0, 169, map.width, 87);

  // The long softboxes give the machined faces clean, directional reflections.
  surface.fillStyle = '#ffffff';
  surface.fillRect(40, 39, 131, 49);
  surface.fillRect(263, 49, 88, 54);
  surface.fillStyle = '#f0f6ff';
  surface.fillRect(420, 97, 35, 47);
  surface.fillStyle = '#262c36';
  surface.fillRect(170, 108, 75, 30);

  const texture = new CanvasTexture(map);
  texture.colorSpace = SRGBColorSpace;
  texture.mapping = EquirectangularReflectionMapping;
  const resolver = new PMREMGenerator(renderer);
  try {
    return resolver.fromEquirectangular(texture);
  } finally {
    texture.dispose();
    resolver.dispose();
  }
}

export function renderCadPreview(
  canvas: HTMLCanvasElement,
  model: CadMesh,
  onContextLost: () => void,
) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.37;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const scene = new Scene();
  scene.background = new Color(0x222a32);
  let environment: ReturnType<typeof studioEnvironment> | undefined;
  let controls: OrbitControls | undefined;
  let observer: ResizeObserver | undefined;

  function dispose() {
    observer?.disconnect();
    controls?.dispose();
    canvas.removeEventListener('keydown', rotateByKey);
    canvas.removeEventListener('webglcontextlost', contextLost);
    scene.traverse((node) => {
      if (node instanceof DirectionalLight) node.shadow.dispose();
      if (!(node instanceof Mesh || node instanceof GridHelper)) return;
      node.geometry.dispose();
      node.material.dispose();
    });
    scene.clear();
    environment?.dispose();
    renderer.dispose();
  }

  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 3000);
  const center = new Vector3(0, 32, 0);
  function draw() {
    renderer.render(scene, camera);
  }

  function resize() {
    const { clientWidth, clientHeight } = canvas;
    if (clientWidth < 1 || clientHeight < 1) return;
    const ratio = clientWidth / clientHeight;
    const size = Math.max(125, 164 / ratio);
    camera.left = (-size * ratio) / 2;
    camera.right = (size * ratio) / 2;
    camera.top = size / 2;
    camera.bottom = -size / 2;
    camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight, false);
    draw();
  }

  function rotateByKey(event: KeyboardEvent) {
    if (!controls) return;
    const offset = camera.position.clone().sub(controls.target);
    const orbit = new Spherical().setFromVector3(offset);
    const increment = Math.PI / 18;
    switch (event.key) {
      case 'ArrowLeft':
        orbit.theta += increment;
        break;
      case 'ArrowRight':
        orbit.theta -= increment;
        break;
      case 'ArrowUp':
        orbit.phi -= increment;
        break;
      case 'ArrowDown':
        orbit.phi += increment;
        break;
      default:
        return;
    }
    event.preventDefault();
    orbit.phi = Math.min(controls.maxPolarAngle, Math.max(controls.minPolarAngle, orbit.phi));
    camera.position.copy(offset.setFromSpherical(orbit).add(controls.target));
    controls.update();
  }

  function contextLost(event: Event) {
    event.preventDefault();
    onContextLost();
  }

  try {
    environment = studioEnvironment(renderer);
    scene.environment = environment.texture;
    scene.environmentIntensity = 1.5;

    model.forEach(([positions, indices], index) => {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(positions, 3));
      geometry.setIndex(new BufferAttribute(indices, 1));
      geometry.computeVertexNormals();
      const part = new Mesh(geometry, new MeshStandardMaterial(surfaceMaterials[index]));
      part.castShadow = true;
      part.receiveShadow = true;
      scene.add(part);
    });

    const floor = new Mesh(
      new PlaneGeometry(2000, 2000),
      new MeshStandardMaterial({ color: 0x141921, metalness: 0.1, roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.12;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new GridHelper(1500, 150, 0x6b7b89, 0x65737f);
    grid.material.transparent = true;
    grid.material.opacity = 0.24;
    grid.material.depthWrite = false;
    grid.position.y = -0.06;
    scene.add(grid);

    const key = new DirectionalLight(0xf9fbff, 2.5);
    key.position.set(-125, 200, 150);
    key.castShadow = true;
    key.shadow.camera.left = -105;
    key.shadow.camera.right = 105;
    key.shadow.camera.top = 105;
    key.shadow.camera.bottom = -105;
    key.shadow.camera.far = 390;
    key.shadow.mapSize.set(1536, 1536);
    key.shadow.normalBias = 0.45;
    key.shadow.bias = -0.00013;
    key.shadow.radius = 4;
    scene.add(key);
    const bounce = new DirectionalLight(0xc4d8f8, 0.85);
    bounce.position.set(110, 120, -135);
    scene.add(bounce, new HemisphereLight(0xe4ebf1, 0x4c545d, 1.1));

    camera.position.copy(center).add(new Vector3(1.75, 1.3, 2.65).setLength(260));
    controls = new OrbitControls(camera, canvas);
    controls.target.copy(center);
    controls.minPolarAngle = 0.15;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.enableDamping = false;
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.update();
    controls.saveState();
    controls.addEventListener('change', draw);

    observer = new ResizeObserver(resize);
    observer.observe(canvas);
    canvas.addEventListener('keydown', rotateByKey);
    canvas.addEventListener('webglcontextlost', contextLost);
    resize();

    return { dispose, reset: () => controls?.reset() };
  } catch (error) {
    dispose();
    throw error;
  }
}

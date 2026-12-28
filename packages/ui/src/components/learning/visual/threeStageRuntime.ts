import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type Ref,
} from 'vue';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export type ThreeStageBuildContext = {
  group: THREE.Group;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
};

type RuntimeOptions = {
  build: (context: ThreeStageBuildContext) => void;
  watchSource: () => unknown;
  cameraPosition?: [number, number, number];
  cameraTarget?: [number, number, number];
  minDistance?: number;
  maxDistance?: number;
  autoRotateSpeed?: number;
  mouseButtons?: Partial<Record<'LEFT' | 'MIDDLE' | 'RIGHT', THREE.MOUSE>>;
};

export function useThreeStageRuntime(options: RuntimeOptions): {
  canvas: Ref<HTMLCanvasElement | null>;
  host: Ref<HTMLElement | null>;
  status: Ref<'loading' | 'ready' | 'fallback'>;
  rebuild: () => void;
  setOverlay: (object: THREE.Object3D | null) => void;
  getCamera: () => THREE.PerspectiveCamera | null;
  fit: () => void;
} {
  const canvas = ref<HTMLCanvasElement | null>(null);
  const host = ref<HTMLElement | null>(null);
  const status = ref<'loading' | 'ready' | 'fallback'>('loading');
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.PerspectiveCamera | null = null;
  let controls: OrbitControls | null = null;
  let group: THREE.Group | null = null;
  let overlay: THREE.Object3D | null = null;
  let animationFrame = 0;
  let resizeObserver: ResizeObserver | null = null;

  function disposeObject(object: THREE.Object3D): void {
    object.traverse((node) => {
      const disposable = node as THREE.Object3D & {
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[];
      };
      disposable.geometry?.dispose();
      const materials = Array.isArray(disposable.material)
        ? disposable.material
        : disposable.material ? [disposable.material] : [];
      for (const material of materials) {
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) value.dispose();
        }
        material.dispose();
      }
    });
  }

  function clearGroup(): void {
    if (!scene || !group) return;
    scene.remove(group);
    disposeObject(group);
    group = null;
  }

  function setOverlay(object: THREE.Object3D | null): void {
    if (overlay && scene) scene.remove(overlay);
    if (overlay) disposeObject(overlay);
    overlay = object;
    if (overlay && scene) scene.add(overlay);
    if (renderer && scene && camera) renderer.render(scene, camera);
  }

  function rebuild(): void {
    if (!scene || !camera || status.value !== 'ready') return;
    clearGroup();
    group = new THREE.Group();
    options.build({ group, scene, camera });
    scene.add(group);
    renderer?.render(scene, camera);
  }

  function init(): void {
    const element = canvas.value;
    if (!element || !host.value) return;
    if (typeof window === 'undefined' || !('WebGLRenderingContext' in window)) {
      status.value = 'fallback';
      return;
    }
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: element,
        antialias: true,
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      status.value = 'fallback';
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setClearColor(0x000000, 0);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(...(options.cameraPosition || [6.6, 5.2, 7.4]));
    camera.lookAt(...(options.cameraTarget || [0, 0, 0]));

    controls = new OrbitControls(camera, element);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minDistance = options.minDistance ?? 4;
    controls.maxDistance = options.maxDistance ?? 15;
    controls.target.set(...(options.cameraTarget || [0, 0, 0]));
    controls.autoRotate = !(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false);
    controls.autoRotateSpeed = options.autoRotateSpeed ?? 0.35;
    if (options.mouseButtons) {
      controls.mouseButtons = {
        ...controls.mouseButtons,
        ...options.mouseButtons,
      };
    }

    const ambient = new THREE.AmbientLight(0xffffff, 1.6);
    const directional = new THREE.DirectionalLight(0xffffff, 2.1);
    directional.position.set(4, 8, 6);
    scene.add(ambient, directional);
    if (overlay) scene.add(overlay);

    status.value = 'ready';
    resize();
    rebuild();
    renderFrame();
  }

  function renderFrame(): void {
    if (!renderer || !scene || !camera) return;
    controls?.update();
    renderer.render(scene, camera);
    animationFrame = requestAnimationFrame(renderFrame);
  }

  function resize(): void {
    if (!renderer || !camera || !host.value) return;
    const rect = host.value.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function fit(): void {
    if (!group || !camera || !controls) return;
    group.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(group);
    if (bounds.isEmpty()) return;
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const direction = camera.position.clone().sub(controls.target);
    if (direction.lengthSq() < 1e-9) direction.set(1, 0.8, 1);
    direction.normalize();
    const vertical = sphere.radius / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const horizontal = vertical / Math.max(0.1, camera.aspect);
    const distance = Math.max(1, Math.max(vertical, horizontal) * 1.15);
    camera.position.copy(sphere.center).add(direction.multiplyScalar(distance));
    controls.target.copy(sphere.center);
    controls.update();
    if (scene) renderer?.render(scene, camera);
  }

  onMounted(async () => {
    await nextTick();
    init();
    if (status.value !== 'ready') return;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(resize);
      if (host.value) resizeObserver.observe(host.value);
    } else {
      window.addEventListener('resize', resize);
    }
  });

  watch(options.watchSource, rebuild, { deep: true });

  onBeforeUnmount(() => {
    cancelAnimationFrame(animationFrame);
    resizeObserver?.disconnect();
    resizeObserver = null;
    window.removeEventListener('resize', resize);
    clearGroup();
    if (overlay) {
      scene?.remove(overlay);
      disposeObject(overlay);
      overlay = null;
    }
    controls?.dispose();
    controls = null;
    renderer?.dispose();
    renderer = null;
    scene = null;
    camera = null;
  });

  return {
    canvas,
    host,
    status,
    rebuild,
    setOverlay,
    getCamera: () => camera,
    fit,
  };
}

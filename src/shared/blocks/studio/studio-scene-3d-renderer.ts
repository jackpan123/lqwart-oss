import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

import type {
  DirectorScene3D,
  SceneObject3D,
} from '@/shared/contracts/director-scene-3d';

import { disposeImportedModel } from './studio-scene-3d-import';

const rad = THREE.MathUtils.degToRad;
function mannequin(item: SceneObject3D) {
  const root = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({
    color: item.color,
    roughness: 0.65,
  });
  const jointMaterial = new THREE.MeshStandardMaterial({ color: '#161b25' });
  function part(
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    position: number[],
    scale: number[] = [1, 1, 1],
    mat = material
  ) {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(...(position as [number, number, number]));
    mesh.scale.set(...(scale as [number, number, number]));
    parent.add(mesh);
    return mesh;
  }
  function joint(parent: THREE.Object3D, name: string, at: number[]) {
    const group = new THREE.Group();
    group.position.set(...(at as [number, number, number]));
    const angles = item.pose?.[
      name as keyof NonNullable<SceneObject3D['pose']>
    ] ?? [0, 0, 0];
    group.rotation.set(...(angles.map(rad) as [number, number, number]));
    parent.add(group);
    return group;
  }
  const body = joint(root, 'body', [0, 1, 0]);
  part(body, new THREE.SphereGeometry(0.19, 16, 12), [0, 0, 0], [1, 0.65, 0.7]);
  const torso = joint(body, 'torso', [0, 0.08, 0]);
  part(
    torso,
    new THREE.SphereGeometry(1, 20, 16),
    [0, 0.23, 0],
    [0.24, 0.31, 0.13]
  );
  const head = joint(torso, 'head', [0, 0.57, 0]);
  part(
    head,
    new THREE.SphereGeometry(0.14, 20, 16),
    [0, 0.08, 0],
    [0.85, 1.2, 0.9]
  );
  // A small dark face plane makes orientation unambiguous without a downloaded character asset.
  part(
    head,
    new THREE.SphereGeometry(0.07, 12, 8),
    [0, 0.07, 0.115],
    [1, 1, 0.15],
    jointMaterial
  );
  for (const [side, sign] of [
    ['left', -1],
    ['right', 1],
  ] as const) {
    const shoulder = joint(torso, `${side}Shoulder`, [sign * 0.28, 0.43, 0]);
    part(
      shoulder,
      new THREE.SphereGeometry(0.07, 12, 10),
      [0, 0, 0],
      [1, 1, 1],
      jointMaterial
    );
    part(
      shoulder,
      new THREE.CapsuleGeometry(0.065, 0.21, 4, 12),
      [0, -0.17, 0]
    );
    const elbow = joint(shoulder, `${side}Elbow`, [0, -0.33, 0]);
    part(
      elbow,
      new THREE.SphereGeometry(0.055, 12, 10),
      [0, 0, 0],
      [1, 1, 1],
      jointMaterial
    );
    part(elbow, new THREE.CapsuleGeometry(0.05, 0.21, 4, 12), [0, -0.15, 0]);
    part(
      elbow,
      new THREE.SphereGeometry(0.065, 12, 8),
      [0, -0.34, 0],
      [0.7, 1.3, 0.6]
    );
    const hip = joint(body, `${side}Hip`, [sign * 0.115, -0.1, 0]);
    part(hip, new THREE.CapsuleGeometry(0.085, 0.26, 4, 12), [0, -0.2, 0]);
    const knee = joint(hip, `${side}Knee`, [0, -0.4, 0]);
    part(
      knee,
      new THREE.SphereGeometry(0.065, 12, 10),
      [0, 0, 0],
      [1, 1, 1],
      jointMaterial
    );
    part(knee, new THREE.CapsuleGeometry(0.065, 0.27, 4, 12), [0, -0.19, 0]);
    part(knee, new THREE.BoxGeometry(0.13, 0.09, 0.26), [0, -0.45, 0.055]);
  }
  return root;
}
function geometry(kind: SceneObject3D['kind']) {
  switch (kind) {
    case 'sphere':
      return new THREE.SphereGeometry(0.5, 32, 24);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 32);
    case 'torus':
      return new THREE.TorusGeometry(0.4, 0.15, 16, 48);
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, 32);
    case 'pyramid':
      return new THREE.ConeGeometry(0.6, 1, 4);
    default:
      return new THREE.BoxGeometry(1, 1, 1);
  }
}
function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => {
    if (
      child instanceof THREE.Mesh ||
      child instanceof THREE.LineSegments ||
      child instanceof THREE.Sprite
    ) {
      if ('geometry' in child) child.geometry.dispose();
      for (const material of Array.isArray(child.material)
        ? child.material
        : [child.material]) {
        if ('map' in material)
          (material.map as THREE.Texture | null)?.dispose();
        material.dispose();
      }
    }
  });
}
function label(text: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 80;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#171717cc';
  ctx.roundRect(0, 0, 512, 80, 24);
  ctx.fill();
  ctx.fillStyle = 'white';
  ctx.font = '32px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text.slice(0, 24), 256, 52);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(canvas),
      depthTest: false,
    })
  );
  sprite.scale.set(1.3, 0.21, 1);
  return sprite;
}
export function createScene3DRenderer(
  host: HTMLElement,
  onSelect: (id: string | null) => void,
  onTransform: (id: string, patch: Partial<SceneObject3D>) => void,
  onError: (message: string) => void = () => {}
) {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  host.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', '3D 视口');
  renderer.domElement.style.touchAction = 'none';
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x343a53, 2));
  const light = new THREE.DirectionalLight(0xffffff, 3);
  light.position.set(4, 8, 6);
  scene.add(light);
  const content = new THREE.Group();
  scene.add(content);
  const director = new THREE.PerspectiveCamera(50, 1, 0.01, 3000);
  director.position.set(0, 2.2, 7.5);
  const orbit = new OrbitControls(director, renderer.domElement);
  orbit.target.set(0, 1, 0);
  orbit.update();
  const shotCamera = new THREE.PerspectiveCamera(50, 1, 0.01, 3000);
  const transform = new TransformControls(director, renderer.domElement);
  scene.add(transform.getHelper());
  let data: DirectorScene3D | null = null,
    selected: string | null = null,
    cameraId: string | null = null,
    cameraView = false;
  let objects = new Map<string, THREE.Group>();
  let grid: THREE.GridHelper | null = null;
  let disposed = false;
  const modelCache = new Map<string, Promise<THREE.Object3D>>();
  const textureCache = new Map<string, Promise<THREE.Texture>>();
  let panorama: THREE.Mesh | null = null;
  const pendingAssets = new Set<Promise<unknown>>();
  function track(task: Promise<unknown>) {
    pendingAssets.add(task);
    void task
      .catch(() => onError('资源加载失败，请检查网络后重新打开导演台。'))
      .finally(() => pendingAssets.delete(task));
  }
  function clearObjects() {
    for (const root of objects.values()) {
      // Imported clones share cached geometries/materials. Dispose them only when the editor closes.
      for (const child of [...root.children]) {
        root.remove(child);
        if (!child.userData.importedAsset) disposeObject(child);
      }
    }
    content.clear();
    objects.clear();
  }
  const activeCamera = () => (cameraView ? shotCamera : director);
  const resize = () => {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    director.aspect = w / h;
    director.updateProjectionMatrix();
    shotCamera.aspect = w / h;
    shotCamera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  transform.addEventListener('dragging-changed', (e) => {
    orbit.enabled = !e.value && !cameraView;
  });
  transform.addEventListener('mouseUp', () => {
    const obj = transform.object;
    if (!obj || !selected) return;
    const item = data?.objects.find((item) => item.id === selected);
    const cameraTarget =
      item?.kind === 'camera' && transform.mode === 'rotate'
        ? new THREE.Vector3(
            0,
            0,
            -new THREE.Vector3(...(item.target ?? [0, 1, 0])).distanceTo(
              obj.position
            )
          )
            .applyQuaternion(obj.quaternion)
            .add(obj.position)
            .toArray()
        : undefined;
    onTransform(selected, {
      ...(cameraTarget ? { target: cameraTarget } : {}),
      position: obj.position.toArray(),
      rotation: [obj.rotation.x, obj.rotation.y, obj.rotation.z].map(
        THREE.MathUtils.radToDeg
      ) as [number, number, number],
      scale: obj.scale
        .toArray()
        .map((n) => Math.max(0.05, Math.min(20, n))) as [
        number,
        number,
        number,
      ],
    });
  });
  let start = [0, 0];
  const down = (e: PointerEvent) => {
    start = [e.clientX, e.clientY];
  };
  const up = (e: PointerEvent) => {
    if (
      transform.axis ||
      Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 4 ||
      e.button !== 0
    )
      return;
    const rect = renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(
      new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        (-(e.clientY - rect.top) / rect.height) * 2 + 1
      ),
      activeCamera()
    );
    const hit = ray
      .intersectObjects(
        [...objects.values()].filter((object) => object.visible),
        true
      )
      .find((h) => h.object.visible);
    let obj: THREE.Object3D | undefined = hit?.object;
    while (obj && !obj.userData.id) obj = obj.parent ?? undefined;
    onSelect(obj?.userData.id ?? null);
  };
  renderer.domElement.addEventListener('pointerdown', down);
  renderer.domElement.addEventListener('pointerup', up);
  function syncCamera() {
    const item =
      data?.objects.find((o) => o.kind === 'camera' && o.id === cameraId) ??
      data?.objects.find((o) => o.kind === 'camera');
    if (!item) return;
    shotCamera.position.fromArray(item.position).multiplyScalar(data!.scale);
    shotCamera.lookAt(
      new THREE.Vector3(...(item.target ?? [0, 1, 0])).multiplyScalar(
        data!.scale
      )
    );
    shotCamera.fov = item.fov ?? 50;
    shotCamera.updateProjectionMatrix();
  }
  function attach() {
    transform.detach();
    const item = data?.objects.find((o) => o.id === selected);
    const object = selected ? objects.get(selected) : null;
    if (item && object && !item.locked && item.visible && !cameraView)
      transform.attach(object);
  }
  const frame = () => {
    renderer.render(scene, activeCamera());
  };
  renderer.setAnimationLoop(frame);
  return {
    update(next: DirectorScene3D) {
      data = next;
      transform.detach();
      clearObjects();
      scene.background = new THREE.Color(next.background);
      content.scale.setScalar(next.scale);
      if (panorama) {
        scene.remove(panorama);
        panorama.geometry.dispose();
        (panorama.material as THREE.Material).dispose();
        panorama = null;
      }
      if (next.panorama) {
        const asset = next.panorama;
        const shell = new THREE.Mesh(
          new THREE.SphereGeometry(asset.radius, 64, 32),
          new THREE.MeshBasicMaterial({ side: THREE.BackSide })
        );
        shell.rotation.y = rad(asset.rotation);
        panorama = shell;
        if (!textureCache.has(asset.url))
          textureCache.set(
            asset.url,
            new THREE.TextureLoader().loadAsync(asset.url).then((texture) => {
              texture.colorSpace = THREE.SRGBColorSpace;
              if (disposed) texture.dispose();
              return texture;
            })
          );
        track(
          textureCache.get(asset.url)!.then((texture) => {
            if (disposed || panorama !== shell) return;
            shell.material.map = texture;
            shell.material.needsUpdate = true;
            scene.add(shell);
          })
        );
      }
      if (grid) {
        scene.remove(grid);
        disposeObject(grid);
      }
      grid = new THREE.GridHelper(100, 100, 0x516078, 0x303d56);
      grid.visible = next.grid;
      grid.position.y = next.groundHeight;
      for (const m of Array.isArray(grid.material)
        ? grid.material
        : [grid.material]) {
        m.transparent = true;
        m.opacity = next.groundOpacity;
      }
      scene.add(grid);
      for (const item of next.objects) {
        const root = new THREE.Group();
        root.userData.id = item.id;
        root.visible = item.visible;
        if (item.kind === 'character') root.add(mannequin(item));
        else if (item.kind === 'model' && item.modelUrl) {
          if (!modelCache.has(item.modelUrl))
            modelCache.set(
              item.modelUrl,
              new GLTFLoader().loadAsync(item.modelUrl).then((gltf) => {
                if (disposed) disposeImportedModel(gltf.scene);
                return gltf.scene;
              })
            );
          track(
            modelCache.get(item.modelUrl)!.then((template) => {
              if (disposed || objects.get(item.id) !== root) return;
              const model = clone(template);
              model.userData.importedAsset = true;
              root.add(model);
            })
          );
        } else if (item.kind === 'camera') {
          const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(0.24, 0.18, 0.32),
            new THREE.MeshStandardMaterial({ color: '#adb5c7' })
          );
          root.add(mesh);
        } else {
          const mesh = new THREE.Mesh(
            geometry(item.kind),
            new THREE.MeshStandardMaterial({
              color: item.color,
              roughness: 0.6,
            })
          );
          mesh.position.y = 0.5;
          root.add(mesh);
        }
        root.position.fromArray(item.position);
        root.rotation.set(
          ...(item.rotation.map(rad) as [number, number, number])
        );
        if (item.kind === 'camera') {
          const orientation = new THREE.PerspectiveCamera();
          orientation.position.fromArray(item.position);
          orientation.lookAt(new THREE.Vector3(...(item.target ?? [0, 1, 0])));
          root.quaternion.copy(orientation.quaternion);
        }
        root.scale.fromArray(item.scale);
        if (next.labels) {
          const text = label(item.name);
          text.position.y = item.kind === 'character' ? 2.1 : 1.2;
          root.add(text);
        }
        content.add(root);
        objects.set(item.id, root);
      }
      transform.setTranslationSnap(next.snap ? 0.25 : null);
      transform.setRotationSnap(next.snap ? rad(15) : null);
      syncCamera();
      attach();
    },
    select(id: string | null) {
      selected = id;
      attach();
    },
    mode(mode: 'translate' | 'rotate' | 'scale') {
      transform.setMode(mode);
    },
    view(shot: boolean, id: string | null) {
      cameraView = shot;
      cameraId = id;
      orbit.enabled = !shot;
      syncCamera();
      attach();
    },
    axis(axis: 'x' | 'y' | 'z', sign = 1) {
      cameraView = false;
      orbit.enabled = true;
      director.position
        .copy(orbit.target)
        .add(
          new THREE.Vector3(
            axis === 'x' ? sign * 7 : 0,
            axis === 'y' ? sign * 7 : 0.001,
            axis === 'z' ? sign * 7 : 0
          )
        );
      orbit.update();
      attach();
    },
    move(key: string) {
      if (cameraView) return;
      const forward = new THREE.Vector3();
      director.getWorldDirection(forward);
      const right = new THREE.Vector3()
        .crossVectors(forward, director.up)
        .normalize();
      const delta =
        key === 'w'
          ? forward
          : key === 's'
            ? forward.negate()
            : key === 'a'
              ? right.negate()
              : key === 'd'
                ? right
                : new THREE.Vector3(0, key === 'e' ? 1 : -1, 0);
      delta.multiplyScalar(0.2);
      director.position.add(delta);
      orbit.target.add(delta);
      orbit.update();
    },
    async snapshot(aspect: string) {
      await Promise.all([...pendingAssets]);
      const [a, b] = aspect.split(':').map(Number);
      const w = a >= b ? 1280 : Math.round((1280 * a) / b),
        h = a >= b ? Math.round((1280 * b) / a) : 1280;
      const wasVisible = transform.getHelper().visible;
      transform.getHelper().visible = false;
      const camera = activeCamera();
      const previousAspect = camera.aspect;
      const size = renderer.getSize(new THREE.Vector2());
      const pixelRatio = renderer.getPixelRatio();
      try {
        renderer.setPixelRatio(1);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
        return await new Promise<Blob>((resolve, reject) =>
          renderer.domElement.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error('截图失败'))),
            'image/png'
          )
        );
      } finally {
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(size.x, size.y, false);
        camera.aspect = previousAspect;
        camera.updateProjectionMatrix();
        transform.getHelper().visible = wasVisible;
      }
    },
    dispose() {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      renderer.domElement.removeEventListener('pointerdown', down);
      renderer.domElement.removeEventListener('pointerup', up);
      transform.dispose();
      orbit.dispose();
      disposed = true;
      clearObjects();
      for (const promise of modelCache.values())
        void promise.then(disposeImportedModel).catch(() => {});
      for (const promise of textureCache.values())
        void promise.then((t) => t.dispose()).catch(() => {});
      if (panorama) {
        panorama.geometry.dispose();
        (panorama.material as THREE.Material).dispose();
      }
      if (grid) disposeObject(grid);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

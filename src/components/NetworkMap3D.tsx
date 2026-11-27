import { ChevronDown, ChevronUp, Compass, Eye, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { NetworkDevice } from '../lib/types.ts';

interface NetworkMap3DProps {
  devices: NetworkDevice[];
  selectedDeviceId: string | null;
  onSelectDevice: (device: NetworkDevice) => void;
}

type CameraPreset = 'overview' | 'core' | 'top';

const _vec3 = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createFloorGridTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0c1220';
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = 'rgba(59, 158, 255, 0.14)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 512; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  return tex;
}

function createContactDiscTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 64);
    grad.addColorStop(0, 'rgba(0,0,0,0.6)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildRouterGroup(
  metalMat: THREE.MeshStandardMaterial,
  darkMat: THREE.MeshStandardMaterial,
  accentMat: THREE.MeshStandardMaterial,
  contactMat: THREE.MeshBasicMaterial,
): { group: THREE.Group; ring: THREE.Mesh } {
  const group = new THREE.Group();

  const shadowDisc = new THREE.Mesh(new THREE.CircleGeometry(2.6, 24), contactMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.02;
  group.add(shadowDisc);

  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.0, 0.28, 24), darkMat);
  plinth.position.y = 0.14;
  group.add(plinth);

  const coreChassis = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 1.05, 20), metalMat);
  coreChassis.position.y = 0.8;
  group.add(coreChassis);

  const energyRing = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.06, 10, 36), accentMat);
  energyRing.rotation.x = Math.PI / 2;
  energyRing.position.y = 0.92;
  group.add(energyRing);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.15, 0.35, 20), darkMat);
  cap.position.y = 1.5;
  group.add(cap);

  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.95, 0.24), metalMat);
    fin.position.set(Math.cos(ang) * 1.15, 1.45, Math.sin(ang) * 1.15);
    fin.rotation.y = -ang;
    group.add(fin);
  }

  return { group, ring: energyRing };
}

function buildDeviceGroup(
  device: NetworkDevice,
  bodyMat: THREE.MeshStandardMaterial,
  trimMat: THREE.MeshStandardMaterial,
  statusMat: THREE.MeshStandardMaterial,
  contactMat: THREE.MeshBasicMaterial,
): THREE.Group {
  const group = new THREE.Group();
  group.userData = { deviceId: device.id };

  const shadowDisc = new THREE.Mesh(new THREE.CircleGeometry(1.3, 18), contactMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.02;
  group.add(shadowDisc);

  const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.14, 18), trimMat);
  pad.position.y = 0.07;
  group.add(pad);

  if (device.category === 'storage') {
    const rack = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.25, 0.95), bodyMat);
    rack.position.y = 0.76;
    group.add(rack);
    for (let bay = 0; bay < 3; bay++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.12, 0.06), statusMat);
      strip.position.set(0, 0.42 + bay * 0.34, 0.49);
      group.add(strip);
    }
  } else if (device.category === 'mobile') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.05, 0.12), bodyMat);
    body.position.y = 0.78;
    body.rotation.x = -0.14;
    group.add(body);
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.88, 0.04), statusMat);
    screen.position.set(0, 0.78, 0.06);
    screen.rotation.x = -0.14;
    group.add(screen);
  } else {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.1, 0.68), trimMat);
    base.position.set(0, 0.22, 0.14);
    group.add(base);
    const monitor = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.74, 0.1), bodyMat);
    monitor.position.set(0, 0.72, -0.06);
    group.add(monitor);
    const display = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.62, 0.04), statusMat);
    display.position.set(0, 0.72, 0.0);
    group.add(display);
  }

  return group;
}

export function NetworkMap3D({ devices, selectedDeviceId, onSelectDevice }: NetworkMap3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSelectRef = useRef(onSelectDevice);
  onSelectRef.current = onSelectDevice;

  const devicesRef = useRef(devices);
  devicesRef.current = devices;

  const selectedIdRef = useRef(selectedDeviceId);
  selectedIdRef.current = selectedDeviceId;

  const [hudOpen, setHudOpen] = useState(true);
  const [autoOrbit, setAutoOrbit] = useState(true);
  const autoOrbitRef = useRef(true);
  const presetTargetRef = useRef<{ pos: THREE.Vector3; look: THREE.Vector3 } | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const applyPreset = (preset: CameraPreset) => {
    if (preset === 'overview') {
      presetTargetRef.current = { pos: new THREE.Vector3(0, 9.5, 16.5), look: new THREE.Vector3(0, 0.8, 0) };
    } else if (preset === 'core') {
      presetTargetRef.current = { pos: new THREE.Vector3(3.8, 3.2, 5.2), look: new THREE.Vector3(0, 0.9, 0) };
    } else {
      presetTargetRef.current = { pos: new THREE.Vector3(0.1, 21.0, 0.2), look: new THREE.Vector3(0, 0, 0) };
    }
  };

  useEffect(() => {
    autoOrbitRef.current = autoOrbit;
  }, [autoOrbit]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL is unavailable in this browser context.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 480);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL context lost. Switch to 2D Schematic or reload.');
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090d16);
    scene.fog = new THREE.FogExp2(0x090d16, 0.034);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      46,
      (container.clientWidth || 800) / (container.clientHeight || 480),
      0.1,
      120,
    );
    camera.position.set(0, 9.5, 16.5);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 4;
    controls.maxDistance = 28;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.target.set(0, 0.8, 0);
    controls.addEventListener('start', () => {
      presetTargetRef.current = null;
      autoOrbitRef.current = false;
      setAutoOrbit(false);
    });

    const hemi = new THREE.HemisphereLight(0x8ec5ff, 0x111827, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.85);
    keyLight.position.set(10, 16, 10);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x3b9eff, 0.9);
    rimLight.position.set(-10, 7, -10);
    scene.add(rimLight);

    const gridTex = createFloorGridTexture();
    gridTex.repeat.set(16, 16);
    gridTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const floorMat = new THREE.MeshStandardMaterial({
      map: gridTex,
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.18,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(72, 40), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = !isSoftwareGl;
    scene.add(floor);

    const contactTex = createContactDiscTexture();
    const contactMat = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.42,
    });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x3b485e, metalness: 0.82, roughness: 0.25 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x161f2e, metalness: 0.35, roughness: 0.65 });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0x3b9eff,
      emissive: 0x1e6fd9,
      emissiveIntensity: 0.85,
      metalness: 0.2,
      roughness: 0.2,
    });

    // Shared device materials (keeps shader compile minimal)
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.55, roughness: 0.35 });
    const selectedBodyMat = new THREE.MeshStandardMaterial({ color: 0x263854, metalness: 0.6, roughness: 0.28 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.25, roughness: 0.72 });
    const statusMats = {
      online: new THREE.MeshStandardMaterial({ color: 0x3b9eff, emissive: 0x3b9eff, emissiveIntensity: 0.65, roughness: 0.2 }),
      pending: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xf59e0b, emissiveIntensity: 0.65, roughness: 0.2 }),
      quarantined: new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 0.65, roughness: 0.2 }),
      offline: new THREE.MeshStandardMaterial({ color: 0x475569, emissive: 0x475569, emissiveIntensity: 0.15, roughness: 0.5 }),
    };
    const tubeMats = {
      online: new THREE.MeshBasicMaterial({ color: 0x3b9eff, transparent: true, opacity: 0.55 }),
      pending: new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.5 }),
      quarantined: new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.5 }),
      offline: new THREE.MeshBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.2 }),
    };

    const { group: routerGroup, ring: routerRing } = buildRouterGroup(metalMat, darkMat, accentMat, contactMat);
    scene.add(routerGroup);

    const dynamicGroup = new THREE.Group();
    scene.add(dynamicGroup);

    const interactables: THREE.Object3D[] = [];
    const packetMeshes: Array<{ mesh: THREE.Mesh; curve: THREE.QuadraticBezierCurve3; speed: number; offset: number }> = [];
    const disposableGeos: THREE.BufferGeometry[] = [floor.geometry];

    const packetGeo = new THREE.SphereGeometry(0.11, 8, 8);
    const packetMat = new THREE.MeshBasicMaterial({ color: 0x60cdff });
    disposableGeos.push(packetGeo);

    const rebuildTopologyNodes = (list: NetworkDevice[]) => {
      while (dynamicGroup.children.length > 0) {
        dynamicGroup.remove(dynamicGroup.children[0]);
      }
      interactables.length = 0;
      packetMeshes.length = 0;

      const count = Math.max(1, list.length);
      const radius = 8.2;

      list.forEach((dev, idx) => {
        const ang = (idx / count) * Math.PI * 2;
        const x = Math.cos(ang) * radius;
        const z = Math.sin(ang) * radius;

        const isOnline = dev.status === 'online';
        const stateKey: keyof typeof statusMats =
          dev.trustState === 'quarantined'
            ? 'quarantined'
            : dev.trustState === 'pending'
              ? 'pending'
              : isOnline
                ? 'online'
                : 'offline';

        const nodeGroup = buildDeviceGroup(
          dev,
          dev.id === selectedIdRef.current ? selectedBodyMat : bodyMat,
          trimMat,
          statusMats[stateKey],
          contactMat,
        );
        nodeGroup.position.set(x, 0, z);
        nodeGroup.lookAt(0, 0, 0);
        dynamicGroup.add(nodeGroup);
        interactables.push(nodeGroup);

        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(0, 0.9, 0),
          new THREE.Vector3(x * 0.5, 2.2, z * 0.5),
          new THREE.Vector3(x, 0.65, z),
        );
        const tubeGeo = new THREE.TubeGeometry(curve, 12, 0.035, 5, false);
        disposableGeos.push(tubeGeo);
        dynamicGroup.add(new THREE.Mesh(tubeGeo, tubeMats[stateKey]));

        if (isOnline && dev.trustState !== 'quarantined') {
          const pMesh = new THREE.Mesh(packetGeo, packetMat);
          dynamicGroup.add(pMesh);
          packetMeshes.push({
            mesh: pMesh,
            curve,
            speed: 0.35 + Math.min(0.65, (dev.downloadMbps + dev.uploadMbps) / 80),
            offset: idx * 0.21,
          });
        }
      });
    };

    rebuildTopologyNodes(devicesRef.current);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactables, true);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0].object;
        while (obj && !obj.userData?.deviceId) {
          obj = obj.parent;
        }
        const devId = obj?.userData?.deviceId;
        const found = devicesRef.current.find((d) => d.id === devId);
        if (found) onSelectRef.current(found);
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 480;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let frameId = 0;
    let disposed = false;
    let lastCountSig = devicesRef.current.map((d) => `${d.id}:${d.status}:${d.trustState}`).join('|');
    const startMs = performance.now();
    let prevMs = startMs;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const nowMs = performance.now();
      const delta = Math.min((nowMs - prevMs) / 1000, 0.1);
      const elapsed = (nowMs - startMs) / 1000;
      prevMs = nowMs;

      const currentSig = devicesRef.current.map((d) => `${d.id}:${d.status}:${d.trustState}`).join('|');
      if (currentSig !== lastCountSig) {
        lastCountSig = currentSig;
        rebuildTopologyNodes(devicesRef.current);
      }

      if (presetTargetRef.current) {
        const alpha = 1 - Math.exp(-6 * delta);
        camera.position.lerp(presetTargetRef.current.pos, alpha);
        controls.target.lerp(presetTargetRef.current.look, alpha);
        if (camera.position.distanceTo(presetTargetRef.current.pos) < 0.08) {
          presetTargetRef.current = null;
        }
      } else if (autoOrbitRef.current && !isSoftwareGl) {
        const angle = delta * 0.16;
        const x = camera.position.x * Math.cos(angle) - camera.position.z * Math.sin(angle);
        const z = camera.position.x * Math.sin(angle) + camera.position.z * Math.cos(angle);
        camera.position.set(x, camera.position.y, z);
      }

      for (const p of packetMeshes) {
        const t = (elapsed * p.speed + p.offset) % 1;
        p.curve.getPoint(t, _vec3);
        p.mesh.position.copy(_vec3);
      }

      routerRing.rotation.z = elapsed * 0.4;

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    // Schedule first frame asynchronously so click/navigation commits immediately
    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      controls.dispose();
      gridTex.dispose();
      contactTex.dispose();
      contactMat.dispose();
      floorMat.dispose();
      metalMat.dispose();
      darkMat.dispose();
      accentMat.dispose();
      bodyMat.dispose();
      selectedBodyMat.dispose();
      trimMat.dispose();
      packetMat.dispose();
      Object.values(statusMats).forEach((m) => m.dispose());
      Object.values(tubeMats).forEach((m) => m.dispose());
      for (const g of disposableGeos) g.dispose();
      renderer.dispose();
    };
  }, []);

  if (webglError) {
    return (
      <div className="flex items-center justify-center h-[520px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900 text-slate-200 p-6 text-center">
        <div>
          <p className="font-semibold text-base mb-1">3D Viewport Unavailable</p>
          <p className="text-sm text-slate-400">{webglError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-[520px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-[#090d16]">
      <div
        ref={mountRef}
        data-testid="network-3d-canvas"
        className="w-full h-full cursor-grab active:cursor-grabbing"
      />

      <div className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-[#0d1424]/90 border border-white/10 text-xs text-slate-200 pointer-events-none">
        Drag to orbit · Scroll to zoom · Click any 3D device node to inspect
      </div>

      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center z-10">
        <button
          type="button"
          onClick={() => setHudOpen((v) => !v)}
          className="mb-1.5 px-3 py-1 rounded-t-lg bg-[#111827]/95 border border-white/15 text-[11px] font-medium text-slate-200 hover:text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          {hudOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          {hudOpen ? 'Hide Controls' : 'Show Controls'}
        </button>

        {hudOpen && (
          <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 rounded-xl bg-[#0f1623]/95 border border-white/15 shadow-xl">
            <button
              type="button"
              onClick={() => applyPreset('overview')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5 text-[#60CDFF]" />
              Overview
            </button>
            <button
              type="button"
              onClick={() => applyPreset('core')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-[#60CDFF]" />
              Router Core
            </button>
            <button
              type="button"
              onClick={() => applyPreset('top')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#60CDFF]" />
              Top Down
            </button>
            <div className="w-px h-5 bg-white/10 mx-1" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setAutoOrbit((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                autoOrbit
                  ? 'bg-[#0067C0] text-white'
                  : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              Auto Orbit: {autoOrbit ? 'On' : 'Off'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

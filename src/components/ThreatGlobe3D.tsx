import { ChevronDown, ChevronUp, Compass, Crosshair, Globe, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { HUB_DEFAULT_GEO, resolveIpGeoLocation } from '../lib/networkLogic.ts';
import type { AttackTrace, PortConnection, WatchedThreat } from '../lib/types.ts';

export interface GlobeThreatMarker {
  id: string;
  ipAddress: string;
  title: string;
  city: string;
  country: string;
  asn: string;
  lat: number;
  lon: number;
  severity: 'critical' | 'warning' | 'info' | 'watched';
  status: 'active' | 'blocked' | 'mitigated' | 'watching' | 'escalated';
  port?: number;
  protocol?: string;
  traceId?: string;
  watchedId?: string;
}

interface ThreatGlobe3DProps {
  traces: AttackTrace[];
  portConnections: PortConnection[];
  watchedThreats: WatchedThreat[];
  selectedMarkerId: string | null;
  onSelectMarker: (marker: GlobeThreatMarker) => void;
}

const GLOBE_RADIUS = 4.2;
const _vec3 = new THREE.Vector3();
const _targetCamPos = new THREE.Vector3();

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

export function latLonToVector3(lat: number, lon: number, radius: number, out = new THREE.Vector3()): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  const x = -radius * Math.sin(phi) * Math.cos(theta);
  const z = radius * Math.sin(phi) * Math.sin(theta);
  const y = radius * Math.cos(phi);
  return out.set(x, y, z);
}

// Simplified continental polygons (lon, lat) for procedural equirectangular Earth texture
const CONTINENT_POLYGONS: Array<Array<[number, number]>> = [
  // North America
  [[-168, 66], [-152, 70], [-130, 70], [-95, 68], [-78, 62], [-64, 46], [-74, 40], [-81, 25], [-90, 21], [-97, 26], [-105, 19], [-85, 10], [-78, 9], [-83, 15], [-92, 14], [-105, 22], [-112, 28], [-122, 37], [-125, 49], [-138, 59], [-162, 60]],
  // Greenland
  [[-55, 60], [-42, 60], [-20, 70], [-18, 81], [-50, 82], [-68, 76], [-56, 68]],
  // South America
  [[-79, 9], [-72, 12], [-61, 10], [-50, 1], [-35, -6], [-39, -18], [-48, -28], [-58, -38], [-67, -54], [-73, -53], [-75, -42], [-71, -30], [-70, -18], [-81, -5]],
  // Europe
  [[-9, 36], [-9, 43], [-2, 43], [-4, 48], [2, 51], [8, 54], [10, 58], [5, 61], [16, 69], [28, 71], [42, 68], [60, 68], [58, 52], [44, 43], [30, 42], [24, 38], [16, 38], [12, 43], [5, 43], [0, 38]],
  // UK & Ireland
  [[-10, 51], [-6, 55], [-5, 58], [-2, 58], [1, 52], [-5, 50]],
  // Africa
  [[-17, 15], [-13, 28], [-5, 36], [10, 37], [15, 32], [32, 31], [43, 12], [51, 12], [42, -2], [40, -14], [35, -24], [27, -33], [18, -34], [14, -22], [12, -6], [8, 4], [-8, 5], [-15, 11]],
  // Madagascar
  [[44, -25], [49, -13], [50, -16], [47, -25]],
  // Asia + Middle East + India + SE Asia
  [[35, 37], [42, 42], [55, 44], [60, 68], [85, 73], [115, 73], [145, 70], [174, 66], [162, 54], [142, 52], [132, 42], [128, 35], [121, 38], [122, 30], [114, 22], [108, 16], [104, 2], [99, 8], [94, 18], [88, 22], [80, 12], [77, 8], [72, 20], [66, 25], [56, 26], [51, 24], [44, 13], [35, 29], [34, 34]],
  // Japan
  [[130, 31], [136, 34], [141, 38], [145, 44], [140, 41], [135, 36]],
  // Indonesia / Borneo / Sumatra
  [[96, 5], [105, -6], [114, -8], [118, 2], [108, 1]],
  // Australia
  [[114, -22], [122, -16], [131, -12], [137, -14], [142, -11], [149, -20], [153, -28], [149, -37], [138, -36], [129, -32], [115, -34]],
];

function createEarthTextures(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const w = 1024;
  const h = 512;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Deep bathymetric ocean background
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, h);
  oceanGrad.addColorStop(0, '#091526');
  oceanGrad.addColorStop(0.5, '#0b1e36');
  oceanGrad.addColorStop(1, '#081322');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, w, h);

  bCtx.fillStyle = '#181818';
  bCtx.fillRect(0, 0, w, h);

  const toXY = (lon: number, lat: number): [number, number] => [
    ((lon + 180) / 360) * w,
    ((90 - lat) / 180) * h,
  ];

  // Latitude & longitude graticule
  ctx.strokeStyle = 'rgba(96, 205, 255, 0.09)';
  ctx.lineWidth = 1;
  for (let lon = -150; lon <= 150; lon += 30) {
    const [x] = toXY(lon, 0);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const [, y] = toXY(0, lat);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Continents
  for (const poly of CONTINENT_POLYGONS) {
    ctx.beginPath();
    bCtx.beginPath();
    poly.forEach(([lon, lat], idx) => {
      const [x, y] = toXY(lon, lat);
      if (idx === 0) {
        ctx.moveTo(x, y);
        bCtx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
        bCtx.lineTo(x, y);
      }
    });
    ctx.closePath();
    bCtx.closePath();

    ctx.fillStyle = '#1a3a5c';
    ctx.fill();
    ctx.strokeStyle = 'rgba(96, 205, 255, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    bCtx.fillStyle = '#b0b0b0';
    bCtx.fill();
  }

  // Subtle city cluster lights in populated hubs
  const cityDots: Array<[number, number]> = [
    [-122.4, 37.7], [-74, 40.7], [-87.6, 41.8], [-46.6, -23.5],
    [-0.1, 51.5], [8.7, 50.1], [4.9, 52.3], [21.0, 52.2],
    [139.6, 35.6], [126.9, 37.5], [103.8, 1.3], [151.2, -33.8],
    [77.2, 28.6], [55.3, 25.2], [28.0, -26.2],
  ];
  for (const [lon, lat] of cityDots) {
    const [x, y] = toXY(lon, lat);
    ctx.fillStyle = 'rgba(96, 205, 255, 0.48)';
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;

  return { map, bumpMap };
}

export function buildGlobeThreatMarkers(
  traces: AttackTrace[],
  portConnections: PortConnection[],
  watchedThreats: WatchedThreat[],
): GlobeThreatMarker[] {
  const byIp = new Map<string, GlobeThreatMarker>();

  for (const trc of traces) {
    const geo = trc.originGeo ?? resolveIpGeoLocation(trc.sourceIp);
    const existing = byIp.get(trc.sourceIp);
    if (!existing) {
      byIp.set(trc.sourceIp, {
        id: `m-trc-${trc.id}`,
        ipAddress: trc.sourceIp,
        title: trc.attackType,
        city: geo.city,
        country: geo.country,
        asn: geo.asn,
        lat: geo.lat,
        lon: geo.lon,
        severity: trc.severity,
        status: trc.status,
        port: trc.targetPort,
        protocol: trc.protocol,
        traceId: trc.id,
      });
    }
  }

  for (const conn of portConnections) {
    if (conn.trafficAnomaly === 'normal' && conn.riskLevel === 'safe') continue;
    const peerIp =
      conn.remoteAddress && conn.remoteAddress !== '0.0.0.0' && conn.remoteAddress !== '::'
        ? conn.remoteAddress
        : conn.localAddress;
    if (byIp.has(peerIp)) continue;
    const geo = resolveIpGeoLocation(peerIp);
    byIp.set(peerIp, {
      id: `m-port-${conn.id}`,
      ipAddress: peerIp,
      title:
        conn.trafficAnomaly === 'exfiltration_suspected'
          ? `Exfiltration Egress (:${conn.localPort})`
          : conn.serviceLabel,
      city: geo.city,
      country: geo.country,
      asn: geo.asn,
      lat: geo.lat,
      lon: geo.lon,
      severity:
        conn.trafficAnomaly === 'exfiltration_suspected' || conn.riskLevel === 'suspicious'
          ? 'critical'
          : 'warning',
      status: 'active',
      port: conn.localPort,
      protocol: conn.protocol,
    });
  }

  for (const w of watchedThreats) {
    const existing = byIp.get(w.ipAddress);
    if (existing) {
      existing.watchedId = w.id;
      if (w.status === 'escalated') existing.severity = 'critical';
    } else {
      byIp.set(w.ipAddress, {
        id: `m-watch-${w.id}`,
        ipAddress: w.ipAddress,
        title: w.label,
        city: w.city,
        country: w.country,
        asn: w.asn,
        lat: w.lat,
        lon: w.lon,
        severity: w.status === 'escalated' ? 'critical' : 'watched',
        status: w.status,
        watchedId: w.id,
      });
    }
  }

  return Array.from(byIp.values());
}

export function ThreatGlobe3D({
  traces,
  portConnections,
  watchedThreats,
  selectedMarkerId,
  onSelectMarker,
}: ThreatGlobe3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const markers = buildGlobeThreatMarkers(traces, portConnections, watchedThreats);
  const markersRef = useRef(markers);
  markersRef.current = markers;

  const onSelectRef = useRef(onSelectMarker);
  onSelectRef.current = onSelectMarker;

  const selectedIdRef = useRef(selectedMarkerId);
  selectedIdRef.current = selectedMarkerId;

  const [hudOpen, setHudOpen] = useState(true);
  const [autoRotate, setAutoRotate] = useState(true);
  const autoRotateRef = useRef(true);
  const [filterActiveOnly, setFilterActiveOnly] = useState(false);
  const filterRef = useRef(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const focusIndexRef = useRef(0);
  const camAnimPosRef = useRef<THREE.Vector3 | null>(null);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    filterRef.current = filterActiveOnly;
  }, [filterActiveOnly]);

  const focusGeo = (lat: number, lon: number, dist = 13.6) => {
    latLonToVector3(lat, lon, dist, _targetCamPos);
    camAnimPosRef.current = _targetCamPos.clone();
    setAutoRotate(false);
  };

  useEffect(() => {
    if (!selectedMarkerId) return;
    const found = markersRef.current.find((m) => m.id === selectedMarkerId);
    if (found) {
      focusGeo(found.lat, found.lon, 13.0);
    }
  }, [selectedMarkerId]);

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
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = false;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 460);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL context lost. Reload page to restore 3D Threat Globe.');
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b14);
    scene.fog = new THREE.FogExp2(0x070b14, 0.024);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      44,
      (container.clientWidth || 800) / (container.clientHeight || 460),
      0.1,
      100,
    );
    // Start facing Atlantic / Europe / North America corridor with generous framing
    latLonToVector3(24, -36, 13.8, camera.position);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 7.4;
    controls.maxDistance = 22;
    controls.target.set(0, 0, 0);
    controls.addEventListener('start', () => {
      camAnimPosRef.current = null;
      autoRotateRef.current = false;
      setAutoRotate(false);
    });

    const hemi = new THREE.HemisphereLight(0x9bd2ff, 0x0b1220, 0.95);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.75);
    keyLight.position.set(12, 10, 10);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x3b9eff, 1.0);
    rimLight.position.set(-12, -5, -10);
    scene.add(rimLight);

    const { map: earthMap, bumpMap: earthBump } = createEarthTextures();
    earthMap.anisotropy = renderer.capabilities.getMaxAnisotropy();

    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 48, 32);
    const earthMat = new THREE.MeshStandardMaterial({
      map: earthMap,
      bumpMap: earthBump,
      bumpScale: 0.03,
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.14,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    globeGroup.add(earthMesh);

    const atmoGeo = new THREE.SphereGeometry(GLOBE_RADIUS + 0.14, 36, 24);
    const atmoMat = new THREE.MeshBasicMaterial({
      color: 0x3b9eff,
      transparent: true,
      opacity: 0.11,
      side: THREE.BackSide,
      depthWrite: false,
    });
    globeGroup.add(new THREE.Mesh(atmoGeo, atmoMat));

    const orbitRingGeo = new THREE.TorusGeometry(GLOBE_RADIUS + 0.56, 0.016, 8, 72);
    const orbitRingMat = new THREE.MeshBasicMaterial({
      color: 0x60cdff,
      transparent: true,
      opacity: 0.25,
    });
    const orbitRing = new THREE.Mesh(orbitRingGeo, orbitRingMat);
    orbitRing.rotation.x = Math.PI / 2 - 0.18;
    globeGroup.add(orbitRing);

    // Composite 3-part Home Hub Anchor Beacon
    const hubGroup = new THREE.Group();
    const hubPos = latLonToVector3(HUB_DEFAULT_GEO.lat, HUB_DEFAULT_GEO.lon, GLOBE_RADIUS + 0.01);
    hubGroup.position.copy(hubPos);
    hubGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), hubPos.clone().normalize());

    const hubMatBase = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.3 });
    const hubMatGlow = new THREE.MeshStandardMaterial({
      color: 0x60cdff,
      emissive: 0x2563eb,
      emissiveIntensity: 1.1,
      roughness: 0.2,
    });
    const hubRingGeo = new THREE.TorusGeometry(0.16, 0.025, 8, 24);
    const hubRingMesh = new THREE.Mesh(hubRingGeo, hubMatGlow);
    hubRingMesh.rotation.x = Math.PI / 2;
    hubGroup.add(hubRingMesh);

    const hubPillarGeo = new THREE.CylinderGeometry(0.035, 0.06, 0.28, 12);
    const hubPillar = new THREE.Mesh(hubPillarGeo, hubMatBase);
    hubPillar.position.y = 0.14;
    hubGroup.add(hubPillar);

    const hubTipGeo = new THREE.OctahedronGeometry(0.08, 0);
    const hubTip = new THREE.Mesh(hubTipGeo, hubMatGlow);
    hubTip.position.y = 0.34;
    hubGroup.add(hubTip);
    globeGroup.add(hubGroup);

    // Dynamic Threat Markers & Attack Arcs Layer
    const dynamicLayer = new THREE.Group();
    globeGroup.add(dynamicLayer);

    const interactables: THREE.Object3D[] = [];
    const arcPackets: Array<{
      mesh: THREE.Mesh;
      curve: THREE.QuadraticBezierCurve3;
      speed: number;
      offset: number;
    }> = [];
    const dynamicGeos: THREE.BufferGeometry[] = [];

    const markerBaseGeo = new THREE.CylinderGeometry(0.06, 0.09, 0.14, 10);
    const markerHeadGeo = new THREE.SphereGeometry(0.095, 10, 10);
    const markerHaloGeo = new THREE.TorusGeometry(0.16, 0.02, 6, 20);
    const packetGeo = new THREE.SphereGeometry(0.065, 8, 8);

    const markerMats = {
      critical: new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.9, roughness: 0.25 }),
      warning: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.85, roughness: 0.25 }),
      watched: new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.85, roughness: 0.25 }),
      blocked: new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x059669, emissiveIntensity: 0.55, roughness: 0.3 }),
    };
    const arcMats = {
      critical: new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.72 }),
      warning: new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.65 }),
      watched: new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.62 }),
      blocked: new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.4 }),
    };
    const packetMats = {
      critical: new THREE.MeshBasicMaterial({ color: 0xfca5a5 }),
      warning: new THREE.MeshBasicMaterial({ color: 0xfcd34d }),
      watched: new THREE.MeshBasicMaterial({ color: 0x7dd3fc }),
      blocked: new THREE.MeshBasicMaterial({ color: 0x6ee7b7 }),
    };

    const rebuildThreatLayer = (list: GlobeThreatMarker[], activeOnly: boolean) => {
      while (dynamicLayer.children.length > 0) {
        dynamicLayer.remove(dynamicLayer.children[0]);
      }
      for (const g of dynamicGeos) g.dispose();
      dynamicGeos.length = 0;
      interactables.length = 0;
      arcPackets.length = 0;

      const visible = activeOnly
        ? list.filter((m) => m.status === 'active' || m.status === 'escalated' || m.status === 'watching')
        : list;

      visible.forEach((m, idx) => {
        const key: keyof typeof markerMats =
          m.status === 'blocked' || m.status === 'mitigated'
            ? 'blocked'
            : m.severity === 'critical'
              ? 'critical'
              : m.severity === 'warning'
                ? 'warning'
                : 'watched';

        // Slightly offset overlapping local-LAN dots so they fan cleanly around Hub
        const isAtHub = Math.abs(m.lat - HUB_DEFAULT_GEO.lat) < 0.4 && Math.abs(m.lon - HUB_DEFAULT_GEO.lon) < 0.4;
        const lat = isAtHub ? m.lat + Math.sin(idx * 1.7) * 2.6 : m.lat;
        const lon = isAtHub ? m.lon + Math.cos(idx * 1.7) * 3.1 : m.lon;

        const surfPos = latLonToVector3(lat, lon, GLOBE_RADIUS + 0.01);
        const beacon = new THREE.Group();
        beacon.position.copy(surfPos);
        beacon.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), surfPos.clone().normalize());
        beacon.userData = { markerId: m.id };

        const stem = new THREE.Mesh(markerBaseGeo, hubMatBase);
        stem.position.y = 0.07;
        beacon.add(stem);

        const head = new THREE.Mesh(markerHeadGeo, markerMats[key]);
        head.position.y = 0.21;
        head.scale.setScalar(m.id === selectedIdRef.current ? 1.4 : 1);
        beacon.add(head);

        const halo = new THREE.Mesh(markerHaloGeo, markerMats[key]);
        halo.rotation.x = Math.PI / 2;
        halo.position.y = 0.02;
        beacon.add(halo);

        dynamicLayer.add(beacon);
        interactables.push(beacon);

        // Elevated Great-Circle Attack Arc -> Hub
        const mid = surfPos.clone().add(hubPos).multiplyScalar(0.5);
        const dist = surfPos.distanceTo(hubPos);
        mid.normalize().multiplyScalar(GLOBE_RADIUS + 0.65 + Math.min(2.2, dist * 0.28));

        const curve = new THREE.QuadraticBezierCurve3(surfPos.clone(), mid, hubPos.clone());
        const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.026, 6, false);
        dynamicGeos.push(tubeGeo);
        dynamicLayer.add(new THREE.Mesh(tubeGeo, arcMats[key]));

        const pMesh = new THREE.Mesh(packetGeo, packetMats[key]);
        dynamicLayer.add(pMesh);
        arcPackets.push({
          mesh: pMesh,
          curve,
          speed: m.severity === 'critical' ? 0.45 : 0.28,
          offset: idx * 0.19,
        });
      });
    };

    rebuildThreatLayer(markersRef.current, filterRef.current);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactables, true);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0].object;
        while (obj && !obj.userData?.markerId) {
          obj = obj.parent;
        }
        const mId = obj?.userData?.markerId;
        const found = markersRef.current.find((m) => m.id === mId);
        if (found) onSelectRef.current(found);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 460;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let frameId = 0;
    let disposed = false;
    let lastSig = `${filterRef.current}:${selectedIdRef.current}:${markersRef.current
      .map((m) => `${m.id}:${m.status}:${m.severity}`)
      .join('|')}`;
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

      const curSig = `${filterRef.current}:${selectedIdRef.current}:${markersRef.current
        .map((m) => `${m.id}:${m.status}:${m.severity}`)
        .join('|')}`;
      if (curSig !== lastSig) {
        lastSig = curSig;
        rebuildThreatLayer(markersRef.current, filterRef.current);
      }

      if (camAnimPosRef.current) {
        const alpha = isSoftwareGl ? 0.45 : 1 - Math.exp(-6 * delta);
        camera.position.lerp(camAnimPosRef.current, alpha);
        if (camera.position.distanceTo(camAnimPosRef.current) < 0.08) {
          camera.position.copy(camAnimPosRef.current);
          camAnimPosRef.current = null;
        }
      } else if (autoRotateRef.current && !isSoftwareGl) {
        const angle = delta * 0.12;
        const x = camera.position.x * Math.cos(angle) - camera.position.z * Math.sin(angle);
        const z = camera.position.x * Math.sin(angle) + camera.position.z * Math.cos(angle);
        camera.position.set(x, camera.position.y, z);
      }

      for (const p of arcPackets) {
        const t = (elapsed * p.speed + p.offset) % 1;
        p.curve.getPoint(t, _vec3);
        p.mesh.position.copy(_vec3);
      }
      orbitRing.rotation.z = elapsed * 0.12;

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      controls.dispose();
      earthMap.dispose();
      earthBump.dispose();
      earthGeo.dispose();
      earthMat.dispose();
      atmoGeo.dispose();
      atmoMat.dispose();
      orbitRingGeo.dispose();
      orbitRingMat.dispose();
      hubRingGeo.dispose();
      hubPillarGeo.dispose();
      hubTipGeo.dispose();
      hubMatBase.dispose();
      hubMatGlow.dispose();
      markerBaseGeo.dispose();
      markerHeadGeo.dispose();
      markerHaloGeo.dispose();
      packetGeo.dispose();
      for (const g of dynamicGeos) g.dispose();
      Object.values(markerMats).forEach((m) => m.dispose());
      Object.values(arcMats).forEach((m) => m.dispose());
      Object.values(packetMats).forEach((m) => m.dispose());
      renderer.dispose();
    };
  }, []);

  if (webglError) {
    return (
      <div className="flex items-center justify-center h-[460px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900 text-slate-200 p-6 text-center">
        <div>
          <p className="font-semibold text-base mb-1">3D Threat Globe Unavailable</p>
          <p className="text-sm text-slate-400">{webglError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-[480px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-[#070b14]">
      <div
        ref={mountRef}
        data-testid="threat-globe-canvas"
        className="w-full h-full cursor-grab active:cursor-grabbing"
      />

      <div className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-[#0d1424]/92 border border-white/10 text-xs text-slate-200 pointer-events-none flex items-center gap-2">
        <Globe className="w-3.5 h-3.5 text-[#60CDFF]" />
        <span>Drag to orbit · Scroll to zoom · Click any threat beacon to inspect origin</span>
      </div>

      {/* Unified Collapsible Bottom Control Dock (Zero backdrop-filter over WebGL) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center z-10">
        <button
          type="button"
          onClick={() => setHudOpen((v) => !v)}
          className="mb-1 px-3 py-1 rounded-t-lg bg-[#111827]/95 border border-white/15 text-[11px] font-medium text-slate-200 hover:text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          {hudOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          {hudOpen ? 'Hide Controls' : 'Show Controls'}
        </button>

        {hudOpen && (
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-[#0f1623]/95 border border-white/15 shadow-xl max-w-[calc(100vw-3rem)]">
            <button
              type="button"
              onClick={() => focusGeo(24, -36, 13.8)}
              className="px-2 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5 text-[#60CDFF]" />
              Global View
            </button>
            <button
              type="button"
              onClick={() => focusGeo(HUB_DEFAULT_GEO.lat, HUB_DEFAULT_GEO.lon, 12.6)}
              className="px-2 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Crosshair className="w-3.5 h-3.5 text-[#60CDFF]" />
              Focus Hub
            </button>
            <button
              type="button"
              disabled={markers.length === 0}
              onClick={() => {
                if (markers.length === 0) return;
                const next = markers[focusIndexRef.current % markers.length];
                focusIndexRef.current += 1;
                onSelectMarker(next);
              }}
              className="px-2 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
              Next Origin ({markers.length})
            </button>
            <div className="w-px h-5 bg-white/10 mx-0.5 shrink-0" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setFilterActiveOnly((v) => !v)}
              className={`px-2 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                filterActiveOnly
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              {filterActiveOnly ? 'Active & Watched' : 'All Origins'}
            </button>
            <button
              type="button"
              onClick={() => setAutoRotate((v) => !v)}
              className={`px-2 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                autoRotate ? 'bg-[#0067C0] text-white' : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              Orbit: {autoRotate ? 'On' : 'Off'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

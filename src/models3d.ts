import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRealHuman3D } from './characters3d';
import type { SpriteType, VehicleId } from './types';

// Smooth body paint with very subtle micro-grain, lower-25% dirt/dust gradient & scuffed edges
function createPaintWearTexture(baseHex: string, dustBottom: boolean = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = baseHex;
  g.fillRect(0, 0, 256, 256);

  // Very subtle fine grain (no blotchy circles)
  for (let i = 0; i < 600; i++) {
    const x = (i * 73 + 17) % 256;
    const y = (i * 137 + 29) % 256;
    g.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.018)';
    g.fillRect(x, y, 1, 1);
  }

  // Dirt/dust gradient on the lower 25% (darker toward bottom) + slightly scuffed edges
  if (dustBottom) {
    const grad = g.createLinearGradient(0, 192, 0, 256);
    grad.addColorStop(0, 'rgba(92, 78, 60, 0)');
    grad.addColorStop(0.45, 'rgba(84, 70, 52, 0.24)');
    grad.addColorStop(1, 'rgba(58, 48, 36, 0.56)');
    g.fillStyle = grad;
    g.fillRect(0, 192, 256, 64);

    // Subtle edge scuffs near lower corners & bottom trim
    g.fillStyle = 'rgba(42, 36, 30, 0.22)';
    for (let i = 0; i < 12; i++) {
      const sx = i % 2 === 0 ? (i * 7) % 24 : 228 + ((i * 5) % 20);
      const sy = 196 + (i * 5) % 52;
      g.fillRect(sx, sy, 10 + (i % 8), 2);
    }
    g.fillStyle = 'rgba(225, 225, 220, 0.14)';
    for (let i = 0; i < 8; i++) {
      g.fillRect((i * 31 + 9) % 236, 240 + (i % 4) * 3, 12, 1.5);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// Shared roughnessMap: ~0.45 on clean body paint, ramping to ~0.90 on lower 25% dirt/dust band
function createPaintRoughnessTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgb(115, 115, 115)'; // 115/255 ≈ 0.45 roughness
  g.fillRect(0, 0, 64, 192);
  const grad = g.createLinearGradient(0, 192, 0, 256);
  grad.addColorStop(0, 'rgb(115, 115, 115)');
  grad.addColorStop(1, 'rgb(230, 230, 230)'); // 230/255 ≈ 0.90 roughness at bottom
  g.fillStyle = grad;
  g.fillRect(0, 192, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// Procedural light sandstone / travertine block texture for Addis civic buildings
function createLightStoneTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#dfd0ba';
  g.fillRect(0, 0, 256, 256);

  // Horizontal & vertical stone course joints
  g.strokeStyle = 'rgba(145, 125, 100, 0.28)';
  g.lineWidth = 2;
  for (let y = 0; y < 256; y += 32) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(256, y);
    g.stroke();
    const offset = (y / 32) % 2 === 0 ? 0 : 32;
    for (let x = offset; x < 256; x += 64) {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y + 32);
      g.stroke();
    }
  }

  // Subtle warm stone variation per block
  for (let i = 0; i < 32; i++) {
    const bx = ((i * 64) % 256);
    const by = (Math.floor(i / 4) * 32) % 256;
    g.fillStyle = i % 3 === 0 ? 'rgba(255,248,235,0.08)' : 'rgba(160,130,98,0.07)';
    g.fillRect(bx + 2, by + 2, 60, 28);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  return tex;
}

// Shared soft circular blob shadow texture & helper for vehicle grounding
function createBlobShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 12, 64, 64, 62);
  grad.addColorStop(0, 'rgba(8, 10, 14, 0.56)');
  grad.addColorStop(0.55, 'rgba(8, 10, 14, 0.30)');
  grad.addColorStop(1, 'rgba(8, 10, 14, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const blobShadowTex = createBlobShadowTexture();
const blobShadowGeo = new THREE.PlaneGeometry(1, 1);
blobShadowGeo.rotateX(-Math.PI / 2);
const blobShadowMat = new THREE.MeshBasicMaterial({
  map: blobShadowTex,
  transparent: true,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -2
});

function addBlobShadow(group: THREE.Group, width: number, length: number, offsetZ: number = 0) {
  const shadow = new THREE.Mesh(blobShadowGeo, blobShadowMat);
  shadow.scale.set(width, 1, length);
  shadow.position.set(0, 0.015, offsetZ);
  group.add(shadow);
}

// Shared Ethiopian Addis Ababa license plate texture
function createLicensePlateTexture(): THREE.CanvasTexture {
  const plate = document.createElement('canvas');
  plate.width = 256;
  plate.height = 80;
  const ink = plate.getContext('2d')!;
  ink.fillStyle = '#e8e6d5';
  ink.fillRect(0, 0, 256, 80);
  ink.strokeStyle = '#1e3a5f';
  ink.lineWidth = 5;
  ink.strokeRect(4, 4, 248, 72);
  ink.fillStyle = '#16324f';
  ink.font = 'bold 46px sans-serif';
  ink.textAlign = 'center';
  ink.fillText('AA  47216', 128, 56);
  const plateMap = new THREE.CanvasTexture(plate);
  plateMap.colorSpace = THREE.SRGBColorSpace;
  return plateMap;
}

const minibusBlueTex = createPaintWearTexture('#1e5fa8', true);
const minibusWhiteTex = createPaintWearTexture('#bfc5cc', false);
const minibusLowerWhiteTex = createPaintWearTexture('#b7bdc4', true);
const lightStoneTex = createLightStoneTexture();
const licensePlateTex = createLicensePlateTexture();

// Subtle weathered stucco/plaster texture with lower-wall dirt for varied building facades
function createFacadeTexture(baseHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = baseHex;
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 24; i++) {
    g.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(60,48,36,0.05)';
    g.fillRect((i * 37) % 120, (i * 53) % 120, 18, 14);
  }
  const dirt = g.createLinearGradient(0, 72, 0, 128);
  dirt.addColorStop(0, 'rgba(90,74,56,0)');
  dirt.addColorStop(1, 'rgba(82,66,48,0.28)');
  g.fillStyle = dirt;
  g.fillRect(0, 72, 128, 56);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const ladaBlueTex = createPaintWearTexture('#1e64b4', true);
const bajajBlueTex = createPaintWearTexture('#0b6ec4', true);
const taxiYellowTex = createPaintWearTexture('#f5c418', true);
const taxiGreenTex = createPaintWearTexture('#1b8a4b', false);
const trafficWhiteTex = createPaintWearTexture('#dfe2e6', true);
const trafficSilverTex = createPaintWearTexture('#b8bfc7', true);
const trafficDarkRedTex = createPaintWearTexture('#7f1d1d', true);
const paintRoughnessTex = createPaintRoughnessTexture();

// Materials cache to maximize performance and batching
export const materials = {
  minibusBlue: new THREE.MeshPhysicalMaterial({
    map: minibusBlueTex,
    roughnessMap: paintRoughnessTex,
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.08,
    clearcoat: 0.18,
    clearcoatRoughness: 0.42
  }),
  minibusWhite: new THREE.MeshPhysicalMaterial({
    map: minibusWhiteTex,
    color: 0xffffff,
    roughness: 0.45,
    metalness: 0.05,
    clearcoat: 0.18,
    clearcoatRoughness: 0.42
  }),
  minibusLowerWhite: new THREE.MeshPhysicalMaterial({
    map: minibusLowerWhiteTex,
    roughnessMap: paintRoughnessTex,
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.04,
    clearcoat: 0.14,
    clearcoatRoughness: 0.48
  }),
  ladaBlue: new THREE.MeshPhysicalMaterial({ map: ladaBlueTex, roughnessMap: paintRoughnessTex, color: 0xffffff, roughness: 1.0, metalness: 0.12, clearcoat: 0.18, clearcoatRoughness: 0.42 }),
  bajajBlue: new THREE.MeshPhysicalMaterial({ map: bajajBlueTex, roughnessMap: paintRoughnessTex, color: 0xffffff, roughness: 1.0, clearcoat: 0.16, clearcoatRoughness: 0.44 }),
  taxiYellow: new THREE.MeshPhysicalMaterial({ map: taxiYellowTex, roughnessMap: paintRoughnessTex, color: 0xffffff, roughness: 1.0, metalness: 0.08, clearcoat: 0.20, clearcoatRoughness: 0.40 }),
  taxiGreenStripe: new THREE.MeshPhysicalMaterial({ map: taxiGreenTex, color: 0xffffff, roughness: 0.45, clearcoat: 0.18, clearcoatRoughness: 0.42 }),
  trafficWhite: new THREE.MeshPhysicalMaterial({ map: trafficWhiteTex, roughnessMap: paintRoughnessTex, color: 0xffffff, roughness: 1.0, metalness: 0.05, clearcoat: 0.18, clearcoatRoughness: 0.42 }),
  trafficSilver: new THREE.MeshPhysicalMaterial({ map: trafficSilverTex, roughnessMap: paintRoughnessTex, color: 0xffffff, roughness: 1.0, metalness: 0.35, clearcoat: 0.22, clearcoatRoughness: 0.36 }),
  trafficDarkRed: new THREE.MeshPhysicalMaterial({ map: trafficDarkRedTex, roughnessMap: paintRoughnessTex, color: 0xffffff, roughness: 1.0, metalness: 0.14, clearcoat: 0.20, clearcoatRoughness: 0.40 }),
  isuzuOrange: new THREE.MeshPhysicalMaterial({ color: 0xea580c, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 }),
  policeWhite: new THREE.MeshPhysicalMaterial({ color: 0xf1f5f9, roughness: 0.32, clearcoat: 0.55, clearcoatRoughness: 0.2 }),
  policeBlue: new THREE.MeshPhysicalMaterial({ color: 0x1e40af, roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.22 }),

  glass: new THREE.MeshPhysicalMaterial({
    color: 0x0d1926,
    roughness: 0.06,
    metalness: 0.12,
    transparent: true,
    opacity: 0.78,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 1.0,
    envMapIntensity: 1.7
  }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x16191e, roughness: 0.92, metalness: 0.02 }),
  hubcap: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.88, roughness: 0.16 }),
  goldRim: new THREE.MeshStandardMaterial({ color: 0xd4a017, metalness: 0.76, roughness: 0.32 }),
  chrome: new THREE.MeshStandardMaterial({ color: 0xdce2e8, metalness: 0.9, roughness: 0.16 }),
  licensePlate: new THREE.MeshStandardMaterial({ map: licensePlateTex, roughness: 0.55 }),

  headlightOn: new THREE.MeshStandardMaterial({ color: 0xfffdf0, emissive: 0xfff3b0, emissiveIntensity: 2.6, roughness: 0.15 }),
  taillight: new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0x991b1b, emissiveIntensity: 0.45 }),
  taillightBraking: new THREE.MeshStandardMaterial({ color: 0xff1e1e, emissive: 0xff2a2a, emissiveIntensity: 2.2 }),
  reverseLight: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 4.5 }),
  blinker: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xfbbf24, emissiveIntensity: 2.0 }),

  gold: new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.8, roughness: 0.2, emissive: 0xca8a04, emissiveIntensity: 0.3 }),
  ornateGold: new THREE.MeshStandardMaterial({ color: 0xc89b2b, metalness: 0.78, roughness: 0.28 }),
  lampGlobe: new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef3c7, emissiveIntensity: 1.8, roughness: 0.2 }),
  clay: new THREE.MeshStandardMaterial({ color: 0x2d1810, roughness: 0.85 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.8 }),
  luggageYellow: new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.7 }),

  cowTan: new THREE.MeshStandardMaterial({ color: 0xb47942, roughness: 0.9 }),
  cowWhite: new THREE.MeshStandardMaterial({ color: 0xf3f4f6, roughness: 0.85 }),
  cowHorns: new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.4 }),
  goatDark: new THREE.MeshStandardMaterial({ color: 0x3d1d07, roughness: 0.9 }),
  potholeDark: new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.95 }),
  potholeEdge: new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.9 }),
  fuelRed: new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 }),
  netelaWhite: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.8 }),
  netelaTibeb: new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.5 }),
  coneOrange: new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.4 }),
  acaciaBark: new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.9 }),
  acaciaFoliage: new THREE.MeshStandardMaterial({ color: 0x2d5a27, roughness: 0.85 }),
  eucalyptusBark: new THREE.MeshStandardMaterial({ color: 0xccbba8, roughness: 0.8 }),
  eucalyptusFoliage: new THREE.MeshStandardMaterial({ color: 0x335c4b, roughness: 0.85 }),
  cbeTowerGlass: new THREE.MeshStandardMaterial({ color: 0x1e3a5f, metalness: 0.9, roughness: 0.1 }),
  cbeTrim: new THREE.MeshStandardMaterial({ color: 0x0284c7, metalness: 0.5, roughness: 0.2 }),
  lrtGreen: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.35 }),
  concretePillar: new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9 }),

  signalHousing: new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.6 }),
  signalVisor: new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.8 }),
  signalRedOff: new THREE.MeshStandardMaterial({ color: 0x450a0a, roughness: 0.9 }),
  signalRedOn: new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xff0000, emissiveIntensity: 5.5 }),
  signalYellowOff: new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.9 }),
  signalYellowOn: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xfbbf24, emissiveIntensity: 5.0 }),
  signalGreenOff: new THREE.MeshStandardMaterial({ color: 0x052e16, roughness: 0.9 }),
  signalGreenOn: new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x22c55e, emissiveIntensity: 5.0 }),
  blinkerAmberOff: new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.9 }),
  blinkerAmberOn: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xfbbf24, emissiveIntensity: 5.2 }),
  flameBlue: new THREE.MeshBasicMaterial({ color: 0x00f0ff }),
  flameOrange: new THREE.MeshBasicMaterial({ color: 0xff5500 }),
  asphaltPaintWhite: new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide }),
  asphaltPaintYellow: new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide }),

  // Roadside Building Materials (Warm Addis Stone, Ochre, Terracotta, Concrete & Reflective Glass)
  bldgStoneLight: new THREE.MeshStandardMaterial({ map: lightStoneTex, color: 0xffffff, roughness: 0.86, metalness: 0.02 }),
  bldgStuccoCream: new THREE.MeshStandardMaterial({ map: createFacadeTexture('#e2d5be'), color: 0xffffff, roughness: 0.86 }),
  bldgStuccoTerracotta: new THREE.MeshStandardMaterial({ map: createFacadeTexture('#bf6b49'), color: 0xffffff, roughness: 0.86 }),
  bldgOchre: new THREE.MeshStandardMaterial({ map: createFacadeTexture('#cfa568'), color: 0xffffff, roughness: 0.85 }),
  bldgSage: new THREE.MeshStandardMaterial({ map: createFacadeTexture('#95a391'), color: 0xffffff, roughness: 0.87 }),
  bldgConcrete: new THREE.MeshStandardMaterial({ map: createFacadeTexture('#a4a097'), color: 0xffffff, roughness: 0.88 }),
  bldgCoral: new THREE.MeshStandardMaterial({ map: createFacadeTexture('#d97a5c'), color: 0xffffff, roughness: 0.85 }),
  bldgCobalt: new THREE.MeshStandardMaterial({ map: createFacadeTexture('#4a76a8'), color: 0xffffff, roughness: 0.82 }),
  bldgTeal: new THREE.MeshStandardMaterial({ map: createFacadeTexture('#3d8579'), color: 0xffffff, roughness: 0.84 }),
  bldgMustard: new THREE.MeshStandardMaterial({ map: createFacadeTexture('#d9a441'), color: 0xffffff, roughness: 0.84 }),
  bldgDarkTrim: new THREE.MeshStandardMaterial({ color: 0x292524, roughness: 0.72 }),
  bldgDoorWood: new THREE.MeshStandardMaterial({ color: 0x5c3621, roughness: 0.78 }),
  bldgReflectiveGlass: new THREE.MeshPhysicalMaterial({
    color: 0x263f57,
    emissive: 0x3b2a14,
    emissiveIntensity: 0.25,
    roughness: 0.08,
    metalness: 0.32,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    reflectivity: 1.0,
    envMapIntensity: 1.9
  }),
  bldgWindowLit: new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xf59e0b, emissiveIntensity: 0.65, roughness: 0.2 }),
  bldgWindowDark: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.25, metalness: 0.45 }),
  bldgGlassBlue: new THREE.MeshStandardMaterial({ color: 0x2c4a5e, roughness: 0.16, metalness: 0.65 }),
  bldgRoofRed: new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.75 }),
  bldgRoofMetal: new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.5 }),
  bldgAwningGreen: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.7 }),
  bldgAwningGold: new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.7 }),
  bldgWaterTank: new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 }),
  bldgWaterTankBlack: new THREE.MeshStandardMaterial({ color: 0x1f242b, roughness: 0.5 }),
  shrubOlive: new THREE.MeshStandardMaterial({ color: 0x4d7335, roughness: 0.9 }),
  litterBinGreen: new THREE.MeshStandardMaterial({ color: 0x1e5c3a, roughness: 0.55, metalness: 0.25 }),
  rockStone: new THREE.MeshStandardMaterial({ color: 0x736c62, roughness: 0.94, flatShading: true }),

  // Modern Addis EV, Electric Bus, Corridor Palm, Smart Pole & AALRT Materials
  evWhite: new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.2, metalness: 0.4 }),
  evTeal: new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.22, metalness: 0.45 }),
  evSilver: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.22, metalness: 0.55 }),
  evLightbar: new THREE.MeshStandardMaterial({ color: 0xe0f2fe, emissive: 0xbae6fd, emissiveIntensity: 2.8 }),
  evPlateGreen: new THREE.MeshStandardMaterial({ color: 0x16a34a, emissive: 0x15803d, emissiveIntensity: 0.3 }),
  busGreen: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.35, metalness: 0.2 }),
  busYellow: new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 }),
  palmTrunk: new THREE.MeshStandardMaterial({ color: 0x78553a, roughness: 0.92 }),
  palmFrond: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.75, side: THREE.DoubleSide }),
  smartPole: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.65 }),
  ledCoolWhite: new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe0f2fe, emissiveIntensity: 3.0 }),
  lrtBlue: new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.3, metalness: 0.25 }),
  lrtCanopy: new THREE.MeshStandardMaterial({ color: 0x93c5fd, roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
  cbeFacetGlass: new THREE.MeshStandardMaterial({ color: 0x0c4a6e, metalness: 0.92, roughness: 0.08 })
};

export interface Vehicle3DModel {
  group: THREE.Group;
  wheels: THREE.Mesh[];
  headlights: THREE.SpotLight[];
  taillights?: THREE.Mesh[];
  leftBlinkers?: THREE.Mesh[];
  rightBlinkers?: THREE.Mesh[];
  boostFlameJets?: THREE.Mesh[];
  policeStrobeRed?: THREE.PointLight;
  policeStrobeBlue?: THREE.PointLight;
}

export interface TrafficLight3DModel {
  group: THREE.Group;
  signalHeads: {
    red: THREE.Mesh;
    yellow: THREE.Mesh;
    green: THREE.Mesh;
  }[];
  lightSource: THREE.PointLight;
  setState: (state: 'GREEN' | 'YELLOW' | 'RED') => void;
}

const realisticWheelGeoCache = new Map<string, { tire: THREE.BufferGeometry; barrel: THREE.BufferGeometry; alloy: THREE.BufferGeometry; hub: THREE.BufferGeometry }>();

// Shared realistic tire + 5-spoke alloy rim + brake disc helper (cached & merged for mobile)
function createRealisticWheel(radius: number, width: number): THREE.Mesh {
  const key = `${radius}_${width}`;
  let cached = realisticWheelGeoCache.get(key);
  if (!cached) {
    const tire = new THREE.CylinderGeometry(radius, radius, width, 20);
    tire.rotateZ(Math.PI / 2);

    const barrel = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.01, 16);
    barrel.rotateZ(Math.PI / 2);

    const alloyParts: THREE.BufferGeometry[] = [];
    const lipGeo = new THREE.TorusGeometry(radius * 0.58, radius * 0.055, 7, 18);
    lipGeo.rotateY(Math.PI / 2);
    alloyParts.push(placeGeo(lipGeo.clone(), -width * 0.49, 0, 0));
    alloyParts.push(placeGeo(lipGeo, width * 0.49, 0, 0));

    for (let s = 0; s < 5; s++) {
      const spoke = new THREE.BoxGeometry(width + 0.022, radius * 1.12, radius * 0.11);
      spoke.rotateX((s * Math.PI) / 5);
      alloyParts.push(spoke);
    }

    const hub = new THREE.CylinderGeometry(radius * 0.2, radius * 0.2, width + 0.032, 10);
    hub.rotateZ(Math.PI / 2);

    cached = { tire, barrel, alloy: mergeParts(alloyParts), hub };
    realisticWheelGeoCache.set(key, cached);
  }

  const wheel = new THREE.Mesh(cached.tire, materials.rubber);
  wheel.castShadow = true;
  wheel.add(new THREE.Mesh(cached.barrel, materials.signalHousing));
  wheel.add(new THREE.Mesh(cached.alloy, materials.hubcap));
  wheel.add(new THREE.Mesh(cached.hub, materials.chrome));
  return wheel;
}

// Normalize & merge an array of BufferGeometries for mobile draw-call efficiency
function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map(g => {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (!nonIdx.getAttribute('normal')) nonIdx.computeVertexNormals();
    if (!nonIdx.getAttribute('uv')) {
      const count = nonIdx.getAttribute('position').count;
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    return nonIdx;
  });
  const merged = mergeGeometries(normalized, false);
  return merged ?? normalized[0];
}

// Helper to position/rotate a geometry before merging
function placeGeo(geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  if (rx) geo.rotateX(rx);
  if (ry) geo.rotateY(ry);
  if (rz) geo.rotateZ(rz);
  geo.translate(x, y, z);
  return geo;
}

// Cached HiAce wheel geometries for mobile performance across player + traffic
const hiAceWheelGeoCache = new Map<string, { tire: THREE.BufferGeometry; rim: THREE.BufferGeometry; hub: THREE.BufferGeometry }>();

// Old Toyota HiAce wheel: black rubber tire + gold/yellow stamped steel rim + chrome center cap
function createHiAceWheel(radius: number, width: number): THREE.Mesh {
  const key = `${radius}_${width}`;
  let cached = hiAceWheelGeoCache.get(key);
  if (!cached) {
    const tire = new THREE.CylinderGeometry(radius, radius, width, 20);
    tire.rotateZ(Math.PI / 2);

    const rimParts: THREE.BufferGeometry[] = [];
    const dish = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.012, 18);
    dish.rotateZ(Math.PI / 2);
    rimParts.push(dish);

    const lip = new THREE.TorusGeometry(radius * 0.58, radius * 0.055, 7, 18);
    lip.rotateY(Math.PI / 2);
    rimParts.push(placeGeo(lip.clone(), -width * 0.48, 0, 0));
    rimParts.push(placeGeo(lip, width * 0.48, 0, 0));

    for (let s = 0; s < 5; s++) {
      const spoke = new THREE.BoxGeometry(width + 0.022, radius * 0.96, radius * 0.14);
      spoke.rotateX((s * Math.PI) / 5);
      rimParts.push(spoke);
    }

    const hub = new THREE.CylinderGeometry(radius * 0.2, radius * 0.2, width + 0.032, 12);
    hub.rotateZ(Math.PI / 2);

    cached = { tire, rim: mergeParts(rimParts), hub };
    hiAceWheelGeoCache.set(key, cached);
  }

  const wheel = new THREE.Mesh(cached.tire, materials.rubber);
  wheel.castShadow = true;
  wheel.add(new THREE.Mesh(cached.rim, materials.goldRim));
  wheel.add(new THREE.Mesh(cached.hub, materials.chrome));
  return wheel;
}

// Helper to extrude a 2D side-profile (z, y) centered across width X
function extrudeCarProfile(pts: [number, number][], width: number, bevel: number = 0.07): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  const innerW = Math.max(0.1, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerW,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 8
  });
  // Rotate so profile X->+Z (forward), profile Y->+Y (up), extrude depth->X (width) centered at 0
  geo.translate(0, 0, -innerW / 2);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

// 1. Old Toyota HiAce-style Ethiopian Minibus Taxi (weathered blue/white, gold rims, merged geometry)
export function createMinibus3D(isPlayer: boolean = false): Vehicle3DModel {
  const group = new THREE.Group();
  const wheels: THREE.Mesh[] = [];

  const blueParts: THREE.BufferGeometry[] = [];
  const whiteParts: THREE.BufferGeometry[] = [];
  const lowerWhiteParts: THREE.BufferGeometry[] = [];
  const glassParts: THREE.BufferGeometry[] = [];
  const rubberParts: THREE.BufferGeometry[] = [];
  const chromeParts: THREE.BufferGeometry[] = [];
  const plateParts: THREE.BufferGeometry[] = [];

  // 1) White lower body band (with subtle road dust texture)
  lowerWhiteParts.push(
    extrudeCarProfile(
      [
        [-2.34, 0.34],
        [2.32, 0.34],
        [2.40, 0.56],
        [-2.39, 0.56]
      ],
      2.06,
      0.05
    )
  );

  // 2) Blue mid-section (boxy HiAce body with sloped front nose)
  blueParts.push(
    extrudeCarProfile(
      [
        [-2.38, 0.56],
        [2.40, 0.56],
        [2.34, 1.18],
        [2.05, 1.24],
        [-2.32, 1.24],
        [-2.42, 0.72]
      ],
      2.06,
      0.07
    )
  );

  // 3) Thin white dividing pinstripes (between blue mid-section and lower/upper bands)
  whiteParts.push(placeGeo(new THREE.BoxGeometry(2.09, 0.045, 4.74), 0, 0.57, -0.02));
  whiteParts.push(placeGeo(new THREE.BoxGeometry(2.07, 0.045, 4.46), 0, 1.23, -0.14));

  // 4) White upper greenhouse & flat roof with slightly sloped windshield
  whiteParts.push(
    extrudeCarProfile(
      [
        [-2.30, 1.24],
        [2.06, 1.24],
        [1.72, 2.08],
        [-2.14, 2.08]
      ],
      1.94,
      0.07
    )
  );

  // Window pillars (white) separating large side windows
  for (const side of [-1, 1]) {
    for (const z of [-1.25, -0.18, 0.92]) {
      whiteParts.push(placeGeo(new THREE.BoxGeometry(0.05, 0.62, 0.08), side * 0.985, 1.66, z));
    }
  }

  // 5) Dark tinted, transparent, reflective glass + dark rear window frame
  glassParts.push(placeGeo(new THREE.BoxGeometry(1.76, 0.76, 0.05), 0, 1.66, 1.90, -0.39));
  glassParts.push(placeGeo(new THREE.BoxGeometry(1.66, 0.60, 0.05), 0, 1.67, -2.25, 0.16));
  rubberParts.push(placeGeo(new THREE.BoxGeometry(1.76, 0.68, 0.03), 0, 1.67, -2.23, 0.16));
  glassParts.push(placeGeo(new THREE.BoxGeometry(0.05, 0.56, 3.45), -0.97, 1.66, -0.22));
  glassParts.push(placeGeo(new THREE.BoxGeometry(0.05, 0.56, 3.45), 0.97, 1.66, -0.22));

  // 6) Sliding passenger door, front door seams, roof-edge drip rails & vertical rear hatch seams
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.03, 0.04, 1.55), 1.04, 1.21, -0.35)); // sliding track
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.02, 0.68, 0.025), 1.04, 0.90, 0.35)); // sliding door front seam
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.02, 0.68, 0.025), 1.04, 0.90, -0.82)); // sliding door rear seam
  for (const side of [-1, 1]) {
    rubberParts.push(placeGeo(new THREE.BoxGeometry(0.02, 0.68, 0.022), side * 1.04, 0.90, 1.72)); // front door front seam
    rubberParts.push(placeGeo(new THREE.BoxGeometry(0.02, 0.68, 0.022), side * 1.04, 0.90, 0.72)); // front door rear seam
    rubberParts.push(placeGeo(new THREE.BoxGeometry(0.025, 0.03, 3.92), side * 0.975, 2.04, -0.20)); // roof edge drip rail
    rubberParts.push(placeGeo(new THREE.BoxGeometry(0.02, 0.62, 0.022), side * 0.74, 0.90, -2.42)); // vertical rear hatch seam
  }
  // Door handles (front L/R + sliding passenger door + rear hatch handle)
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.045, 0.05, 0.15), -1.04, 1.02, 1.05));
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.045, 0.05, 0.15), 1.04, 1.02, 1.05));
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.045, 0.05, 0.16), 1.04, 1.02, 0.18));
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.16, 0.045, 0.04), 0, 0.96, -2.42));

  // 7) Small wheel arches
  const baseArch = new THREE.TorusGeometry(0.45, 0.055, 7, 14, Math.PI);
  baseArch.rotateY(Math.PI / 2);
  [
    [-1.02, 0.4, 1.45],
    [1.02, 0.4, 1.45],
    [-1.02, 0.4, -1.45],
    [1.02, 0.4, -1.45]
  ].forEach(ap => {
    rubberParts.push(placeGeo(baseArch.clone(), ap[0], ap[1], ap[2]));
  });

  // 8) Side mirrors on stalks
  for (const side of [-1, 1]) {
    rubberParts.push(placeGeo(new RoundedBoxGeometry(0.18, 0.24, 0.11, 1, 0.03), side * 1.13, 1.48, 1.62));
    rubberParts.push(placeGeo(new THREE.BoxGeometry(0.14, 0.04, 0.04), side * 1.03, 1.42, 1.62));
  }

  // 9) Silver/chrome bumpers + exhaust + tubular roof rack
  chromeParts.push(placeGeo(new RoundedBoxGeometry(2.12, 0.20, 0.18, 2, 0.04), 0, 0.44, 2.42));
  chromeParts.push(placeGeo(new RoundedBoxGeometry(2.12, 0.20, 0.18, 2, 0.04), 0, 0.44, -2.42));
  // Bumper black corner end-caps, rear bumper step pad, tow hook & dark license plate borders
  for (const side of [-1, 1]) {
    rubberParts.push(placeGeo(new RoundedBoxGeometry(0.14, 0.21, 0.20, 1, 0.03), side * 1.02, 0.44, 2.41));
    rubberParts.push(placeGeo(new RoundedBoxGeometry(0.14, 0.21, 0.20, 1, 0.03), side * 1.02, 0.44, -2.41));
  }
  rubberParts.push(placeGeo(new THREE.BoxGeometry(1.10, 0.035, 0.14), 0, 0.545, -2.44)); // rear bumper step
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.07, 0.07, 0.14), 0.52, 0.31, -2.46)); // rear tow hook
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.56, 0.19, 0.02), 0, 0.45, 2.505)); // front plate dark border
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.56, 0.19, 0.02), 0, 0.78, -2.435)); // rear plate dark border
  chromeParts.push(placeGeo(new THREE.CylinderGeometry(0.045, 0.045, 0.24, 8), -0.62, 0.29, -2.44, Math.PI / 2));

  // Roof rack rails & crossbars (chrome)
  for (const rx of [-0.72, 0.72]) {
    chromeParts.push(placeGeo(new THREE.CylinderGeometry(0.025, 0.025, 2.7, 7), rx, 2.18, -0.45, Math.PI / 2));
  }
  for (const rz of [-1.6, -0.85, -0.1, 0.65]) {
    chromeParts.push(placeGeo(new THREE.CylinderGeometry(0.02, 0.02, 1.44, 7), 0, 2.16, rz, 0, 0, Math.PI / 2));
  }

  // 10) Plain horizontal slatted grille + headlight bezels + taillight bezels
  rubberParts.push(placeGeo(new RoundedBoxGeometry(1.06, 0.28, 0.07, 1, 0.02), 0, 0.78, 2.40));
  for (const gy of [0.71, 0.78, 0.85]) {
    rubberParts.push(placeGeo(new THREE.BoxGeometry(1.00, 0.025, 0.09), 0, gy, 2.41));
  }
  // Headlight dark bezels
  for (const hx of [-0.76, 0.76]) {
    rubberParts.push(placeGeo(new RoundedBoxGeometry(0.38, 0.24, 0.07, 1, 0.03), hx, 0.78, 2.40));
  }
  // Taillight dark bezels + rear window wiper
  for (const tx of [-0.86, 0.86]) {
    rubberParts.push(placeGeo(new RoundedBoxGeometry(0.24, 0.42, 0.08, 1, 0.02), tx, 0.84, -2.41));
  }
  rubberParts.push(placeGeo(new THREE.BoxGeometry(0.46, 0.028, 0.03), 0.12, 1.44, -2.29, 0, 0, 0.12));

  // Rear under-bumper mounted spare tire (black rubber + gold/steel rim visible from rear)
  const spareTire = new THREE.CylinderGeometry(0.35, 0.35, 0.22, 16);
  rubberParts.push(placeGeo(spareTire, 0.24, 0.27, -2.24, 0.18, 0, 0));
  const spareRim = new THREE.CylinderGeometry(0.21, 0.21, 0.23, 14);
  const spareRimMesh = new THREE.Mesh(placeGeo(spareRim, 0.24, 0.27, -2.24, 0.18, 0, 0), materials.goldRim);
  group.add(spareRimMesh);

  // 11) Front and rear license plates
  plateParts.push(placeGeo(new THREE.PlaneGeometry(0.52, 0.16), 0, 0.45, 2.52));
  plateParts.push(placeGeo(new THREE.PlaneGeometry(0.52, 0.16), 0, 0.78, -2.45, 0, Math.PI));

  // Build merged meshes (high mobile performance, minimal draw calls)
  const lowerWhiteMesh = new THREE.Mesh(mergeParts(lowerWhiteParts), materials.minibusLowerWhite);
  lowerWhiteMesh.castShadow = true;
  lowerWhiteMesh.receiveShadow = true;
  group.add(lowerWhiteMesh);

  const blueMesh = new THREE.Mesh(mergeParts(blueParts), materials.minibusBlue);
  blueMesh.castShadow = true;
  blueMesh.receiveShadow = true;
  group.add(blueMesh);

  const whiteMesh = new THREE.Mesh(mergeParts(whiteParts), materials.minibusWhite);
  whiteMesh.castShadow = true;
  whiteMesh.receiveShadow = true;
  group.add(whiteMesh);

  const glassMesh = new THREE.Mesh(mergeParts(glassParts), materials.glass);
  group.add(glassMesh);

  const rubberMesh = new THREE.Mesh(mergeParts(rubberParts), materials.rubber);
  rubberMesh.castShadow = true;
  group.add(rubberMesh);

  const chromeMesh = new THREE.Mesh(mergeParts(chromeParts), materials.chrome);
  chromeMesh.castShadow = true;
  group.add(chromeMesh);

  const plateMesh = new THREE.Mesh(mergeParts(plateParts), materials.licensePlate);
  group.add(plateMesh);

  // Roof luggage parcels (player & select traffic)
  const parcel1 = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.24, 0.82, 2, 0.07), materials.luggageYellow);
  parcel1.position.set(-0.34, 2.29, -0.72);
  group.add(parcel1);

  const parcel2 = new THREE.Mesh(new RoundedBoxGeometry(0.66, 0.26, 0.88, 2, 0.07), materials.clay);
  parcel2.position.set(0.32, 2.3, -0.42);
  group.add(parcel2);

  // Rounded-square emissive headlights (merged for static glow; player gets SpotLights)
  const hlGeo = mergeParts([
    placeGeo(new RoundedBoxGeometry(0.30, 0.18, 0.06, 2, 0.04), -0.76, 0.78, 2.42),
    placeGeo(new RoundedBoxGeometry(0.30, 0.18, 0.06, 2, 0.04), 0.76, 0.78, 2.42)
  ]);
  group.add(new THREE.Mesh(hlGeo, materials.headlightOn));


  const headlights: THREE.SpotLight[] = [];
  if (isPlayer) {
    const spotL = new THREE.SpotLight(0xfff8e7, 3.8, 50, Math.PI / 6, 0.4);
    spotL.position.set(-0.75, 0.82, 2.5);
    spotL.target.position.set(-0.75, 0, 20);
    group.add(spotL);
    group.add(spotL.target);
    headlights.push(spotL);

    const spotR = new THREE.SpotLight(0xfff8e7, 3.8, 50, Math.PI / 6, 0.4);
    spotR.position.set(0.75, 0.82, 2.5);
    spotR.target.position.set(0.75, 0, 20);
    group.add(spotR);
    group.add(spotR.target);
    headlights.push(spotR);
  }

  // 3D Dual Boost Flame Jets
  const boostFlameJets: THREE.Mesh[] = [];
  if (isPlayer) {
    const flameGeo = new THREE.ConeGeometry(0.12, 1.2, 8);
    flameGeo.rotateX(Math.PI / 2);
    [-0.55, 0.55].forEach(x => {
      const jet = new THREE.Mesh(flameGeo, materials.flameBlue);
      jet.position.set(x, 0.42, -2.55);
      jet.visible = false;
      group.add(jet);
      boostFlameJets.push(jet);
    });
  }

  // Red rounded emissive brake / taillights (glow brighter when braking)
  const tlGeo = new RoundedBoxGeometry(0.18, 0.24, 0.09, 2, 0.04);
  const leftTL = new THREE.Mesh(tlGeo, materials.taillight);
  leftTL.position.set(-0.86, 0.91, -2.42);
  group.add(leftTL);

  const rightTL = new THREE.Mesh(tlGeo, materials.taillight);
  rightTL.position.set(0.86, 0.91, -2.42);
  group.add(rightTL);

  // 4 Wheels (black tires with gold/yellow steel rims; front 2 steer, all 4 spin)
  const wPositions = [
    [-1.02, 0.4, 1.45],
    [1.02, 0.4, 1.45],
    [-1.02, 0.4, -1.45],
    [1.02, 0.4, -1.45]
  ];
  wPositions.forEach(p => {
    const wheel = createHiAceWheel(0.4, 0.3);
    wheel.position.set(p[0], p[1], p[2]);
    group.add(wheel);
    wheels.push(wheel);
  });

  // Small orange turn signals (front corners & lower rear clusters)
  const frontBlinkerGeo = new RoundedBoxGeometry(0.13, 0.14, 0.08, 1, 0.02);
  const rearBlinkerGeo = new THREE.BoxGeometry(0.18, 0.12, 0.09);
  const leftFB = new THREE.Mesh(frontBlinkerGeo, materials.blinkerAmberOff);
  leftFB.position.set(-0.98, 0.78, 2.41);
  group.add(leftFB);

  const leftRB = new THREE.Mesh(rearBlinkerGeo, materials.blinkerAmberOff);
  leftRB.position.set(-0.86, 0.72, -2.42);
  group.add(leftRB);

  const rightFB = new THREE.Mesh(frontBlinkerGeo, materials.blinkerAmberOff);
  rightFB.position.set(0.98, 0.78, 2.41);
  group.add(rightFB);

  const rightRB = new THREE.Mesh(rearBlinkerGeo, materials.blinkerAmberOff);
  rightRB.position.set(0.86, 0.72, -2.42);
  group.add(rightRB);

  addBlobShadow(group, 2.55, 5.35, 0);

  return {
    group,
    wheels,
    headlights,
    taillights: [leftTL, rightTL],
    leftBlinkers: [leftFB, leftRB],
    rightBlinkers: [rightFB, rightRB],
    boostFlameJets
  };
}

// 2. Old Lada 2101 Sedan (Blue body, white roof & roof rack, boxy 3-box shape, chrome bumpers, merged & cached)
let ladaGeoCache: {
  blue: THREE.BufferGeometry;
  white: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  rubber: THREE.BufferGeometry;
  chrome: THREE.BufferGeometry;
  plate: THREE.BufferGeometry;
  hl: THREE.BufferGeometry;
} | null = null;

export function createLada3D(isPlayer: boolean = false): Vehicle3DModel {
  const group = new THREE.Group();
  const wheels: THREE.Mesh[] = [];

  if (!ladaGeoCache) {
    const blue = extrudeCarProfile(
      [
        [-2.18, 0.34],
        [2.16, 0.34],
        [2.22, 0.62],
        [2.12, 0.86],
        [1.12, 0.94],
        [-1.42, 0.94],
        [-2.14, 0.86],
        [-2.22, 0.56]
      ],
      1.8,
      0.06
    );
    const whiteParts: THREE.BufferGeometry[] = [
      extrudeCarProfile(
        [
          [-1.4, 0.92],
          [1.08, 0.92],
          [0.58, 1.48],
          [-0.92, 1.48]
        ],
        1.54,
        0.06
      ),
      // Classic white roof rack from photo
      placeGeo(new THREE.BoxGeometry(0.05, 0.08, 1.2), -0.62, 1.56, -0.18),
      placeGeo(new THREE.BoxGeometry(0.05, 0.08, 1.2), 0.62, 1.56, -0.18),
      placeGeo(new THREE.BoxGeometry(1.28, 0.04, 0.05), 0, 1.54, 0.36),
      placeGeo(new THREE.BoxGeometry(1.28, 0.04, 0.05), 0, 1.54, -0.72)
    ];
    const glassParts: THREE.BufferGeometry[] = [
      placeGeo(new THREE.BoxGeometry(1.38, 0.52, 0.06), 0, 1.2, 0.86, -0.68),
      placeGeo(new THREE.BoxGeometry(1.38, 0.50, 0.06), 0, 1.2, -1.18, 0.68),
      placeGeo(new THREE.BoxGeometry(1.58, 0.42, 1.56), 0, 1.2, -0.17)
    ];
    const archGeo = new THREE.TorusGeometry(0.4, 0.048, 6, 12, Math.PI);
    archGeo.rotateY(Math.PI / 2);
    const rubberParts: THREE.BufferGeometry[] = [
      placeGeo(new THREE.BoxGeometry(0.96, 0.22, 0.06), 0, 0.68, 2.2),
      placeGeo(archGeo.clone(), -0.9, 0.35, 1.35),
      placeGeo(archGeo.clone(), 0.9, 0.35, 1.35),
      placeGeo(archGeo.clone(), -0.9, 0.35, -1.35),
      placeGeo(archGeo, 0.9, 0.35, -1.35),
      // Thin dark panel lines: hood, doors & roof edge
      placeGeo(new THREE.BoxGeometry(0.02, 0.02, 0.95), -0.72, 0.90, 1.56),
      placeGeo(new THREE.BoxGeometry(0.02, 0.02, 0.95), 0.72, 0.90, 1.56),
      placeGeo(new THREE.BoxGeometry(1.44, 0.02, 0.02), 0, 0.90, 2.04),
      placeGeo(new THREE.BoxGeometry(0.02, 0.56, 0.02), -0.91, 0.65, 0.78),
      placeGeo(new THREE.BoxGeometry(0.02, 0.56, 0.02), -0.91, 0.65, -0.08),
      placeGeo(new THREE.BoxGeometry(0.02, 0.56, 0.02), -0.91, 0.65, -0.92),
      placeGeo(new THREE.BoxGeometry(0.02, 0.56, 0.02), 0.91, 0.65, 0.78),
      placeGeo(new THREE.BoxGeometry(0.02, 0.56, 0.02), 0.91, 0.65, -0.08),
      placeGeo(new THREE.BoxGeometry(0.02, 0.56, 0.02), 0.91, 0.65, -0.92),
      placeGeo(new THREE.BoxGeometry(0.02, 0.025, 1.55), -0.78, 1.46, -0.18),
      placeGeo(new THREE.BoxGeometry(0.02, 0.025, 1.55), 0.78, 1.46, -0.18),
      placeGeo(new THREE.BoxGeometry(0.52, 0.17, 0.02), 0, 0.54, 2.245),
      placeGeo(new THREE.BoxGeometry(0.52, 0.17, 0.02), 0, 0.64, -2.245)
    ];
    const chromeParts: THREE.BufferGeometry[] = [
      placeGeo(new RoundedBoxGeometry(1.86, 0.14, 0.14, 1, 0.04), 0, 0.4, 2.24),
      placeGeo(new RoundedBoxGeometry(1.86, 0.14, 0.14, 1, 0.04), 0, 0.4, -2.24),
      placeGeo(new THREE.BoxGeometry(0.04, 0.04, 0.14), -0.92, 0.78, 0.25),
      placeGeo(new THREE.BoxGeometry(0.04, 0.04, 0.14), 0.92, 0.78, 0.25)
    ];
    const plateParts: THREE.BufferGeometry[] = [
      placeGeo(new THREE.PlaneGeometry(0.48, 0.15), 0, 0.54, 2.26),
      placeGeo(new THREE.PlaneGeometry(0.48, 0.15), 0, 0.64, -2.26, 0, Math.PI)
    ];
    const hlBase = new THREE.CylinderGeometry(0.15, 0.15, 0.1, 12);
    hlBase.rotateX(Math.PI / 2);
    const hl = mergeParts([
      placeGeo(hlBase.clone(), -0.68, 0.72, 2.22),
      placeGeo(hlBase, 0.68, 0.72, 2.22)
    ]);

    ladaGeoCache = {
      blue,
      white: mergeParts(whiteParts),
      glass: mergeParts(glassParts),
      rubber: mergeParts(rubberParts),
      chrome: mergeParts(chromeParts),
      plate: mergeParts(plateParts),
      hl
    };
  }

  const sedanPalette = isPlayer
    ? [{ body: materials.ladaBlue, roof: materials.minibusWhite }]
    : [
        { body: materials.ladaBlue, roof: materials.minibusWhite },
        { body: materials.trafficWhite, roof: materials.trafficWhite },
        { body: materials.trafficSilver, roof: materials.trafficSilver },
        { body: materials.trafficDarkRed, roof: materials.trafficDarkRed }
      ];
  const chosen = sedanPalette[Math.floor(Math.random() * sedanPalette.length)];

  const lowerMesh = new THREE.Mesh(ladaGeoCache.blue, chosen.body);
  lowerMesh.castShadow = true;
  group.add(lowerMesh);

  const cabinMesh = new THREE.Mesh(ladaGeoCache.white, chosen.roof);
  cabinMesh.castShadow = true;
  group.add(cabinMesh);

  group.add(new THREE.Mesh(ladaGeoCache.glass, materials.glass));
  group.add(new THREE.Mesh(ladaGeoCache.rubber, materials.rubber));
  group.add(new THREE.Mesh(ladaGeoCache.chrome, materials.chrome));
  group.add(new THREE.Mesh(ladaGeoCache.plate, materials.licensePlate));
  group.add(new THREE.Mesh(ladaGeoCache.hl, materials.headlightOn));


  const headlights: THREE.SpotLight[] = [];
  if (isPlayer) {
    const spotL = new THREE.SpotLight(0xfff8e7, 3.4, 45, Math.PI / 6, 0.4);
    spotL.position.set(-0.68, 0.72, 2.3);
    spotL.target.position.set(-0.68, 0, 20);
    group.add(spotL);
    group.add(spotL.target);
    headlights.push(spotL);

    const spotR = new THREE.SpotLight(0xfff8e7, 3.4, 45, Math.PI / 6, 0.4);
    spotR.position.set(0.68, 0.72, 2.3);
    spotR.target.position.set(0.68, 0, 20);
    group.add(spotR);
    group.add(spotR.target);
    headlights.push(spotR);
  }

  const boostFlameJets: THREE.Mesh[] = [];
  if (isPlayer) {
    const flameGeo = new THREE.ConeGeometry(0.1, 1.1, 8);
    flameGeo.rotateX(Math.PI / 2);
    [-0.45, 0.45].forEach(x => {
      const jet = new THREE.Mesh(flameGeo, materials.flameBlue);
      jet.position.set(x, 0.35, -2.25);
      jet.visible = false;
      jet.userData.keepOnGLB = true;
      group.add(jet);
      boostFlameJets.push(jet);
    });
  }

  [[-0.92, 0.35, 1.35], [0.92, 0.35, 1.35], [-0.92, 0.35, -1.35], [0.92, 0.35, -1.35]].forEach(p => {
    const wheel = createRealisticWheel(0.35, 0.26);
    wheel.position.set(p[0], p[1], p[2]);
    group.add(wheel);
    wheels.push(wheel);
  });

  const tlGeo = new THREE.BoxGeometry(0.26, 0.18, 0.08);
  const leftTL = new THREE.Mesh(tlGeo, materials.taillight);
  leftTL.position.set(-0.68, 0.68, -2.2);
  group.add(leftTL);

  const rightTL = new THREE.Mesh(tlGeo, materials.taillight);
  rightTL.position.set(0.68, 0.68, -2.2);
  group.add(rightTL);

  const blinkerGeo = new THREE.BoxGeometry(0.14, 0.12, 0.08);
  const leftFB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  leftFB.position.set(-0.82, 0.66, 2.2);
  group.add(leftFB);

  const leftRB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  leftRB.position.set(-0.84, 0.68, -2.2);
  group.add(leftRB);

  const rightFB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  rightFB.position.set(0.82, 0.66, 2.2);
  group.add(rightFB);

  const rightRB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  rightRB.position.set(0.84, 0.68, -2.2);
  group.add(rightRB);

  addBlobShadow(group, 2.25, 4.75, 0);

  return {
    group,
    wheels,
    headlights,
    taillights: [leftTL, rightTL],
    leftBlinkers: [leftFB, leftRB],
    rightBlinkers: [rightFB, rightRB],
    boostFlameJets
  };
}

// 3. Addis Bajaj Tuk-Tuk (Three wheels, blue with white canvas roof, open sides, merged & cached)
let bajajGeoCache: {
  blue: THREE.BufferGeometry;
  whiteRoof: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  chrome: THREE.BufferGeometry;
  clay: THREE.BufferGeometry;
  plate: THREE.BufferGeometry;
  hl: THREE.BufferGeometry;
  header: THREE.BufferGeometry;
} | null = null;

export function createBajaj3D(isPlayer: boolean = false): Vehicle3DModel {
  const group = new THREE.Group();
  const wheels: THREE.Mesh[] = [];

  if (!bajajGeoCache) {
    const fender = new THREE.TorusGeometry(0.34, 0.05, 6, 12, Math.PI);
    fender.rotateY(Math.PI / 2);
    const blue = mergeParts([
      extrudeCarProfile(
        [
          [-1.28, 0.28],
          [0.95, 0.28],
          [1.82, 0.45],
          [1.92, 0.92],
          [1.58, 1.02],
          [1.22, 0.44],
          [-0.35, 0.44],
          [-0.5, 0.96],
          [-1.25, 0.96],
          [-1.34, 0.56]
        ],
        1.36,
        0.05
      ),
      placeGeo(fender, 0, 0.34, 1.65)
    ]);

    // White/cream canvas roof & rear curtain with open sides (matching photo)
    const whiteRoof = mergeParts([
      placeGeo(new RoundedBoxGeometry(1.38, 0.14, 2.35, 1, 0.05), 0, 1.72, 0.05),
      placeGeo(new RoundedBoxGeometry(1.34, 0.76, 0.08, 1, 0.02), 0, 1.32, -1.1)
    ]);

    const glass = placeGeo(new THREE.BoxGeometry(0.92, 0.48, 0.05), 0, 1.24, 1.48, -0.35);

    const postGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.85, 6);
    const hlBezel = new THREE.CylinderGeometry(0.14, 0.14, 0.08, 12);
    hlBezel.rotateX(Math.PI / 2);
    const chrome = mergeParts([
      placeGeo(hlBezel, 0, 0.78, 1.9),
      placeGeo(new RoundedBoxGeometry(1.36, 0.12, 0.12, 1, 0.03), 0, 0.34, -1.34),
      placeGeo(postGeo.clone(), -0.64, 1.3, 1.1),
      placeGeo(postGeo.clone(), 0.64, 1.3, 1.1),
      placeGeo(postGeo.clone(), -0.64, 1.3, -1.05),
      placeGeo(postGeo, 0.64, 1.3, -1.05)
    ]);

    const clay = mergeParts([
      placeGeo(new RoundedBoxGeometry(0.46, 0.14, 0.42, 1, 0.04), 0, 0.62, 0.68),
      placeGeo(new RoundedBoxGeometry(1.16, 0.18, 0.48, 1, 0.04), 0, 0.64, -0.58)
    ]);

    const plate = mergeParts([
      placeGeo(new THREE.PlaneGeometry(0.42, 0.13), 0, 0.98, 1.80),
      placeGeo(new THREE.PlaneGeometry(0.42, 0.13), 0, 0.56, -1.36, 0, Math.PI)
    ]);

    const hl = new THREE.CylinderGeometry(0.11, 0.11, 0.09, 12);
    hl.rotateX(Math.PI / 2);
    placeGeo(hl, 0, 0.78, 1.91);

    const header = placeGeo(new THREE.BoxGeometry(0.76, 0.14, 0.08), 0, 1.82, 1.18);

    bajajGeoCache = { blue, whiteRoof, glass, chrome, clay, plate, hl, header };
  }

  const body = new THREE.Mesh(bajajGeoCache.blue, materials.bajajBlue);
  body.castShadow = true;
  group.add(body);

  const canopy = new THREE.Mesh(bajajGeoCache.whiteRoof, materials.minibusWhite);
  canopy.castShadow = true;
  group.add(canopy);

  group.add(new THREE.Mesh(bajajGeoCache.glass, materials.glass));
  group.add(new THREE.Mesh(bajajGeoCache.chrome, materials.chrome));
  group.add(new THREE.Mesh(bajajGeoCache.clay, materials.clay));
  group.add(new THREE.Mesh(bajajGeoCache.plate, materials.licensePlate));
  group.add(new THREE.Mesh(bajajGeoCache.hl, materials.headlightOn));
  group.add(new THREE.Mesh(bajajGeoCache.header, materials.gold));

  // Single Front Wheel + Dual Rear Wheels
  const frontWheel = createRealisticWheel(0.3, 0.22);
  frontWheel.position.set(0, 0.3, 1.65);
  group.add(frontWheel);
  wheels.push(frontWheel);

  [-0.72, 0.72].forEach(x => {
    const rWheel = createRealisticWheel(0.3, 0.22);
    rWheel.position.set(x, 0.3, -0.9);
    group.add(rWheel);
    wheels.push(rWheel);
  });

  const bTlGeo = new THREE.BoxGeometry(0.18, 0.12, 0.06);
  const leftTL = new THREE.Mesh(bTlGeo, materials.taillight);
  leftTL.position.set(-0.5, 0.55, -1.33);
  group.add(leftTL);
  const rightTL = new THREE.Mesh(bTlGeo, materials.taillight);
  rightTL.position.set(0.5, 0.55, -1.33);
  group.add(rightTL);


  const headlights: THREE.SpotLight[] = [];
  if (isPlayer) {
    const spot = new THREE.SpotLight(0xfff8e7, 3.0, 40, Math.PI / 6, 0.4);
    spot.position.set(0, 0.78, 2.0);
    spot.target.position.set(0, 0, 20);
    group.add(spot);
    group.add(spot.target);
    headlights.push(spot);
  }

  const boostFlameJets: THREE.Mesh[] = [];
  if (isPlayer) {
    const flameGeo = new THREE.ConeGeometry(0.08, 0.9, 8);
    flameGeo.rotateX(Math.PI / 2);
    const jet = new THREE.Mesh(flameGeo, materials.flameBlue);
    jet.position.set(0.35, 0.28, -1.35);
    jet.visible = false;
    group.add(jet);
    boostFlameJets.push(jet);
  }

  const blinkerGeo = new THREE.BoxGeometry(0.12, 0.1, 0.06);
  const leftBlinker = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  leftBlinker.position.set(-0.64, 0.55, -1.33);
  group.add(leftBlinker);

  const rightBlinker = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  rightBlinker.position.set(0.64, 0.55, -1.33);
  group.add(rightBlinker);

  addBlobShadow(group, 1.75, 3.65, 0.25);

  return { group, wheels, headlights, taillights: [leftTL, rightTL], leftBlinkers: [leftBlinker], rightBlinkers: [rightBlinker], boostFlameJets };
}

// 3b. Yellow Modern Meter Taxi (Yellow body with green stripe/roof, compact hatchback shape, TAXI sign)
let yellowTaxiGeoCache: {
  yellow: THREE.BufferGeometry;
  stripe: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  rubber: THREE.BufferGeometry;
  plate: THREE.BufferGeometry;
  hl: THREE.BufferGeometry;
  sign: THREE.BufferGeometry;
} | null = null;

export function createYellowTaxi3D(isPlayer: boolean = false): Vehicle3DModel {
  const group = new THREE.Group();
  const wheels: THREE.Mesh[] = [];

  if (!yellowTaxiGeoCache) {
    const yellow = extrudeCarProfile(
      [
        [-1.98, 0.34],
        [1.96, 0.34],
        [2.04, 0.62],
        [1.92, 0.88],
        [1.06, 0.96],
        [-1.78, 0.96],
        [-2.04, 0.64]
      ],
      1.78,
      0.06
    );
    const stripe = mergeParts([
      extrudeCarProfile(
        [
          [-1.76, 0.95],
          [1.04, 0.95],
          [0.54, 1.48],
          [-1.42, 1.48]
        ],
        1.56,
        0.06
      ),
      placeGeo(new THREE.BoxGeometry(1.81, 0.08, 3.82), 0, 0.72, -0.02)
    ]);
    const glass = mergeParts([
      placeGeo(new THREE.BoxGeometry(1.40, 0.50, 0.06), 0, 1.22, 0.82, -0.66),
      placeGeo(new THREE.BoxGeometry(1.40, 0.48, 0.06), 0, 1.23, -1.58, 0.48),
      placeGeo(new THREE.BoxGeometry(1.60, 0.42, 2.02), 0, 1.22, -0.34)
    ]);
    const ytArch = new THREE.TorusGeometry(0.38, 0.045, 6, 12, Math.PI);
    ytArch.rotateY(Math.PI / 2);
    const rubber = mergeParts([
      placeGeo(new RoundedBoxGeometry(1.80, 0.16, 0.14, 1, 0.03), 0, 0.40, 2.04),
      placeGeo(new RoundedBoxGeometry(1.80, 0.16, 0.14, 1, 0.03), 0, 0.40, -2.04),
      placeGeo(new THREE.BoxGeometry(0.92, 0.22, 0.06), 0, 0.68, 2.02),
      // Dark wheel arches
      placeGeo(ytArch.clone(), -0.89, 0.34, 1.24),
      placeGeo(ytArch.clone(), 0.89, 0.34, 1.24),
      placeGeo(ytArch.clone(), -0.89, 0.34, -1.24),
      placeGeo(ytArch, 0.89, 0.34, -1.24),
      // Thin dark panel lines: hood, doors, roof edge & plate borders
      placeGeo(new THREE.BoxGeometry(0.02, 0.02, 0.82), -0.68, 0.92, 1.46),
      placeGeo(new THREE.BoxGeometry(0.02, 0.02, 0.82), 0.68, 0.92, 1.46),
      placeGeo(new THREE.BoxGeometry(0.02, 0.54, 0.02), -0.90, 0.66, 0.70),
      placeGeo(new THREE.BoxGeometry(0.02, 0.54, 0.02), -0.90, 0.66, -0.15),
      placeGeo(new THREE.BoxGeometry(0.02, 0.54, 0.02), -0.90, 0.66, -1.00),
      placeGeo(new THREE.BoxGeometry(0.02, 0.54, 0.02), 0.90, 0.66, 0.70),
      placeGeo(new THREE.BoxGeometry(0.02, 0.54, 0.02), 0.90, 0.66, -0.15),
      placeGeo(new THREE.BoxGeometry(0.02, 0.54, 0.02), 0.90, 0.66, -1.00),
      placeGeo(new THREE.BoxGeometry(0.02, 0.025, 1.95), -0.78, 1.46, -0.44),
      placeGeo(new THREE.BoxGeometry(0.02, 0.025, 1.95), 0.78, 1.46, -0.44),
      placeGeo(new THREE.BoxGeometry(0.52, 0.16, 0.02), 0, 0.42, 2.105),
      placeGeo(new THREE.BoxGeometry(0.52, 0.16, 0.02), 0, 0.58, -2.065)
    ]);
    const plate = mergeParts([
      placeGeo(new THREE.PlaneGeometry(0.48, 0.14), 0, 0.42, 2.12),
      placeGeo(new THREE.PlaneGeometry(0.48, 0.14), 0, 0.58, -2.08, 0, Math.PI)
    ]);
    const hl = mergeParts([
      placeGeo(new RoundedBoxGeometry(0.32, 0.16, 0.07, 1, 0.03), -0.66, 0.70, 2.02),
      placeGeo(new RoundedBoxGeometry(0.32, 0.16, 0.07, 1, 0.03), 0.66, 0.70, 2.02)
    ]);
    const sign = placeGeo(new RoundedBoxGeometry(0.52, 0.15, 0.22, 1, 0.03), 0, 1.58, -0.25);

    yellowTaxiGeoCache = { yellow, stripe, glass, rubber, plate, hl, sign };
  }

  const body = new THREE.Mesh(yellowTaxiGeoCache.yellow, materials.taxiYellow);
  body.castShadow = true;
  group.add(body);

  const roofStripe = new THREE.Mesh(yellowTaxiGeoCache.stripe, materials.taxiGreenStripe);
  roofStripe.castShadow = true;
  group.add(roofStripe);

  group.add(new THREE.Mesh(yellowTaxiGeoCache.glass, materials.glass));
  group.add(new THREE.Mesh(yellowTaxiGeoCache.rubber, materials.rubber));
  group.add(new THREE.Mesh(yellowTaxiGeoCache.plate, materials.licensePlate));
  group.add(new THREE.Mesh(yellowTaxiGeoCache.hl, materials.headlightOn));
  group.add(new THREE.Mesh(yellowTaxiGeoCache.sign, materials.gold));


  const headlights: THREE.SpotLight[] = [];
  if (isPlayer) {
    const spotL = new THREE.SpotLight(0xfff8e7, 3.4, 45, Math.PI / 6, 0.4);
    spotL.position.set(-0.66, 0.70, 2.1);
    spotL.target.position.set(-0.66, 0, 20);
    group.add(spotL, spotL.target);
    headlights.push(spotL);

    const spotR = new THREE.SpotLight(0xfff8e7, 3.4, 45, Math.PI / 6, 0.4);
    spotR.position.set(0.66, 0.70, 2.1);
    spotR.target.position.set(0.66, 0, 20);
    group.add(spotR, spotR.target);
    headlights.push(spotR);
  }

  const boostFlameJets: THREE.Mesh[] = [];
  if (isPlayer) {
    const flameGeo = new THREE.ConeGeometry(0.1, 1.0, 8);
    flameGeo.rotateX(Math.PI / 2);
    [-0.45, 0.45].forEach(x => {
      const jet = new THREE.Mesh(flameGeo, materials.flameBlue);
      jet.position.set(x, 0.35, -2.1);
      jet.visible = false;
      group.add(jet);
      boostFlameJets.push(jet);
    });
  }

  [[-0.90, 0.34, 1.24], [0.90, 0.34, 1.24], [-0.90, 0.34, -1.24], [0.90, 0.34, -1.24]].forEach(p => {
    const wheel = createRealisticWheel(0.34, 0.25);
    wheel.position.set(p[0], p[1], p[2]);
    group.add(wheel);
    wheels.push(wheel);
  });

  const tlGeo = new RoundedBoxGeometry(0.24, 0.16, 0.08, 1, 0.02);
  const leftTL = new THREE.Mesh(tlGeo, materials.taillight);
  leftTL.position.set(-0.66, 0.72, -2.02);
  group.add(leftTL);
  const rightTL = new THREE.Mesh(tlGeo, materials.taillight);
  rightTL.position.set(0.66, 0.72, -2.02);
  group.add(rightTL);

  const blinkerGeo = new THREE.BoxGeometry(0.12, 0.12, 0.08);
  const leftFB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  leftFB.position.set(-0.82, 0.70, 2.02);
  const leftRB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  leftRB.position.set(-0.82, 0.72, -2.02);
  const rightFB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  rightFB.position.set(0.82, 0.70, 2.02);
  const rightRB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  rightRB.position.set(0.82, 0.72, -2.02);
  group.add(leftFB, leftRB, rightFB, rightRB);

  addBlobShadow(group, 2.15, 4.45, 0);

  return { group, wheels, headlights, taillights: [leftTL, rightTL], leftBlinkers: [leftFB, leftRB], rightBlinkers: [rightFB, rightRB], boostFlameJets };
}

// 4. Isuzu Heavy Freight Truck
export function createIsuzu3D(isPlayer: boolean = false): Vehicle3DModel {
  const group = new THREE.Group();
  const wheels: THREE.Mesh[] = [];

  const cab = new THREE.Mesh(new RoundedBoxGeometry(2.3, 1.7, 1.8, 1, 0.17), materials.isuzuOrange);
  cab.position.set(0, 1.45, 1.9);
  cab.castShadow = true;
  group.add(cab);

  // Cab Windshield, Grille, Bumper & Headlights
  const isuzuGlass = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.68, 0.08), materials.glass);
  isuzuGlass.position.set(0, 1.78, 2.79);
  isuzuGlass.rotation.x = -0.14;
  group.add(isuzuGlass);

  const isuzuSideGlass = new THREE.Mesh(new THREE.BoxGeometry(2.34, 0.6, 1.1), materials.glass);
  isuzuSideGlass.position.set(0, 1.78, 1.9);
  group.add(isuzuSideGlass);

  const isuzuGrille = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.36, 0.08), materials.rubber);
  isuzuGrille.position.set(0, 1.08, 2.8);
  group.add(isuzuGrille);

  const isuzuBumper = new THREE.Mesh(new RoundedBoxGeometry(2.36, 0.28, 0.22, 1, 0.05), materials.chrome);
  isuzuBumper.position.set(0, 0.52, 2.84);
  group.add(isuzuBumper);

  const ihlGeo = new RoundedBoxGeometry(0.32, 0.22, 0.08, 1, 0.03);
  [-0.86, 0.86].forEach(hx => {
    const hl = new THREE.Mesh(ihlGeo, materials.headlightOn);
    hl.position.set(hx, 0.94, 2.81);
    group.add(hl);
  });

  // Corrugated cargo box + side underrun guardrails
  const box = new THREE.Mesh(new THREE.BoxGeometry(2.42, 2.15, 4.6), materials.clay);
  box.position.set(0, 1.85, -1.4);
  box.castShadow = true;
  group.add(box);

  for (let rz = -3.4; rz <= 0.6; rz += 0.5) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(2.46, 2.08, 0.07), materials.bldgDarkTrim);
    rib.position.set(0, 1.85, rz);
    group.add(rib);
  }

  [-1.22, 1.22].forEach(gx => {
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 1.9), materials.chrome);
    guard.position.set(gx, 0.52, 0.35);
    group.add(guard);
  });

  [
    [-1.2, 0.48, 1.9],
    [1.2, 0.48, 1.9],
    [-1.2, 0.48, -1.1],
    [1.2, 0.48, -1.1],
    [-1.2, 0.48, -2.5],
    [1.2, 0.48, -2.5]
  ].forEach(p => {
    const w = createRealisticWheel(0.48, 0.34);
    w.position.set(p[0], p[1], p[2]);
    group.add(w);
    wheels.push(w);
  });

  addBlobShadow(group, 2.85, 7.2, -0.45);

  const headlights: THREE.SpotLight[] = [];
  if (isPlayer) {
    const spotL = new THREE.SpotLight(0xfff8e7, 4.0, 55, Math.PI / 6, 0.4);
    spotL.position.set(-0.85, 0.95, 2.9);
    spotL.target.position.set(-0.85, 0, 20);
    group.add(spotL);
    group.add(spotL.target);
    headlights.push(spotL);

    const spotR = new THREE.SpotLight(0xfff8e7, 4.0, 55, Math.PI / 6, 0.4);
    spotR.position.set(0.85, 0.95, 2.9);
    spotR.target.position.set(0.85, 0, 20);
    group.add(spotR);
    group.add(spotR.target);
    headlights.push(spotR);
  }

  // 3D Dual Boost Flame Jets
  const boostFlameJets: THREE.Mesh[] = [];
  if (isPlayer) {
    const flameGeo = new THREE.ConeGeometry(0.14, 1.4, 8);
    flameGeo.rotateX(Math.PI / 2);
    [-0.6, 0.6].forEach(x => {
      const jet = new THREE.Mesh(flameGeo, materials.flameBlue);
      jet.position.set(x, 0.5, -3.75);
      jet.visible = false;
      jet.userData.keepOnGLB = true;
      group.add(jet);
      boostFlameJets.push(jet);
    });
  }

  // Taillights & Blinkers (mounted on rear cargo frame & front cab corners)
  const tlGeo = new THREE.BoxGeometry(0.32, 0.2, 0.08);
  const leftTL = new THREE.Mesh(tlGeo, materials.taillight);
  leftTL.position.set(-0.88, 0.72, -3.72);
  group.add(leftTL);

  const rightTL = new THREE.Mesh(tlGeo, materials.taillight);
  rightTL.position.set(0.88, 0.72, -3.72);
  group.add(rightTL);

  const blinkerGeo = new THREE.BoxGeometry(0.18, 0.16, 0.08);
  const leftFB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  leftFB.position.set(-1.08, 0.94, 2.81);
  group.add(leftFB);

  const leftRB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  leftRB.position.set(-1.12, 0.72, -3.72);
  group.add(leftRB);

  const rightFB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  rightFB.position.set(1.08, 0.94, 2.81);
  group.add(rightFB);

  const rightRB = new THREE.Mesh(blinkerGeo, materials.blinkerAmberOff);
  rightRB.position.set(1.12, 0.72, -3.72);
  group.add(rightRB);

  return {
    group,
    wheels,
    headlights,
    taillights: [leftTL, rightTL],
    leftBlinkers: [leftFB, leftRB],
    rightBlinkers: [rightFB, rightRB],
    boostFlameJets
  };
}

// 5. Federal Police Cruiser
export function createPolice3D(isPlayer: boolean = false): Vehicle3DModel {
  const model = createLada3D(isPlayer);
  (model.group.children[0] as THREE.Mesh).material = materials.policeWhite;

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.2, 3.8), materials.policeBlue);
  stripe.position.set(0, 0.68, -0.05);
  model.group.add(stripe);

  const bar = new THREE.Mesh(new RoundedBoxGeometry(0.95, 0.12, 0.28, 1, 0.03), materials.chrome);
  bar.position.set(0, 1.56, -0.18);
  model.group.add(bar);

  const strobeRed = new THREE.PointLight(0xef4444, 4.5, 20);
  strobeRed.position.set(-0.35, 1.72, -0.18);
  model.group.add(strobeRed);

  const strobeBlue = new THREE.PointLight(0x3b82f6, 4.5, 20);
  strobeBlue.position.set(0.35, 1.72, -0.18);
  model.group.add(strobeBlue);

  model.policeStrobeRed = strobeRed;
  model.policeStrobeBlue = strobeBlue;

  return model;
}

// 5b. Modern Addis Electric Crossover EV (VW ID.4 / BYD style)
export function createEV3D(): Vehicle3DModel {
  const group = new THREE.Group();
  const wheels: THREE.Mesh[] = [];
  const leftBlinkers: THREE.Mesh[] = [];
  const rightBlinkers: THREE.Mesh[] = [];

  const bodyMats = [materials.trafficWhite, materials.trafficSilver, materials.trafficDarkRed, materials.evTeal];
  const bodyMat = bodyMats[Math.floor(Math.random() * bodyMats.length)];

  // Sleek aerodynamic crossover lower body & fastback glasshouse
  const lowerGeo = extrudeCarProfile(
    [
      [-2.18, 0.36],
      [2.16, 0.36],
      [2.24, 0.66],
      [2.12, 0.92],
      [1.15, 1.02],
      [-1.78, 1.02],
      [-2.22, 0.78]
    ],
    1.94,
    0.07
  );
  const lower = new THREE.Mesh(lowerGeo, bodyMat);
  lower.castShadow = true;
  lower.receiveShadow = true;
  group.add(lower);

  // Dark lower diffuser & side cladding
  const diffuser = new THREE.Mesh(new RoundedBoxGeometry(1.9, 0.16, 4.32, 1, 0.03), materials.rubber);
  diffuser.position.set(0, 0.36, 0);
  group.add(diffuser);

  // Fastback glasshouse cabin
  const cabinGeo = extrudeCarProfile(
    [
      [-1.78, 0.98],
      [1.12, 0.98],
      [0.42, 1.52],
      [-1.24, 1.5]
    ],
    1.68,
    0.06
  );
  const cabin = new THREE.Mesh(cabinGeo, materials.glass);
  cabin.castShadow = true;
  group.add(cabin);

  // Body-color roof cap + side mirrors
  const roof = new THREE.Mesh(new RoundedBoxGeometry(1.48, 0.07, 1.65, 2, 0.03), bodyMat);
  roof.position.set(0, 1.51, -0.4);
  group.add(roof);

  [-0.96, 0.96].forEach(mx => {
    const mirror = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.11, 0.14, 1, 0.03), bodyMat);
    mirror.position.set(mx, 1.08, 0.72);
    group.add(mirror);
  });

  // Wheel Arch Fender Flares
  const evArchGeo = new THREE.TorusGeometry(0.41, 0.045, 8, 16, Math.PI);
  evArchGeo.rotateY(Math.PI / 2);
  for (const [ax, az] of [[-0.94, 1.38], [0.94, 1.38], [-0.94, -1.38], [0.94, -1.38]]) {
    const arch = new THREE.Mesh(evArchGeo, materials.rubber);
    arch.position.set(ax, 0.36, az);
    group.add(arch);
  }

  // Signature EV full-width front & rear LED lightbars
  const frontBar = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.07, 0.08), materials.evLightbar);
  frontBar.position.set(0, 0.78, 2.22);
  group.add(frontBar);

  const rearBar = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.08, 0.08), materials.taillight);
  rearBar.position.set(0, 0.82, -2.22);
  group.add(rearBar);

  // Green Ethiopian EV license plate
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.05), materials.evPlateGreen);
  plate.position.set(0, 0.45, -2.23);
  group.add(plate);

  // Blinkers
  const bGeo = new THREE.BoxGeometry(0.16, 0.09, 0.12);
  for (const z of [2.18, -2.18]) {
    const bL = new THREE.Mesh(bGeo, materials.blinkerAmberOff);
    bL.position.set(-0.86, 0.68, z);
    group.add(bL);
    leftBlinkers.push(bL);

    const bR = new THREE.Mesh(bGeo, materials.blinkerAmberOff);
    bR.position.set(0.86, 0.68, z);
    group.add(bR);
    rightBlinkers.push(bR);
  }

  // 5-spoke alloy wheels
  for (const [wx, wz] of [[-0.92, 1.38], [0.92, 1.38], [-0.92, -1.38], [0.92, -1.38]]) {
    const tire = createRealisticWheel(0.36, 0.24);
    tire.position.set(wx, 0.36, wz);
    group.add(tire);
    wheels.push(tire);
  }

  return { group, wheels, headlights: [], leftBlinkers, rightBlinkers };
}

// 5c. White & Blue City Bus (Long body, large windows, white/blue paint, merged & cached)
let cityBusGeoCache: {
  blue: THREE.BufferGeometry;
  white: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  rubber: THREE.BufferGeometry;
  silver: THREE.BufferGeometry;
  plate: THREE.BufferGeometry;
  hl: THREE.BufferGeometry;
  dest: THREE.BufferGeometry;
} | null = null;

export function createElectricBus3D(isPlayer: boolean = false): Vehicle3DModel {
  const group = new THREE.Group();
  const wheels: THREE.Mesh[] = [];
  const leftBlinkers: THREE.Mesh[] = [];
  const rightBlinkers: THREE.Mesh[] = [];

  if (!cityBusGeoCache) {
    const blue = placeGeo(new RoundedBoxGeometry(2.48, 1.25, 9.0, 1, 0.08), 0, 1.05, 0);
    const whiteParts: THREE.BufferGeometry[] = [
      placeGeo(new RoundedBoxGeometry(2.44, 1.28, 8.92, 1, 0.08), 0, 2.38, 0),
      placeGeo(new THREE.BoxGeometry(2.51, 0.14, 9.02), 0, 1.68, 0)
    ];
    for (let mz = -3.5; mz <= 3.5; mz += 1.0) {
      whiteParts.push(placeGeo(new THREE.BoxGeometry(2.5, 0.9, 0.09), 0, 2.35, mz));
    }
    const glass = mergeParts([
      placeGeo(new THREE.BoxGeometry(2.26, 1.35, 0.1), 0, 2.15, 4.46),
      placeGeo(new THREE.BoxGeometry(2.48, 0.88, 7.8), 0, 2.35, -0.2),
      placeGeo(new THREE.BoxGeometry(2.10, 0.72, 0.1), 0, 2.35, -4.46)
    ]);
    const rubber = mergeParts([
      placeGeo(new RoundedBoxGeometry(0.14, 0.34, 0.16, 1, 0.03), -1.34, 2.1, 4.46),
      placeGeo(new RoundedBoxGeometry(0.14, 0.34, 0.16, 1, 0.03), 1.34, 2.1, 4.46),
      placeGeo(new RoundedBoxGeometry(2.50, 0.22, 0.16, 1, 0.04), 0, 0.45, 4.52),
      placeGeo(new RoundedBoxGeometry(2.50, 0.22, 0.16, 1, 0.04), 0, 0.45, -4.52)
    ]);
    const silver = placeGeo(new RoundedBoxGeometry(1.75, 0.34, 5.2, 1, 0.06), 0, 3.16, 0.2);
    const plate = mergeParts([
      placeGeo(new THREE.PlaneGeometry(0.56, 0.17), 0, 0.50, 4.61),
      placeGeo(new THREE.PlaneGeometry(0.56, 0.17), 0, 0.62, -4.61, 0, Math.PI)
    ]);
    const hl = mergeParts([
      placeGeo(new THREE.BoxGeometry(0.32, 0.18, 0.1), -0.9, 0.72, 4.5),
      placeGeo(new THREE.BoxGeometry(0.32, 0.18, 0.1), 0.9, 0.72, 4.5)
    ]);
    const dest = placeGeo(new THREE.BoxGeometry(1.3, 0.22, 0.12), 0, 2.92, 4.46);

    cityBusGeoCache = { blue, white: mergeParts(whiteParts), glass, rubber, silver, plate, hl, dest };
  }

  const lower = new THREE.Mesh(cityBusGeoCache.blue, materials.minibusBlue);
  lower.castShadow = true;
  lower.receiveShadow = true;
  group.add(lower);

  const upper = new THREE.Mesh(cityBusGeoCache.white, materials.minibusWhite);
  upper.castShadow = true;
  group.add(upper);

  group.add(new THREE.Mesh(cityBusGeoCache.glass, materials.glass));
  group.add(new THREE.Mesh(cityBusGeoCache.rubber, materials.rubber));
  group.add(new THREE.Mesh(cityBusGeoCache.silver, materials.evSilver));
  group.add(new THREE.Mesh(cityBusGeoCache.plate, materials.licensePlate));
  group.add(new THREE.Mesh(cityBusGeoCache.hl, materials.headlightOn));
  group.add(new THREE.Mesh(cityBusGeoCache.dest, materials.blinker));

  addBlobShadow(group, 2.35, 5.0, 0);

  const headlights: THREE.SpotLight[] = [];
  if (isPlayer) {
    const spotL = new THREE.SpotLight(0xfff8e7, 3.6, 55, Math.PI / 6, 0.4);
    spotL.position.set(-0.9, 0.72, 4.6);
    spotL.target.position.set(-0.9, 0, 22);
    const spotR = new THREE.SpotLight(0xfff8e7, 3.6, 55, Math.PI / 6, 0.4);
    spotR.position.set(0.9, 0.72, 4.6);
    spotR.target.position.set(0.9, 0, 22);
    group.add(spotL, spotL.target, spotR, spotR.target);
    headlights.push(spotL, spotR);
  }

  const tlGeo = new THREE.BoxGeometry(0.32, 0.2, 0.1);
  const leftTL = new THREE.Mesh(tlGeo, materials.taillight);
  leftTL.position.set(-0.9, 0.85, -4.5);
  const rightTL = new THREE.Mesh(tlGeo, materials.taillight);
  rightTL.position.set(0.9, 0.85, -4.5);
  group.add(leftTL, rightTL);

  const bGeo = new THREE.BoxGeometry(0.18, 0.14, 0.12);
  for (const z of [4.48, -4.48]) {
    const bL = new THREE.Mesh(bGeo, materials.blinkerAmberOff);
    bL.position.set(-1.12, 0.72, z);
    group.add(bL);
    leftBlinkers.push(bL);

    const bR = new THREE.Mesh(bGeo, materials.blinkerAmberOff);
    bR.position.set(1.12, 0.72, z);
    group.add(bR);
    rightBlinkers.push(bR);
  }

  for (const [wx, wz] of [[-1.16, 2.75], [1.16, 2.75], [-1.16, -2.65], [1.16, -2.65]]) {
    const tire = createRealisticWheel(0.48, 0.32);
    tire.position.set(wx, 0.48, wz);
    group.add(tire);
    wheels.push(tire);
  }

  addBlobShadow(group, 2.95, 9.65, 0);

  return { group, wheels, headlights, taillights: [leftTL, rightTL], leftBlinkers, rightBlinkers };
}

export function createVehicleMeshById(id: VehicleId, isPlayer: boolean = false): Vehicle3DModel {
  switch (id) {
    case 'MINIBUS':
      return createMinibus3D(isPlayer);
    case 'LADA':
      return createLada3D(isPlayer);
    case 'BAJAJ':
      return createBajaj3D(isPlayer);
    case 'YELLOW_TAXI':
      return createYellowTaxi3D(isPlayer);
    case 'CITY_BUS':
      return createElectricBus3D(isPlayer);
    case 'ISUZU':
      return createIsuzu3D(isPlayer);
    default:
      return createMinibus3D(isPlayer);
  }
}

// Reusable weighted random traffic spawner (HiAce minibuses most common)
export function pickWeightedTrafficType(rand: number = Math.random()): { type: SpriteType; speed: number } {
  if (rand < 0.34) {
    return { type: 'TRAFFIC_MINIBUS', speed: 1950 + Math.random() * 850 };
  }
  if (rand < 0.56) {
    return { type: 'TRAFFIC_LADA', speed: 1900 + Math.random() * 800 };
  }
  if (rand < 0.74) {
    return { type: 'TRAFFIC_BAJAJ', speed: 1300 + Math.random() * 600 };
  }
  if (rand < 0.88) {
    return { type: 'TRAFFIC_YELLOW_TAXI', speed: 2150 + Math.random() * 900 };
  }
  if (rand < 0.95) {
    return { type: 'TRAFFIC_BUS', speed: 1200 + Math.random() * 500 };
  }
  return { type: 'TRAFFIC_ISUZU', speed: 1100 + Math.random() * 550 };
}

// 6. Ethiopian Zebu Cattle (የሀበሻ በሬ/ላም with thoracic hump & curved horns)
export function createZebuCow3D(): THREE.Group {
  const group = new THREE.Group();

  // Torso
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 2.1), materials.cowTan);
  body.position.y = 1.1;
  body.castShadow = true;
  group.add(body);

  // Thoracic Hump (Iconic Zebu feature)
  const hump = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, 0.75), materials.cowTan);
  hump.position.set(0, 1.72, 0.35);
  hump.castShadow = true;
  group.add(hump);

  // Neck & Head
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, 0.7), materials.cowTan);
  neck.position.set(0, 1.35, 1.15);
  neck.rotation.x = -0.3;
  group.add(neck);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.5, 0.6), materials.cowWhite);
  head.position.set(0, 1.45, 1.5);
  group.add(head);

  // Curved Horns (Pointing outwards and upwards)
  const hornGeo = new THREE.CylinderGeometry(0.05, 0.015, 0.65, 6);
  const hornL = new THREE.Mesh(hornGeo, materials.cowHorns);
  hornL.position.set(-0.35, 1.82, 1.45);
  hornL.rotation.z = 0.55;
  hornL.rotation.x = -0.2;
  group.add(hornL);

  const hornR = new THREE.Mesh(hornGeo, materials.cowHorns);
  hornR.position.set(0.35, 1.82, 1.45);
  hornR.rotation.z = -0.55;
  hornR.rotation.x = -0.2;
  group.add(hornR);

  // 4 Legs
  const legGeo = new THREE.CylinderGeometry(0.08, 0.06, 0.85, 6);
  [
    [-0.32, 0.42, 0.7],
    [0.32, 0.42, 0.7],
    [-0.32, 0.42, -0.7],
    [0.32, 0.42, -0.7]
  ].forEach(p => {
    const leg = new THREE.Mesh(legGeo, materials.cowTan);
    leg.position.set(p[0], p[1], p[2]);
    leg.castShadow = true;
    group.add(leg);
  });

  return group;
}

// 7. Ethiopian Highland Goat (ፍየል)
export function createGoat3D(): THREE.Group {
  const group = new THREE.Group();

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 1.05), materials.goatDark);
  body.position.y = 0.65;
  body.castShadow = true;
  group.add(body);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.35, 0.4), materials.goatDark);
  head.position.set(0, 0.95, 0.6);
  group.add(head);

  // Small backward horns
  const hornGeo = new THREE.CylinderGeometry(0.03, 0.01, 0.3, 5);
  const hornL = new THREE.Mesh(hornGeo, materials.cowHorns);
  hornL.position.set(-0.1, 1.15, 0.55);
  hornL.rotation.x = -0.5;
  group.add(hornL);

  const hornR = new THREE.Mesh(hornGeo, materials.cowHorns);
  hornR.position.set(0.1, 1.15, 0.55);
  hornR.rotation.x = -0.5;
  group.add(hornR);

  // 4 Legs
  const legGeo = new THREE.CylinderGeometry(0.045, 0.035, 0.5, 5);
  [
    [-0.18, 0.25, 0.38],
    [0.18, 0.25, 0.38],
    [-0.18, 0.25, -0.38],
    [0.18, 0.25, -0.38]
  ].forEach(p => {
    const leg = new THREE.Mesh(legGeo, materials.goatDark);
    leg.position.set(p[0], p[1], p[2]);
    group.add(leg);
  });

  return group;
}

// 8. Authentic Ethiopian Road Pothole (ጉድጓድ)
export function createPothole3D(): THREE.Group {
  const group = new THREE.Group();

  // Dark recessed circular cavity
  const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.92, 0.04, 14), materials.potholeDark);
  hole.position.y = 0.02;
  group.add(hole);

  // Jagged asphalt broken edge ring
  const edge = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 1.05, 0.02, 14), materials.potholeEdge);
  edge.position.y = 0.01;
  group.add(edge);

  return group;
}

// 9. 3D Gold Birr Coin (የብር ሳንቲም)
export function createBirrCoin3D(): THREE.Group {
  const group = new THREE.Group();

  const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.08, 16), materials.gold);
  coin.rotation.x = Math.PI / 2;
  coin.position.y = 0.65;
  group.add(coin);

  const innerRim = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.09, 16), materials.hubcap);
  innerRim.rotation.x = Math.PI / 2;
  innerRim.position.y = 0.65;
  group.add(innerRim);

  return group;
}

// 10. Traditional Black Clay Coffee Jebena (የቡና ጀበና)
export function createBunnaJebena3D(): THREE.Group {
  const group = new THREE.Group();

  // Straw mat base (ማትማጫ)
  const baseRing = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.045, 6, 12), materials.luggageYellow);
  baseRing.rotation.x = Math.PI / 2;
  baseRing.position.y = 0.35;
  group.add(baseRing);

  // Round black clay spherical belly
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 12), materials.clay);
  belly.position.y = 0.62;
  group.add(belly);

  // Tall tapered neck
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.42, 10), materials.clay);
  neck.position.y = 0.95;
  group.add(neck);

  // Spout (ማፍሰሻ)
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.28, 6), materials.clay);
  spout.position.set(0, 0.74, 0.28);
  spout.rotation.x = 0.6;
  group.add(spout);

  // Curved Clay Handle
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.03, 6, 10), materials.clay);
  handle.position.set(0, 0.82, -0.22);
  handle.rotation.y = Math.PI / 2;
  group.add(handle);

  return group;
}

// 11. Red Jerry Can Fuel (ቤንዚን ቦቲ)
export function createFuelCan3D(): THREE.Group {
  const group = new THREE.Group();

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.68, 0.28), materials.fuelRed);
  body.position.y = 0.55;
  body.castShadow = true;
  group.add(body);

  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.24), materials.fuelRed);
  handle.position.set(0, 0.94, 0);
  group.add(handle);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 8), materials.chrome);
  cap.position.set(0.14, 0.92, 0.08);
  group.add(cap);

  return group;
}

// 12. Rigged 3D Human Pedestrian / Passenger (GTA-style GLB character)
export function createPassenger3D(role: 'passenger' | 'pedestrian' = 'passenger'): THREE.Group {
  return createRealHuman3D(role);
}

// 12b. Rigged 3D Human Cyclist & Bicycle (ለብስክሌት መንገድ)
export function createCyclist3D(): THREE.Group {
  const group = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.35, metalness: 0.7 });

  // Bicycle Wheels
  const wheelGeo = new THREE.TorusGeometry(0.33, 0.038, 8, 16);
  wheelGeo.rotateY(Math.PI / 2);
  const wheelF = new THREE.Mesh(wheelGeo, materials.rubber);
  wheelF.position.set(0, 0.35, 0.56);
  const wheelR = new THREE.Mesh(wheelGeo, materials.rubber);
  wheelR.position.set(0, 0.35, -0.56);
  group.add(wheelF, wheelR);

  // Diamond Bicycle Frame, Fork, Handlebars & Saddle
  const topTube = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.65, 6), frameMat);
  topTube.rotation.x = Math.PI / 2;
  topTube.position.set(0, 0.74, 0.04);
  const downTube = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.76, 6), frameMat);
  downTube.rotation.x = 0.85;
  downTube.position.set(0, 0.55, 0.14);
  const seatTube = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.6, 6), frameMat);
  seatTube.rotation.x = -0.25;
  seatTube.position.set(0, 0.6, -0.22);
  const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.02, 0.64, 6), frameMat);
  fork.rotation.x = -0.28;
  fork.position.set(0, 0.62, 0.44);
  const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.52, 6), materials.chrome);
  handlebar.rotation.z = Math.PI / 2;
  handlebar.position.set(0, 0.94, 0.36);
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.24), materials.signalHousing);
  saddle.position.set(0, 0.9, -0.26);
  group.add(topTube, downTube, seatTube, fork, handlebar, saddle);

  // Real Rigged 3D Human Rider
  group.add(createRealHuman3D('cyclist'));
  group.userData.wheels = [wheelF, wheelR];

  return group;
}

// 13. Traffic Police Checkpoint Cone (የፖሊስ ኮን)
export function createPoliceCone3D(): THREE.Group {
  const group = new THREE.Group();

  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.65, 8), materials.coneOrange);
  cone.position.y = 0.35;
  group.add(cone);

  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.15, 8), materials.minibusWhite);
  stripe.position.y = 0.32;
  group.add(stripe);

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, 0.45), materials.rubber);
  base.position.y = 0.025;
  group.add(base);

  return group;
}

// 14. Umbrella Acacia Tree (ግራር ዛፍ)
export function createAcaciaTree3D(): THREE.Group {
  const group = new THREE.Group();

  // Gnarled branching trunk
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.4, 4.2, 6), materials.acaciaBark);
  trunk.position.y = 2.1;
  trunk.castShadow = true;
  group.add(trunk);

  // Wide flat-topped umbrella canopy
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 2.5, 0.95, 8), materials.acaciaFoliage);
  canopy.position.y = 4.4;
  canopy.castShadow = true;
  group.add(canopy);

  const upperCanopy = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.8, 0.65, 8), materials.acaciaFoliage);
  upperCanopy.position.y = 4.9;
  group.add(upperCanopy);

  return group;
}

// 15. Bahir Zaf / Tall Eucalyptus Tree (ባህር ዛፍ)
export function createEucalyptusTree3D(): THREE.Group {
  const group = new THREE.Group();

  // Slender pale trunk
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.32, 9.5, 6), materials.eucalyptusBark);
  trunk.position.y = 4.75;
  trunk.castShadow = true;
  group.add(trunk);

  // Tiered high foliage clusters
  [
    { y: 7.2, r: 1.5, h: 2.2 },
    { y: 8.8, r: 1.2, h: 2.0 },
    { y: 10.2, r: 0.8, h: 1.6 }
  ].forEach(t => {
    const f = new THREE.Mesh(new THREE.ConeGeometry(t.r, t.h, 7), materials.eucalyptusFoliage);
    f.position.y = t.y;
    f.castShadow = true;
    group.add(f);
  });

  return group;
}

// 16. Ornate Golden Addis Ababa Boulevard Lamp Post (from Meskel Square / Bole photo)
export function createStreetLamp3D(): THREE.Group {
  const group = new THREE.Group();
  const goldParts: THREE.BufferGeometry[] = [];
  const globeParts: THREE.BufferGeometry[] = [];

  // Tapered golden fluted-style shaft & decorative base plinth
  goldParts.push(placeGeo(new THREE.CylinderGeometry(0.11, 0.18, 7.6, 10), 0, 3.8, 0));
  goldParts.push(placeGeo(new THREE.CylinderGeometry(0.24, 0.34, 0.85, 10), 0, 0.425, 0));
  goldParts.push(placeGeo(new THREE.CylinderGeometry(0.28, 0.20, 0.28, 10), 0, 1.0, 0));
  // Upper crown collar
  goldParts.push(placeGeo(new THREE.CylinderGeometry(0.26, 0.14, 0.35, 10), 0, 6.2, 0));

  // Rectangular yellow/gold street banner boxes on the shaft (visible in reference photo)
  goldParts.push(placeGeo(new THREE.BoxGeometry(0.46, 0.95, 0.14), 0.28, 4.4, 0));
  goldParts.push(placeGeo(new THREE.BoxGeometry(0.46, 0.95, 0.14), -0.28, 4.4, 0));

  // Lower tier: 4 curved ornate candelabra arms with globe lamps
  const lowerAngles = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
  for (const ang of lowerAngles) {
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    // Angled golden scroll arm
    const arm = new THREE.CylinderGeometry(0.04, 0.055, 1.35, 6);
    arm.rotateZ(-0.68);
    arm.rotateY(-ang);
    goldParts.push(placeGeo(arm, dx * 0.52, 6.65, dz * 0.52));
    // Cup holder & glowing globe
    goldParts.push(placeGeo(new THREE.CylinderGeometry(0.12, 0.06, 0.14, 8), dx * 0.96, 7.12, dz * 0.96));
    globeParts.push(placeGeo(new THREE.SphereGeometry(0.18, 10, 8), dx * 0.96, 7.28, dz * 0.96));
  }

  // Upper tier: 4 shorter ornate arms rotated 45° + central finial globe
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2 + Math.PI / 4;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const arm = new THREE.CylinderGeometry(0.035, 0.045, 0.95, 6);
    arm.rotateZ(-0.55);
    arm.rotateY(-ang);
    goldParts.push(placeGeo(arm, dx * 0.36, 7.35, dz * 0.36));
    goldParts.push(placeGeo(new THREE.CylinderGeometry(0.10, 0.05, 0.12, 8), dx * 0.66, 7.72, dz * 0.66));
    globeParts.push(placeGeo(new THREE.SphereGeometry(0.16, 10, 8), dx * 0.66, 7.86, dz * 0.66));
  }

  // Central top finial spire & crown globe
  goldParts.push(placeGeo(new THREE.CylinderGeometry(0.06, 0.11, 0.7, 8), 0, 7.9, 0));
  globeParts.push(placeGeo(new THREE.SphereGeometry(0.22, 10, 8), 0, 8.35, 0));

  const goldMesh = new THREE.Mesh(mergeParts(goldParts), materials.ornateGold);
  goldMesh.castShadow = true;
  group.add(goldMesh);

  const globeMesh = new THREE.Mesh(mergeParts(globeParts), materials.lampGlobe);
  group.add(globeMesh);

  return group;
}

// 16b. Addis Corridor Ornamental Palm Tree (የቦሌ መንገድ ዘንባባ)
export function createPalmTree3D(): THREE.Group {
  const group = new THREE.Group();

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.28, 6.2, 7), materials.palmTrunk);
  trunk.position.y = 3.1;
  trunk.castShadow = true;
  group.add(trunk);

  const frondGeo = new THREE.ConeGeometry(0.55, 3.2, 4);
  frondGeo.scale(1, 1, 0.16);
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const frond = new THREE.Mesh(frondGeo, materials.palmFrond);
    frond.position.set(Math.cos(angle) * 1.15, 6.1, Math.sin(angle) * 1.15);
    frond.rotation.y = -angle + Math.PI / 2;
    frond.rotation.x = 1.18;
    group.add(frond);
  }

  return group;
}

const billboardConfigs = [
  { am: 'የኢትዮጵያ ቡና', en: 'ETHIOPIAN COFFEE • BUNNA', bg: '#14532d', accent: '#f59e0b', fg: '#fef3c7' },
  { am: 'አዲስ አበባ', en: 'ADDIS ABABA • CORRIDOR', bg: '#1e3a8a', accent: '#facc15', fg: '#ffffff' },
  { am: 'ኢትዮ ቴሌኮም', en: 'ETHIO TELECOM • 5G', bg: '#065f46', accent: '#34d399', fg: '#ecfdf5' },
  { am: 'ሰላም ኢትዮጵያ', en: 'VISIT ETHIOPIA', bg: '#7f1d1d', accent: '#fbbf24', fg: '#fef2f2' }
];

const billboardMaterials: THREE.MeshStandardMaterial[] = billboardConfigs.map(cfg => {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = cfg.bg;
  g.fillRect(0, 0, 512, 256);
  // Ethiopian tricolor top accent bar
  g.fillStyle = '#078930';
  g.fillRect(0, 0, 171, 14);
  g.fillStyle = '#fcdd09';
  g.fillRect(171, 0, 170, 14);
  g.fillStyle = '#da121a';
  g.fillRect(341, 0, 171, 14);

  g.strokeStyle = cfg.accent;
  g.lineWidth = 8;
  g.strokeRect(10, 22, 492, 224);

  g.fillStyle = cfg.fg;
  g.textAlign = 'center';
  g.font = 'bold 58px "Noto Sans Ethiopic", sans-serif';
  g.fillText(cfg.am, 256, 122);
  g.fillStyle = cfg.accent;
  g.font = 'bold 26px sans-serif';
  g.fillText(cfg.en, 256, 184);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0x2b2518, roughness: 0.4 });
});

// 17. Commercial Addis Billboard (የንግድ ማስታወቂያ)
export function createBillboard3D(): THREE.Group {
  const group = new THREE.Group();

  // Two support pillars
  const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 4.6, 6), materials.concretePillar);
  postL.position.set(-1.6, 2.3, 0);
  group.add(postL);

  const postR = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 4.6, 6), materials.concretePillar);
  postR.position.set(1.6, 2.3, 0);
  group.add(postR);

  // Billboard Board Frame
  const board = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.4, 0.18), materials.bldgDarkTrim);
  board.position.set(0, 5.1, 0);
  group.add(board);

  // Billboard Colorful Amharic Face (both front & back so it reads clearly from either direction)
  const faceMat = billboardMaterials[Math.floor(Math.random() * billboardMaterials.length)];
  const face = new THREE.Mesh(new THREE.BoxGeometry(4.25, 2.15, 0.22), faceMat);
  face.position.set(0, 5.1, 0);
  group.add(face);

  return group;
}

// 18. Addis Taxi Stop Sign ("የታክሲ ማቆሚያ")
export function createTaxiSign3D(): THREE.Group {
  const group = new THREE.Group();

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.8, 6), materials.chrome);
  pole.position.y = 1.4;
  group.add(pole);

  const sign = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.06, 12), materials.minibusBlue);
  sign.rotation.x = Math.PI / 2;
  sign.position.y = 2.75;
  group.add(sign);

  return group;
}

function makeEthioGateBannerMat(am: string, en: string): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const g = c.getContext('2d')!;
  // Ethiopian tricolor horizontal bands (Green, Yellow, Red)
  g.fillStyle = '#078930';
  g.fillRect(0, 0, 1024, 64);
  g.fillStyle = '#fcdd09';
  g.fillRect(0, 64, 1024, 64);
  g.fillStyle = '#da121a';
  g.fillRect(0, 128, 1024, 64);

  // Dark center plaque for crisp Amharic & English legibility
  g.fillStyle = 'rgba(15, 23, 42, 0.86)';
  g.fillRect(140, 22, 744, 148);
  g.strokeStyle = '#fcdd09';
  g.lineWidth = 5;
  g.strokeRect(140, 22, 744, 148);

  g.fillStyle = '#fef3c7';
  g.textAlign = 'center';
  g.font = 'bold 54px "Noto Sans Ethiopic", sans-serif';
  g.fillText(am, 512, 88);
  g.fillStyle = '#ffffff';
  g.font = 'bold 30px sans-serif';
  g.fillText(en, 512, 142);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0x3a3220, roughness: 0.35 });
}

const ethioFinishBannerMat = makeEthioGateBannerMat('መድረሻ  •  የመጨረሻ ኬላ', 'FINISH  •  CHECKPOINT');
const ethioWelcomeBannerMat = makeEthioGateBannerMat('እንኳን ደህና መጡ  •  አዲስ አበባ', 'ADDIS ABABA  •  ETHIOPIA');

// 19. Highway Checkpoint & Ethiopian Tricolor Overhead Gate (የመድረሻ ኬላ / የኢትዮጵያ በር)
export function createCheckpointGate3D(variant: 'FINISH' | 'WELCOME' = 'FINISH'): THREE.Group {
  const group = new THREE.Group();

  // Left & Right Gantry Towers spanning outside the bike lanes
  const towerGeo = new THREE.BoxGeometry(0.7, 8.2, 0.7);
  const towerL = new THREE.Mesh(towerGeo, materials.ornateGold);
  towerL.position.set(-11.4, 4.1, 0);
  group.add(towerL);

  const towerR = new THREE.Mesh(towerGeo, materials.ornateGold);
  towerR.position.set(11.4, 4.1, 0);
  group.add(towerR);

  // Decorative base plinths
  const plinthGeo = new THREE.BoxGeometry(1.15, 1.0, 1.15);
  const plinthL = new THREE.Mesh(plinthGeo, materials.bldgDarkTrim);
  plinthL.position.set(-11.4, 0.5, 0);
  group.add(plinthL);

  const plinthR = new THREE.Mesh(plinthGeo, materials.bldgDarkTrim);
  plinthR.position.set(11.4, 0.5, 0);
  group.add(plinthR);

  // Overhead Cross Truss
  const truss = new THREE.Mesh(new THREE.BoxGeometry(23.8, 0.85, 0.9), materials.bldgDarkTrim);
  truss.position.set(0, 8.0, 0);
  group.add(truss);

  // Ethiopian Tricolor Overhead Banner (both sides visible)
  const bannerMat = variant === 'FINISH' ? ethioFinishBannerMat : ethioWelcomeBannerMat;
  const banner = new THREE.Mesh(new THREE.BoxGeometry(20.0, 2.2, 0.25), bannerMat);
  banner.position.set(0, 7.6, 0);
  group.add(banner);

  return group;
}

// 20. Iconic Commercial Bank of Ethiopia (CBE) Headquarters Tower (209m)
export function createCBETower3D(): THREE.Group {
  const group = new THREE.Group();

  // Sweeping commercial podium plaza
  const podium = new THREE.Mesh(new THREE.CylinderGeometry(16, 18, 12, 8), materials.bldgConcrete);
  podium.position.y = 6;
  group.add(podium);

  // Tapered, faceted glass prism skyscraper
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 11.8, 124, 8), materials.cbeFacetGlass);
  tower.position.y = 74;
  group.add(tower);

  // Exterior structural blue-silver curtain-wall ribs
  for (let i = 0; i < 4; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(22 - i * 1.4, 120, 1.3), materials.cbeTrim);
    rib.position.y = 72;
    rib.rotation.y = (i * Math.PI) / 4;
    group.add(rib);
  }

  // Top observation crown & architectural spire
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 7.2, 10, 8), materials.chrome);
  crown.position.y = 141;
  group.add(crown);

  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 1.4, 8), materials.gold);
  beacon.position.y = 136;
  group.add(beacon);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 1.2, 24, 8), materials.chrome);
  spire.position.y = 158;
  group.add(spire);

  return group;
}

// 21. Addis Ababa Light Rail Transit (AALRT) Elevated Viaduct, Station & Articulated Tram
export function createLightRailViaduct3D(): THREE.Group {
  const group = new THREE.Group();

  // 240m Elevated Twin-Track Concrete Viaduct Deck
  const deck = new THREE.Mesh(new THREE.BoxGeometry(8.6, 1.1, 240), materials.concretePillar);
  deck.position.set(0, 6.4, 0);
  group.add(deck);

  // Low concrete edge curbs + silver metal safety railings along both deck edges
  for (const px of [-4.15, 4.15]) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 240), materials.bldgConcrete);
    curb.position.set(px, 7.1, 0);
    group.add(curb);

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 240), materials.smartPole);
    topRail.position.set(px, 7.95, 0);
    group.add(topRail);

    const midRail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 240), materials.smartPole);
    midRail.position.set(px, 7.55, 0);
    group.add(midRail);
  }
  for (let z = -116; z <= 116; z += 4) {
    for (const px of [-4.15, 4.15]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.85, 0.06), materials.smartPole);
      post.position.set(px, 7.55, z);
      group.add(post);
    }
  }

  // Twin steel tracks on top of the viaduct deck
  for (const trackX of [-2.1, 2.1]) {
    for (const railOff of [-0.65, 0.65]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 240), materials.chrome);
      rail.position.set(trackX + railOff, 7.0, 0);
      group.add(rail);
    }
  }

  // Overhead catenary contact wires along both tracks
  for (const wireX of [-2.1, 2.1]) {
    const wire = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 240), materials.signalHousing);
    wire.position.set(wireX, 10.65, 0);
    group.add(wire);
  }

  // T-shaped Concrete Piers with iconic Addis blue & white painted columns + center catenary poles
  for (let z = -105; z <= 105; z += 30) {
    // Pier shaft
    const pier = new THREE.Mesh(new THREE.BoxGeometry(1.5, 5.1, 1.5), materials.concretePillar);
    pier.position.set(0, 2.55, z);
    group.add(pier);

    // Blue & white painted vertical stripes on lower pier (iconic AALRT look)
    const blueBand = new THREE.Mesh(new THREE.BoxGeometry(1.56, 2.6, 1.56), materials.lrtBlue);
    blueBand.position.set(0, 1.3, z);
    group.add(blueBand);
    const whiteStripe = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.6, 0.52), materials.minibusWhite);
    whiteStripe.position.set(0, 1.3, z);
    group.add(whiteStripe);

    // T-shaped concrete pier cap supporting the deck
    const cap = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.95, 1.9), materials.concretePillar);
    cap.position.set(0, 5.45, z);
    group.add(cap);

    // Center double-arm catenary gantry pole
    const catenaryPole = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.4, 0.22), materials.smartPole);
    catenaryPole.position.set(0, 9.15, z);
    group.add(catenaryPole);

    const crossArm = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.14, 0.14), materials.smartPole);
    crossArm.position.set(0, 10.85, z);
    group.add(crossArm);
  }

  // Elevated AALRT Station Canopy (Arched translucent roof)
  const canopyGeo = new THREE.CylinderGeometry(5.6, 5.6, 36, 12, 1, true, -Math.PI * 0.36, Math.PI * 0.72);
  canopyGeo.rotateX(Math.PI / 2);
  const stationCanopy = new THREE.Mesh(canopyGeo, materials.lrtCanopy);
  stationCanopy.position.set(0, 8.2, 0);
  group.add(stationCanopy);

  // Articulated 3-Car Blue & White Addis LRT Tram (moves along viaduct on right track)
  const tram = createLrtTram3D();
  tram.position.set(2.1, 7.05, 0);
  tram.userData.isLrtTrain = true;
  group.add(tram);

  return group;
}

export function createLrtTram3D(): THREE.Group {
  const tram = new THREE.Group();

  for (const carZ of [-10.6, 0, 10.6]) {
    // Lower blue skirt
    const lower = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.65, 9.6), materials.lrtBlue);
    lower.position.set(0, 0.5, carZ);
    tram.add(lower);

    // Crisp white main body
    const upper = new THREE.Mesh(new THREE.BoxGeometry(2.52, 1.75, 9.5), materials.minibusWhite);
    upper.position.set(0, 1.7, carZ);
    tram.add(upper);

    // Sky-blue roof band
    const roofBand = new THREE.Mesh(new THREE.BoxGeometry(2.54, 0.28, 9.55), materials.lrtBlue);
    roofBand.position.set(0, 2.7, carZ);
    tram.add(roofBand);

    // Large dark panoramic windows
    const windows = new THREE.Mesh(new THREE.BoxGeometry(2.58, 1.05, 8.4), materials.glass);
    windows.position.set(0, 1.85, carZ);
    tram.add(windows);
  }

  // Articulated accordion bellows between cars
  for (const jointZ of [-5.3, 5.3]) {
    const bellows = new THREE.Mesh(new THREE.BoxGeometry(2.25, 2.35, 1.1), materials.signalHousing);
    bellows.position.set(0, 1.5, jointZ);
    tram.add(bellows);
  }

  // Front & rear dark windshields + headlights + roof pantograph
  for (const dir of [-1, 1]) {
    const cabFrame = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.7, 0.14), materials.signalHousing);
    cabFrame.position.set(0, 1.7, dir * 15.4);
    tram.add(cabFrame);

    const ws = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.25, 0.16), materials.glass);
    ws.position.set(0, 1.9, dir * 15.44);
    tram.add(ws);

    const hl = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.2, 0.16), materials.headlightOn);
    hl.position.set(0, 0.65, dir * 15.44);
    tram.add(hl);
  }
  const pantograph = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.85, 1.4), materials.chrome);
  pantograph.position.set(0, 3.25, 0);
  tram.add(pantograph);

  return tram;
}

// 21b. Ethio-Djibouti / Addis At-Grade Passenger Train (ለምድር ባቡር መስመር)
export function createGroundTrain3D(): THREE.Group {
  const group = new THREE.Group();

  // Locomotive + 2 passenger coaches
  const carOffsets = [-11.5, 0, 11.5];
  carOffsets.forEach((cz, idx) => {
    const isLoco = idx === 2;
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(2.85, isLoco ? 2.8 : 2.6, 10.4),
      isLoco ? materials.evTeal : materials.minibusWhite
    );
    body.position.set(0, isLoco ? 1.65 : 1.55, cz);
    body.castShadow = true;
    group.add(body);

    // Ethiopian tricolor / gold waist stripe
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(2.9, 0.28, 10.42),
      idx === 0 ? materials.bldgAwningGreen : idx === 1 ? materials.gold : materials.fuelRed
    );
    stripe.position.set(0, 1.05, cz);
    group.add(stripe);

    // Side passenger windows
    if (!isLoco) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.78, 8.8), materials.glass);
      win.position.set(0, 2.05, cz);
      group.add(win);
    } else {
      const cabWin = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.95, 0.14), materials.glass);
      cabWin.position.set(0, 2.2, cz + 5.22);
      group.add(cabWin);

      const hl = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.24, 0.14), materials.headlightOn);
      hl.position.set(0, 0.95, cz + 5.22);
      group.add(hl);
    }
  });

  // Couplers between cars
  for (const jointZ of [-5.75, 5.75]) {
    const coupler = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 1.2), materials.signalHousing);
    coupler.position.set(0, 1.2, jointZ);
    group.add(coupler);
  }

  return group;
}

// 22. Overhead Highway Traffic Light Gantry (የትራፊክ መብራት ፖርታል)
export function createTrafficLightGantry3D(): TrafficLight3DModel {
  const group = new THREE.Group();

  // 1. Support Pillars (Left & Right Shoulders)
  const pillarGeo = new THREE.BoxGeometry(0.5, 7.8, 0.5);
  const leftPillar = new THREE.Mesh(pillarGeo, materials.concretePillar);
  leftPillar.position.set(-11.0, 3.9, 0);
  leftPillar.castShadow = true;
  group.add(leftPillar);

  const rightPillar = new THREE.Mesh(pillarGeo, materials.concretePillar);
  rightPillar.position.set(11.0, 3.9, 0);
  rightPillar.castShadow = true;
  group.add(rightPillar);

  // 2. Overhead Truss Gantry Beam
  const beam = new THREE.Mesh(new THREE.BoxGeometry(22.8, 0.65, 0.65), materials.concretePillar);
  beam.position.set(0, 7.5, 0);
  beam.castShadow = true;
  group.add(beam);

  // 3. Three Traffic Signal Heads (Above Left Lane, Center Lane, Right Lane)
  const laneOffsets = [-5.5, 0, 5.5];
  const signalHeads: { red: THREE.Mesh; yellow: THREE.Mesh; green: THREE.Mesh }[] = [];

  const housingGeo = new THREE.BoxGeometry(0.95, 2.5, 0.55);
  const lensGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.12, 16);
  lensGeo.rotateX(Math.PI / 2);
  const visorGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.22, 12, 1, false, -Math.PI * 0.75, Math.PI * 0.75);
  visorGeo.rotateX(Math.PI / 2);

  laneOffsets.forEach(xOffset => {
    const headGroup = new THREE.Group();
    headGroup.position.set(xOffset, 5.8, 0.35);

    // Dark housing box
    const housing = new THREE.Mesh(housingGeo, materials.signalHousing);
    housing.castShadow = true;
    headGroup.add(housing);

    // Red Lens (Top)
    const redLens = new THREE.Mesh(lensGeo, materials.signalRedOn);
    redLens.position.set(0, 0.75, 0.28);
    headGroup.add(redLens);

    const redVisor = new THREE.Mesh(visorGeo, materials.signalVisor);
    redVisor.position.set(0, 0.75, 0.35);
    headGroup.add(redVisor);

    // Yellow Lens (Middle)
    const yellowLens = new THREE.Mesh(lensGeo, materials.signalYellowOff);
    yellowLens.position.set(0, 0, 0.28);
    headGroup.add(yellowLens);

    const yellowVisor = new THREE.Mesh(visorGeo, materials.signalVisor);
    yellowVisor.position.set(0, 0, 0.35);
    headGroup.add(yellowVisor);

    // Green Lens (Bottom)
    const greenLens = new THREE.Mesh(lensGeo, materials.signalGreenOff);
    greenLens.position.set(0, -0.75, 0.28);
    headGroup.add(greenLens);

    const greenVisor = new THREE.Mesh(visorGeo, materials.signalVisor);
    greenVisor.position.set(0, -0.75, 0.35);
    headGroup.add(greenVisor);

    group.add(headGroup);
    signalHeads.push({ red: redLens, yellow: yellowLens, green: greenLens });
  });

  // 4. Dynamic Point Light casting active light onto the road
  const lightSource = new THREE.PointLight(0xff0000, 4.0, 32);
  lightSource.position.set(0, 5.8, 1.2);
  group.add(lightSource);

  const setState = (state: 'GREEN' | 'YELLOW' | 'RED') => {
    signalHeads.forEach(head => {
      head.red.material = state === 'RED' ? materials.signalRedOn : materials.signalRedOff;
      head.yellow.material = state === 'YELLOW' ? materials.signalYellowOn : materials.signalYellowOff;
      head.green.material = state === 'GREEN' ? materials.signalGreenOn : materials.signalGreenOff;
    });

    if (state === 'RED') {
      lightSource.color.setHex(0xff0000);
      lightSource.intensity = 4.5;
    } else if (state === 'YELLOW') {
      lightSource.color.setHex(0xfbbf24);
      lightSource.intensity = 4.0;
    } else {
      lightSource.color.setHex(0x22c55e);
      lightSource.intensity = 3.5;
    }
  };

  return { group, signalHeads, lightSource, setState };
}

// 23. Asphalt Painted Directional Lane Arrows
export function createLaneArrowMesh3D(direction: 'STRAIGHT' | 'LEFT' | 'RIGHT'): THREE.Group {
  const group = new THREE.Group();

  // Shaft
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 2.4), materials.asphaltPaintWhite);
  shaft.position.set(0, 0.09, 0);
  group.add(shaft);

  // Arrow Head
  if (direction === 'STRAIGHT') {
    const headL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.8), materials.asphaltPaintWhite);
    headL.position.set(-0.25, 0.09, 0.85);
    headL.rotation.y = Math.PI / 4;
    group.add(headL);

    const headR = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.8), materials.asphaltPaintWhite);
    headR.position.set(0.25, 0.09, 0.85);
    headR.rotation.y = -Math.PI / 4;
    group.add(headR);
  } else if (direction === 'LEFT') {
    const headCurve = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 1.2), materials.asphaltPaintWhite);
    headCurve.position.set(-0.45, 0.09, 0.6);
    headCurve.rotation.y = Math.PI / 3;
    group.add(headCurve);

    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.7), materials.asphaltPaintWhite);
    tip.position.set(-0.85, 0.09, 0.85);
    tip.rotation.y = Math.PI / 6;
    group.add(tip);
  } else {
    const headCurve = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 1.2), materials.asphaltPaintWhite);
    headCurve.position.set(0.45, 0.09, 0.6);
    headCurve.rotation.y = -Math.PI / 3;
    group.add(headCurve);

    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.7), materials.asphaltPaintWhite);
    tip.position.set(0.85, 0.09, 0.85);
    tip.rotation.y = -Math.PI / 6;
    group.add(tip);
  }

  return group;
}

// 23b. Low Roadside Shrub / Bush (merged olive foliage + woody stems)
export function createShrub3D(): THREE.Group {
  const group = new THREE.Group();
  const leafParts: THREE.BufferGeometry[] = [
    placeGeo(new THREE.DodecahedronGeometry(0.55, 0), 0, 0.42, 0),
    placeGeo(new THREE.DodecahedronGeometry(0.42, 0), -0.42, 0.32, 0.14),
    placeGeo(new THREE.DodecahedronGeometry(0.40, 0), 0.40, 0.30, -0.12),
    placeGeo(new THREE.DodecahedronGeometry(0.36, 0), 0.08, 0.34, 0.36)
  ];
  const foliage = new THREE.Mesh(mergeParts(leafParts), materials.shrubOlive);
  foliage.castShadow = true;
  foliage.receiveShadow = true;
  group.add(foliage);
  return group;
}

// 23c. Addis Street Litter Bin (municipal green bin on steel post with hood)
export function createLitterBin3D(): THREE.Group {
  const group = new THREE.Group();
  const binParts: THREE.BufferGeometry[] = [
    placeGeo(new THREE.CylinderGeometry(0.24, 0.21, 0.68, 10), 0, 0.66, 0)
  ];
  const bin = new THREE.Mesh(mergeParts(binParts), materials.litterBinGreen);
  bin.castShadow = true;
  group.add(bin);

  const trimParts: THREE.BufferGeometry[] = [
    placeGeo(new THREE.CylinderGeometry(0.04, 0.045, 0.95, 6), -0.26, 0.475, 0),
    placeGeo(new THREE.CylinderGeometry(0.25, 0.25, 0.10, 10), 0, 1.05, 0),
    placeGeo(new THREE.BoxGeometry(0.32, 0.04, 0.08), -0.14, 0.95, 0)
  ];
  const trim = new THREE.Mesh(mergeParts(trimParts), materials.bldgDarkTrim);
  trim.castShadow = true;
  group.add(trim);
  return group;
}

// 23d. Highland Roadside Rock Cluster (faceted basalt/sandstone, merged 1 draw call)
export function createRock3D(): THREE.Group {
  const group = new THREE.Group();
  const parts: THREE.BufferGeometry[] = [
    placeGeo(new THREE.DodecahedronGeometry(0.65, 0), 0, 0.32, 0, 0.2, 0.4, 0.1),
    placeGeo(new THREE.DodecahedronGeometry(0.42, 0), 0.52, 0.20, 0.22, -0.3, 0.8, 0.2),
    placeGeo(new THREE.DodecahedronGeometry(0.35, 0), -0.45, 0.18, -0.18, 0.4, -0.5, 0.1)
  ];
  const rock = new THREE.Mesh(mergeParts(parts), materials.rockStone);
  rock.castShadow = true;
  rock.receiveShadow = true;
  group.add(rock);
  return group;
}

// 23e. Rustic Ethiopian Wooden Post-and-Rail Fence Segment (merged 1 draw call)
export function createFence3D(): THREE.Group {
  const group = new THREE.Group();
  const parts: THREE.BufferGeometry[] = [
    placeGeo(new THREE.BoxGeometry(0.11, 1.15, 0.11), -1.6, 0.575, 0),
    placeGeo(new THREE.BoxGeometry(0.11, 1.15, 0.11), 0, 0.575, 0),
    placeGeo(new THREE.BoxGeometry(0.11, 1.15, 0.11), 1.6, 0.575, 0),
    placeGeo(new THREE.BoxGeometry(3.4, 0.08, 0.05), 0, 0.92, 0.05),
    placeGeo(new THREE.BoxGeometry(3.4, 0.08, 0.05), 0, 0.52, 0.05)
  ];
  const fence = new THREE.Mesh(mergeParts(parts), materials.wood);
  fence.castShadow = true;
  fence.receiveShadow = true;
  group.add(fence);
  return group;
}

// 23f. Compact Peri-Urban / Rural Small House (2 draw calls: walls+door/window, corrugated roof)
export function createSmallHouse3D(): THREE.Group {
  const group = new THREE.Group();
  const wallGeo = placeGeo(new THREE.BoxGeometry(5.2, 3.0, 4.4), 0, 1.5, 0);
  const walls = new THREE.Mesh(wallGeo, materials.bldgStuccoCream);
  walls.castShadow = true;
  walls.receiveShadow = true;
  group.add(walls);

  const trimParts: THREE.BufferGeometry[] = [
    placeGeo(new THREE.BoxGeometry(0.95, 1.9, 0.14), 0, 0.95, 2.22),
    placeGeo(new THREE.BoxGeometry(1.0, 0.9, 0.14), -1.5, 1.65, 2.22),
    placeGeo(new THREE.BoxGeometry(1.0, 0.9, 0.14), 1.5, 1.65, 2.22)
  ];
  group.add(new THREE.Mesh(mergeParts(trimParts), materials.bldgDarkTrim));

  const roofGeo = placeGeo(new THREE.ConeGeometry(4.1, 1.4, 4), 0, 3.7, 0, 0, Math.PI / 4, 0);
  const roof = new THREE.Mesh(roofGeo, materials.bldgRoofMetal);
  roof.castShadow = true;
  group.add(roof);
  return group;
}

// Cached Amharic Shop Sign Materials for Ethiopian Commercial Ground Floors
const shopSignConfigs = [
  { am: 'ቡና ቤት', en: 'BUNNA • COFFEE', bg: '#154d42', fg: '#fef3c7', border: '#e5b85c' },
  { am: 'ሱፐርማርኬት', en: 'SUPERMARKET', bg: '#1d4ed8', fg: '#ffffff', border: '#93c5fd' },
  { am: 'ዳቦ ቤት', en: 'DABO • BAKERY', bg: '#7c2d12', fg: '#fef3c7', border: '#f59e0b' },
  { am: 'ፋርማሲ', en: 'PHARMACY', bg: '#065f46', fg: '#ecfdf5', border: '#34d399' },
  { am: 'ሬስቶራንት', en: 'RESTAURANT', bg: '#7f1d1d', fg: '#fef2f2', border: '#fca5a5' },
  { am: 'ባንክ', en: 'ETHIO BANK', bg: '#4c1d95', fg: '#fef3c7', border: '#facc15' },
  { am: 'ካፌ እና ኬክ', en: 'CAFE & PASTRY', bg: '#9a3412', fg: '#fffbeb', border: '#fdba74' },
  { am: 'ኤሌክትሮኒክስ', en: 'ELECTRONICS', bg: '#0f172a', fg: '#e0f2fe', border: '#38bdf8' }
];

const shopSignMaterials: THREE.MeshStandardMaterial[] = shopSignConfigs.map(cfg => {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = cfg.bg;
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = cfg.border;
  g.lineWidth = 6;
  g.strokeRect(6, 6, 500, 116);
  g.fillStyle = cfg.fg;
  g.textAlign = 'center';
  g.font = 'bold 48px "Noto Sans Ethiopic", sans-serif';
  g.fillText(cfg.am, 256, 64);
  g.font = 'bold 24px sans-serif';
  g.fillText(cfg.en, 256, 102);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0x3b3222, roughness: 0.42 });
});

const buildingWallPalette = [
  () => materials.bldgStoneLight,
  () => materials.bldgStuccoCream,
  () => materials.bldgOchre,
  () => materials.bldgStuccoTerracotta,
  () => materials.bldgSage,
  () => materials.bldgCoral,
  () => materials.bldgCobalt,
  () => materials.bldgTeal,
  () => materials.bldgMustard,
  () => materials.bldgConcrete
];

// 24. Detailed Ethiopian Roadside Buildings (reflective window grids, balconies, Amharic shop signs, doors, flat roofs with water tanks)
export function createBuilding3D(variant: 'APARTMENT' | 'SHOP' | 'TOWER' | 'HOUSE'): THREE.Group {
  const group = new THREE.Group();
  const wallMat = buildingWallPalette[Math.floor(Math.random() * buildingWallPalette.length)]();
  const signMat = shopSignMaterials[Math.floor(Math.random() * shopSignMaterials.length)];
  const tankMat = Math.random() > 0.35 ? materials.bldgWaterTank : materials.bldgWaterTankBlack;

  if (variant === 'SHOP') {
    const floors = 2 + Math.floor(Math.random() * 2);
    const w = 11.4;
    const h = 3.8 + (floors - 1) * 3.4;
    const d = 8.2;
    const wallParts: THREE.BufferGeometry[] = [
      placeGeo(new THREE.BoxGeometry(w, h, d), 0, h / 2, 0),
      // Front colonnade pillars & second-floor balcony slab
      placeGeo(new THREE.BoxGeometry(10.6, 0.24, 1.3), 0, 3.65, d / 2 + 0.55)
    ];
    for (const px of [-4.9, -1.6, 1.6, 4.9]) {
      wallParts.push(placeGeo(new THREE.BoxGeometry(0.55, 3.55, 0.65), px, 1.775, d / 2 + 0.32));
    }

    const trimParts: THREE.BufferGeometry[] = [
      // Flat roof parapet rim
      placeGeo(new THREE.BoxGeometry(w + 0.35, 0.42, d + 0.35), 0, h + 0.21, 0),
      // Balcony railing
      placeGeo(new THREE.BoxGeometry(10.5, 0.08, 0.08), 0, 4.55, d / 2 + 1.15),
      placeGeo(new THREE.BoxGeometry(0.08, 0.82, 0.08), -5.2, 4.16, d / 2 + 1.15),
      placeGeo(new THREE.BoxGeometry(0.08, 0.82, 0.08), 5.2, 4.16, d / 2 + 1.15),
      placeGeo(new THREE.BoxGeometry(0.08, 0.82, 0.08), 0, 4.16, d / 2 + 1.15),
      // Entrance door frame & awning
      placeGeo(new THREE.BoxGeometry(1.75, 2.55, 0.14), 0, 1.275, d / 2 + 0.05)
    ];

    const glassParts: THREE.BufferGeometry[] = [
      // Ground-floor shopfront windows (left & right of center door)
      placeGeo(new THREE.BoxGeometry(2.6, 2.2, 0.12), -3.25, 1.45, d / 2 + 0.05),
      placeGeo(new THREE.BoxGeometry(2.6, 2.2, 0.12), 3.25, 1.45, d / 2 + 0.05)
    ];
    const litParts: THREE.BufferGeometry[] = [];
    // Upper floor reflective & warm-lit window grid (front & side elevations)
    for (let f = 1; f < floors; f++) {
      const wy = 5.45 + (f - 1) * 3.4;
      for (const wx of [-3.4, 0, 3.4]) {
        trimParts.push(placeGeo(new THREE.BoxGeometry(2.15, 1.45, 0.12), wx, wy, d / 2 + 0.04));
        const winGeo = placeGeo(new THREE.BoxGeometry(1.9, 1.2, 0.16), wx, wy, d / 2 + 0.06);
        if ((f + Math.round(wx)) % 3 === 0) litParts.push(winGeo);
        else glassParts.push(winGeo);
      }
      for (const side of [-1, 1]) {
        for (const wz of [-2.0, 2.0]) {
          trimParts.push(placeGeo(new THREE.BoxGeometry(0.12, 1.35, 1.85), side * (w / 2 + 0.04), wy, wz));
          glassParts.push(placeGeo(new THREE.BoxGeometry(0.16, 1.1, 1.6), side * (w / 2 + 0.06), wy, wz));
        }
      }
    }

    const wallMesh = new THREE.Mesh(mergeParts(wallParts), wallMat);
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    group.add(wallMesh);

    group.add(new THREE.Mesh(mergeParts(trimParts), materials.bldgDarkTrim));
    group.add(new THREE.Mesh(mergeParts(glassParts), materials.bldgReflectiveGlass));
    if (litParts.length) group.add(new THREE.Mesh(mergeParts(litParts), materials.bldgWindowLit));

    // Recessed wooden/glass entrance door
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.35, 0.18), materials.bldgDoorWood);
    door.position.set(0, 1.18, d / 2 + 0.06);
    group.add(door);

    // Amharic shop fascia sign
    const sign = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.05, 0.18), signMat);
    sign.position.set(0, 3.15, d / 2 + 0.65);
    group.add(sign);

    // Flat roof water tank
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.6, 10), tankMat);
    tank.position.set(-2.8, h + 1.0, -1.2);
    group.add(tank);
  } else if (variant === 'APARTMENT') {
    const floors = 3 + Math.floor(Math.random() * 4);
    const h = floors * 3.4;
    const w = 12.2;
    const d = 9.5;
    const wallParts: THREE.BufferGeometry[] = [
      placeGeo(new THREE.BoxGeometry(w, h, d), 0, h / 2, 0)
    ];
    const trimParts: THREE.BufferGeometry[] = [
      placeGeo(new THREE.BoxGeometry(w + 0.35, 0.45, d + 0.35), 0, h + 0.22, 0),
      // Ground-floor entrance door frame
      placeGeo(new THREE.BoxGeometry(2.1, 2.6, 0.16), 0, 1.3, d / 2 + 0.04)
    ];
    const glassParts: THREE.BufferGeometry[] = [];
    const litParts: THREE.BufferGeometry[] = [];

    for (let f = 0; f < floors; f++) {
      const wy = 2.0 + f * 3.4;
      // Balconies on upper floors (center & outer bays)
      if (f >= 1) {
        for (const bx of [-3.6, 3.6]) {
          wallParts.push(placeGeo(new THREE.BoxGeometry(3.2, 0.22, 1.1), bx, wy - 0.9, d / 2 + 0.52));
          trimParts.push(placeGeo(new THREE.BoxGeometry(3.2, 0.07, 0.07), bx, wy - 0.1, d / 2 + 1.02));
          trimParts.push(placeGeo(new THREE.BoxGeometry(0.07, 0.8, 0.07), bx - 1.52, wy - 0.5, d / 2 + 1.02));
          trimParts.push(placeGeo(new THREE.BoxGeometry(0.07, 0.8, 0.07), bx + 1.52, wy - 0.5, d / 2 + 1.02));
        }
      }
      // Window grid across front & side facades
      for (const wx of [-4.2, -1.4, 1.4, 4.2]) {
        if (f === 0 && Math.abs(wx) < 2.0) continue; // keep ground floor entrance clear
        trimParts.push(placeGeo(new THREE.BoxGeometry(1.85, 1.65, 0.12), wx, wy, d / 2 + 0.03));
        const winGeo = placeGeo(new THREE.BoxGeometry(1.6, 1.4, 0.16), wx, wy, d / 2 + 0.05);
        if ((f + Math.abs(wx)) % 3 === 0) litParts.push(winGeo);
        else glassParts.push(winGeo);
      }
      for (const side of [-1, 1]) {
        for (const wz of [-2.4, 2.4]) {
          trimParts.push(placeGeo(new THREE.BoxGeometry(0.12, 1.55, 1.8), side * (w / 2 + 0.03), wy, wz));
          glassParts.push(placeGeo(new THREE.BoxGeometry(0.16, 1.3, 1.55), side * (w / 2 + 0.05), wy, wz));
        }
      }
    }

    const body = new THREE.Mesh(mergeParts(wallParts), wallMat);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);
    group.add(new THREE.Mesh(mergeParts(trimParts), materials.bldgDarkTrim));
    if (glassParts.length) group.add(new THREE.Mesh(mergeParts(glassParts), materials.bldgReflectiveGlass));
    if (litParts.length) group.add(new THREE.Mesh(mergeParts(litParts), materials.bldgWindowLit));

    // Ground floor Amharic shop sign & entrance door
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.4, 0.18), materials.bldgDoorWood);
    door.position.set(0, 1.2, d / 2 + 0.06);
    group.add(door);

    const sign = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.85, 0.16), signMat);
    sign.position.set(0, 3.05, d / 2 + 0.12);
    group.add(sign);

    // Dual rooftop water tanks on flat roof
    for (const tx of [-3.2, 2.6]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.75, 10), tankMat);
      tank.position.set(tx, h + 1.1, -1.5);
      group.add(tank);
    }
  } else if (variant === 'TOWER') {
    const floors = 7 + Math.floor(Math.random() * 5);
    const h = floors * 3.6;
    const core = new THREE.Mesh(new THREE.BoxGeometry(13.4, h, 11.2), wallMat);
    core.position.y = h / 2;
    core.castShadow = true;
    core.receiveShadow = true;
    group.add(core);

    const facade = new THREE.Mesh(new THREE.BoxGeometry(12.2, h - 1.2, 11.5), materials.bldgReflectiveGlass);
    facade.position.y = h / 2 + 0.3;
    group.add(facade);

    const trimParts: THREE.BufferGeometry[] = [
      placeGeo(new THREE.BoxGeometry(7.2, 2.4, 6.2), 0, h + 1.2, 0)
    ];
    for (const mx of [-4.2, -1.4, 1.4, 4.2]) {
      trimParts.push(placeGeo(new THREE.BoxGeometry(0.28, h - 0.8, 11.65), mx, h / 2 + 0.3, 0));
    }
    for (let f = 1; f < floors; f++) {
      trimParts.push(placeGeo(new THREE.BoxGeometry(13.6, 0.42, 11.75), 0, f * 3.6, 0));
    }
    group.add(new THREE.Mesh(mergeParts(trimParts), materials.bldgDarkTrim));

    const sign = new THREE.Mesh(new THREE.BoxGeometry(7.4, 1.1, 0.25), signMat);
    sign.position.set(0, 3.2, 5.85);
    group.add(sign);

    const crown = new THREE.Mesh(new THREE.BoxGeometry(9.2, 1.3, 0.5), materials.bldgWindowLit);
    crown.position.set(0, h + 0.75, 5.75);
    group.add(crown);
  } else {
    // Detailed Ethiopian Neighborhood Flat-Roof House with compound wall, door, reflective windows & rooftop water tank
    const h = 4.2;
    const d = 7.5;
    const wallParts: THREE.BufferGeometry[] = [
      placeGeo(new THREE.BoxGeometry(9.0, h, d), 0, h / 2, 0),
      // Front compound wall with gate gap
      placeGeo(new THREE.BoxGeometry(4.2, 1.8, 0.45), -3.4, 0.9, 5.0),
      placeGeo(new THREE.BoxGeometry(4.2, 1.8, 0.45), 3.4, 0.9, 5.0)
    ];
    const body = new THREE.Mesh(mergeParts(wallParts), wallMat);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const trimParts: THREE.BufferGeometry[] = [
      placeGeo(new THREE.BoxGeometry(9.35, 0.38, d + 0.35), 0, h + 0.19, 0),
      placeGeo(new THREE.BoxGeometry(1.75, 1.45, 0.12), -2.5, 2.3, d / 2 + 0.03),
      placeGeo(new THREE.BoxGeometry(1.75, 1.45, 0.12), 2.5, 2.3, d / 2 + 0.03),
      placeGeo(new THREE.BoxGeometry(1.45, 2.35, 0.12), 0, 1.175, d / 2 + 0.03)
    ];
    group.add(new THREE.Mesh(mergeParts(trimParts), materials.bldgDarkTrim));

    const winGeo = mergeParts([
      placeGeo(new THREE.BoxGeometry(1.5, 1.2, 0.16), -2.5, 2.3, d / 2 + 0.05),
      placeGeo(new THREE.BoxGeometry(1.5, 1.2, 0.16), 2.5, 2.3, d / 2 + 0.05)
    ]);
    group.add(new THREE.Mesh(winGeo, materials.bldgReflectiveGlass));

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.15, 0.16), materials.bldgDoorWood);
    door.position.set(0, 1.08, d / 2 + 0.05);
    group.add(door);

    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.45, 10), tankMat);
    tank.position.set(2.2, h + 0.95, -1.2);
    group.add(tank);
  }

  return group;
}

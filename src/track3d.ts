import * as THREE from 'three';
import {
  createMinibus3D,
  createLada3D,
  createBajaj3D,
  createYellowTaxi3D,
  createIsuzu3D,
  createPolice3D,
  createEV3D,
  createElectricBus3D,
  createPothole3D,
  createBirrCoin3D,
  createBunnaJebena3D,
  createFuelCan3D,
  createPassenger3D,
  createCyclist3D,
  createPoliceCone3D,
  createAcaciaTree3D,
  createEucalyptusTree3D,
  createPalmTree3D,
  createShrub3D,
  createLitterBin3D,
  createRock3D,
  createFence3D,
  createSmallHouse3D,
  createStreetLamp3D,
  createBillboard3D,
  createBuilding3D,
  createTaxiSign3D,
  createCheckpointGate3D,
  createCBETower3D,
  createLrtTram3D,
  createGroundTrain3D,
  createTrafficLightGantry3D,
  createLaneArrowMesh3D,
  materials,
  type Vehicle3DModel
} from './models3d';
import { ROAD, type RoadManager } from './road';
import { addStreetShops, districtSign } from './streetscape';
import { clearHumanAnimations, createRealHuman3D, preloadHumanCharacters, updateHumanAnimations } from './characters3d';
import type { RouteStage, SpriteInstance } from './types';

export class Track3D {
  public group: THREE.Group;
  public roadGroup: THREE.Group;
  public entitiesGroup: THREE.Group;
  public sceneryGroup: THREE.Group;

  public roadMesh: THREE.Mesh | null = null;
  public shoulderMesh: THREE.Mesh | null = null;
  public markingsMesh: THREE.Mesh | null = null;

  public spinePoints: THREE.Vector3[] = [];
  public spineNormals: THREE.Vector3[] = [];
  public spineTangents: THREE.Vector3[] = [];
  public avenueOffsets: number[] = [-240, -120, 120, 240];
  public avenuePoints: THREE.Vector3[][] = [];

  private lrtTrams: { mesh: THREE.Object3D; trackZ: number; dir: number; speed: number; laneOffset: number }[] = [];
  private crossLrtTrams: { mesh: THREE.Object3D; progress: number; speed: number; span: number }[] = [];
  private groundTrains: { mesh: THREE.Object3D; trackZ: number; speed: number }[] = [];
  private bikeCyclists: { mesh: THREE.Object3D; trackZ: number; side: number; speed: number; wheels: THREE.Object3D[] }[] = [];
  private sidewalkWalkers: { mesh: THREE.Object3D; trackZ: number; side: number; dir: number; speed: number; lat: number }[] = [];
  private policeLights: { red: THREE.PointLight; blue: THREE.PointLight }[] = [];

  // City Chunk Streaming & Object Pooling (create ahead, recycle behind, spread over frames)
  private readonly CHUNK_SIZE = 10;
  private loadedChunks: Set<number> = new Set();
  private pendingChunks: number[] = [];
  private meshPool: Map<string, THREE.Object3D[]> = new Map();

  // Ring-buffered InstancedMesh pools for chunk-streamed off-road scatter
  private offroadRing: {
    meshes: THREE.InstancedMesh[];
    childMats: THREE.Matrix4[];
    cursor: number;
    capacity: number;
  }[] = [];

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.roadGroup = new THREE.Group();
    this.entitiesGroup = new THREE.Group();
    this.sceneryGroup = new THREE.Group();

    this.group.add(this.roadGroup);
    this.group.add(this.entitiesGroup);
    this.group.add(this.sceneryGroup);

    scene.add(this.group);
  }

  public build(road: RoadManager, stage: RouteStage) {
    // 1. Dispose old entities and scenery
    this.clearGroup(this.roadGroup);
    this.clearGroup(this.entitiesGroup);
    this.clearGroup(this.sceneryGroup);
    clearHumanAnimations();
    preloadHumanCharacters();
    this.policeLights = [];
    this.lrtTrams = [];
    this.crossLrtTrams = [];
    this.groundTrains = [];
    this.bikeCyclists = [];
    this.sidewalkWalkers = [];
    this.loadedChunks.clear();
    this.pendingChunks = [];
    this.meshPool.clear();
    this.offroadRing = [];

    this.spinePoints = [];
    this.spineNormals = [];
    this.spineTangents = [];

    const segments = road.segments;
    const total = segments.length;
    if (total === 0) return;

    // 2. Calculate continuous smooth 3D Track Spine
    let curX = 0;
    let dx = 0;
    const segLength3D = 6.0; // 6 meters per segment in 3D world space

    for (let i = 0; i < total; i++) {
      const seg = segments[i];
      curX += dx * 0.08;
      dx += seg.curve;
      const y = 0; // Keep city grid on a unified level ground plane so no buildings or roads float
      const z = i * segLength3D;
      this.spinePoints.push(new THREE.Vector3(curX, y, z));
    }

    // Compute tangents and normals
    const count = this.spinePoints.length;
    for (let i = 0; i < count; i++) {
      const p = this.spinePoints[i];
      const nextP = this.spinePoints[(i + 1) % count];
      const tangent = new THREE.Vector3().subVectors(nextP, p).normalize();
      if (tangent.lengthSq() === 0) tangent.set(0, 0, 1);
      this.spineTangents.push(tangent);

      const normal = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
      this.spineNormals.push(normal);
    }

    // 3. Build Road Geometry Ribbon
    this.buildRoadRibbon(segments, stage);

    // 4. Build Landmarks (CBE 209m Tower, Light Rail Viaduct & Multi-Row City Blocks)
    this.buildLandmarks(stage, road);
    this.buildCityBlocks(stage, road);

    // 5. Build Intersection Crossroads
    this.buildIntersectionCrossroads(road);

    // 6. Instantiate 3D Meshes for all track sprites
    this.buildTrackEntities(road);

    // 7. Build Cross-Traffic Vehicles
    this.buildCrossTraffic(road);
  }

  private clearGroup(g: THREE.Group) {
    while (g.children.length > 0) {
      const child = g.children[0];
      g.remove(child);
      if ((child as THREE.Mesh).geometry) {
        (child as THREE.Mesh).geometry.dispose();
      }
    }
  }

  public getPointAtZ(trackZ: number): { pos: THREE.Vector3; tangent: THREE.Vector3; normal: THREE.Vector3 } {
    const totalSegments = this.spinePoints.length;
    if (totalSegments === 0) {
      return { pos: new THREE.Vector3(), tangent: new THREE.Vector3(0, 0, 1), normal: new THREE.Vector3(1, 0, 0) };
    }

    const segLength3D = 6.0;
    const progressZ = (trackZ / ROAD.SEGMENT_LENGTH) * segLength3D;
    let segIdx = Math.floor(progressZ / segLength3D) % totalSegments;
    if (segIdx < 0) segIdx += totalSegments;
    const nextIdx = (segIdx + 1) % totalSegments;

    const p0 = this.spinePoints[segIdx];
    const p1 = this.spinePoints[nextIdx];
    let fractZ = progressZ % segLength3D;
    if (fractZ < 0) fractZ += segLength3D;
    const t = Math.max(0, Math.min(1, fractZ / segLength3D));

    const pos = new THREE.Vector3().lerpVectors(p0, p1, t);
    const t0 = this.spineTangents[segIdx] || new THREE.Vector3(0, 0, 1);
    const t1 = this.spineTangents[nextIdx] || t0;
    const tangent = new THREE.Vector3().lerpVectors(t0, t1, t).normalize();

    const n0 = this.spineNormals[segIdx] || new THREE.Vector3(1, 0, 0);
    const n1 = this.spineNormals[nextIdx] || n0;
    const normal = new THREE.Vector3().lerpVectors(n0, n1, t).normalize();

    return { pos, tangent, normal };
  }

  public projectWorldPoint(
    worldX: number,
    worldZ: number,
    hintTrackZ?: number
  ): { trackZ: number; roadX: number; pos: THREE.Vector3; tangent: THREE.Vector3; normal: THREE.Vector3 } {
    const count = this.spinePoints.length;
    if (count < 2) {
      return {
        trackZ: 0,
        roadX: worldX / 9.0,
        pos: new THREE.Vector3(0, 0, 0),
        tangent: new THREE.Vector3(0, 0, 1),
        normal: new THREE.Vector3(-1, 0, 0)
      };
    }

    let bestIdx = 0;
    let bestT = 0;
    let bestDistSq = Infinity;

    const scanRange = (startIdx: number, endIdx: number) => {
      for (let i = startIdx; i <= endIdx; i++) {
        const p0 = this.spinePoints[i];
        const p1 = this.spinePoints[i + 1];
        const abx = p1.x - p0.x;
        const abz = p1.z - p0.z;
        const abLenSq = abx * abx + abz * abz;
        let t = 0;
        if (abLenSq > 1e-6) {
          t = Math.max(0, Math.min(1, ((worldX - p0.x) * abx + (worldZ - p0.z) * abz) / abLenSq));
        }
        const px = p0.x + abx * t;
        const pz = p0.z + abz * t;
        const dx = worldX - px;
        const dz = worldZ - pz;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
          bestT = t;
        }
      }
    };

    if (hintTrackZ !== undefined) {
      const hintIdx = Math.max(0, Math.min(count - 2, Math.floor(hintTrackZ / ROAD.SEGMENT_LENGTH)));
      scanRange(Math.max(0, hintIdx - 50), Math.min(count - 2, hintIdx + 50));
    } else {
      scanRange(0, count - 2);
    }

    const p0 = this.spinePoints[bestIdx];
    const p1 = this.spinePoints[bestIdx + 1];
    const pos = new THREE.Vector3().lerpVectors(p0, p1, bestT);
    const tangent = new THREE.Vector3().lerpVectors(this.spineTangents[bestIdx], this.spineTangents[bestIdx + 1], bestT).normalize();
    const normal = new THREE.Vector3().lerpVectors(this.spineNormals[bestIdx], this.spineNormals[bestIdx + 1], bestT).normalize();
    const roadX = ((worldX - pos.x) * normal.x + (worldZ - pos.z) * normal.z) / 9.0;
    const trackZ = (bestIdx + bestT) * ROAD.SEGMENT_LENGTH;

    return { trackZ, roadX, pos, tangent, normal };
  }

  private buildRoadRibbon(segments: any[], stage: RouteStage) {
    const count = this.spinePoints.length;
    const roadHalfWidth = 9.0; // 18m wide (3 lanes)
    const shoulderWidth = 5.5; // Striped curb + green bike lane + pedestrian sidewalk

    const roadVerts: number[] = [];
    const roadIndices: number[] = [];
    const roadUVs: number[] = [];

    const shoulderVerts: number[] = [];
    const shoulderUVs: number[] = [];
    const shoulderIndices: number[] = [];

    const grassVerts: number[] = [];
    const grassUVs: number[] = [];
    const grassIndices: number[] = [];

    const markVerts: number[] = [];
    const markIndices: number[] = [];

    for (let i = 0; i < count; i++) {
      const p = this.spinePoints[i];
      const normal = this.spineNormals[i];
      const tangent = this.spineTangents[i];

      // Road Vertices (2 vertices per cross-section)
      const leftRoad = p.clone().addScaledVector(normal, -roadHalfWidth);
      const rightRoad = p.clone().addScaledVector(normal, roadHalfWidth);

      // Lift road slightly above ground to prevent z-fighting
      leftRoad.y += 0.08;
      rightRoad.y += 0.08;

      roadVerts.push(leftRoad.x, leftRoad.y, leftRoad.z);
      roadVerts.push(rightRoad.x, rightRoad.y, rightRoad.z);

      roadUVs.push(0, i * 0.2);
      roadUVs.push(1, i * 0.2);

      // Raised Sidewalk & Striped Curb Vertices (4 vertices per cross-section)
      const leftShoulderOut = p.clone().addScaledVector(normal, -(roadHalfWidth + shoulderWidth));
      const rightShoulderOut = p.clone().addScaledVector(normal, roadHalfWidth + shoulderWidth);

      leftShoulderOut.y += 0.04;
      rightShoulderOut.y += 0.04;

      shoulderVerts.push(leftShoulderOut.x, leftShoulderOut.y, leftShoulderOut.z);
      shoulderVerts.push(leftRoad.x, leftRoad.y + 0.09, leftRoad.z);
      shoulderVerts.push(rightRoad.x, rightRoad.y + 0.09, rightRoad.z);
      shoulderVerts.push(rightShoulderOut.x, rightShoulderOut.y, rightShoulderOut.z);
      shoulderUVs.push(0, i * 0.5, 1, i * 0.5, 1, i * 0.5, 0, i * 0.5);

      // Elevation-matched roadside grass apron extending 130m outward on both sides
      const grassWidth = 130;
      const leftGrassOut = p.clone().addScaledVector(normal, -(roadHalfWidth + shoulderWidth + grassWidth));
      const rightGrassOut = p.clone().addScaledVector(normal, roadHalfWidth + shoulderWidth + grassWidth);
      leftGrassOut.y -= 0.04;
      rightGrassOut.y -= 0.04;

      grassVerts.push(leftGrassOut.x, leftGrassOut.y, leftGrassOut.z);
      grassVerts.push(leftShoulderOut.x, leftShoulderOut.y - 0.02, leftShoulderOut.z);
      grassVerts.push(rightShoulderOut.x, rightShoulderOut.y - 0.02, rightShoulderOut.z);
      grassVerts.push(rightGrassOut.x, rightGrassOut.y, rightGrassOut.z);
      grassUVs.push(0, i * 0.25, 4, i * 0.25, 0, i * 0.25, 4, i * 0.25);

      if (i < count - 1) {
        // Counter-Clockwise Road Quad facing UPWARDS: (r0, r2, r1) and (r1, r2, r3)
        const r0 = i * 2;
        const r1 = i * 2 + 1;
        const r2 = (i + 1) * 2;
        const r3 = (i + 1) * 2 + 1;

        roadIndices.push(r0, r2, r1);
        roadIndices.push(r1, r2, r3);

        // Left Shoulder Quad
        const sl0 = i * 4;
        const sl1 = i * 4 + 1;
        const sl2 = (i + 1) * 4;
        const sl3 = (i + 1) * 4 + 1;
        shoulderIndices.push(sl0, sl2, sl1);
        shoulderIndices.push(sl1, sl2, sl3);

        // Right Shoulder Quad
        const sr0 = i * 4 + 2;
        const sr1 = i * 4 + 3;
        const sr2 = (i + 1) * 4 + 2;
        const sr3 = (i + 1) * 4 + 3;
        shoulderIndices.push(sr0, sr2, sr1);
        shoulderIndices.push(sr1, sr2, sr3);

        // Left & Right Grass Apron Quads
        grassIndices.push(sl0, sl2, sl1, sl1, sl2, sl3);
        grassIndices.push(sr0, sr2, sr1, sr1, sr2, sr3);
      }

      // Markings (Dashed highway lines, Stop Lines & Zebra crossings)
      const seg = segments[i];
      if (seg && seg.hasStopLine) {
        // Solid White Stop Line Bar across entire road
        const barL = p.clone().addScaledVector(normal, -roadHalfWidth * 0.96);
        const barR = p.clone().addScaledVector(normal, roadHalfWidth * 0.96);
        const barNextL = barL.clone().addScaledVector(tangent, 1.4);
        const barNextR = barR.clone().addScaledVector(tangent, 1.4);

        const idx = markVerts.length / 3;
        markVerts.push(barL.x, barL.y + 0.12, barL.z);
        markVerts.push(barR.x, barR.y + 0.12, barR.z);
        markVerts.push(barNextL.x, barNextL.y + 0.12, barNextL.z);
        markVerts.push(barNextR.x, barNextR.y + 0.12, barNextR.z);

        markIndices.push(idx, idx + 2, idx + 1);
        markIndices.push(idx + 1, idx + 2, idx + 3);
      } else if (seg && seg.hasZebraCrossing) {
        // Pedestrian Zebra Crosswalk bars
        const numBars = 10;
        for (let b = 0; b < numBars; b++) {
          const frac = -0.8 + (1.6 / (numBars - 1)) * b;
          const barCenter = p.clone().addScaledVector(normal, roadHalfWidth * frac);
          const barL = barCenter.clone().addScaledVector(normal, -0.38);
          const barR = barCenter.clone().addScaledVector(normal, 0.38);
          const barNextL = barL.clone().addScaledVector(tangent, 3.2);
          const barNextR = barR.clone().addScaledVector(tangent, 3.2);

          const idx = markVerts.length / 3;
          markVerts.push(barL.x, barL.y + 0.11, barL.z);
          markVerts.push(barR.x, barR.y + 0.11, barR.z);
          markVerts.push(barNextL.x, barNextL.y + 0.11, barNextL.z);
          markVerts.push(barNextR.x, barNextR.y + 0.11, barNextR.z);

          markIndices.push(idx, idx + 2, idx + 1);
          markIndices.push(idx + 1, idx + 2, idx + 3);
        }
      } else if (i % 2 === 0 && i < count - 1) {
        // Dashed Lane Stripes (3 Lanes)
        [-0.33, 0.33].forEach(laneFrac => {
          const stripeCenter = p.clone().addScaledVector(normal, roadHalfWidth * laneFrac);
          const sL = stripeCenter.clone().addScaledVector(normal, -0.12);
          const sR = stripeCenter.clone().addScaledVector(normal, 0.12);
          const sNextL = sL.clone().addScaledVector(tangent, 3.0);
          const sNextR = sR.clone().addScaledVector(tangent, 3.0);

          const idx = markVerts.length / 3;
          markVerts.push(sL.x, sL.y + 0.1, sL.z);
          markVerts.push(sR.x, sR.y + 0.1, sR.z);
          markVerts.push(sNextL.x, sNextL.y + 0.1, sNextL.z);
          markVerts.push(sNextR.x, sNextR.y + 0.1, sNextR.z);

          markIndices.push(idx, idx + 2, idx + 1);
          markIndices.push(idx + 1, idx + 2, idx + 3);
        });
      }
    }

    // Asphalt Mesh
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadVerts, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUVs, 2));
    roadGeo.setIndex(roadIndices);
    roadGeo.computeVertexNormals();

    // Procedural Asphalt, Shoulder & Grass Canvas Textures
    const makeGrainTex = (baseHex: string, speckA: string, speckB: string, isRoad: boolean = false) => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, 256, 256);

      if (isRoad) {
        // Subtle dark tire-wear tracks in the 3 lanes
        for (const center of [42, 128, 214]) {
          for (const wheel of [center - 11, center + 11]) {
            const wear = ctx.createLinearGradient(wheel - 7, 0, wheel + 7, 0);
            wear.addColorStop(0, 'transparent');
            wear.addColorStop(0.5, 'rgba(20,18,16,0.24)');
            wear.addColorStop(1, 'transparent');
            ctx.fillStyle = wear;
            ctx.fillRect(wheel - 7, 0, 14, 256);
          }
        }
        // Crisp white outer road edge lines + subtle dusty gravel shoulder blend
        ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
        ctx.fillRect(6, 0, 2, 256);
        ctx.fillRect(248, 0, 2, 256);
        const edgeL = ctx.createLinearGradient(0, 0, 12, 0);
        edgeL.addColorStop(0, 'rgba(130, 113, 84, 0.55)');
        edgeL.addColorStop(1, 'rgba(130, 113, 84, 0)');
        ctx.fillStyle = edgeL;
        ctx.fillRect(0, 0, 12, 256);
        const edgeR = ctx.createLinearGradient(244, 0, 256, 0);
        edgeR.addColorStop(0, 'rgba(130, 113, 84, 0)');
        edgeR.addColorStop(1, 'rgba(130, 113, 84, 0.55)');
        ctx.fillStyle = edgeR;
        ctx.fillRect(244, 0, 12, 256);
      }

      for (let k = 0; k < 1800; k++) {
        ctx.fillStyle = k % 2 === 0 ? speckA : speckB;
        ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      return tex;
    };

    const roadTex = makeGrainTex(
      stage.isWetRoad ? '#494a49' : '#60605c',
      'rgba(255,255,255,0.05)',
      'rgba(0,0,0,0.14)',
      true
    );
    // Checkered Paver Sidewalk + Yellow Border + Muted Maroon-Red Bike Lane + Grass Strip + B/W Curb
    const makeSidewalkTex = () => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      const isNight = stage.skyTheme === 'night';
      const isSunset = stage.skyTheme === 'sunset';

      // Checkered gray/charcoal interlocking paver sidewalk (x = 0..135)
      const tileW = 15;
      const tileH = 16;
      for (let ty = 0; ty < 256; ty += tileH) {
        for (let tx = 0; tx < 135; tx += tileW) {
          const checker = ((tx / tileW) + (ty / tileH)) % 2 === 0;
          ctx.fillStyle = isNight
            ? (checker ? '#3a3d42' : '#26292e')
            : isSunset
            ? (checker ? '#8a8279' : '#57524c')
            : (checker ? '#8f9296' : '#52565c');
          ctx.fillRect(tx, ty, tileW, tileH);
          ctx.strokeStyle = isNight ? 'rgba(0,0,0,0.35)' : 'rgba(30,30,30,0.22)';
          ctx.lineWidth = 1;
          ctx.strokeRect(tx, ty, tileW, tileH);
        }
      }

      // Subtle yellow tactile paving strip along sidewalk
      ctx.fillStyle = isNight ? '#7a6220' : '#cfa336';
      ctx.fillRect(34, 0, 12, 256);

      // Bold yellow border stripe separating sidewalk and bike lane (x = 135..142)
      ctx.fillStyle = isNight ? '#9a7814' : '#eab308';
      ctx.fillRect(135, 0, 7, 256);

      // Muted reddish-brown / maroon-oxide Addis corridor bike lane (x = 142..216)
      ctx.fillStyle = isNight ? '#46221e' : isSunset ? '#6e3731' : '#7d4039';
      ctx.fillRect(142, 0, 74, 256);
      for (let k = 0; k < 300; k++) {
        const bx = 144 + ((k * 43) % 70);
        const by = (k * 97) % 256;
        ctx.fillStyle = k % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.10)';
        ctx.fillRect(bx, by, 2, 2);
      }

      // Crisp white bike-lane edge lines, dashed center stripe & painted bicycle symbol
      ctx.fillStyle = 'rgba(248, 250, 252, 0.90)';
      ctx.fillRect(143, 0, 2, 256);
      ctx.fillRect(213, 0, 2, 256);
      ctx.fillRect(178, 12, 2, 42);
      ctx.fillRect(178, 140, 2, 42);
      // White painted bicycle icon + arrow
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.88)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(166, 98, 7, 0, Math.PI * 2);
      ctx.arc(190, 98, 7, 0, Math.PI * 2);
      ctx.moveTo(166, 98);
      ctx.lineTo(176, 86);
      ctx.lineTo(188, 86);
      ctx.lineTo(190, 98);
      ctx.moveTo(176, 86);
      ctx.lineTo(178, 98);
      ctx.stroke();

      // Lush green grass median strip between bike lane and striped curb (x = 216..242)
      ctx.fillStyle = isNight ? '#1b3810' : isSunset ? '#365e1d' : '#3f7d20';
      ctx.fillRect(216, 0, 26, 256);
      for (let k = 0; k < 160; k++) {
        const gx = 217 + ((k * 19) % 24);
        const gy = (k * 71) % 256;
        ctx.fillStyle = k % 2 === 0 ? 'rgba(134, 239, 172, 0.16)' : 'rgba(0, 0, 0, 0.18)';
        ctx.fillRect(gx, gy, 2, 2);
      }

      // Iconic Addis Ababa alternating black & white painted striped curb along road edge (x = 242..256)
      for (let y = 0; y < 256; y += 64) {
        ctx.fillStyle = (y / 64) % 2 === 0 ? '#f1f5f9' : '#18181b';
        ctx.fillRect(242, y, 14, 64);
      }

      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      return tex;
    };

    const makeDryGroundTex = () => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      const baseHex = stage.skyTheme === 'night' ? '#24201a' : stage.skyTheme === 'sunset' ? '#7a6342' : '#7c6d4f';
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, 256, 256);

      // Seamless soft radial-gradient earth & dry-grass variation (no hard circles)
      for (let k = 0; k < 32; k++) {
        const px = (k * 73 + 17) % 256;
        const py = (k * 137 + 31) % 256;
        const r = 24 + (k % 28);
        const col = k % 3 === 0 ? 'rgba(138, 120, 86, 0.20)' : k % 3 === 1 ? 'rgba(92, 98, 62, 0.18)' : 'rgba(104, 86, 58, 0.16)';
        for (const ox of [-256, 0, 256]) {
          for (const oy of [-256, 0, 256]) {
            const cx = px + ox;
            const cy = py + oy;
            if (cx + r < 0 || cx - r > 256 || cy + r < 0 || cy - r > 256) continue;
            const grad = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
            grad.addColorStop(0, col);
            grad.addColorStop(1, 'rgba(124, 109, 79, 0)');
            ctx.fillStyle = grad;
            ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
          }
        }
      }

      // Fine gravel, soil & grass-blade micro-texture
      for (let k = 0; k < 3600; k++) {
        const gx = (k * 53 + (k % 7) * 11) % 256;
        const gy = (k * 97 + (k % 13) * 7) % 256;
        ctx.fillStyle = k % 3 === 0 ? 'rgba(164, 148, 118, 0.18)' : k % 3 === 1 ? 'rgba(68, 60, 44, 0.20)' : 'rgba(96, 104, 62, 0.18)';
        ctx.fillRect(gx, gy, k % 5 === 0 ? 1 : 2, k % 5 === 0 ? 3 : 2);
      }

      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      return tex;
    };

    const shoulderTex = makeSidewalkTex();
    const grassTex = makeDryGroundTex();

    const roadMat = new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: stage.isWetRoad ? 0.22 : 0.78,
      metalness: 0,
      side: THREE.DoubleSide
    });
    this.roadMesh = new THREE.Mesh(roadGeo, roadMat);
    this.roadMesh.receiveShadow = true;
    this.roadGroup.add(this.roadMesh);

    // Volcanic Red Soil Shoulder Mesh
    const shoulderGeo = new THREE.BufferGeometry();
    shoulderGeo.setAttribute('position', new THREE.Float32BufferAttribute(shoulderVerts, 3));
    shoulderGeo.setAttribute('uv', new THREE.Float32BufferAttribute(shoulderUVs, 2));
    shoulderGeo.setIndex(shoulderIndices);
    shoulderGeo.computeVertexNormals();

    const shoulderMat = new THREE.MeshStandardMaterial({
      map: shoulderTex,
      roughness: 0.92,
      side: THREE.DoubleSide
    });
    this.shoulderMesh = new THREE.Mesh(shoulderGeo, shoulderMat);
    this.shoulderMesh.receiveShadow = true;
    this.roadGroup.add(this.shoulderMesh);

    // Elevation-Matched Roadside Grass Apron Mesh
    const grassGeo = new THREE.BufferGeometry();
    grassGeo.setAttribute('position', new THREE.Float32BufferAttribute(grassVerts, 3));
    grassGeo.setAttribute('uv', new THREE.Float32BufferAttribute(grassUVs, 2));
    grassGeo.setIndex(grassIndices);
    grassGeo.computeVertexNormals();

    const grassMat = new THREE.MeshStandardMaterial({
      map: grassTex,
      roughness: 0.95,
      side: THREE.DoubleSide
    });
    const grassMesh = new THREE.Mesh(grassGeo, grassMat);
    grassMesh.receiveShadow = true;
    this.roadGroup.add(grassMesh);

    // Reflective Road Markings Mesh
    if (markVerts.length > 0) {
      const markGeo = new THREE.BufferGeometry();
      markGeo.setAttribute('position', new THREE.Float32BufferAttribute(markVerts, 3));
      markGeo.setIndex(markIndices);
      markGeo.computeVertexNormals();

      const markMat = new THREE.MeshStandardMaterial({
        roughness: stage.isWetRoad ? 0.32 : 0.83,
        color: 0xd7d4c7,
        side: THREE.DoubleSide
      });
      this.markingsMesh = new THREE.Mesh(markGeo, markMat);
      this.markingsMesh.receiveShadow = true;
      this.roadGroup.add(this.markingsMesh);
    }
  }

  private buildLandmarks(stage: RouteStage, road: RoadManager) {
    addStreetShops(this.sceneryGroup, this.spinePoints, this.spineNormals, stage.id, road.segments);
    const districts = stage.id === 1 ? [['መገናኛ', 'Megenagna'], ['ካዛንቺስ', 'Kazanchis'], ['ፒያሳ', 'Piazza']] :
      stage.id === 2 ? [['ቦሌ', 'Bole'], ['ኦሊምፒያ', 'Olympia'], ['መስቀል አደባባይ', 'Meskel Square']] :
      [['መርካቶ', 'Merkato'], ['ሽሮ ሜዳ', 'Shiro Meda'], ['እንጦጦ', 'Entoto']];
    districts.forEach(([amharic, english], i) => {
      const index = i === 0 ? 4 : Math.floor(this.spinePoints.length * (i === 1 ? 0.34 : 0.77));
      const sign = districtSign(amharic, english);
      sign.position.copy(this.spinePoints[index]).addScaledVector(this.spineNormals[index], 12.2);
      const tangent = this.spineTangents[index];
      sign.rotation.y = Math.atan2(-tangent.x, -tangent.z);
      this.sceneryGroup.add(sign);
    });
    if (stage.id === 2) {
      // Stepped public seating opens onto the Meskel Square crossing.
      const index = Math.floor(this.spinePoints.length * 0.82);
      const plaza = new THREE.Group();
      const paving = new THREE.MeshStandardMaterial({ color: 0xb6a997, roughness: 0.95 });
      const steps = new THREE.InstancedMesh(new THREE.BoxGeometry(66, 0.48, 1.8), paving, 12);
      const transform = new THREE.Matrix4();
      for (let row = 0; row < 12; row++) {
        steps.setMatrixAt(row, transform.makeTranslation(0, 0.24 + row * 0.45, row * 1.7));
      }
      plaza.add(steps);
      const apron = new THREE.Mesh(new THREE.BoxGeometry(70, 0.16, 15), paving);
      apron.position.z = -8;
      plaza.add(apron);
      plaza.position.copy(this.spinePoints[index]).addScaledVector(this.spineNormals[index], 32);
      const outward = this.spineNormals[index];
      plaza.rotation.y = Math.atan2(outward.x, outward.z);
      this.sceneryGroup.add(plaza);
    }
    if (stage.id === 1 || stage.id === 2) {
      // 1. Commercial Bank of Ethiopia (CBE) 209m Skyscraper
      const cbeIdx = Math.floor(this.spinePoints.length * 0.42);
      if (this.spinePoints[cbeIdx]) {
        const cbe = createCBETower3D();
        const pt = this.spinePoints[cbeIdx];
        const normal = this.spineNormals[cbeIdx];
        cbe.position.copy(pt).addScaledVector(normal, 95.0);
        this.sceneryGroup.add(cbe);
      }

      // 2. Continuous Curve-Following Addis Light Rail Transit (AALRT) Elevated Viaduct & Trams
      this.buildLightRailCorridor(road, stage);
    }

    // 3. Parallel At-Grade Railway Track, Animated Trains & Highway Level Crossings
    this.buildRailwayCorridor(road, stage);

    // 4. Protected Bicycle Lane Bollards & Cyclists (Addis Corridor NMT)
    this.buildBikeLaneDetails(road);

    // 5. Sidewalk Pedestrians & Shoppers
    this.buildSidewalkPedestrians(road);
  }

  private buildBikeLaneDetails(road: RoadManager) {
    const count = this.spinePoints.length;
    if (count < 20) return;

    const isNearInter = (idx: number) =>
      road.intersections.some(inter => Math.abs(inter.segmentIndex - idx) <= 6);

    const bollardSites: THREE.Vector3[] = [];
    for (let i = 6; i < count - 10; i += 3) {
      if (isNearInter(i)) continue;
      const pt = this.spinePoints[i];
      const normal = this.spineNormals[i];
      bollardSites.push(pt.clone().addScaledVector(normal, -9.25));
      bollardSites.push(pt.clone().addScaledVector(normal, 9.25));
    }

    if (bollardSites.length > 0) {
      const postGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.78, 6);
      const bandGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.16, 6);
      const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
      const bandMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xca8a04, emissiveIntensity: 0.25 });

      const posts = new THREE.InstancedMesh(postGeo, postMat, bollardSites.length);
      const bands = new THREE.InstancedMesh(bandGeo, bandMat, bollardSites.length);
      const dummy = new THREE.Object3D();

      bollardSites.forEach((p, idx) => {
        dummy.position.set(p.x, p.y + 0.39, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        posts.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.x, p.y + 0.62, p.z);
        dummy.updateMatrix();
        bands.setMatrixAt(idx, dummy.matrix);
      });
      this.sceneryGroup.add(posts, bands);
    }

    // 3D Articulated Cyclists riding along both protected green bike lanes
    for (let i = 14; i < count - 16; i += 12) {
      if (isNearInter(i)) continue;
      const side = ((i - 14) / 12) % 2 === 0 ? 1 : -1;
      const pt = this.spinePoints[i];
      const normal = this.spineNormals[i];
      const tangent = this.spineTangents[i];

      const cyclist = createCyclist3D();
      cyclist.position.copy(pt).addScaledVector(normal, side * 10.55);
      cyclist.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), side > 0 ? tangent : tangent.clone().negate());
      this.sceneryGroup.add(cyclist);
      this.bikeCyclists.push({
        mesh: cyclist,
        trackZ: i * ROAD.SEGMENT_LENGTH,
        side,
        speed: 240 + (i % 5) * 25,
        wheels: (cyclist.userData.wheels as THREE.Object3D[]) || []
      });
    }
  }

  private buildSidewalkPedestrians(road: RoadManager) {
    const count = this.spinePoints.length;
    if (count < 20) return;

    const isNearInter = (idx: number) =>
      road.intersections.some(inter => Math.abs(inter.segmentIndex - idx) <= 6);

    for (let i = 6; i < count - 10; i += 5) {
      if (isNearInter(i)) continue;
      const pt = this.spinePoints[i];
      const normal = this.spineNormals[i];
      const tangent = this.spineTangents[i];

      // Spawn walking pedestrians on both sidewalks
      for (const side of [-1, 1]) {
        const dir = ((i + side) % 2 === 0) ? 1 : -1;
        const lat = 11.4 + ((i * 7 + side) % 4) * 0.48;
        const walker = createRealHuman3D('pedestrian');
        walker.position.copy(pt).addScaledVector(normal, side * lat);
        walker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir > 0 ? tangent : tangent.clone().negate());
        this.sceneryGroup.add(walker);
        this.sidewalkWalkers.push({
          mesh: walker,
          trackZ: i * ROAD.SEGMENT_LENGTH,
          side,
          dir,
          speed: 50 + (i % 5) * 12,
          lat
        });
      }
    }
  }

  private buildLightRailCorridor(road: RoadManager, stage: RouteStage) {
    const count = this.spinePoints.length;
    if (count < 20) return;

    const viaductX = -16.2; // Runs right beside the left sidewalk, clearly visible from the road
    const deckY = 6.4;
    const halfW = 3.4; // 6.8m wide twin-track elevated deck
    const endSeg = stage.id === 3 ? Math.floor(count * 0.56) : count - 4;

    // 1. Continuous curved concrete viaduct deck + metal safety railings + twin steel rails
    const deckVerts: number[] = [];
    const deckIndices: number[] = [];
    const railVerts: number[] = [];
    const railIndices: number[] = [];

    const pushQuad = (verts: number[], indices: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
      const base = verts.length / 3;
      verts.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    for (let i = 2; i < endSeg - 1; i++) {
      const p0 = this.spinePoints[i];
      const n0 = this.spineNormals[i];
      const p1 = this.spinePoints[i + 1];
      const n1 = this.spineNormals[i + 1];

      const c0 = p0.clone().addScaledVector(n0, viaductX);
      const c1 = p1.clone().addScaledVector(n1, viaductX);

      const l0Top = c0.clone().addScaledVector(n0, -halfW).setY(deckY + 0.5);
      const r0Top = c0.clone().addScaledVector(n0, halfW).setY(deckY + 0.5);
      const l1Top = c1.clone().addScaledVector(n1, -halfW).setY(deckY + 0.5);
      const r1Top = c1.clone().addScaledVector(n1, halfW).setY(deckY + 0.5);

      const l0Bot = l0Top.clone().setY(deckY - 0.55);
      const r0Bot = r0Top.clone().setY(deckY - 0.55);
      const l1Bot = l1Top.clone().setY(deckY - 0.55);
      const r1Bot = r1Top.clone().setY(deckY - 0.55);

      // Top, underside, left & right fascia of concrete viaduct box girder
      pushQuad(deckVerts, deckIndices, l0Top, l1Top, r1Top, r0Top);
      pushQuad(deckVerts, deckIndices, r0Bot, r1Bot, l1Bot, l0Bot);
      pushQuad(deckVerts, deckIndices, l0Bot, l1Bot, l1Top, l0Top);
      pushQuad(deckVerts, deckIndices, r0Top, r1Top, r1Bot, r0Bot);

      // Top metal safety railings on both edges + twin steel tracks
      for (const edgeOff of [-halfW + 0.12, halfW - 0.12]) {
        const e0 = c0.clone().addScaledVector(n0, edgeOff);
        const e1 = c1.clone().addScaledVector(n1, edgeOff);
        pushQuad(
          railVerts,
          railIndices,
          e0.clone().setY(deckY + 1.25),
          e1.clone().setY(deckY + 1.25),
          e1.clone().setY(deckY + 1.38),
          e0.clone().setY(deckY + 1.38)
        );
      }
      for (const trackOff of [-1.75, 1.75]) {
        for (const rOff of [-0.55, 0.55]) {
          const t0 = c0.clone().addScaledVector(n0, trackOff + rOff);
          const t1 = c1.clone().addScaledVector(n1, trackOff + rOff);
          pushQuad(
            railVerts,
            railIndices,
            t0.clone().addScaledVector(n0, -0.06).setY(deckY + 0.56),
            t1.clone().addScaledVector(n1, -0.06).setY(deckY + 0.56),
            t1.clone().addScaledVector(n1, 0.06).setY(deckY + 0.56),
            t0.clone().addScaledVector(n0, 0.06).setY(deckY + 0.56)
          );
        }
      }
    }

    if (deckVerts.length > 0) {
      const deckGeo = new THREE.BufferGeometry();
      deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckVerts, 3));
      deckGeo.setIndex(deckIndices);
      deckGeo.computeVertexNormals();
      const deckMesh = new THREE.Mesh(deckGeo, materials.concretePillar);
      deckMesh.castShadow = true;
      deckMesh.receiveShadow = true;
      this.sceneryGroup.add(deckMesh);

      const railGeo = new THREE.BufferGeometry();
      railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railVerts, 3));
      railGeo.setIndex(railIndices);
      railGeo.computeVertexNormals();
      this.sceneryGroup.add(new THREE.Mesh(railGeo, materials.smartPole));
    }

    // 2. Instanced T-shaped Concrete Piers with Blue & White Stripes + Center Catenary Poles
    const pierSites: { pos: THREE.Vector3; rotY: number }[] = [];
    const isNearInter = (idx: number) =>
      road.intersections.some(inter => Math.abs(inter.segmentIndex - idx) <= 3);

    for (let i = 5; i < endSeg - 5; i += 5) {
      if (isNearInter(i)) continue;
      const pt = this.spinePoints[i];
      const normal = this.spineNormals[i];
      const tangent = this.spineTangents[i];
      pierSites.push({
        pos: pt.clone().addScaledVector(normal, viaductX),
        rotY: Math.atan2(tangent.x, tangent.z)
      });
    }

    if (pierSites.length > 0) {
      const shaftGeo = new THREE.BoxGeometry(1.4, 5.1, 1.4);
      const blueGeo = new THREE.BoxGeometry(1.46, 2.5, 1.46);
      const whiteGeo = new THREE.BoxGeometry(1.5, 2.5, 0.48);
      const capGeo = new THREE.BoxGeometry(5.2, 0.85, 1.8);
      const poleGeo = new THREE.BoxGeometry(0.18, 4.0, 0.18);
      const armGeo = new THREE.BoxGeometry(4.4, 0.12, 0.12);

      const shafts = new THREE.InstancedMesh(shaftGeo, materials.concretePillar, pierSites.length);
      const blues = new THREE.InstancedMesh(blueGeo, materials.lrtBlue, pierSites.length);
      const whites = new THREE.InstancedMesh(whiteGeo, materials.minibusWhite, pierSites.length);
      const caps = new THREE.InstancedMesh(capGeo, materials.concretePillar, pierSites.length);
      const poles = new THREE.InstancedMesh(poleGeo, materials.smartPole, pierSites.length);
      const arms = new THREE.InstancedMesh(armGeo, materials.smartPole, pierSites.length);

      const dummy = new THREE.Object3D();
      pierSites.forEach((s, idx) => {
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.set(1, 1, 1);

        dummy.position.set(s.pos.x, 2.55, s.pos.z);
        dummy.updateMatrix();
        shafts.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(s.pos.x, 1.25, s.pos.z);
        dummy.updateMatrix();
        blues.setMatrixAt(idx, dummy.matrix);
        whites.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(s.pos.x, 5.45, s.pos.z);
        dummy.updateMatrix();
        caps.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(s.pos.x, 8.9, s.pos.z);
        dummy.updateMatrix();
        poles.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(s.pos.x, 10.6, s.pos.z);
        dummy.updateMatrix();
        arms.setMatrixAt(idx, dummy.matrix);
      });
      this.sceneryGroup.add(shafts, blues, whites, caps, poles, arms);
    }

    // 3. Animated Blue & White Addis LRT Trams gliding along the elevated viaduct
    const tramSpecs = [
      { frac: 0.04, dir: 1, laneOffset: 1.75, speed: 460 },
      { frac: 0.28, dir: -1, laneOffset: -1.75, speed: 480 },
      { frac: 0.54, dir: 1, laneOffset: 1.75, speed: 460 },
      { frac: 0.78, dir: -1, laneOffset: -1.75, speed: 480 }
    ];
    for (const spec of tramSpecs) {
      const idx = Math.floor(count * spec.frac);
      if (idx >= endSeg || !this.spinePoints[idx]) continue;
      const tram = createLrtTram3D();
      tram.position
        .copy(this.spinePoints[idx])
        .addScaledVector(this.spineNormals[idx], viaductX + spec.laneOffset);
      tram.position.y = deckY + 0.56;
      const dirVec = spec.dir > 0 ? this.spineTangents[idx] : this.spineTangents[idx].clone().negate();
      tram.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirVec);
      this.sceneryGroup.add(tram);
      this.lrtTrams.push({
        mesh: tram,
        trackZ: idx * ROAD.SEGMENT_LENGTH,
        dir: spec.dir,
        speed: spec.speed,
        laneOffset: viaductX + spec.laneOffset
      });
    }

    // 4. Cross-City Elevated AALRT Viaduct Overpasses spanning ACROSS the road (cars drive underneath!)
    const crossFracs = [0.14, 0.44, 0.74];
    for (const frac of crossFracs) {
      let cIdx = Math.floor(count * frac);
      while (cIdx < endSeg - 6 && isNearInter(cIdx)) cIdx += 6;
      if (!this.spinePoints[cIdx]) continue;

      const pt = this.spinePoints[cIdx];
      const tangent = this.spineTangents[cIdx];
      const bridgeGroup = new THREE.Group();
      bridgeGroup.position.copy(pt);
      bridgeGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);

      const bridgeSpan = 140;
      const bridgeY = 7.4;

      // Overhead concrete box girder & railings spanning across both sides of the road
      const deck = new THREE.Mesh(new THREE.BoxGeometry(bridgeSpan, 1.1, 6.8), materials.concretePillar);
      deck.position.set(0, bridgeY, 0);
      deck.castShadow = true;
      bridgeGroup.add(deck);

      for (const rz of [-3.25, 3.25]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(bridgeSpan, 0.14, 0.1), materials.smartPole);
        rail.position.set(0, bridgeY + 1.25, rz);
        bridgeGroup.add(rail);
      }

      // Twin steel tracks across the overpass
      for (const tz of [-1.75, 1.75]) {
        for (const rOff of [-0.55, 0.55]) {
          const trackRail = new THREE.Mesh(new THREE.BoxGeometry(bridgeSpan, 0.12, 0.1), materials.chrome);
          trackRail.position.set(0, bridgeY + 0.6, tz + rOff);
          bridgeGroup.add(trackRail);
        }
      }

      // Blue & white striped T-piers placed cleanly outside the road & bike lanes (never blocking traffic)
      for (const px of [-54, -28, -14.8, 14.8, 28, 54]) {
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.4, bridgeY - 1.0, 1.4), materials.concretePillar);
        shaft.position.set(px, (bridgeY - 1.0) / 2, 0);
        bridgeGroup.add(shaft);

        const blueBand = new THREE.Mesh(new THREE.BoxGeometry(1.46, 2.5, 1.46), materials.lrtBlue);
        blueBand.position.set(px, 1.25, 0);
        bridgeGroup.add(blueBand);

        const whiteBand = new THREE.Mesh(new THREE.BoxGeometry(0.48, 2.5, 1.5), materials.minibusWhite);
        whiteBand.position.set(px, 1.25, 0);
        bridgeGroup.add(whiteBand);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.85, 5.2), materials.concretePillar);
        cap.position.set(px, bridgeY - 0.95, 0);
        bridgeGroup.add(cap);

        const pole = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.0, 0.18), materials.smartPole);
        pole.position.set(px, bridgeY + 2.5, 0);
        bridgeGroup.add(pole);
      }

      // Animated Blue & White Addis LRT Tram crossing overhead
      const crossTram = createLrtTram3D();
      crossTram.rotation.y = Math.PI / 2;
      crossTram.position.set(0, bridgeY + 0.62, 1.75);
      bridgeGroup.add(crossTram);
      this.crossLrtTrams.push({ mesh: crossTram, progress: frac * 100, speed: 14.0, span: bridgeSpan });

      this.sceneryGroup.add(bridgeGroup);
    }
  }

  private buildRailwayCorridor(road: RoadManager, stage: RouteStage) {
    const count = this.spinePoints.length;
    if (count < 30) return;

    const ballastMat = new THREE.MeshStandardMaterial({ color: 0x57534e, roughness: 0.96 });
    const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x3f3a36, roughness: 0.9 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.3 });

    const dummy = new THREE.Object3D();
    const ballastSites: { pos: THREE.Vector3; rotY: number }[] = [];
    const sleeperSites: { pos: THREE.Vector3; rotY: number }[] = [];
    const railSites: { pos: THREE.Vector3; rotY: number }[] = [];

    const isNearInter = (idx: number) =>
      road.intersections.some(inter => Math.abs(inter.segmentIndex - idx) <= 7);

    const trackEnd = stage.id === 3 ? Math.floor(count * 0.56) : count - 12;

    // Parallel at-grade railway line on left side (-19.5m from road centerline, beside the elevated viaduct piers)
    for (let i = 6; i < trackEnd; i += 2) {
      if (isNearInter(i)) continue;
      const pt = this.spinePoints[i];
      const normal = this.spineNormals[i];
      const tangent = this.spineTangents[i];
      const rotY = Math.atan2(tangent.x, tangent.z);
      const trackCenter = pt.clone().addScaledVector(normal, -19.5);

      ballastSites.push({ pos: trackCenter, rotY });
      sleeperSites.push({ pos: trackCenter, rotY });
      for (const railOff of [-0.72, 0.72]) {
        railSites.push({
          pos: trackCenter.clone().addScaledVector(normal, railOff),
          rotY
        });
      }
    }

    if (ballastSites.length > 0) {
      const ballastGeo = new THREE.BoxGeometry(3.2, 0.14, 12.2);
      const sleeperGeo = new THREE.BoxGeometry(2.4, 0.12, 0.35);
      const railGeo = new THREE.BoxGeometry(0.12, 0.16, 12.2);

      const ballasts = new THREE.InstancedMesh(ballastGeo, ballastMat, ballastSites.length);
      const sleepers = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperSites.length);
      const rails = new THREE.InstancedMesh(railGeo, railMat, railSites.length);

      ballastSites.forEach((s, idx) => {
        dummy.position.set(s.pos.x, s.pos.y + 0.04, s.pos.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        ballasts.setMatrixAt(idx, dummy.matrix);
      });
      sleeperSites.forEach((s, idx) => {
        dummy.position.set(s.pos.x, s.pos.y + 0.13, s.pos.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.updateMatrix();
        sleepers.setMatrixAt(idx, dummy.matrix);
      });
      railSites.forEach((s, idx) => {
        dummy.position.set(s.pos.x, s.pos.y + 0.22, s.pos.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.updateMatrix();
        rails.setMatrixAt(idx, dummy.matrix);
      });
      this.sceneryGroup.add(ballasts, sleepers, rails);

      // Animated ground-level passenger trains running along the parallel railway track
      const trainFracs = stage.id === 3 ? [0.18, 0.42] : [0.15, 0.48, 0.78];
      for (const frac of trainFracs) {
        const idx = Math.floor(count * frac);
        if (!this.spinePoints[idx]) continue;
        const train = createGroundTrain3D();
        train.position.copy(this.spinePoints[idx]).addScaledVector(this.spineNormals[idx], -19.5);
        train.position.y += 0.25;
        train.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.spineTangents[idx]);
        this.sceneryGroup.add(train);
        this.groundTrains.push({
          mesh: train,
          trackZ: idx * ROAD.SEGMENT_LENGTH,
          speed: 520
        });
      }
    }

    // Highway Railway Level Crossings (early route + mid/late route)
    const crossingFracs = stage.id === 3 ? [0.24, 0.48] : [0.20, 0.62];
    for (const frac of crossingFracs) {
      let crossIdx = Math.floor(count * frac);
      while (crossIdx < trackEnd - 8 && isNearInter(crossIdx)) crossIdx += 8;
      if (this.spinePoints[crossIdx] && !isNearInter(crossIdx)) {
        const pt = this.spinePoints[crossIdx];
        const normal = this.spineNormals[crossIdx];
        const tangent = this.spineTangents[crossIdx];
        const crossing = new THREE.Group();
        crossing.position.copy(pt);
        crossing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);

        // Concrete crossing apron & twin steel rails cutting across all 3 lanes & bike lanes
        const apron = new THREE.Mesh(new THREE.BoxGeometry(22.5, 0.06, 3.6), materials.concretePillar);
        apron.position.y = 0.08;
        crossing.add(apron);

        for (const rz of [-0.75, 0.75]) {
          const crossRail = new THREE.Mesh(new THREE.BoxGeometry(58.0, 0.12, 0.14), railMat);
          crossRail.position.set(0, 0.13, rz);
          crossing.add(crossRail);
        }

        // Red & white railway crossing barrier posts + X crossbuck signs on both shoulders
        for (const side of [-1, 1]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.2, 8), materials.fuelRed);
          post.position.set(side * 11.4, 1.6, -2.0);
          crossing.add(post);

          const arm = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.14, 0.14), materials.minibusWhite);
          arm.position.set(side * 9.8, 2.7, -2.0);
          arm.rotation.z = side * 0.65;
          crossing.add(arm);

          const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.15, 0.15), materials.fuelRed);
          stripe.position.set(side * 9.2, 3.1, -2.0);
          stripe.rotation.z = side * 0.65;
          crossing.add(stripe);

          // Classic X-shaped Crossbuck Railway Warning Sign
          for (const ang of [Math.PI / 4, -Math.PI / 4]) {
            const blade = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.22, 0.08), materials.minibusWhite);
            blade.position.set(side * 11.4, 3.45, -2.0);
            blade.rotation.z = ang;
            crossing.add(blade);
          }
        }

        void normal;
        this.sceneryGroup.add(crossing);
      }
    }
  }

  private buildCityBlocks(stage: RouteStage, road: RoadManager) {
    const count = this.spinePoints.length;
    if (count < 20) return;

    const midRiseSites: { pos: THREE.Vector3; rotY: number; sx: number; sy: number; sz: number }[] = [];
    const towerSites: { pos: THREE.Vector3; rotY: number; sx: number; sy: number; sz: number }[] = [];
    const houseSites: { pos: THREE.Vector3; rotY: number; sx: number; sy: number; sz: number }[] = [];

    const isNearInter = (idx: number) =>
      road.intersections.some(inter => Math.abs(inter.segmentIndex - idx) <= 8);
    const isCrossCorridor = (idx: number) => Math.min(idx % 36, 36 - (idx % 36)) <= 4;

    // Deterministic pseudo-random helper so blocks look organic and consistent
    const hash = (n: number) => {
      const s = Math.sin(n * 127.1 + stage.id * 311.7) * 43758.5453;
      return s - Math.floor(s);
    };

    for (let i = 2; i < count - 2; i += 4) {
      if (isNearInter(i) || isCrossCorridor(i)) continue;

      const pt = this.spinePoints[i];
      const normal = this.spineNormals[i];
      const tangent = this.spineTangents[i];
      const baseRot = Math.atan2(tangent.x, tangent.z);

      for (const side of [-1, 1]) {
        const r1 = hash(i * 3 + side);
        const r2 = hash(i * 7 + side * 13);

        // City Block Band 1 (40m - 92m): strictly between main highway (0..22m) and inner avenue (110..130m)
        if (r1 > 0.18) {
          const dist1 = 40 + r2 * 52;
          const pos1 = pt.clone().addScaledVector(normal, side * dist1);
          const jitterRot = baseRot + (r1 - 0.5) * 0.16;

          if (stage.id === 3 || (stage.id === 1 && r1 > 0.65)) {
            houseSites.push({
              pos: pos1,
              rotY: jitterRot,
              sx: 0.9 + r2 * 0.45,
              sy: 0.85 + r1 * 0.4,
              sz: 0.9 + r1 * 0.45
            });
          } else {
            midRiseSites.push({
              pos: pos1,
              rotY: jitterRot,
              sx: 0.85 + r2 * 0.5,
              sy: 0.8 + r1 * 1.1,
              sz: 0.85 + r1 * 0.45
            });
          }
        }

        // City Block Band 2 (146m - 210m): strictly between inner avenue (110..130m) and outer avenue (230..250m)
        if (r2 > 0.22) {
          const dist2 = 146 + r1 * 64;
          const pos2 = pt.clone().addScaledVector(normal, side * dist2);
          const jitterRot = baseRot + (r2 - 0.5) * 0.18;

          if (stage.id !== 3 && r2 > 0.52) {
            towerSites.push({
              pos: pos2,
              rotY: jitterRot,
              sx: 0.9 + r1 * 0.55,
              sy: 1.0 + r2 * 1.45,
              sz: 0.9 + r2 * 0.5
            });
          } else {
            midRiseSites.push({
              pos: pos2,
              rotY: jitterRot,
              sx: 1.0 + r1 * 0.55,
              sy: 0.7 + r2 * 0.9,
              sz: 1.0 + r2 * 0.45
            });
          }
        }

        // City Block Band 3 (266m - 320m): strictly outside outer avenue (230..250m)
        if (i % 8 === 2) {
          const rb = hash(i * 11 + side * 19 + 37);
          if (rb >= 0.22) {
            const dist3 = 266 + rb * 54;
            const pos3 = pt.clone().addScaledVector(normal, side * dist3);
            const outerRot = baseRot + (rb - 0.5) * 0.18;
            if (stage.id === 3 || rb > 0.55) {
              houseSites.push({
                pos: pos3,
                rotY: outerRot,
                sx: 1.0 + rb * 0.5,
                sy: 0.9 + rb * 0.45,
                sz: 1.0 + rb * 0.5
              });
            } else {
              midRiseSites.push({
                pos: pos3,
                rotY: outerRot,
                sx: 1.0 + rb * 0.55,
                sy: 0.75 + rb * 1.05,
                sz: 1.0 + rb * 0.5
              });
            }
          }
        }
      }
    }

    const dummy = new THREE.Object3D();

    // Procedural architectural window-grid facade material helper
    const makeFacadeMat = (wallHex: string, spandrelHex: string, glassHex: string, cols: number, rows: number, isGlassTower = false) => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = wallHex;
      ctx.fillRect(0, 0, 256, 256);

      const cellW = 256 / cols;
      const cellH = 256 / rows;
      for (let r = 0; r < rows; r++) {
        // Floor spandrel band
        ctx.fillStyle = spandrelHex;
        ctx.fillRect(0, r * cellH, 256, Math.max(3, cellH * 0.22));
        for (let col = 0; col < cols; col++) {
          const lit = ((r * 7 + col * 13) % 11) === 0;
          ctx.fillStyle = lit ? '#fde68a' : glassHex;
          const padX = isGlassTower ? 2 : cellW * 0.18;
          const padY = cellH * 0.28;
          ctx.fillRect(
            col * cellW + padX,
            r * cellH + padY,
            cellW - padX * 2,
            cellH * 0.58
          );
        }
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      return new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(isGlassTower ? '#3d2f18' : '#2d2212'),
        emissiveIntensity: 0.45,
        roughness: isGlassTower ? 0.24 : 0.78,
        metalness: isGlassTower ? 0.38 : 0.08
      });
    };

    // 1. Mid-rise cream, terracotta, ochre, coral, cobalt & teal city-block apartments (batched with window facades)
    if (midRiseSites.length > 0) {
      const boxGeo = new THREE.BoxGeometry(12, 14, 10);
      const roofGeo = new THREE.BoxGeometry(12.4, 0.6, 10.4);
      const creamMat = makeFacadeMat('#e2d4bc', '#c8b89d', '#293241', 5, 5, false);
      const terraMat = makeFacadeMat('#be6a48', '#964e32', '#262930', 5, 5, false);
      const ochreMat = makeFacadeMat('#d4a359', '#b0823d', '#2b303a', 5, 5, false);
      const coralMat = makeFacadeMat('#d97a5c', '#b3593e', '#293241', 5, 5, false);
      const cobaltMat = makeFacadeMat('#4a76a8', '#345882', '#1e293b', 5, 5, false);
      const tealMat = makeFacadeMat('#3d8579', '#2b635a', '#1e293b', 5, 5, false);
      const mats = [creamMat, terraMat, ochreMat, coralMat, cobaltMat, tealMat];
      const buckets = mats.map((mat, mIdx) => ({
        sites: midRiseSites.filter((_, idx) => idx % mats.length === mIdx),
        mat
      }));

      for (const { sites, mat } of buckets) {
        if (!sites.length) continue;
        const bodies = new THREE.InstancedMesh(boxGeo, mat, sites.length);
        const roofs = new THREE.InstancedMesh(roofGeo, materials.bldgDarkTrim, sites.length);
        bodies.frustumCulled = false;
        roofs.frustumCulled = false;
        sites.forEach((s, idx) => {
          dummy.position.set(s.pos.x, s.pos.y + 7 * s.sy, s.pos.z);
          dummy.rotation.set(0, s.rotY, 0);
          dummy.scale.set(s.sx, s.sy, s.sz);
          dummy.updateMatrix();
          bodies.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(s.pos.x, s.pos.y + 14 * s.sy + 0.3, s.pos.z);
          dummy.scale.set(s.sx, 1, s.sz);
          dummy.updateMatrix();
          roofs.setMatrixAt(idx, dummy.matrix);
        });
        bodies.receiveShadow = true;
        this.sceneryGroup.add(bodies, roofs);
      }
    }

    // 2. Deeper skyline towers (charcoal-bronze, warm limestone & slate-glass, batched)
    if (towerSites.length > 0) {
      const towerGeo = new THREE.BoxGeometry(13, 30, 12);
      const crownGeo = new THREE.BoxGeometry(11, 1.4, 10);
      const bronzeTowerMat = makeFacadeMat('#4a433d', '#2b2623', '#1e293b', 6, 10, true);
      const stoneTowerMat = makeFacadeMat('#d1c7b7', '#9e9484', '#263646', 6, 10, false);
      const slateTowerMat = makeFacadeMat('#364152', '#1e293b', '#334e68', 6, 10, true);
      const towerBuckets = [
        { sites: towerSites.filter((_, idx) => idx % 3 === 0), mat: bronzeTowerMat },
        { sites: towerSites.filter((_, idx) => idx % 3 === 1), mat: stoneTowerMat },
        { sites: towerSites.filter((_, idx) => idx % 3 === 2), mat: slateTowerMat }
      ];

      for (const { sites, mat } of towerBuckets) {
        if (!sites.length) continue;
        const towers = new THREE.InstancedMesh(towerGeo, mat, sites.length);
        const crowns = new THREE.InstancedMesh(crownGeo, materials.bldgDarkTrim, sites.length);
        towers.frustumCulled = false;
        crowns.frustumCulled = false;
        sites.forEach((s, idx) => {
          dummy.position.set(s.pos.x, s.pos.y + 15 * s.sy, s.pos.z);
          dummy.rotation.set(0, s.rotY, 0);
          dummy.scale.set(s.sx, s.sy, s.sz);
          dummy.updateMatrix();
          towers.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(s.pos.x, s.pos.y + 30 * s.sy + 0.7, s.pos.z);
          dummy.scale.set(s.sx, 1, s.sz);
          dummy.updateMatrix();
          crowns.setMatrixAt(idx, dummy.matrix);
        });
        this.sceneryGroup.add(towers, crowns);
      }
    }

    // 3. Neighborhood corrugated-roof houses (batched)
    if (houseSites.length > 0) {
      const hBodyGeo = new THREE.BoxGeometry(9, 4.2, 8);
      const hRoofGeo = new THREE.ConeGeometry(6.6, 2.2, 4);
      const hBodies = new THREE.InstancedMesh(hBodyGeo, materials.bldgStuccoCream, houseSites.length);
      const hRoofs = new THREE.InstancedMesh(hRoofGeo, materials.bldgRoofRed, houseSites.length);
      hBodies.frustumCulled = false;
      hRoofs.frustumCulled = false;
      houseSites.forEach((s, idx) => {
        dummy.position.set(s.pos.x, s.pos.y + 2.1 * s.sy, s.pos.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.set(s.sx, s.sy, s.sz);
        dummy.updateMatrix();
        hBodies.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(s.pos.x, s.pos.y + 4.2 * s.sy + 1.1, s.pos.z);
        dummy.rotation.set(0, s.rotY + Math.PI / 4, 0);
        dummy.scale.set(s.sx, 1, s.sz);
        dummy.updateMatrix();
        hRoofs.setMatrixAt(idx, dummy.matrix);
      });
      this.sceneryGroup.add(hBodies, hRoofs);
    }
  }

  private buildIntersectionCrossroads(road: RoadManager) {
    // Procedural 2-lane city street texture matching main road asphalt & white lane markings
    const makeStreetTex = (repeatY: number) => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#60605c';
      ctx.fillRect(0, 0, 256, 256);

      // Tire wear tracks matching main road
      ctx.fillStyle = 'rgba(20, 18, 16, 0.22)';
      ctx.fillRect(46, 0, 32, 256);
      ctx.fillRect(178, 0, 32, 256);

      // Asphalt aggregate grain
      for (let i = 0; i < 1200; i++) {
        const gx = (Math.sin(i * 12.9898) * 43758.5453) % 1;
        const gy = (Math.sin(i * 78.233) * 43758.5453) % 1;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.14)';
        ctx.fillRect(Math.abs(gx) * 256, Math.abs(gy) * 256, 2, 2);
      }

      // White edge lines & dashed center lane marking matching main road (#d7d4c7)
      ctx.fillStyle = 'rgba(215, 212, 199, 0.85)';
      ctx.fillRect(4, 0, 3, 256);
      ctx.fillRect(249, 0, 3, 256);
      ctx.fillRect(126, 16, 4, 112);

      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(1, repeatY);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    const crossStreetMat = new THREE.MeshStandardMaterial({
      map: makeStreetTex(28),
      roughness: 0.78,
      metalness: 0,
      side: THREE.DoubleSide
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      color: 0x8a7859,
      roughness: 0.95,
      side: THREE.DoubleSide
    });

    const crossRoadGeo = new THREE.PlaneGeometry(16.0, 496.0);
    crossRoadGeo.rotateX(-Math.PI / 2);
    // Solid 3D sidewalk & roadbed slab (1.4m deep) so cross-streets never float above the terrain
    const sidewalkGeo = new THREE.BoxGeometry(21.0, 1.4, 496.0);

    const addCrossroadAt = (pos: THREE.Vector3, normal: THREE.Vector3) => {
      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, sidewalkMat);
      sidewalkMesh.position.copy(pos);
      sidewalkMesh.position.y -= 0.642; // top face at pos.y + 0.058, base buried at pos.y - 1.342
      sidewalkMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
      this.roadGroup.add(sidewalkMesh);

      const crossRoadMesh = new THREE.Mesh(crossRoadGeo, crossStreetMat);
      crossRoadMesh.position.copy(pos);
      crossRoadMesh.position.y += 0.074;
      crossRoadMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
      this.roadGroup.add(crossRoadMesh);
    };

    for (const inter of road.intersections) {
      const pt = this.getPointAtZ(inter.zStopLine + ROAD.SEGMENT_LENGTH * 2);
      addCrossroadAt(pt.pos, pt.normal);
    }

    // Add district cross-streets every 36 segments connecting all parallel city avenues
    for (let i = 36; i < this.spinePoints.length - 10; i += 36) {
      if (road.intersections.some(inter => Math.abs(inter.segmentIndex - i) <= 8)) continue;
      addCrossroadAt(this.spinePoints[i], this.spineNormals[i]);
    }

    // Build 4 parallel city avenues (-240m, -120m, +120m, +240m) with textured asphalt + sidewalks
    this.avenuePoints = [];
    const aveMat = new THREE.MeshStandardMaterial({
      map: makeStreetTex(1),
      roughness: 0.78,
      metalness: 0,
      side: THREE.DoubleSide
    });
    const step = 4;

    for (const offsetM of this.avenueOffsets) {
      const pts: THREE.Vector3[] = [];
      const roadPos: number[] = [];
      const roadUVs: number[] = [];
      const roadIdx: number[] = [];
      const walkPos: number[] = [];
      const walkIdx: number[] = [];

      for (let i = 0; i < this.spinePoints.length; i += step) {
        const pt = this.spinePoints[i].clone().addScaledVector(this.spineNormals[i], offsetM);
        pts.push(pt);
        const nm = this.spineNormals[i];
        const yRoad = pt.y + 0.072;
        const yWalk = pt.y + 0.054;
        const vCoord = i * 0.12;

        const vBase = (pts.length - 1) * 2;
        roadPos.push(pt.x - nm.x * 7.8, yRoad, pt.z - nm.z * 7.8);
        roadPos.push(pt.x + nm.x * 7.8, yRoad, pt.z + nm.z * 7.8);
        roadUVs.push(0, vCoord, 1, vCoord);

        // 4 vertices per cross-section: outer-left skirt (-1.3m), sidewalk-left, sidewalk-right, outer-right skirt (-1.3m)
        const wBase = (pts.length - 1) * 4;
        const ySkirt = pt.y - 1.3;
        walkPos.push(pt.x - nm.x * 12.2, ySkirt, pt.z - nm.z * 12.2);
        walkPos.push(pt.x - nm.x * 10.3, yWalk, pt.z - nm.z * 10.3);
        walkPos.push(pt.x + nm.x * 10.3, yWalk, pt.z + nm.z * 10.3);
        walkPos.push(pt.x + nm.x * 12.2, ySkirt, pt.z + nm.z * 12.2);

        if (pts.length > 1) {
          const p = vBase - 2;
          roadIdx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
          const wp = wBase - 4;
          for (let s = 0; s < 3; s++) {
            const a = wp + s, b = wp + s + 1, c = wp + 4 + s, d = wp + 4 + s + 1;
            walkIdx.push(a, b, c, b, d, c);
          }
        }
      }
      this.avenuePoints.push(pts);

      const wGeo = new THREE.BufferGeometry();
      wGeo.setAttribute('position', new THREE.Float32BufferAttribute(walkPos, 3));
      wGeo.setIndex(walkIdx);
      wGeo.computeVertexNormals();
      this.roadGroup.add(new THREE.Mesh(wGeo, sidewalkMat));

      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
      rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUVs, 2));
      rGeo.setIndex(roadIdx);
      rGeo.computeVertexNormals();
      this.roadGroup.add(new THREE.Mesh(rGeo, aveMat));
    }
  }

  private buildCrossTraffic(road: RoadManager) {
    for (const inter of road.intersections) {
      for (const cv of inter.crossTrafficVehicles) {
        const model = cv.type === 'LADA' ? createLada3D(false) : cv.type === 'BAJAJ' ? createBajaj3D(false) : cv.type === 'MINIBUS' ? createMinibus3D(false) : createIsuzu3D(false);
        cv.mesh3d = model.group;
        this.entitiesGroup.add(model.group);
      }
    }
  }

  private buildTrackEntities(road: RoadManager) {
    type InstancedPropType =
      | 'SCENERY_LAMP'
      | 'SCENERY_EUCALYPTUS'
      | 'SCENERY_ACACIA'
      | 'SCENERY_PALM'
      | 'SCENERY_SHRUB'
      | 'SCENERY_LITTER_BIN';

    const instancedSites: Record<InstancedPropType, { pos: THREE.Vector3; quat: THREE.Quaternion }[]> = {
      SCENERY_LAMP: [],
      SCENERY_EUCALYPTUS: [],
      SCENERY_ACACIA: [],
      SCENERY_PALM: [],
      SCENERY_SHRUB: [],
      SCENERY_LITTER_BIN: []
    };

    for (let i = 0; i < road.segments.length; i++) {
      const seg = road.segments[i];

      // Spawn directional lane arrows preceding intersections
      if (seg.hasLaneArrows) {
        [-0.65, 0, 0.65].forEach((laneOffset, idx) => {
          const dir = idx === 0 ? 'LEFT' : idx === 1 ? 'STRAIGHT' : 'RIGHT';
          const arrowMesh = createLaneArrowMesh3D(dir);
          const z = seg.p1.z + 100;
          const { pos, tangent, normal } = this.getPointAtZ(z);
          const arrowPos = pos.clone().addScaledVector(normal, laneOffset * 9.0);
          arrowPos.y += 0.08;
          arrowMesh.position.copy(arrowPos);
          arrowMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
          this.roadGroup.add(arrowMesh);
        });
      }

      const onCrossCorridor =
        (i >= 20 && Math.min(i % 36, 36 - (i % 36)) <= 4) ||
        road.intersections.some(inter => Math.abs(inter.segmentIndex - i) <= 6);

      for (const sprite of seg.sprites) {
        if (onCrossCorridor && typeof sprite.type === 'string' && sprite.type.startsWith('SCENERY_')) {
          continue;
        }

        if (sprite.type in instancedSites) {
          const spriteZ = seg.p1.z + (sprite.zOffset || 0);
          const { pos, tangent, normal } = this.getPointAtZ(spriteZ);
          const worldPos = pos.clone().addScaledVector(normal, sprite.offset * 9.0);
          worldPos.y += 0.04;
          const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
          instancedSites[sprite.type as InstancedPropType].push({ pos: worldPos, quat });
        }
      }
    }

    // Pre-populate off-road ring-buffered InstancedMesh pools & starting 5 chunks
    this.initOffroadInstancedPool();
    const totalChunks = Math.ceil(road.segments.length / this.CHUNK_SIZE);
    for (let c = 0; c < Math.min(5, totalChunks); c++) {
      this.populateChunk(c, road);
    }

    // Batch repeated trees, lamps, shrubs & bins into InstancedMesh draw calls
    const propBuilders: Record<InstancedPropType, { build: () => THREE.Group; shadow: boolean }> = {
      SCENERY_LAMP: { build: createStreetLamp3D, shadow: true },
      SCENERY_EUCALYPTUS: { build: createEucalyptusTree3D, shadow: true },
      SCENERY_ACACIA: { build: createAcaciaTree3D, shadow: true },
      SCENERY_PALM: { build: createPalmTree3D, shadow: true },
      SCENERY_SHRUB: { build: createShrub3D, shadow: false },
      SCENERY_LITTER_BIN: { build: createLitterBin3D, shadow: false }
    };

    const parentMat = new THREE.Matrix4();
    const childMat = new THREE.Matrix4();
    const finalMat = new THREE.Matrix4();
    const unitScale = new THREE.Vector3(1, 1, 1);

    (Object.keys(instancedSites) as InstancedPropType[]).forEach(type => {
      const sites = instancedSites[type];
      if (!sites.length) return;
      const { build, shadow } = propBuilders[type];
      const template = build();
      template.updateMatrixWorld(true);

      template.traverse(obj => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const inst = new THREE.InstancedMesh(m.geometry, m.material, sites.length);
          inst.castShadow = shadow && m.castShadow;
          inst.receiveShadow = m.receiveShadow;
          childMat.copy(m.matrixWorld);
          for (let idx = 0; idx < sites.length; idx++) {
            parentMat.compose(sites[idx].pos, sites[idx].quat, unitScale);
            finalMat.multiplyMatrices(parentMat, childMat);
            inst.setMatrixAt(idx, finalMat);
          }
          inst.instanceMatrix.needsUpdate = true;
          this.sceneryGroup.add(inst);
        }
      });
    });
  }

  private acquireSpriteMesh(sprite: SpriteInstance, road: RoadManager): THREE.Object3D | null {
    const pool = this.meshPool.get(sprite.type);
    if (pool && pool.length > 0) {
      const reused = pool.pop()!;
      reused.visible = true;
      return reused;
    }
    const created = this.instantiateSpriteMesh(sprite, road);
    if (created) {
      created.userData.canCastShadow =
        sprite.type.startsWith('TRAFFIC_') ||
        sprite.type.startsWith('SCENERY_BUILDING_') ||
        sprite.type === 'SCENERY_ETHIO_GATE' ||
        sprite.type === 'CHECKPOINT_GATE';
    }
    return created;
  }

  private initOffroadInstancedPool() {
    const specs: { build: () => THREE.Group; capacity: number; shadow: boolean }[] = [
      { build: createEucalyptusTree3D, capacity: 160, shadow: true },
      { build: createShrub3D, capacity: 240, shadow: false },
      { build: createRock3D, capacity: 160, shadow: false },
      { build: createFence3D, capacity: 100, shadow: false },
      { build: createSmallHouse3D, capacity: 64, shadow: true }
    ];
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

    this.offroadRing = specs.map(({ build, capacity, shadow }) => {
      const tpl = build();
      tpl.updateMatrixWorld(true);
      const meshes: THREE.InstancedMesh[] = [];
      const childMats: THREE.Matrix4[] = [];
      tpl.traverse(obj => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const inst = new THREE.InstancedMesh(m.geometry, m.material, capacity);
          inst.frustumCulled = false;
          inst.castShadow = shadow && m.castShadow;
          inst.receiveShadow = m.receiveShadow;
          for (let i = 0; i < capacity; i++) inst.setMatrixAt(i, zeroMat);
          inst.instanceMatrix.needsUpdate = true;
          meshes.push(inst);
          childMats.push(m.matrixWorld.clone());
          this.sceneryGroup.add(inst);
        }
      });
      return { meshes, childMats, cursor: 0, capacity };
    });
  }

  private pushOffroadInstance(kindIdx: number, pos: THREE.Vector3, rotY: number, scale: number) {
    const ring = this.offroadRing[kindIdx];
    if (!ring) return;
    const slot = ring.cursor % ring.capacity;
    ring.cursor++;

    const parent = new THREE.Matrix4();
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    parent.compose(pos, quat, new THREE.Vector3(scale, scale, scale));
    const finalMat = new THREE.Matrix4();

    for (let i = 0; i < ring.meshes.length; i++) {
      finalMat.multiplyMatrices(parent, ring.childMats[i]);
      ring.meshes[i].setMatrixAt(slot, finalMat);
      ring.meshes[i].instanceMatrix.needsUpdate = true;
    }
  }

  private streamOffroadChunk(chunkIdx: number, road: RoadManager) {
    if (this.offroadRing.length === 0) return;
    const start = chunkIdx * this.CHUNK_SIZE;
    const end = Math.min(this.spinePoints.length, start + this.CHUNK_SIZE);
    const hash = (a: number, b: number) => {
      const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };

    for (let i = start; i < end; i += 2) {
      if (i < 6 || i >= this.spinePoints.length - 6) continue;
      if (i >= 20 && Math.min(i % 36, 36 - (i % 36)) <= 4) continue;
      if (road.intersections.some(inter => Math.abs(inter.segmentIndex - i) <= 6)) continue;

      const pt = this.spinePoints[i];
      const nm = this.spineNormals[i];
      const tang = this.spineTangents[i];
      const roadAngle = Math.atan2(tang.x, tang.z);

      for (const side of [-1, 1]) {
        const r1 = hash(i, side * 13);
        const r2 = hash(i + 7, side * 29);
        const r3 = hash(i + 19, side * 41);

        // Denser near road (17m..44m), sparser further out (44m..108m)
        const nearBand = r1 < 0.65;
        const distM = nearBand ? (17 + r2 * 27) : (44 + r2 * 64);
        // Avoid overlapping parallel avenues at ±120m
        if (distM > 106) continue;

        const worldPos = pt.clone().addScaledVector(nm, side * distM);
        worldPos.y -= 0.03;

        if (r3 < 0.28) {
          this.pushOffroadInstance(0, worldPos, r1 * Math.PI * 2, 0.85 + r2 * 0.45); // Eucalyptus
        } else if (r3 < 0.56) {
          this.pushOffroadInstance(1, worldPos, r1 * Math.PI * 2, 0.8 + r2 * 0.6); // Shrub
        } else if (r3 < 0.78) {
          this.pushOffroadInstance(2, worldPos, r1 * Math.PI * 2, 0.7 + r2 * 0.9); // Rock
        } else if (r3 < 0.91 && nearBand) {
          this.pushOffroadInstance(3, worldPos, roadAngle, 1.0); // Fence parallel to road
        } else if (r3 >= 0.91) {
          this.pushOffroadInstance(4, worldPos, roadAngle + (side > 0 ? -Math.PI / 2 : Math.PI / 2), 0.95 + r2 * 0.25); // Small house
        }
      }
    }
  }

  private populateChunk(chunkIdx: number, road: RoadManager) {
    if (this.loadedChunks.has(chunkIdx)) return;
    this.loadedChunks.add(chunkIdx);
    this.streamOffroadChunk(chunkIdx, road);
    const start = chunkIdx * this.CHUNK_SIZE;
    const end = Math.min(road.segments.length, start + this.CHUNK_SIZE);

    for (let i = start; i < end; i++) {
      const seg = road.segments[i];
      const onCrossCorridor =
        (i >= 20 && Math.min(i % 36, 36 - (i % 36)) <= 4) ||
        road.intersections.some(inter => Math.abs(inter.segmentIndex - i) <= 6);

      for (const sprite of seg.sprites) {
        if (sprite.collected || sprite.mesh3d) continue;
        if (onCrossCorridor && typeof sprite.type === 'string' && sprite.type.startsWith('SCENERY_')) {
          sprite.collected = true;
          continue;
        }
        if (
          sprite.type === 'SCENERY_LAMP' ||
          sprite.type === 'SCENERY_EUCALYPTUS' ||
          sprite.type === 'SCENERY_ACACIA' ||
          sprite.type === 'SCENERY_PALM' ||
          sprite.type === 'SCENERY_SHRUB' ||
          sprite.type === 'SCENERY_LITTER_BIN'
        ) {
          continue;
        }
        const meshData = this.acquireSpriteMesh(sprite, road);
        if (meshData) {
          sprite.mesh3d = meshData;
          this.entitiesGroup.add(meshData);
        }
      }
    }
  }

  private releaseChunk(chunkIdx: number, road: RoadManager) {
    if (!this.loadedChunks.delete(chunkIdx)) return;
    const start = chunkIdx * this.CHUNK_SIZE;
    const end = Math.min(road.segments.length, start + this.CHUNK_SIZE);

    for (let i = start; i < end; i++) {
      const seg = road.segments[i];
      for (const sprite of seg.sprites) {
        const mesh = sprite.mesh3d as THREE.Object3D | undefined;
        if (!mesh) continue;
        mesh.visible = false;
        this.entitiesGroup.remove(mesh);
        let pool = this.meshPool.get(sprite.type);
        if (!pool) {
          pool = [];
          this.meshPool.set(sprite.type, pool);
        }
        if (pool.length < 48) {
          pool.push(mesh);
        }
        sprite.mesh3d = undefined;
      }
    }
  }

  private instantiateSpriteMesh(sprite: SpriteInstance, road: RoadManager): THREE.Object3D | null {
    switch (sprite.type) {
      case 'TRAFFIC_MINIBUS': {
        const v = createMinibus3D(false);
        v.group.userData.vehicleModel = v;
        return v.group;
      }
      case 'TRAFFIC_LADA': {
        const v = createLada3D(false);
        v.group.userData.vehicleModel = v;
        return v.group;
      }
      case 'TRAFFIC_BAJAJ': {
        const v = createBajaj3D(false);
        v.group.userData.vehicleModel = v;
        return v.group;
      }
      case 'TRAFFIC_YELLOW_TAXI': {
        const v = createYellowTaxi3D(false);
        v.group.userData.vehicleModel = v;
        return v.group;
      }
      case 'TRAFFIC_ISUZU': {
        const v = createIsuzu3D(false);
        v.group.userData.vehicleModel = v;
        return v.group;
      }
      case 'TRAFFIC_EV': {
        const v = createEV3D();
        v.group.userData.vehicleModel = v;
        return v.group;
      }
      case 'TRAFFIC_BUS': {
        const v = createElectricBus3D();
        v.group.userData.vehicleModel = v;
        return v.group;
      }
      case 'TRAFFIC_POLICE': {
        const v = createPolice3D(false);
        v.group.userData.vehicleModel = v;
        if (v.policeStrobeRed && v.policeStrobeBlue) {
          this.policeLights.push({ red: v.policeStrobeRed, blue: v.policeStrobeBlue });
        }
        return v.group;
      }
      case 'TRAFFIC_LIGHT_GANTRY': {
        const gantry = createTrafficLightGantry3D();
        const tag = sprite.tag;
        if (tag && tag.startsWith('intersection_')) {
          const idx = parseInt(tag.split('_')[1], 10);
          const inter = road.intersections[idx];
          if (inter) {
            inter.gantryModel = gantry;
            gantry.setState(inter.lightState);
          }
        }
        return gantry.group;
      }
      case 'INTERSECTION_ARROW_STRAIGHT':
        return createLaneArrowMesh3D('STRAIGHT');
      case 'INTERSECTION_ARROW_LEFT':
        return createLaneArrowMesh3D('LEFT');
      case 'INTERSECTION_ARROW_RIGHT':
        return createLaneArrowMesh3D('RIGHT');
      case 'OBSTACLE_POTHOLE':
        return createPothole3D();
      case 'ITEM_BIRR':
        return createBirrCoin3D();
      case 'ITEM_BUNNA':
        return createBunnaJebena3D();
      case 'ITEM_FUEL':
        return createFuelCan3D();
      case 'PASSENGER':
        return createPassenger3D('passenger');
      case 'SCENERY_ZEBRA_PEDESTRIAN':
        return createPassenger3D('pedestrian');
      case 'SCENERY_POLICE_CONE':
        return createPoliceCone3D();
      case 'SCENERY_RADAR_SIGN':
      case 'SCENERY_TAXI_SIGN':
        return createTaxiSign3D();
      case 'SCENERY_ACACIA':
        return createAcaciaTree3D();
      case 'SCENERY_EUCALYPTUS':
        return createEucalyptusTree3D();
      case 'SCENERY_PALM':
        return createPalmTree3D();
      case 'SCENERY_SHRUB':
        return createShrub3D();
      case 'SCENERY_LITTER_BIN':
        return createLitterBin3D();
      case 'SCENERY_LAMP':
        return createStreetLamp3D();
      case 'SCENERY_BILLBOARD':
        return createBillboard3D();
      case 'SCENERY_BUILDING_APARTMENT': {
        const b = createBuilding3D('APARTMENT');
        b.userData.isBuilding = true;
        return b;
      }
      case 'SCENERY_BUILDING_SHOP': {
        const b = createBuilding3D('SHOP');
        b.userData.isBuilding = true;
        return b;
      }
      case 'SCENERY_BUILDING_TOWER': {
        const b = createBuilding3D('TOWER');
        b.userData.isBuilding = true;
        return b;
      }
      case 'SCENERY_BUILDING_HOUSE': {
        const b = createBuilding3D('HOUSE');
        b.userData.isBuilding = true;
        return b;
      }
      case 'SCENERY_ETHIO_GATE':
        return createCheckpointGate3D('WELCOME');
      case 'CHECKPOINT_GATE':
        return createCheckpointGate3D('FINISH');
      default:
        return null;
    }
  }

  public updateEntities(road: RoadManager, dt: number, playerZ: number) {
    const totalTrackZ = road.trackLength;
    const now = Date.now();

    // Stream city chunks around player: recycle behind, queue ahead, build at most 1 chunk per frame
    const totalChunks = Math.ceil(road.segments.length / this.CHUNK_SIZE);
    if (totalChunks > 0) {
      const playerSeg = Math.max(0, Math.floor(playerZ / ROAD.SEGMENT_LENGTH));
      const playerChunk = Math.floor(playerSeg / this.CHUNK_SIZE);
      const minKeep = Math.max(0, playerChunk - 4);
      const maxKeep = Math.min(totalChunks - 1, playerChunk + 11);

      for (const c of Array.from(this.loadedChunks)) {
        if (c < minKeep || c > maxKeep) {
          this.releaseChunk(c, road);
        }
      }
      for (let c = minKeep; c <= maxKeep; c++) {
        if (!this.loadedChunks.has(c) && !this.pendingChunks.includes(c)) {
          this.pendingChunks.push(c);
        }
      }
      // Ensure immediate chunks around player are always populated; stream outer chunks 1 per frame
      for (let c = Math.max(minKeep, playerChunk - 1); c <= Math.min(maxKeep, playerChunk + 2); c++) {
        if (!this.loadedChunks.has(c)) {
          this.populateChunk(c, road);
        }
      }
      if (this.pendingChunks.length > 0) {
        this.pendingChunks.sort((a, b) => Math.abs(a - playerChunk) - Math.abs(b - playerChunk));
        const nextChunk = this.pendingChunks.shift()!;
        if (nextChunk >= minKeep && nextChunk <= maxKeep && !this.loadedChunks.has(nextChunk)) {
          this.populateChunk(nextChunk, road);
        }
      }
    }

    // Alternate Police Strobes
    const redOn = now % 300 < 150;
    for (const pl of this.policeLights) {
      pl.red.intensity = redOn ? 7.0 : 0.2;
      pl.blue.intensity = redOn ? 0.2 : 7.0;
    }

    // Animate rigged GLB human characters (Idle / Walk)
    updateHumanAnimations(dt);

    // Animate Blue & White Addis LRT Trams along the elevated viaduct
    for (const tram of this.lrtTrams) {
      tram.trackZ = (tram.trackZ + tram.dir * tram.speed * dt + totalTrackZ) % totalTrackZ;
      let dist = tram.trackZ - playerZ;
      if (dist < -totalTrackZ / 2) dist += totalTrackZ;
      if (dist > totalTrackZ / 2) dist -= totalTrackZ;
      if (dist < -3500 || dist > 6500) {
        tram.mesh.visible = false;
        continue;
      }
      tram.mesh.visible = true;
      const { pos, tangent, normal } = this.getPointAtZ(tram.trackZ);
      tram.mesh.position.copy(pos).addScaledVector(normal, tram.laneOffset);
      tram.mesh.position.y = 6.96;
      const dirVec = tram.dir > 0 ? tangent : tangent.clone().negate();
      tram.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirVec);
    }

    // Animate overhead cross-city Addis LRT trams passing above the road
    for (const ct of this.crossLrtTrams) {
      ct.progress = (ct.progress + ct.speed * dt) % ct.span;
      ct.mesh.position.x = -ct.span / 2 + ct.progress;
    }

    // Move at-grade passenger trains along the parallel railway corridor
    for (const gt of this.groundTrains) {
      gt.trackZ = (gt.trackZ + gt.speed * dt) % totalTrackZ;
      let dist = gt.trackZ - playerZ;
      if (dist < -totalTrackZ / 2) dist += totalTrackZ;
      if (dist > totalTrackZ / 2) dist -= totalTrackZ;
      if (dist < -3500 || dist > 6500) {
        gt.mesh.visible = false;
        continue;
      }
      gt.mesh.visible = true;
      const { pos, tangent, normal } = this.getPointAtZ(gt.trackZ);
      gt.mesh.position.copy(pos).addScaledVector(normal, -19.5);
      gt.mesh.position.y += 0.25;
      gt.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
    }

    // Move 3D cyclists along the red bicycle lanes & spin their wheels
    for (const c of this.bikeCyclists) {
      c.trackZ = (c.trackZ + c.side * c.speed * dt + totalTrackZ) % totalTrackZ;
      let dist = c.trackZ - playerZ;
      if (dist < -totalTrackZ / 2) dist += totalTrackZ;
      if (dist > totalTrackZ / 2) dist -= totalTrackZ;
      if (dist < -2500 || dist > 5000) {
        c.mesh.visible = false;
        continue;
      }
      c.mesh.visible = true;
      const { pos, tangent, normal } = this.getPointAtZ(c.trackZ);
      c.mesh.position.copy(pos).addScaledVector(normal, c.side * 10.55);
      c.mesh.position.y += 0.02;
      c.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), c.side > 0 ? tangent : tangent.clone().negate());
      for (const w of c.wheels) {
        w.rotation.x += dt * 10.5;
      }
    }

    // Move 3D sidewalk pedestrians along both walkways (tightly culled to keep rigged GLB draw calls low)
    let visibleWalkers = 0;
    for (const w of this.sidewalkWalkers) {
      w.trackZ = (w.trackZ + w.dir * w.speed * dt + totalTrackZ) % totalTrackZ;
      let dist = w.trackZ - playerZ;
      if (dist < -totalTrackZ / 2) dist += totalTrackZ;
      if (dist > totalTrackZ / 2) dist -= totalTrackZ;
      if (dist < -1800 || dist > 4800 || visibleWalkers >= 12) {
        w.mesh.visible = false;
        continue;
      }
      visibleWalkers++;
      w.mesh.visible = true;
      const { pos, tangent, normal } = this.getPointAtZ(w.trackZ);
      w.mesh.position.copy(pos).addScaledVector(normal, w.side * w.lat);
      w.mesh.position.y += 0.02;
      w.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), w.dir > 0 ? tangent : tangent.clone().negate());
    }

    // Update Intersections & Cross-Traffic Vehicles
    for (const inter of road.intersections) {
      if (inter.gantryModel && inter.gantryModel.setState) {
        inter.gantryModel.setState(inter.lightState);
      }

      const pt = this.getPointAtZ(inter.zStopLine + ROAD.SEGMENT_LENGTH * 2);
      const isNearPlayer = Math.abs(inter.zStopLine - playerZ) < 18000;

      for (const cv of inter.crossTrafficVehicles) {
        if (!cv.mesh3d) continue;

        if (!isNearPlayer) {
          cv.mesh3d.visible = false;
          continue;
        }

        cv.mesh3d.visible = true;

        const crossPos = pt.pos.clone()
          .addScaledVector(pt.normal, cv.crossX)
          .addScaledVector(pt.tangent, cv.laneZ);
        crossPos.y += 0.09;
        cv.mesh3d.position.copy(crossPos);

        const crossDir = pt.normal.clone().multiplyScalar(cv.direction);
        cv.mesh3d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), crossDir);
      }
    }

    const segments = road.segments;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      for (const sprite of seg.sprites) {
        if (sprite.collected) {
          if (sprite.mesh3d) (sprite.mesh3d as THREE.Object3D).visible = false;
          continue;
        }

        const spriteZ = seg.p1.z + (sprite.zOffset || 0);

        // Distance relative to player
        let dist = spriteZ - playerZ;
        if (dist < -totalTrackZ / 2) dist += totalTrackZ;
        if (dist > totalTrackZ / 2) dist -= totalTrackZ;

        const isBuilding = typeof sprite.type === 'string' && sprite.type.startsWith('SCENERY_BUILDING_');
        const maxDrawDist = isBuilding ? 14000 : 12000;
        const minDrawDist = isBuilding ? -5000 : -3500;

        if (dist < minDrawDist || dist > maxDrawDist) {
          if (sprite.mesh3d) (sprite.mesh3d as THREE.Object3D).visible = false;
          continue;
        }

        // Ensure moving traffic (or any visible non-instanced sprite) always has an active 3D mesh
        let mesh = sprite.mesh3d as THREE.Object3D | undefined;
        if (!mesh) {
          if (
            sprite.type === 'SCENERY_LAMP' ||
            sprite.type === 'SCENERY_EUCALYPTUS' ||
            sprite.type === 'SCENERY_ACACIA' ||
            sprite.type === 'SCENERY_PALM' ||
            sprite.type === 'SCENERY_SHRUB' ||
            sprite.type === 'SCENERY_LITTER_BIN'
          ) {
            continue;
          }
          const acquired = this.acquireSpriteMesh(sprite, road);
          if (!acquired) continue;
          sprite.mesh3d = acquired;
          this.entitiesGroup.add(acquired);
          mesh = acquired;
        }

        mesh.visible = true;

        // Only cast shadows from nearby traffic and large nearby objects inside the shadow frustum
        if (mesh.userData.canCastShadow) {
          const shouldShadow = dist > -1200 && dist < 2400;
          if (mesh.userData.lastCastShadow !== shouldShadow) {
            mesh.userData.lastCastShadow = shouldShadow;
            mesh.traverse(obj => {
              if ((obj as THREE.Mesh).isMesh) {
                obj.castShadow = shouldShadow;
              }
            });
          }
        }

        const { pos, tangent, normal } = this.getPointAtZ(spriteZ);
        const worldPos = pos.clone().addScaledVector(normal, sprite.offset * 9.0);

        // Align mesh orientation with track tangent (face oncoming vehicles 180° towards player)
        const meshDir = sprite.isOncoming ? tangent.clone().negate() : tangent;
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), meshDir);
        if (mesh.userData.isBuilding) {
          mesh.rotation.set(0, Math.atan2(-normal.x * sprite.offset, -normal.z * sprite.offset), 0);
        }

        // Racing Limits: Traffic Turn Signal Blinker & Hazard Animation
        const vModel = mesh.userData?.vehicleModel as Vehicle3DModel | undefined;
        if (vModel) {
          const blinkPhase = Math.floor(now / 160) % 2 === 0;
          const leftOn = (sprite.blinkerState === 'left' || sprite.isYielding) && blinkPhase;
          const rightOn = (sprite.blinkerState === 'right' || sprite.isYielding) && blinkPhase;

          if (vModel.leftBlinkers) {
            for (const b of vModel.leftBlinkers) {
              b.material = leftOn ? materials.blinkerAmberOn : materials.blinkerAmberOff;
            }
          }
          if (vModel.rightBlinkers) {
            for (const b of vModel.rightBlinkers) {
              b.material = rightOn ? materials.blinkerAmberOn : materials.blinkerAmberOff;
            }
          }
          if (vModel.taillights) {
            const tlMat = sprite.isYielding ? materials.taillightBraking : materials.taillight;
            for (const tl of vModel.taillights) {
              tl.material = tlMat;
            }
          }
          if (vModel.wheels && sprite.speed) {
            const spinDelta = dt * sprite.speed * 0.005;
            for (const w of vModel.wheels) {
              w.rotation.x += spinDelta;
            }
          }
        }

        if (sprite.type === 'ITEM_BIRR') {
          worldPos.y += 0.45;
          mesh.position.copy(worldPos);
          mesh.rotateY(now * 0.004);
        } else if (sprite.type === 'ITEM_BUNNA') {
          worldPos.y += 0.35 + Math.sin((spriteZ + now * 0.006)) * 0.12;
          mesh.position.copy(worldPos);
          mesh.rotateY(now * 0.002);
        } else if (sprite.type === 'ITEM_FUEL') {
          worldPos.y += 0.35 + Math.cos((spriteZ + now * 0.005)) * 0.1;
          mesh.position.copy(worldPos);
        } else if (sprite.type === 'OBSTACLE_POTHOLE') {
          worldPos.y += 0.04;
          mesh.position.copy(worldPos);
        } else if (sprite.type === 'PASSENGER' || sprite.type.startsWith('PASSENGER_')) {
          worldPos.y += 0.02;
          mesh.position.copy(worldPos);
          const wavingArm = mesh.userData.wavingArm as THREE.Object3D | undefined;
          if (wavingArm) {
            wavingArm.rotation.z = 2.45 + Math.sin(now * 0.008 + spriteZ * 0.02) * 0.28;
          }
        } else {
          worldPos.y += 0.08;
          mesh.position.copy(worldPos);
        }
      }
    }
  }
}

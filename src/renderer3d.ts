import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { RouteStage } from './types';

export type CameraMode = 'CHASE' | 'DRIVER' | 'HOOD' | 'TOP_DOWN';
export type QualityLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface MirrorViewportRect {
  nx: number;
  ny: number;
  nw: number;
  nh: number;
}

export class Renderer3D {
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public mirrorCamera: THREE.PerspectiveCamera;
  public renderer: THREE.WebGLRenderer;
  private mirrorRenderTarget: THREE.WebGLRenderTarget;
  private mirrorQuadScene: THREE.Scene;
  private mirrorQuadCamera: THREE.OrthographicCamera;
  private pmremGenerator: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private composer: EffectComposer;
  private ssaoPass: SSAOPass;
  private bloomPass: UnrealBloomPass;
  public postFxEnabled: boolean = true;

  public ambientLight: THREE.AmbientLight;
  public hemiLight: THREE.HemisphereLight;
  public sunLight: THREE.DirectionalLight;
  public terrainMesh: THREE.Mesh;
  public skyDome: THREE.Mesh;
  public mountainRing: THREE.Mesh;
  public celestialDisc: THREE.Mesh;

  private smoothSpeedRatio: number = 0;
  private smoothCamSteerOffset: number = 0;
  private smoothCamPitch: number = 0;
  private smoothCamForward: THREE.Vector3 = new THREE.Vector3(0, 0, 1);

  public cameraMode: CameraMode = 'CHASE';

  // 3D Weather Particle System
  private rainGeometry: THREE.BufferGeometry | null = null;
  private rainStreaks: THREE.LineSegments | null = null;
  private rainCoords: Float32Array | null = null;

  private cockpitGroup: THREE.Group;
  private cockpitWheel: THREE.Group;
  private cockpitHoodMat: THREE.MeshStandardMaterial;

  // 3D Collision Impact Sparks & Flash
  private impactGeometry: THREE.BufferGeometry | null = null;
  private impactPoints: THREE.Points | null = null;
  private impactPositions: Float32Array | null = null;
  private impactColors: Float32Array | null = null;
  private impactVelocities: Float32Array | null = null;
  private impactLife: Float32Array | null = null;
  private impactMaxLife: Float32Array | null = null;
  private impactFloorY: Float32Array | null = null;
  private impactFlash: THREE.PointLight | null = null;
  private impactCursor: number = 0;

  // 3D Road Dust Trail & Braking Tire Marks (pooled for 60 FPS)
  private dustGeometry: THREE.BufferGeometry | null = null;
  private dustPositions: Float32Array | null = null;
  private dustVelocities: Float32Array | null = null;
  private dustLife: Float32Array | null = null;
  private dustMaxLife: Float32Array | null = null;
  private dustCursor: number = 0;

  private tireMarkMesh: THREE.InstancedMesh | null = null;
  private tireMarkCursor: number = 0;
  private tireMarkAges: Float32Array = new Float32Array(160);
  private tireMarkDummy: THREE.Object3D = new THREE.Object3D();
  private lastTireMarkPos: THREE.Vector3 = new THREE.Vector3(0, -999, 0);
  private lastMirrorRenderMs: number = 0;
  private lastProfileLogMs: number = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();

    // Perspective Camera: 60° FOV, shorter 420m far plane hidden smoothly by fog
    const width = Math.max(canvas.width, 900);
    const height = Math.max(canvas.height, 600);
    this.camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 420);
    this.camera.position.set(0, 4.5, -10);
    this.camera.lookAt(0, 1.2, 20);

    // Low-res Rearview Mirror Camera (256x64, throttled update rate)
    this.mirrorCamera = new THREE.PerspectiveCamera(25, 212 / 46, 0.2, 260);
    this.mirrorRenderTarget = new THREE.WebGLRenderTarget(256, 64, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter
    });
    // Flip horizontally so left/right matches an optical rearview mirror
    this.mirrorRenderTarget.texture.wrapS = THREE.RepeatWrapping;
    this.mirrorRenderTarget.texture.repeat.x = -1;
    this.mirrorRenderTarget.texture.offset.x = 1;

    this.mirrorQuadScene = new THREE.Scene();
    this.mirrorQuadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mirrorQuadGeo = new THREE.PlaneGeometry(2, 2);
    const mirrorQuadMat = new THREE.MeshBasicMaterial({
      map: this.mirrorRenderTarget.texture,
      depthTest: false,
      depthWrite: false
    });
    this.mirrorQuadScene.add(new THREE.Mesh(mirrorQuadGeo, mirrorQuadMat));

    // WebGL Renderer with High-DPI support, Soft PCF Shadows & ACES Filmic Tone Mapping
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(width, height, false);
    // Cap pixel ratio at 1.5 max (Medium default uses 1.15)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.15));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.72;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    // Post-Processing Pipeline (Half-res SSAO + Half-res Bloom; SSAO disabled by default in Medium)
    const halfW = Math.max(1, Math.floor(width / 2));
    const halfH = Math.max(1, Math.floor(height / 2));
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.ssaoPass = new SSAOPass(this.scene, this.camera, halfW, halfH);
    this.ssaoPass.kernelRadius = 10;
    this.ssaoPass.minDistance = 0.004;
    this.ssaoPass.maxDistance = 0.14;
    this.ssaoPass.enabled = false;
    this.composer.addPass(this.ssaoPass);

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(halfW, halfH), 0.18, 0.35, 1.15);
    this.composer.addPass(this.bloomPass);

    this.composer.addPass(new OutputPass());

    // Atmospheric Lighting (Hemisphere bounce + Directional Sun + Ambient fill)
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.28);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight(0xa7c7e0, 0x4f4a3b, 0.55);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.55);
    this.sunLight.position.set(55, 65, 35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 1024;
    this.sunLight.shadow.mapSize.height = 1024;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 190;
    this.sunLight.shadow.camera.left = -38;
    this.sunLight.shadow.camera.right = 38;
    this.sunLight.shadow.camera.top = 38;
    this.sunLight.shadow.camera.bottom = -38;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Massive Highland Ground Terrain (512x512 seamless organic earth, dry-grass & gravel)
    const groundCanvas = document.createElement('canvas');
    groundCanvas.width = 512;
    groundCanvas.height = 512;
    const gctx = groundCanvas.getContext('2d')!;
    gctx.fillStyle = '#7c6d4f'; // Natural Ethiopian highland earth base
    gctx.fillRect(0, 0, 512, 512);

    // Soft radial-gradient soil & dry-grass patches (wrapped seamlessly, no hard circles)
    for (let i = 0; i < 65; i++) {
      const px = (i * 157 + 29) % 512;
      const py = (i * 263 + 71) % 512;
      const r = 38 + (i % 48);
      const col =
        i % 3 === 0 ? 'rgba(138, 120, 86, 0.22)' :
        i % 3 === 1 ? 'rgba(92, 96, 62, 0.20)' :
        'rgba(104, 86, 58, 0.18)';
      for (const ox of [-512, 0, 512]) {
        for (const oy of [-512, 0, 512]) {
          const cx = px + ox;
          const cy = py + oy;
          if (cx + r < 0 || cx - r > 512 || cy + r < 0 || cy - r > 512) continue;
          const grad = gctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
          grad.addColorStop(0, col);
          grad.addColorStop(1, 'rgba(124, 109, 79, 0)');
          gctx.fillStyle = grad;
          gctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        }
      }
    }

    // Fine soil, pebble & dry-grass blade micro-texture
    for (let i = 0; i < 9000; i++) {
      const gx = (i * 103 + (i % 7) * 19) % 512;
      const gy = (i * 197 + (i % 11) * 13) % 512;
      gctx.fillStyle =
        i % 4 === 0 ? 'rgba(164, 148, 118, 0.18)' :
        i % 4 === 1 ? 'rgba(68, 60, 44, 0.20)' :
        i % 4 === 2 ? 'rgba(96, 104, 62, 0.18)' :
        'rgba(120, 102, 74, 0.16)';
      if (i % 5 === 0) {
        gctx.fillRect(gx, gy, 1, 4); // Subtle grass blade stroke
      } else {
        gctx.fillRect(gx, gy, 2, 2);
      }
    }
    const groundTex = new THREE.CanvasTexture(groundCanvas);
    groundTex.colorSpace = THREE.SRGBColorSpace;
    groundTex.wrapS = THREE.RepeatWrapping;
    groundTex.wrapT = THREE.RepeatWrapping;
    groundTex.repeat.set(95, 95);

    const terrainGeo = new THREE.PlaneGeometry(3600, 3600, 12, 12);
    terrainGeo.rotateX(-Math.PI / 2);
    const terrainMat = new THREE.MeshStandardMaterial({
      map: groundTex,
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.02
    });
    this.terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    this.terrainMesh.position.y = -1.2;
    this.terrainMesh.receiveShadow = true;
    this.scene.add(this.terrainMesh);

    // Gradient Sky Dome scaled inside 420m camera far plane
    const skyGeo = new THREE.SphereGeometry(360, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        zenith: { value: new THREE.Color() },
        mid: { value: new THREE.Color() },
        horizon: { value: new THREE.Color() },
        night: { value: 0 },
        cloudCover: { value: 0.54 },
        cloudLight: { value: new THREE.Color(0xfff7e7) },
      },
      vertexShader: `
        varying vec3 direction;
        void main() {
          direction = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }
      `,
      fragmentShader: `
        varying vec3 direction;
        uniform vec3 zenith, mid, horizon, cloudLight;
        uniform float night, cloudCover;
        float hash(vec2 p) {
          vec3 q = fract(p.xyx * .1031);
          q += dot(q, q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3. - 2. * f);
          return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
                     mix(hash(i + vec2(0,1)), hash(i + 1.), f.x), f.y);
        }
        void main() {
          vec3 d = normalize(direction);
          float h = max(d.y, 0.);
          vec3 sky = mix(horizon, mid, smoothstep(0., .30, h));
          sky = mix(sky, zenith, smoothstep(.20, .92, h));
          vec2 p = d.xz / (.12 + h) * vec2(3., 5.);
          float vapor = .56 * noise(p) + .29 * noise(p * 2.1) + .15 * noise(p * 4.3);
          float clouds = smoothstep(cloudCover, cloudCover + .19, vapor) * smoothstep(.01,.16,h);
          vec2 stars = d.xz / (1. + h) * 340.;
          float star = smoothstep(.985, 1., hash(floor(stars))) *
                       (1. - smoothstep(.03, .26, length(fract(stars) - .5)));
          sky += vec3(.72,.84,1.) * star * night * smoothstep(.02,.2,h);
          sky = mix(sky, cloudLight, clouds * .74);
          float sun = max(dot(d, normalize(vec3(280.,320.,950.))), 0.);
          sky += cloudLight * pow(sun, 96.) * .55;
          gl_FragColor = vec4(sky, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.skyDome.renderOrder = -2;
    this.scene.add(this.skyDome);
    this.updateSkyDomeColors(0x1d4ed8, 0x93c5fd, 0xdbeafe);

    // Distant Entoto Mountain Ridge Ring around Horizon (inside 420m far plane)
    const mtnSegs = 64;
    const mtnGeo = new THREE.CylinderGeometry(320, 340, 46, mtnSegs, 1, true);
    const mtnPos = mtnGeo.attributes.position;
    for (let i = 0; i < mtnPos.count; i++) {
      const y = mtnPos.getY(i);
      if (y > 0) {
        const angle = Math.atan2(mtnPos.getZ(i), mtnPos.getX(i));
        const ridge = Math.sin(angle * 7) * 10 + Math.cos(angle * 13) * 6 + Math.sin(angle * 23) * 3;
        mtnPos.setY(i, 15 + Math.max(-8, ridge));
      } else {
        mtnPos.setY(i, -14);
      }
    }
    mtnGeo.computeVertexNormals();
    const mtnMat = new THREE.MeshBasicMaterial({
      color: 0x3b6e8c,
      side: THREE.BackSide,
      fog: false
    });
    this.mountainRing = new THREE.Mesh(mtnGeo, mtnMat);
    this.scene.add(this.mountainRing);

    // Glowing Sun / Moon Disc
    const discGeo = new THREE.CircleGeometry(13, 24);
    const discMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      fog: false,
      depthWrite: false
    });
    this.celestialDisc = new THREE.Mesh(discGeo, discMat);
    this.scene.add(this.celestialDisc);

    this.initRain();
    this.initImpactEffects();
    this.cockpitGroup = new THREE.Group();
    this.cockpitWheel = new THREE.Group();
    this.cockpitHoodMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.45 });
    this.initCockpit();
    this.initRoadDustAndTireMarks();
  }

  private initRoadDustAndTireMarks() {
    // 1. Pooled 3D Dust Particles (1 draw call)
    const dustCount = 96;
    this.dustPositions = new Float32Array(dustCount * 3);
    this.dustVelocities = new Float32Array(dustCount * 3);
    this.dustLife = new Float32Array(dustCount);
    this.dustMaxLife = new Float32Array(dustCount);
    for (let i = 0; i < dustCount; i++) {
      this.dustPositions[i * 3 + 1] = -9999;
      this.dustLife[i] = 1;
      this.dustMaxLife[i] = 1;
    }

    const puffCanvas = document.createElement('canvas');
    puffCanvas.width = 64;
    puffCanvas.height = 64;
    const pctx = puffCanvas.getContext('2d')!;
    const grad = pctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(208, 188, 156, 0.85)');
    grad.addColorStop(0.5, 'rgba(186, 164, 132, 0.40)');
    grad.addColorStop(1, 'rgba(186, 164, 132, 0)');
    pctx.fillStyle = grad;
    pctx.fillRect(0, 0, 64, 64);
    const puffTex = new THREE.CanvasTexture(puffCanvas);
    puffTex.colorSpace = THREE.SRGBColorSpace;

    this.dustGeometry = new THREE.BufferGeometry();
    this.dustGeometry.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    const dustMat = new THREE.PointsMaterial({
      map: puffTex,
      size: 0.95,
      transparent: true,
      opacity: 0.48,
      depthWrite: false
    });
    const dustPoints = new THREE.Points(this.dustGeometry, dustMat);
    dustPoints.frustumCulled = false;
    this.scene.add(dustPoints);

    // 2. Pooled Faint Braking & Drift Tire Marks (1 draw call InstancedMesh ring buffer that fades out)
    const markCount = 160;
    const markGeo = new THREE.PlaneGeometry(0.24, 1.3);
    markGeo.rotateX(-Math.PI / 2);
    const markMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    });
    this.tireMarkMesh = new THREE.InstancedMesh(markGeo, markMat, markCount);
    this.tireMarkMesh.frustumCulled = false;
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const baseCol = new THREE.Color(0x18181b);
    for (let i = 0; i < markCount; i++) {
      this.tireMarkMesh.setMatrixAt(i, zeroMat);
      this.tireMarkMesh.setColorAt(i, baseCol);
      this.tireMarkAges[i] = 99;
    }
    this.tireMarkMesh.instanceMatrix.needsUpdate = true;
    if (this.tireMarkMesh.instanceColor) this.tireMarkMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.tireMarkMesh);
  }

  public emitRoadDust(worldPos: THREE.Vector3, forward: THREE.Vector3, speedRatio: number, isOffRoad: boolean = false) {
    if (!this.dustPositions || !this.dustVelocities || !this.dustLife || !this.dustMaxLife) return;
    const poolCount = this.dustLife.length;
    const rightX = -forward.z;
    const rightZ = forward.x;
    const spawnCount = isOffRoad ? (speedRatio > 0.55 ? 3 : 2) : (speedRatio > 0.78 ? 2 : 1);

    for (let s = 0; s < spawnCount; s++) {
      const idx = this.dustCursor % poolCount;
      this.dustCursor++;
      const side = (idx % 2 === 0 ? -1 : 1) * (0.72 + Math.random() * (isOffRoad ? 0.45 : 0.25));
      this.dustPositions[idx * 3] = worldPos.x - forward.x * 2.2 + rightX * side;
      this.dustPositions[idx * 3 + 1] = worldPos.y + 0.14 + Math.random() * (isOffRoad ? 0.22 : 0.10);
      this.dustPositions[idx * 3 + 2] = worldPos.z - forward.z * 2.2 + rightZ * side;

      const spread = isOffRoad ? 2.4 : 1.1;
      this.dustVelocities[idx * 3] = -forward.x * (isOffRoad ? 2.4 : 1.5) + (Math.random() - 0.5) * spread;
      this.dustVelocities[idx * 3 + 1] = (isOffRoad ? 1.15 : 0.55) + Math.random() * (isOffRoad ? 1.05 : 0.55);
      this.dustVelocities[idx * 3 + 2] = -forward.z * (isOffRoad ? 2.4 : 1.5) + (Math.random() - 0.5) * spread;

      this.dustLife[idx] = 0;
      this.dustMaxLife[idx] = (isOffRoad ? 0.58 : 0.36) + Math.random() * 0.24;
    }
  }

  public emitTireMark(worldPos: THREE.Vector3, forward: THREE.Vector3) {
    if (!this.tireMarkMesh) return;
    if (this.lastTireMarkPos.distanceToSquared(worldPos) < 0.72) return;
    this.lastTireMarkPos.copy(worldPos);

    const rightX = -forward.z;
    const rightZ = forward.x;
    const yaw = Math.atan2(forward.x, forward.z);
    const poolCount = this.tireMarkMesh.count;

    const baseCol = new THREE.Color(0x18181b);
    for (const side of [-0.94, 0.94]) {
      const idx = this.tireMarkCursor % poolCount;
      this.tireMarkCursor++;
      this.tireMarkAges[idx] = 0;
      this.tireMarkDummy.position.set(
        worldPos.x - forward.x * 1.45 + rightX * side,
        worldPos.y + 0.025,
        worldPos.z - forward.z * 1.45 + rightZ * side
      );
      this.tireMarkDummy.rotation.set(0, yaw, 0);
      this.tireMarkDummy.scale.set(1, 1, 1);
      this.tireMarkDummy.updateMatrix();
      this.tireMarkMesh.setMatrixAt(idx, this.tireMarkDummy.matrix);
      this.tireMarkMesh.setColorAt(idx, baseCol);
    }
    this.tireMarkMesh.instanceMatrix.needsUpdate = true;
    if (this.tireMarkMesh.instanceColor) this.tireMarkMesh.instanceColor.needsUpdate = true;
  }

  private initCockpit() {
    this.cockpitGroup.visible = false;
    this.scene.add(this.cockpitGroup);

    const dashMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85, metalness: 0.1 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.4, metalness: 0.7 });
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 });

    // 1. Sloped Vehicle Hood visible through bottom of windshield
    const hoodGeo = new THREE.BoxGeometry(1.65, 0.06, 0.85);
    const hood = new THREE.Mesh(hoodGeo, this.cockpitHoodMat);
    hood.position.set(0, -0.44, 1.05);
    hood.rotation.x = 0.08;
    this.cockpitGroup.add(hood);

    // 2. Main Dashboard & Upper Cowl
    const dash = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.28, 0.42), dashMat);
    dash.position.set(0, -0.37, 0.62);
    this.cockpitGroup.add(dash);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.022, 0.04), trimMat);
    trim.position.set(0, -0.27, 0.41);
    this.cockpitGroup.add(trim);

    // Raised Instrument Binnacle Hood
    const binnacle = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.24), pillarMat);
    binnacle.position.set(0, -0.20, 0.56);
    this.cockpitGroup.add(binnacle);

    // Glowing Speedo & Tachometer Dials (facing driver at z = 0.438)
    const dialBack = new THREE.Mesh(
      new THREE.PlaneGeometry(0.38, 0.11),
      new THREE.MeshBasicMaterial({ color: 0x020617 })
    );
    dialBack.position.set(0, -0.20, 0.438);
    dialBack.rotation.y = Math.PI;
    this.cockpitGroup.add(dialBack);

    [-0.09, 0.09].forEach((dx, idx) => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.032, 0.042, 24),
        new THREE.MeshBasicMaterial({ color: idx === 0 ? 0x38bdf8 : 0xfacc15, side: THREE.DoubleSide })
      );
      ring.position.set(dx, -0.20, 0.435);
      this.cockpitGroup.add(ring);
    });

    // Center Console GPS / Infotainment Screen
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.24, 0.13),
      new THREE.MeshBasicMaterial({ color: 0x0f766e, side: THREE.DoubleSide })
    );
    screen.position.set(-0.38, -0.26, 0.412);
    this.cockpitGroup.add(screen);

    // 3. Steering Column & Rotating Steering Wheel
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.045, 0.22, 12), pillarMat);
    column.rotation.x = Math.PI / 2 - 0.3;
    column.position.set(0, -0.28, 0.47);
    this.cockpitGroup.add(column);

    this.cockpitWheel.position.set(0, -0.23, 0.37);
    this.cockpitWheel.rotation.x = -0.32;
    this.cockpitGroup.add(this.cockpitWheel);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.018, 12, 32), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 }));
    this.cockpitWheel.add(rim);

    // Top Centering Marker on Wheel Rim
    const topMarker = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.04, 0.04), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
    topMarker.position.set(0, 0.165, 0);
    this.cockpitWheel.add(topMarker);

    // 3 Steering Wheel Spokes + Center Hub
    const hSpoke = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.026, 0.018), trimMat);
    this.cockpitWheel.add(hSpoke);
    const bSpoke = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.16, 0.018), trimMat);
    bSpoke.position.set(0, -0.08, 0);
    this.cockpitWheel.add(bSpoke);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.028, 16), pillarMat);
    hub.rotation.x = Math.PI / 2;
    this.cockpitWheel.add(hub);

    // 4. Windshield A-Pillars, Roof Header & Door Sills
    [-1, 1].forEach(side => {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.95, 0.09), pillarMat);
      pillar.position.set(side * 0.92, 0.08, 0.56);
      pillar.rotation.x = 0.46;
      pillar.rotation.z = side * 0.14;
      this.cockpitGroup.add(pillar);

      const sill = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.95), dashMat);
      sill.position.set(side * 0.95, -0.34, 0.25);
      this.cockpitGroup.add(sill);
    });

    const roofHeader = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.12, 0.26), pillarMat);
    roofHeader.position.set(0, 0.49, 0.42);
    this.cockpitGroup.add(roofHeader);
  }

  public setCockpitVehicleColor(hex: number) {
    this.cockpitHoodMat.color.setHex(hex);
  }

  private initImpactEffects() {
    const count = 64;
    this.impactPositions = new Float32Array(count * 3);
    this.impactColors = new Float32Array(count * 3);
    this.impactVelocities = new Float32Array(count * 3);
    this.impactLife = new Float32Array(count);
    this.impactMaxLife = new Float32Array(count);
    this.impactFloorY = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      this.impactPositions[i * 3 + 1] = -9999;
      this.impactLife[i] = 1;
      this.impactMaxLife[i] = 1;
    }

    this.impactGeometry = new THREE.BufferGeometry();
    this.impactGeometry.setAttribute('position', new THREE.BufferAttribute(this.impactPositions, 3));
    this.impactGeometry.setAttribute('color', new THREE.BufferAttribute(this.impactColors, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.34,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false
    });
    this.impactPoints = new THREE.Points(this.impactGeometry, mat);
    this.impactPoints.frustumCulled = false;
    this.scene.add(this.impactPoints);

    this.impactFlash = new THREE.PointLight(0xff9e2c, 0, 22, 1.5);
    this.scene.add(this.impactFlash);
  }

  public triggerImpactEffect(worldPos: THREE.Vector3, intensity: number = 1.0) {
    if (!this.impactPositions || !this.impactColors || !this.impactVelocities || !this.impactLife || !this.impactMaxLife || !this.impactFloorY) return;
    const poolCount = this.impactLife.length;
    const spawnCount = Math.min(28, Math.max(10, Math.round(14 + intensity * 14)));
    const clamped = Math.max(0.25, Math.min(1.5, intensity));

    for (let s = 0; s < spawnCount; s++) {
      const idx = this.impactCursor % poolCount;
      this.impactCursor++;

      this.impactPositions[idx * 3] = worldPos.x + (Math.random() - 0.5) * 0.6;
      this.impactPositions[idx * 3 + 1] = worldPos.y + 0.4 + Math.random() * 0.7;
      this.impactPositions[idx * 3 + 2] = worldPos.z + (Math.random() - 0.5) * 0.6;

      const angle = Math.random() * Math.PI * 2;
      const speed = (4 + Math.random() * 11) * clamped;
      this.impactVelocities[idx * 3] = Math.cos(angle) * speed;
      this.impactVelocities[idx * 3 + 1] = (2.5 + Math.random() * 7.5) * clamped;
      this.impactVelocities[idx * 3 + 2] = Math.sin(angle) * speed;

      this.impactLife[idx] = 0;
      this.impactMaxLife[idx] = 0.25 + Math.random() * 0.35;
      this.impactFloorY[idx] = worldPos.y + 0.06;

      // Mix bright yellow/orange sparks with occasional white-hot flash or dark debris
      const roll = Math.random();
      if (roll < 0.45) {
        this.impactColors[idx * 3] = 1.0;
        this.impactColors[idx * 3 + 1] = 0.85;
        this.impactColors[idx * 3 + 2] = 0.2;
      } else if (roll < 0.8) {
        this.impactColors[idx * 3] = 1.0;
        this.impactColors[idx * 3 + 1] = 0.45;
        this.impactColors[idx * 3 + 2] = 0.08;
      } else {
        this.impactColors[idx * 3] = 1.0;
        this.impactColors[idx * 3 + 1] = 0.96;
        this.impactColors[idx * 3 + 2] = 0.8;
      }
    }

    if (this.impactFlash) {
      this.impactFlash.position.set(worldPos.x, worldPos.y + 1.0, worldPos.z);
      this.impactFlash.intensity = 6.5 * clamped;
    }
  }

  public isPerformanceMode: boolean = false;
  public qualityLevel: QualityLevel = 'MEDIUM';

  public setPostProcessing(bloom: boolean, ssao: boolean) {
    this.bloomPass.enabled = bloom;
    this.ssaoPass.enabled = ssao;
    this.postFxEnabled = bloom || ssao;
  }

  public setQuality(level: QualityLevel) {
    this.qualityLevel = level;
    const dpr = window.devicePixelRatio || 1;
    if (level === 'LOW') {
      this.isPerformanceMode = true;
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      this.renderer.setPixelRatio(Math.min(dpr, 0.85));
      this.ambientLight.intensity = 1.0;
      this.setPostProcessing(false, false);
    } else if (level === 'MEDIUM') {
      this.isPerformanceMode = false;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      if (this.sunLight.shadow.mapSize.width !== 1024) {
        this.sunLight.shadow.mapSize.set(1024, 1024);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
      this.renderer.setPixelRatio(Math.min(dpr, 1.15));
      this.ambientLight.intensity = 0.30;
      this.setPostProcessing(true, false);
    } else {
      this.isPerformanceMode = false;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      if (this.sunLight.shadow.mapSize.width !== 2048) {
        this.sunLight.shadow.mapSize.set(2048, 2048);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
      this.renderer.setPixelRatio(Math.min(dpr, 1.5));
      this.ambientLight.intensity = 0.30;
      this.setPostProcessing(true, true);
    }
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(size.x, size.y);
  }

  public cycleQuality(): QualityLevel {
    const next: QualityLevel =
      this.qualityLevel === 'MEDIUM' ? 'HIGH' :
      this.qualityLevel === 'HIGH' ? 'LOW' : 'MEDIUM';
    this.setQuality(next);
    return next;
  }

  public togglePerformanceMode(): boolean {
    this.setQuality(this.qualityLevel === 'LOW' ? 'MEDIUM' : 'LOW');
    return this.isPerformanceMode;
  }

  public resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
    const halfW = Math.max(1, Math.floor(width / 2));
    const halfH = Math.max(1, Math.floor(height / 2));
    this.ssaoPass.setSize(halfW, halfH);
    this.bloomPass.setSize(halfW, halfH);
  }

  public cycleCamera(): CameraMode {
    if (this.cameraMode === 'CHASE') this.cameraMode = 'DRIVER';
    else if (this.cameraMode === 'DRIVER') this.cameraMode = 'HOOD';
    else if (this.cameraMode === 'HOOD') this.cameraMode = 'TOP_DOWN';
    else this.cameraMode = 'CHASE';
    return this.cameraMode;
  }

  private updateSkyDomeColors(zenithHex: number, midHex: number, horizonHex: number) {
    const uniforms = (this.skyDome.material as THREE.ShaderMaterial).uniforms;
    uniforms.zenith.value.setHex(zenithHex);
    uniforms.mid.value.setHex(midHex);
    uniforms.horizon.value.setHex(horizonHex);
  }

  public setupStageEnvironment(stage: RouteStage) {
    // A panoramic sky probe gives bodywork, glass and wet asphalt a shared horizon.
    const probe = document.createElement('canvas');
    probe.width = 256;
    probe.height = 128;
    const ctx = probe.getContext('2d')!;
    const palette = stage.skyTheme === 'day' ? ['#5995c6', '#e3eceb', '#787963'] :
      stage.skyTheme === 'sunset' ? ['#746588', '#ffc194', '#705949'] :
      ['#192b43', '#708299', '#292c32'];
    const gradient = ctx.createLinearGradient(0, 0, 0, probe.height);
    gradient.addColorStop(0, palette[0]);
    gradient.addColorStop(0.48, palette[1]);
    gradient.addColorStop(0.55, palette[2]);
    gradient.addColorStop(1, '#242427');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, probe.width, probe.height);
    ctx.fillStyle = palette[2];
    for (let x = 0; x < probe.width; x++) {
      const angle = x * Math.PI * 2 / probe.width;
      const ridge = 63 - 3 * Math.sin(angle * 3) - 2 * Math.cos(angle * 11);
      ctx.fillRect(x, ridge, 1, 73 - ridge);
    }
    const reflection = new THREE.CanvasTexture(probe);
    reflection.colorSpace = THREE.SRGBColorSpace;
    reflection.mapping = THREE.EquirectangularReflectionMapping;
    this.envRT?.dispose();
    this.envRT = this.pmremGenerator.fromEquirectangular(reflection);
    reflection.dispose();
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = stage.skyTheme === 'night' ? 0.45 : 0.68;

    const sky = (this.skyDome.material as THREE.ShaderMaterial).uniforms;
    sky.night.value = stage.skyTheme === 'night' ? 1 : 0;
    sky.cloudCover.value = stage.weather === 'rain' ? 0.39 : 0.52;
    sky.cloudLight.value.setHex(stage.skyTheme === 'night' ? 0x455377 :
      stage.skyTheme === 'sunset' ? 0xffc39c : 0xfaecd8);
    if (stage.skyTheme === 'day') {
      this.scene.background = new THREE.Color(0xd9e3eb);
      this.scene.fog = new THREE.FogExp2(0xe6dccb, 0.0052);
      this.updateSkyDomeColors(0x3a6e94, 0x8bb0ca, 0xe6dccb);
      this.ambientLight.color.setHex(0xfff5e4);
      this.ambientLight.intensity = 0.30;
      this.hemiLight.color.setHex(0xc9dfef);
      this.hemiLight.groundColor.setHex(0x5e5646);
      this.hemiLight.intensity = 0.58;
      this.sunLight.color.setHex(0xfff0d4);
      this.sunLight.intensity = 1.65;
      (this.terrainMesh.material as THREE.MeshStandardMaterial).color.setHex(0xffffff);
      (this.mountainRing.material as THREE.MeshBasicMaterial).color.setHex(0x425e52);
      (this.celestialDisc.material as THREE.MeshBasicMaterial).color.setHex(0xfef9c3);
    } else if (stage.skyTheme === 'sunset') {
      this.scene.background = new THREE.Color(0xfdba74);
      this.scene.fog = new THREE.FogExp2(0xfdba74, 0.0054);
      this.updateSkyDomeColors(0x3b0764, 0xc2410c, 0xfdba74);
      this.ambientLight.color.setHex(0xfed7aa);
      this.ambientLight.intensity = 0.35;
      this.hemiLight.color.setHex(0xfdba74);
      this.hemiLight.groundColor.setHex(0x3b2f1e);
      this.hemiLight.intensity = 0.75;
      this.sunLight.color.setHex(0xfb923c);
      this.sunLight.intensity = 1.9;
      (this.terrainMesh.material as THREE.MeshStandardMaterial).color.setHex(0xd4a373);
      (this.mountainRing.material as THREE.MeshBasicMaterial).color.setHex(0x7c2d12);
      (this.celestialDisc.material as THREE.MeshBasicMaterial).color.setHex(0xfb923c);
    } else {
      // Entoto Mountain Night
      this.scene.background = new THREE.Color(0x1e293b);
      this.scene.fog = new THREE.FogExp2(0x1e293b, 0.0058);
      this.updateSkyDomeColors(0x020617, 0x0f172a, 0x1e293b);
      this.ambientLight.color.setHex(0x1e293b);
      this.ambientLight.intensity = 0.25;
      this.hemiLight.color.setHex(0x38bdf8);
      this.hemiLight.groundColor.setHex(0x061e14);
      this.hemiLight.intensity = 0.45;
      this.sunLight.color.setHex(0x38bdf8);
      this.sunLight.intensity = 0.65;
      (this.terrainMesh.material as THREE.MeshStandardMaterial).color.setHex(0x282c24);
      (this.mountainRing.material as THREE.MeshBasicMaterial).color.setHex(0x0f172a);
      (this.celestialDisc.material as THREE.MeshBasicMaterial).color.setHex(0xe2e8f0);
    }

    if (this.rainStreaks) {
      this.rainStreaks.visible = stage.weather === 'rain' || stage.weather === 'sunshower';
    }
  }

  private initRain() {
    const rainCount = 1500;
    this.rainGeometry = new THREE.BufferGeometry();
    this.rainCoords = new Float32Array(rainCount * 6);

    for (let i = 0; i < rainCount; i++) {
      const start = i * 6;
      const x = (Math.random() - 0.5) * 80;
      const y = Math.random() * 45;
      const z = (Math.random() - 0.5) * 120;
      this.rainCoords.set([x, y, z, x + 0.07, y + 0.45 + Math.random() * 0.4, z], start);
    }

    this.rainGeometry.setAttribute('position', new THREE.BufferAttribute(this.rainCoords, 3));

    const rainMat = new THREE.LineBasicMaterial({
      color: 0x93c5fd,
      depthWrite: false,
      transparent: true,
      opacity: 0.38
    });

    this.rainStreaks = new THREE.LineSegments(this.rainGeometry, rainMat);
    this.rainStreaks.visible = false;
    this.scene.add(this.rainStreaks);
  }

  public update(
    playerPos: THREE.Vector3,
    tangent: THREE.Vector3,
    _normal: THREE.Vector3,
    playerSpeedRatio: number,
    steerAngle: number,
    bounce: number,
    dt: number,
    isBoosting: boolean = false,
    pitch: number = 0
  ) {
    // 1. Keep Terrain, Sky Dome, Mountains, Sun Disc & Sun Light Centered Around Player
    // Snap terrainMesh to exact texture-tile grid so ground never slides under the car
    const tileStep = 3600 / 95;
    const snapX = Math.round(playerPos.x / tileStep) * tileStep;
    const snapZ = Math.round(playerPos.z / tileStep) * tileStep;
    this.terrainMesh.position.set(snapX, -0.02, snapZ);
    this.skyDome.position.copy(playerPos);
    this.mountainRing.position.set(playerPos.x, -2, playerPos.z);
    this.celestialDisc.position.set(playerPos.x + 85, playerPos.y + 95, playerPos.z + 285);
    this.celestialDisc.lookAt(this.camera.position);

    const shadowCenter = playerPos.clone().addScaledVector(tangent, 12);
    this.sunLight.position.set(shadowCenter.x + 42, shadowCenter.y + 58, shadowCenter.z + 26);
    this.sunLight.target.position.copy(shadowCenter);
    this.sunLight.target.updateMatrixWorld();

    // Smooth camera state parameters (never lag behind the car in world space!)
    this.smoothSpeedRatio += (playerSpeedRatio - this.smoothSpeedRatio) * Math.min(1.0, dt * 6.0);
    this.smoothCamSteerOffset += (steerAngle - this.smoothCamSteerOffset) * Math.min(1.0, dt * 8.0);
    this.smoothCamPitch += (pitch - this.smoothCamPitch) * Math.min(1.0, dt * 7.5);

    // Gently widen the lens as the vehicle accelerates.
    const targetFov = 57 + this.smoothSpeedRatio * 6 + (isBoosting ? 3 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1.0, dt * 6.5);
    this.camera.updateProjectionMatrix();

    // Stable horizontal forward vector for camera positioning behind vehicle
    const horizTangent = new THREE.Vector3(tangent.x, 0, tangent.z).normalize();
    if (horizTangent.lengthSq() === 0) horizTangent.set(0, 0, 1);

    // Smooth camera heading so lane switches and road-alignment snaps never whip the camera
    const camFollowAlpha = 1 - Math.exp(-9.0 * dt);
    this.smoothCamForward.lerp(horizTangent, camFollowAlpha).normalize();
    const camRight = new THREE.Vector3(-this.smoothCamForward.z, 0, this.smoothCamForward.x).normalize();

    // 3. Camera Dynamic Following Aligned with Smoothed Vehicle Heading
    const lookAheadDist = 16.0;
    const lookTarget = playerPos.clone().addScaledVector(this.smoothCamForward, lookAheadDist);
    lookTarget.y = playerPos.y + 1.3 + tangent.y * lookAheadDist + bounce * 0.03;

    this.cockpitGroup.visible = this.cameraMode === 'DRIVER';

    if (this.cameraMode === 'CHASE') {
      const inertiaOffset = -this.smoothCamPitch * 6.5;
      const followDist = 7.4 + this.smoothSpeedRatio * 1.6 + (isBoosting ? 0.6 : 0) + inertiaOffset;
      const followHeight = 3.2 + bounce * 0.025 - this.smoothCamPitch * 1.2;
      const camPos = playerPos
        .clone()
        .addScaledVector(this.smoothCamForward, -followDist)
        .addScaledVector(camRight, -this.smoothCamSteerOffset * 0.35);
      camPos.y = playerPos.y + followHeight;

      this.camera.position.copy(camPos);
      this.camera.lookAt(lookTarget);
      this.camera.rotateZ(-this.smoothCamSteerOffset * 0.012);
    } else if (this.cameraMode === 'DRIVER') {
      const driverPos = playerPos.clone().addScaledVector(this.smoothCamForward, 0.35);
      driverPos.y = playerPos.y + 1.38 + bounce * 0.035;

      this.cockpitGroup.position.copy(driverPos);
      const cockpitForward = new THREE.Vector3(
        this.smoothCamForward.x,
        tangent.y,
        this.smoothCamForward.z
      ).normalize();
      this.cockpitGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), cockpitForward);
      this.cockpitGroup.rotateZ(-this.smoothCamSteerOffset * 0.022);
      this.cockpitGroup.rotateX(this.smoothCamPitch * 0.35);
      this.cockpitWheel.rotation.z = steerAngle * 1.65;

      this.camera.position.copy(driverPos);
      const driverLook = driverPos.clone().addScaledVector(this.smoothCamForward, 26.0).addScaledVector(camRight, steerAngle * 0.45);
      driverLook.y = driverPos.y - 0.75 + tangent.y * 26.0;
      this.camera.lookAt(driverLook);
      this.camera.rotateZ(-this.smoothCamSteerOffset * 0.018);
    } else if (this.cameraMode === 'HOOD') {
      const hoodPos = playerPos.clone().addScaledVector(this.smoothCamForward, 2.85);
      hoodPos.y = playerPos.y + 1.48 + bounce * 0.04;
      this.camera.position.copy(hoodPos);

      const hoodLookTarget = playerPos.clone().addScaledVector(this.smoothCamForward, 28.0).addScaledVector(camRight, steerAngle * 0.6);
      hoodLookTarget.y = playerPos.y + 1.2 + tangent.y * 28.0;
      this.camera.lookAt(hoodLookTarget);
      this.camera.rotateZ(-steerAngle * 0.015);
    } else {
      // Top-down / Bird's Eye helicopter view
      const topPos = playerPos.clone().addScaledVector(this.smoothCamForward, -14.0);
      topPos.y = playerPos.y + 20.0;
      this.camera.position.copy(topPos);
      this.camera.lookAt(playerPos.clone().addScaledVector(this.smoothCamForward, 10.0));
    }

    // 4. Update Rearview Mirror Camera (positioned just behind vehicle roofline, looking straight back)
    const mirrorPos = playerPos.clone().addScaledVector(horizTangent, -2.35);
    mirrorPos.y = playerPos.y + 1.85 + bounce * 0.02;
    this.mirrorCamera.position.copy(mirrorPos);
    const mirrorLookTarget = mirrorPos.clone().addScaledVector(horizTangent, -35.0);
    mirrorLookTarget.y = playerPos.y + 1.35;
    this.mirrorCamera.lookAt(mirrorLookTarget);

    // 5. Update 3D Rain Droplets
    if (this.rainStreaks && this.rainStreaks.visible && this.rainCoords && this.rainGeometry) {
      this.rainStreaks.position.set(playerPos.x, playerPos.y, playerPos.z);
      const posAttr = this.rainGeometry.attributes.position;
      const arr = posAttr.array as Float32Array;
      for (let i = 1; i < arr.length; i += 6) {
        const nextY = THREE.MathUtils.euclideanModulo(arr[i] - dt * 65, 45);
        arr[i + 3] += nextY - arr[i];
        arr[i] = nextY;
      }
      posAttr.needsUpdate = true;
    }

    // 6. Update 3D Collision Sparks & Flash
    if (this.impactFlash && this.impactFlash.intensity > 0) {
      this.impactFlash.intensity = Math.max(0, this.impactFlash.intensity - dt * 42);
    }
    if (this.impactGeometry && this.impactPositions && this.impactVelocities && this.impactLife && this.impactMaxLife && this.impactFloorY) {
      let dirty = false;
      for (let i = 0; i < this.impactLife.length; i++) {
        if (this.impactLife[i] < this.impactMaxLife[i]) {
          dirty = true;
          this.impactLife[i] += dt;
          if (this.impactLife[i] >= this.impactMaxLife[i]) {
            this.impactPositions[i * 3 + 1] = -9999;
            continue;
          }
          this.impactVelocities[i * 3 + 1] -= 22.0 * dt;
          this.impactPositions[i * 3] += this.impactVelocities[i * 3] * dt;
          this.impactPositions[i * 3 + 1] += this.impactVelocities[i * 3 + 1] * dt;
          this.impactPositions[i * 3 + 2] += this.impactVelocities[i * 3 + 2] * dt;
          if (this.impactPositions[i * 3 + 1] < this.impactFloorY[i]) {
            this.impactPositions[i * 3 + 1] = this.impactFloorY[i];
            this.impactVelocities[i * 3 + 1] *= -0.35;
            this.impactVelocities[i * 3] *= 0.7;
            this.impactVelocities[i * 3 + 2] *= 0.7;
          }
        }
      }
      if (dirty) {
        this.impactGeometry.attributes.position.needsUpdate = true;
        this.impactGeometry.attributes.color.needsUpdate = true;
      }
    }

    // 7. Update 3D Road Dust Particles
    if (this.dustGeometry && this.dustPositions && this.dustVelocities && this.dustLife && this.dustMaxLife) {
      let dustDirty = false;
      for (let i = 0; i < this.dustLife.length; i++) {
        if (this.dustLife[i] < this.dustMaxLife[i]) {
          dustDirty = true;
          this.dustLife[i] += dt;
          if (this.dustLife[i] >= this.dustMaxLife[i]) {
            this.dustPositions[i * 3 + 1] = -9999;
            continue;
          }
          this.dustPositions[i * 3] += this.dustVelocities[i * 3] * dt;
          this.dustPositions[i * 3 + 1] += this.dustVelocities[i * 3 + 1] * dt;
          this.dustPositions[i * 3 + 2] += this.dustVelocities[i * 3 + 2] * dt;
        }
      }
      if (dustDirty) {
        this.dustGeometry.attributes.position.needsUpdate = true;
      }
    }

    // 8. Fade out faint tire & drift marks over 4.5 seconds
    if (this.tireMarkMesh) {
      let colorDirty = false;
      let matrixDirty = false;
      const darkCol = new THREE.Color(0x18181b);
      const roadCol = new THREE.Color(0x60605c);
      const tmpCol = new THREE.Color();
      const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
      for (let i = 0; i < this.tireMarkAges.length; i++) {
        if (this.tireMarkAges[i] < 4.5) {
          this.tireMarkAges[i] += dt;
          const t = Math.min(1, this.tireMarkAges[i] / 4.5);
          tmpCol.copy(darkCol).lerp(roadCol, t);
          this.tireMarkMesh.setColorAt(i, tmpCol);
          colorDirty = true;
          if (t >= 1) {
            this.tireMarkMesh.setMatrixAt(i, zeroMat);
            matrixDirty = true;
          }
        }
      }
      if (colorDirty && this.tireMarkMesh.instanceColor) this.tireMarkMesh.instanceColor.needsUpdate = true;
      if (matrixDirty) this.tireMarkMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public triggerLightning() {
    const origIntensity = this.ambientLight.intensity;
    this.ambientLight.intensity = 3.5;
    setTimeout(() => {
      this.ambientLight.intensity = origIntensity;
    }, 90);
  }

  public render(mirrorRect?: MirrorViewportRect | null) {
    this.renderer.setRenderTarget(null);
    this.renderer.setScissorTest(false);
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    this.renderer.setViewport(0, 0, size.x, size.y);
    if (!this.isPerformanceMode && this.postFxEnabled) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    const nowMs = performance.now();
    if (nowMs - this.lastProfileLogMs >= 3000) {
      this.lastProfileLogMs = nowMs;
      this.logRenderProfile();
    }

    if (mirrorRect && mirrorRect.nw > 0 && mirrorRect.nh > 0) {
      const targetAspect = (mirrorRect.nw * size.x) / Math.max(1, mirrorRect.nh * size.y);
      if (Math.abs(this.mirrorCamera.aspect - targetAspect) > 0.01) {
        this.mirrorCamera.aspect = targetAspect;
        this.mirrorCamera.updateProjectionMatrix();
      }

      // Render rear-facing 3D view into low-res offscreen target at ~18 FPS (55ms interval)
      if (nowMs - this.lastMirrorRenderMs >= 55) {
        this.lastMirrorRenderMs = nowMs;
        const prevCockpitVisible = this.cockpitGroup.visible;
        this.cockpitGroup.visible = false;
        this.renderer.setRenderTarget(this.mirrorRenderTarget);
        this.renderer.clear();
        this.renderer.render(this.scene, this.mirrorCamera);
        this.renderer.setRenderTarget(null);
        this.cockpitGroup.visible = prevCockpitVisible;
      }

      // Composite horizontally flipped mirror texture into the mirror glass viewport
      const vx = mirrorRect.nx * size.x;
      const vw = mirrorRect.nw * size.x;
      const vh = mirrorRect.nh * size.y;
      const vy = size.y - (mirrorRect.ny + mirrorRect.nh) * size.y;

      const prevAutoClear = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.setViewport(vx, vy, vw, vh);
      this.renderer.setScissor(vx, vy, vw, vh);
      this.renderer.setScissorTest(true);
      this.renderer.render(this.mirrorQuadScene, this.mirrorQuadCamera);
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, size.x, size.y);
      this.renderer.autoClear = prevAutoClear;
    }
  }

  private logRenderProfile() {
    const { calls, triangles } = this.renderer.info.render;
    const contributors: { label: string; tris: number }[] = [];
    this.scene.traverseVisible(obj => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      const geo = m.geometry;
      const baseTris = geo.index ? geo.index.count / 3 : (geo.attributes.position?.count ?? 0) / 3;
      const count = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
      const tris = Math.round(baseTris * count);
      if (tris > 0) {
        const label = m.name || m.parent?.name || ((m as THREE.InstancedMesh).isInstancedMesh ? `InstancedMesh(${count})` : 'Mesh');
        contributors.push({ label, tris });
      }
    });
    contributors.sort((a, b) => b.tris - a.tris);
    const top5 = contributors.slice(0, 5);
    (window as unknown as Record<string, unknown>).__ethioPerf = { quality: this.qualityLevel, calls, triangles, top5 };
    console.info(`[Perf] quality=${this.qualityLevel} calls=${calls} triangles=${triangles} top=`, top5);
  }

  public dispose() {
    this.envRT?.dispose();
    this.mirrorRenderTarget.dispose();
    this.ssaoPass.dispose();
    this.bloomPass.dispose();
    this.composer.dispose();
    this.pmremGenerator.dispose();
    this.terrainMesh.geometry.dispose();
    this.skyDome.geometry.dispose();
    this.mountainRing.geometry.dispose();
    this.celestialDisc.geometry.dispose();
    this.rainGeometry?.dispose();
    this.impactGeometry?.dispose();
    this.dustGeometry?.dispose();
    this.tireMarkMesh?.geometry.dispose();
  }
}

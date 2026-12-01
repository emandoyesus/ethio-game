import * as THREE from 'three';
import type { RouteStage } from './types';

export type CameraMode = 'CHASE' | 'DRIVER' | 'HOOD' | 'TOP_DOWN';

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

  public ambientLight: THREE.AmbientLight;
  public hemiLight: THREE.HemisphereLight;
  public sunLight: THREE.DirectionalLight;
  public terrainMesh: THREE.Mesh;
  private terrainTexture: THREE.CanvasTexture;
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

  constructor(canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();

    // Perspective Camera: 60° FOV, proper initial position & aspect ratio
    const width = Math.max(canvas.width, 900);
    const height = Math.max(canvas.height, 600);
    this.camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 2000);
    this.camera.position.set(0, 4.5, -10);
    this.camera.lookAt(0, 1.2, 20);

    // Real Rearview Mirror Camera (wide 4:1 aspect, crisp 25° vertical FOV ≈ 90° horizontal FOV)
    this.mirrorCamera = new THREE.PerspectiveCamera(25, 212 / 46, 0.2, 700);
    this.mirrorRenderTarget = new THREE.WebGLRenderTarget(512, 128, {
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
    // Optimized pixel ratio capped at 1.25 to prevent GPU fillrate stalls on 2K/4K/Retina displays
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    // Atmospheric Lighting (Hemisphere bounce + Directional Sun + Ambient fill)
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.35);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x265c3a, 0.8);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff0d6, 2.7);
    this.sunLight.position.set(55, 65, 35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 450;
    this.sunLight.shadow.camera.left = -90;
    this.sunLight.shadow.camera.right = 90;
    this.sunLight.shadow.camera.top = 90;
    this.sunLight.shadow.camera.bottom = -90;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Massive Highland Ground Terrain with procedural world-locked savanna/grass texture
    const tCanvas = document.createElement('canvas');
    tCanvas.width = 512;
    tCanvas.height = 512;
    const tCtx = tCanvas.getContext('2d')!;
    tCtx.fillStyle = '#ffffff';
    tCtx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4500; i++) {
      const gx = Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1) * 512;
      const gy = Math.abs((Math.sin(i * 78.233) * 43758.5453) % 1) * 512;
      const r = 1.5 + (i % 5);
      tCtx.fillStyle = i % 3 === 0 ? 'rgba(0,0,0,0.09)' : i % 3 === 1 ? 'rgba(255,245,200,0.08)' : 'rgba(20,55,25,0.07)';
      tCtx.fillRect(gx, gy, r, r * 1.4);
    }
    this.terrainTexture = new THREE.CanvasTexture(tCanvas);
    this.terrainTexture.wrapS = THREE.RepeatWrapping;
    this.terrainTexture.wrapT = THREE.RepeatWrapping;
    this.terrainTexture.repeat.set(90, 90);
    this.terrainTexture.colorSpace = THREE.SRGBColorSpace;

    const terrainGeo = new THREE.PlaneGeometry(3600, 3600, 12, 12);
    terrainGeo.rotateX(-Math.PI / 2);
    const terrainMat = new THREE.MeshStandardMaterial({
      color: 0x356942,
      map: this.terrainTexture,
      roughness: 0.94,
      metalness: 0.04
    });
    this.terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    this.terrainMesh.position.y = -0.02;
    this.terrainMesh.receiveShadow = true;
    this.scene.add(this.terrainMesh);

    // Gradient Sky Dome for natural horizon blending
    const skyGeo = new THREE.SphereGeometry(1500, 24, 16);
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

    // Distant Entoto Mountain Ridge Ring around Horizon
    const mtnSegs = 64;
    const mtnGeo = new THREE.CylinderGeometry(1150, 1200, 140, mtnSegs, 1, true);
    const mtnPos = mtnGeo.attributes.position;
    for (let i = 0; i < mtnPos.count; i++) {
      const y = mtnPos.getY(i);
      if (y > 0) {
        const angle = Math.atan2(mtnPos.getZ(i), mtnPos.getX(i));
        const ridge = Math.sin(angle * 7) * 32 + Math.cos(angle * 13) * 20 + Math.sin(angle * 23) * 10;
        mtnPos.setY(i, 45 + Math.max(-25, ridge));
      } else {
        mtnPos.setY(i, -40);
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
    const discGeo = new THREE.CircleGeometry(42, 24);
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

  public togglePerformanceMode(): boolean {
    this.isPerformanceMode = !this.isPerformanceMode;
    if (this.isPerformanceMode) {
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      this.renderer.setPixelRatio(1.0);
      this.ambientLight.intensity = 1.05;
    } else {
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      this.ambientLight.intensity = 0.85;
    }
    return this.isPerformanceMode;
  }

  public resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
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
    this.scene.environment?.dispose();
    this.scene.environment = reflection;
    this.scene.environmentIntensity = stage.skyTheme === 'night' ? 0.5 : 0.8;

    const sky = (this.skyDome.material as THREE.ShaderMaterial).uniforms;
    sky.night.value = stage.skyTheme === 'night' ? 1 : 0;
    sky.cloudCover.value = stage.weather === 'rain' ? 0.39 : 0.52;
    sky.cloudLight.value.setHex(stage.skyTheme === 'night' ? 0x455377 :
      stage.skyTheme === 'sunset' ? 0xffc39c : 0xfff7e7);
    if (stage.skyTheme === 'day') {
      this.renderer.toneMappingExposure = 1.22;
      this.scene.background = new THREE.Color(0xf0dfc4);
      this.scene.fog = new THREE.FogExp2(0xead9be, 0.00095);
      this.updateSkyDomeColors(0x1b5e96, 0x76b0d8, 0xf2e2c6);
      this.ambientLight.color.setHex(0xfff5e4);
      this.ambientLight.intensity = 0.52;
      this.hemiLight.color.setHex(0xffe8c2);
      this.hemiLight.groundColor.setHex(0x4a4332);
      this.hemiLight.intensity = 0.8;
      this.sunLight.color.setHex(0xffedd5);
      this.sunLight.intensity = 2.75;
      (this.terrainMesh.material as THREE.MeshStandardMaterial).color.setHex(0x3a6e43);
      (this.mountainRing.material as THREE.MeshBasicMaterial).color.setHex(0x526458);
      (this.celestialDisc.material as THREE.MeshBasicMaterial).color.setHex(0xfef3c7);
    } else if (stage.skyTheme === 'sunset') {
      this.renderer.toneMappingExposure = 1.18;
      this.scene.background = new THREE.Color(0xf97316);
      this.scene.fog = new THREE.FogExp2(0xfb923c, 0.0021);
      this.updateSkyDomeColors(0x3b0764, 0xc2410c, 0xfdba74);
      this.ambientLight.color.setHex(0xfed7aa);
      this.ambientLight.intensity = 0.4;
      this.hemiLight.color.setHex(0xfdba74);
      this.hemiLight.groundColor.setHex(0x3b2f1e);
      this.hemiLight.intensity = 0.8;
      this.sunLight.color.setHex(0xff9e44);
      this.sunLight.intensity = 2.25;
      (this.terrainMesh.material as THREE.MeshStandardMaterial).color.setHex(0x473620);
      (this.mountainRing.material as THREE.MeshBasicMaterial).color.setHex(0x7c2d12);
      (this.celestialDisc.material as THREE.MeshBasicMaterial).color.setHex(0xfb923c);
    } else {
      // Entoto Mountain Night
      this.renderer.toneMappingExposure = 1.12;
      this.scene.background = new THREE.Color(0x090d16);
      this.scene.fog = new THREE.FogExp2(0x090d16, 0.003);
      this.updateSkyDomeColors(0x020617, 0x0f172a, 0x1e293b);
      this.ambientLight.color.setHex(0x1e293b);
      this.ambientLight.intensity = 0.28;
      this.hemiLight.color.setHex(0x38bdf8);
      this.hemiLight.groundColor.setHex(0x061e14);
      this.hemiLight.intensity = 0.5;
      this.sunLight.color.setHex(0x60a5fa);
      this.sunLight.intensity = 0.72;
      (this.terrainMesh.material as THREE.MeshStandardMaterial).color.setHex(0x092418);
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
    this.terrainMesh.position.set(playerPos.x, -0.02, playerPos.z);
    this.terrainTexture.offset.set(playerPos.x / 40, -playerPos.z / 40);
    this.skyDome.position.copy(playerPos);
    this.mountainRing.position.set(playerPos.x, -4, playerPos.z);
    this.celestialDisc.position.set(playerPos.x + 280, playerPos.y + 320, playerPos.z + 950);
    this.celestialDisc.lookAt(this.camera.position);

    const shadowCenter = playerPos.clone().addScaledVector(tangent, 25);
    this.sunLight.position.set(shadowCenter.x + 55, shadowCenter.y + 65, shadowCenter.z + 35);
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
    this.renderer.render(this.scene, this.camera);

    if (mirrorRect && mirrorRect.nw > 0 && mirrorRect.nh > 0) {
      const targetAspect = (mirrorRect.nw * size.x) / Math.max(1, mirrorRect.nh * size.y);
      if (Math.abs(this.mirrorCamera.aspect - targetAspect) > 0.01) {
        this.mirrorCamera.aspect = targetAspect;
        this.mirrorCamera.updateProjectionMatrix();
      }

      // Render rear-facing 3D view into offscreen target (hide cockpit interior so it doesn't block mirror)
      const prevCockpitVisible = this.cockpitGroup.visible;
      this.cockpitGroup.visible = false;
      this.renderer.setRenderTarget(this.mirrorRenderTarget);
      this.renderer.clear();
      this.renderer.render(this.scene, this.mirrorCamera);
      this.renderer.setRenderTarget(null);
      this.cockpitGroup.visible = prevCockpitVisible;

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
}

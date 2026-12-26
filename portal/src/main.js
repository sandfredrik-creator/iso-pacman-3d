import * as THREE from '../../shared/vendor/three.module.min.js';



import { GamepadPoller } from '../../shared/input/gamepadAdapter.js';
import { mountBuildStamp } from '../../shared/buildInfo.js';
import {
  CabinetMenuAudio,
  applyCabinetCrtClass,
  getSavedCrt,
  getSavedMuted,
  getSavedMusicMuted,
  setSavedCrt,
  setSavedMuted,
  setSavedMusicMuted,
} from '../../shared/audio/cabinetAudio.js';

function createMenuStageFloorTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#050918';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle metallic bevel tiles
  const step = 64;
  for (let y = 0; y < 512; y += step) {
    for (let x = 0; x < 512; x += step) {
      ctx.fillStyle = ((x / step + y / step) % 2 === 0) ? '#081028' : '#060c1f';
      ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
    }
  }

  // Crisp glowing arcade grid lines
  ctx.strokeStyle = 'rgba(48, 118, 255, 0.36)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += step) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 512); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(512, i); ctx.stroke();
  }

  // Intersection circuit nodes
  ctx.fillStyle = 'rgba(92, 210, 255, 0.55)';
  for (let y = 0; y <= 512; y += step) {
    for (let x = 0; x <= 512; x += step) {
      ctx.fillRect(x - 2, y - 2, 4, 4);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// === LIVE 3D SHOWCASE BACKDROP FOR THE ARCADE CABINET MENU ===
class ArcadeMenuBackdrop {
  constructor(container) {
    this.container = container;
    this.disposed = false;
    this.time = 0;
    this.selectedIndex = 0;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x040712);
    this.scene.fog = new THREE.FogExp2(0x040712, 0.036);

    this.camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.1, 80);
    this.camera.position.set(0, 5.4, 12.2);
    this.camera.lookAt(0, 0.72, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    container.appendChild(this.renderer.domElement);

    // Rich Arcade Cabinet Stage Lighting
    this.scene.add(new THREE.AmbientLight(0x5575cc, 1.05));
    const hemi = new THREE.HemisphereLight(0x9bc4ff, 0x0b102c, 0.78);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xdcebff, 1.35);
    dir.position.set(7, 14, 10);
    this.scene.add(dir);

    // Procedural reflective neon arcade grid floor
    this.floorTex = createMenuStageFloorTexture();
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 36),
      new THREE.MeshStandardMaterial({
        map: this.floorTex,
        roughness: 0.34,
        metalness: 0.48,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    this.scene.add(floor);

    // Ambient floating arcade phosphor sparks
    const sparkCount = 110;
    const sparkPos = new Float32Array(sparkCount * 3);
    for (let i = 0; i < sparkCount; i++) {
      sparkPos[i * 3] = (Math.random() - 0.5) * 22;
      sparkPos[i * 3 + 1] = 0.4 + Math.random() * 8;
      sparkPos[i * 3 + 2] = (Math.random() - 0.5) * 18 - 2;
    }
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    this.sparkMat = new THREE.PointsMaterial({ color: 0x62a8ff, size: 0.14, transparent: true, opacity: 0.6 });
    this.sparks = new THREE.Points(this.sparkGeo, this.sparkMat);
    this.scene.add(this.sparks);

    this.pedestalRings = [];
    this.pedestalLights = [];
    this.stages = [];

    // === 10-GAME SHOWCASE PEDESTALS ===
    this.pacStage = new THREE.Group();
    this.pacStage.position.set(-9.0, 0, 1.08);
    this.buildPacShowcase(this.pacStage);
    this.scene.add(this.pacStage);
    this.stages.push(this.pacStage);

    this.bmStage = new THREE.Group();
    this.bmStage.position.set(-7.0, 0, 0.56);
    this.buildBomberShowcase(this.bmStage);
    this.scene.add(this.bmStage);
    this.stages.push(this.bmStage);

    this.arkStage = new THREE.Group();
    this.arkStage.position.set(-5.0, 0, 0.14);
    this.buildArkanoidShowcase(this.arkStage);
    this.scene.add(this.arkStage);
    this.stages.push(this.arkStage);

    this.astStage = new THREE.Group();
    this.astStage.position.set(-3.0, 0, -0.20);
    this.buildAsteroidsShowcase(this.astStage);
    this.scene.add(this.astStage);
    this.stages.push(this.astStage);

    this.uriStage = new THREE.Group();
    this.uriStage.position.set(-1.0, 0, -0.40);
    this.buildUridiumShowcase(this.uriStage);
    this.scene.add(this.uriStage);
    this.stages.push(this.uriStage);

    this.defStage = new THREE.Group();
    this.defStage.position.set(1.0, 0, -0.40);
    this.buildDefenderShowcase(this.defStage);
    this.scene.add(this.defStage);
    this.stages.push(this.defStage);

    this.mcStage = new THREE.Group();
    this.mcStage.position.set(3.0, 0, -0.20);
    this.buildMissileShowcase(this.mcStage);
    this.scene.add(this.mcStage);
    this.stages.push(this.mcStage);

    this.mmStage = new THREE.Group();
    this.mmStage.position.set(5.0, 0, 0.14);
    this.buildMarbleShowcase(this.mmStage);
    this.scene.add(this.mmStage);
    this.stages.push(this.mmStage);

    this.siStage = new THREE.Group();
    this.siStage.position.set(7.0, 0, 0.56);
    this.buildInvadersShowcase(this.siStage);
    this.scene.add(this.siStage);
    this.stages.push(this.siStage);

    this.bilStage = new THREE.Group();
    this.bilStage.position.set(9.0, 0, 1.08);
    this.buildBilliardsShowcase(this.bilStage);
    this.scene.add(this.bilStage);
    this.stages.push(this.bilStage);

    // Volumetric Selected-Pedestal Spotlight Cone (true black-to-white additive vertical gradient + soft Fresnel edge fade)
    this.stageColors = [0xffe229, 0xff7a29, 0x3ee8ff, 0xe85cff, 0xdce9fa, 0xff9a2e, 0x2eff8a, 0x4fe3d4, 0x4bff72, 0xd4ad5c];
    this.spotConeGeo = new THREE.ConeGeometry(2.42, 6.2, 40, 1, true);
    this.spotConeMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(this.stageColors[0]) },
        uOpacity: { value: 0.24 },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          float edge = pow(max(0.0, abs(dot(vNormalView, vViewDir))), 2.2);
          float vFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
          float alpha = edge * vFade * uOpacity;
          gl_FragColor = vec4(uColor * alpha * 1.4, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.spotlightCone = new THREE.Mesh(this.spotConeGeo, this.spotConeMat);
    this.spotlightCone.position.set(this.stages[0].position.x, 3.15, this.stages[0].position.z);
    this.scene.add(this.spotlightCone);

    this.floorHaloGeo = new THREE.RingGeometry(2.05, 2.52, 48);
    this.floorHaloMat = new THREE.MeshBasicMaterial({
      color: this.stageColors[0],
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.floorHalo = new THREE.Mesh(this.floorHaloGeo, this.floorHaloMat);
    this.floorHalo.rotation.x = -Math.PI / 2;
    this.floorHalo.position.set(this.stages[0].position.x, 0.04, this.stages[0].position.z);
    this.scene.add(this.floorHalo);

    this.onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      const aspect = w / Math.max(1, h);
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      const fit = aspect < 1.78 ? 1.78 / Math.max(aspect, 0.72) : 1.0;
      this.camera.position.y = 7.6 * Math.min(1.55, fit);
      this.camera.position.z = 21.2 * Math.min(1.65, fit);
    };
    window.addEventListener('resize', this.onResize);
    this.onResize();

    this.lastTime = performance.now();
    this.animate = this.animate.bind(this);
    this.rafId = requestAnimationFrame(this.animate);
  }

  setSelectedIndex(idx) {
    this.selectedIndex = idx;
  }

  addPedestal(parent, bodyHex, emissiveHex, ringHex) {
    const ped = new THREE.Mesh(
      new THREE.CylinderGeometry(1.72, 1.92, 0.30, 36),
      new THREE.MeshStandardMaterial({ color: bodyHex, emissive: emissiveHex, roughness: 0.24, metalness: 0.45 })
    );
    ped.position.y = 0.15;
    parent.add(ped);

    const topPlate = new THREE.Mesh(
      new THREE.CylinderGeometry(1.56, 1.56, 0.04, 36),
      new THREE.MeshStandardMaterial({ color: 0x091024, roughness: 0.28, metalness: 0.55 })
    );
    topPlate.position.y = 0.31;
    parent.add(topPlate);

    const ringMat = new THREE.MeshBasicMaterial({ color: ringHex, transparent: true, opacity: 0.85 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.74, 0.045, 10, 48), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.30;
    parent.add(ring);
    this.pedestalRings.push(ringMat);

    const light = new THREE.PointLight(ringHex, 2.2, 8.5, 1.6);
    light.position.set(0, 2.6, 1.4);
    parent.add(light);
    this.pedestalLights.push(light);
  }

  buildPacShowcase(parent) {
    this.addPedestal(parent, 0x1638b8, 0x0a1c6e, 0xffe229);

    // Golden pellets trail on pedestal
    const pelMat = new THREE.MeshStandardMaterial({ color: 0xffe8a8, emissive: 0xffb830, emissiveIntensity: 0.9, roughness: 0.2 });
    const pelGeo = new THREE.SphereGeometry(0.11, 12, 10);
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(pelGeo, pelMat);
      p.position.set(-1.15 + i * 0.42, 0.46, 0.92 - i * 0.14);
      parent.add(p);
    }

    // 3D Hinged Pac-Man
    const pac = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffe01a, emissive: 0x7a4800, emissiveIntensity: 0.34, roughness: 0.20, metalness: 0.08 });
    const mouthMat = new THREE.MeshStandardMaterial({ color: 0x7c1022, emissive: 0x3b050f, roughness: 0.5 });

    const up = new THREE.Group();
    up.add(new THREE.Mesh(new THREE.SphereGeometry(0.74, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), bodyMat));
    const uCap = new THREE.Mesh(new THREE.CircleGeometry(0.735, 24, 0, Math.PI), mouthMat);
    uCap.rotation.x = Math.PI / 2;
    up.add(uCap);
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15 }));
      e.scale.set(0.84, 1.12, 0.6);
      e.position.set(s * 0.27, 0.40, 0.50);
      const pu = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), new THREE.MeshBasicMaterial({ color: 0x0a1026 }));
      pu.position.set(s * 0.27, 0.40, 0.59);
      up.add(e, pu);
    }

    const low = new THREE.Group();
    low.add(new THREE.Mesh(new THREE.SphereGeometry(0.74, 28, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), bodyMat));
    const lCap = new THREE.Mesh(new THREE.CircleGeometry(0.735, 24, Math.PI, Math.PI), mouthMat);
    lCap.rotation.x = -Math.PI / 2;
    low.add(lCap);

    pac.add(up, low);
    pac.position.set(-0.34, 1.08, 0.24);
    pac.rotation.y = 0.45;
    parent.add(pac);
    this.pacUp = up;
    this.pacLow = low;

    // 3D Blinky ghost beside Pac-Man
    const ghost = new THREE.Group();
    const gMat = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0x5c0a0a, roughness: 0.20, metalness: 0.08 });
    const gDome = new THREE.Mesh(new THREE.SphereGeometry(0.52, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2), gMat);
    gDome.position.y = 0.62;
    const gSkirt = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.58, 0.54, 24), gMat);
    gSkirt.position.y = 0.35;
    ghost.add(gDome, gSkirt);
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      e.position.set(s * 0.19, 0.72, 0.42);
      const pu = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), new THREE.MeshBasicMaterial({ color: 0x1034d4 }));
      pu.position.set(s * 0.19, 0.72, 0.51);
      ghost.add(e, pu);
    }
    ghost.position.set(0.84, 0.36, -0.42);
    ghost.rotation.y = -0.5;
    parent.add(ghost);
    this.menuGhost = ghost;
  }

  buildBomberShowcase(parent) {
    this.addPedestal(parent, 0xb83616, 0x5c1406, 0xff7a29);

    // 3D Bomberman hero
    const bm = new THREE.Group();
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f7ff, emissive: 0x222c44, roughness: 0.22 });
    const blueMat = new THREE.MeshStandardMaterial({ color: 0x2a7bff, roughness: 0.26 });
    const pinkMat = new THREE.MeshStandardMaterial({ color: 0xff4286, emissive: 0x801038, roughness: 0.2 });

    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.38, 18, 14), blueMat);
    torso.position.y = 0.52;
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.38, 0.10, 18), new THREE.MeshStandardMaterial({ color: 0x181c2e, roughness: 0.4 }));
    belt.position.y = 0.42;
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.10), new THREE.MeshStandardMaterial({ color: 0xffd838, emissive: 0x805a00, metalness: 0.5, roughness: 0.2 }));
    buckle.position.set(0, 0.42, 0.34);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.49, 24, 18), whiteMat);
    head.position.y = 1.08;
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.36, 18, 14), new THREE.MeshStandardMaterial({ color: 0xffe4c4, roughness: 0.3 }));
    face.scale.set(1.02, 0.78, 0.55);
    face.position.set(0, 1.07, 0.30);
    bm.add(torso, belt, buckle, head, face);

    const eyeGeo = new THREE.CapsuleGeometry(0.048, 0.11, 6, 10);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x101424 });
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(eyeGeo, eyeMat);
      e.position.set(s * 0.13, 1.09, 0.48);
      bm.add(e);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), pinkMat);
      hand.position.set(s * 0.46, 0.54, 0.08);
      bm.add(hand);

      const foot = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), pinkMat);
      foot.scale.set(0.95, 0.72, 1.25);
      foot.position.set(s * 0.20, 0.14, 0.05);
      bm.add(foot);
    }

    const antStem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.26, 8), whiteMat);
    antStem.position.set(0, 1.56, -0.07);
    antStem.rotation.x = -0.32;
    const ant = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), pinkMat);
    ant.position.set(0, 1.72, -0.14);
    bm.add(antStem, ant);

    bm.position.set(-0.32, 0.33, 0.22);
    bm.rotation.y = -0.35;
    parent.add(bm);
    this.menuBomber = bm;

    // Pulsing 3D Bomb beside Bomberman
    const bomb = new THREE.Group();
    const bMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.48, 22, 16),
      new THREE.MeshStandardMaterial({ color: 0x161c2e, emissive: 0x240b08, roughness: 0.16, metalness: 0.72 })
    );
    bMesh.position.y = 0.52;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 0.14, 14), new THREE.MeshStandardMaterial({ color: 0x8ea0ba, metalness: 0.7, roughness: 0.22 }));
    cap.position.y = 0.99;
    const spark = new THREE.Mesh(new THREE.OctahedronGeometry(0.15, 0), new THREE.MeshBasicMaterial({ color: 0xffe44d }));
    spark.position.set(0.06, 1.18, 0);
    bomb.add(bMesh, cap, spark);
    bomb.position.set(0.84, 0.31, -0.34);
    parent.add(bomb);
    this.menuBomb = bMesh;
    this.menuSpark = spark;
  }

  buildArkanoidShowcase(parent) {
    this.addPedestal(parent, 0x127894, 0x08384a, 0x3ee8ff);

    // Classic Vaus spacecraft paddle
    const vaus = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0xdce6f5, metalness: 0.78, roughness: 0.16 });
    const tipMat = new THREE.MeshStandardMaterial({ color: 0xff3b3b, emissive: 0x6b0c0c, roughness: 0.24 });
    const coreMat = new THREE.MeshStandardMaterial({ color: 0x3ee8ff, emissive: 0x16a8d4, emissiveIntensity: 1.0, roughness: 0.14 });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 1.5, 16), hullMat);
    body.rotation.z = Math.PI / 2;
    vaus.add(body);
    for (const s of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 12), tipMat);
      cap.position.x = s * 0.82;
      vaus.add(cap);
    }
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.24), coreMat);
    cockpit.position.y = 0.13;
    vaus.add(cockpit);
    vaus.position.set(0, 0.58, 0.76);
    parent.add(vaus);
    this.menuVaus = vaus;

    // Stacked glossy enamel Arkanoid bricks in back
    const brickCols = [0xff3b4e, 0xff9a24, 0xffe029, 0x38e068, 0x38b6ff];
    const brickGeo = new THREE.BoxGeometry(0.56, 0.24, 0.30);
    for (let r = 0; r < 3; r++) {
      for (let c = -1; c <= 1; c++) {
        const bMat = new THREE.MeshStandardMaterial({
          color: brickCols[(r + c + 4) % brickCols.length],
          emissive: new THREE.Color(brickCols[(r + c + 4) % brickCols.length]).multiplyScalar(0.25),
          roughness: 0.18,
          metalness: 0.18,
        });
        const bm = new THREE.Mesh(brickGeo, bMat);
        bm.position.set(c * 0.64, 0.46 + r * 0.28, -0.58);
        parent.add(bm);
      }
    }

    // Glowing bouncing energy ball
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.17, 16, 14),
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x4ef6ff, emissiveIntensity: 1.5, roughness: 0.1 })
    );
    ball.position.set(0, 0.9, 0.1);
    parent.add(ball);
    this.menuBall = ball;
  }

  buildAsteroidsShowcase(parent) {
    this.addPedestal(parent, 0x6f1a96, 0x380852, 0xe85cff);

    // Sleek 3D Delta Starfighter
    const ship = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0xf2f7ff, emissive: 0x1c2848, metalness: 0.62, roughness: 0.18 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xe85cff, emissive: 0x9c1ec8, emissiveIntensity: 0.8, roughness: 0.22 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x4ef6ff, emissive: 0x18c4ff, emissiveIntensity: 1.1, roughness: 0.12 });

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.35, 4), hullMat);
    nose.rotation.x = Math.PI / 2;
    nose.rotation.z = Math.PI / 4;
    nose.scale.set(1.0, 1.0, 0.52);
    ship.add(nose);

    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.08, 0.42), hullMat);
    wing.position.set(0, -0.02, -0.22);
    ship.add(wing);

    for (const s of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.42), trimMat);
      pod.position.set(s * 0.62, 0, -0.24);
      ship.add(pod);
    }

    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.20, 14, 12), canopyMat);
    canopy.scale.set(0.75, 0.65, 1.4);
    canopy.position.set(0, 0.15, 0.08);
    ship.add(canopy);

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.58, 10),
      new THREE.MeshBasicMaterial({ color: 0x4ef6ff, transparent: true, opacity: 0.88 })
    );
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(0, 0, -0.78);
    ship.add(flame);

    ship.position.set(-0.26, 0.92, 0.35);
    ship.rotation.set(-0.18, 0.42, 0.12);
    parent.add(ship);
    this.menuShip = ship;
    this.menuFlame = flame;

    // Pair of faceted edge-lit 3D Asteroids
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x8ea6cc,
      emissive: 0x1a1438,
      roughness: 0.56,
      metalness: 0.2,
      flatShading: true,
    });
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x62e8ff, transparent: true, opacity: 0.72 });

    const r1Geo = new THREE.IcosahedronGeometry(0.56, 0);
    const rock1 = new THREE.Group();
    rock1.add(new THREE.Mesh(r1Geo, rockMat), new THREE.LineSegments(new THREE.EdgesGeometry(r1Geo), edgeMat));
    rock1.position.set(0.84, 0.95, -0.42);
    parent.add(rock1);
    this.menuRock1 = rock1;

    const r2Geo = new THREE.IcosahedronGeometry(0.34, 0);
    const rock2 = new THREE.Group();
    rock2.add(new THREE.Mesh(r2Geo, rockMat), new THREE.LineSegments(new THREE.EdgesGeometry(r2Geo), edgeMat));
    rock2.position.set(-0.92, 1.32, -0.58);
    parent.add(rock2);
    this.menuRock2 = rock2;

    // Mini hovering 3D UFO saucer
    const ufo = new THREE.Group();
    const uDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.46, 0.14, 18), hullMat);
    const uDome = new THREE.Mesh(new THREE.SphereGeometry(0.20, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4aff88, emissive: 0x16c852, emissiveIntensity: 1.1 }));
    uDome.position.y = 0.06;
    ufo.add(uDisc, uDome);
    ufo.position.set(0.25, 1.65, -0.35);
    parent.add(ufo);
    this.menuUfo = ufo;
  }

  buildUridiumShowcase(parent) {
    this.addPedestal(parent, 0x52647e, 0x1c273b, 0xdce9fa);

    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe4f0ff, emissive: 0x1d2c42, metalness: 0.88, roughness: 0.14 });
    const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x3b4c66, metalness: 0.72, roughness: 0.28 });
    const coreMat = new THREE.MeshStandardMaterial({ color: 0xff8a2b, emissive: 0xff5a12, emissiveIntensity: 1.2, roughness: 0.18 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x4ef6ff, emissive: 0x14b8ff, emissiveIntensity: 1.15, roughness: 0.12 });

    // Miniature Bitmap Brothers beveled steel Dreadnought deck slab
    const deck = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.22, 1.45), darkSteelMat);
    deck.position.set(0, 0.42, -0.15);
    parent.add(deck);

    // Raised beveled chrome bulkhead wall on deck
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.36, 0.56), chromeMat);
    wall.position.set(-0.62, 0.68, -0.42);
    parent.add(wall);

    // Glowing reactor dome on deck
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), coreMat);
    core.position.set(0.58, 0.58, -0.36);
    parent.add(core);

    // Sleek Mirror-Chrome Original Uridium Crescent Manta Fighter skimming above deck!
    const manta = new THREE.Group();
    const mantaShape = new THREE.Shape();
    mantaShape.moveTo(0.86, 0);
    mantaShape.lineTo(0.46, 0.18);
    mantaShape.quadraticCurveTo(0.20, 0.28, 0.36, 0.48);
    mantaShape.lineTo(0.72, 0.72);
    mantaShape.quadraticCurveTo(0.32, 0.90, -0.14, 0.78);
    mantaShape.lineTo(-0.56, 0.50);
    mantaShape.lineTo(-0.42, 0.28);
    mantaShape.lineTo(-0.66, 0.26);
    mantaShape.lineTo(-0.66, 0.10);
    mantaShape.lineTo(-0.52, 0);
    mantaShape.lineTo(-0.66, -0.10);
    mantaShape.lineTo(-0.66, -0.26);
    mantaShape.lineTo(-0.42, -0.28);
    mantaShape.lineTo(-0.56, -0.50);
    mantaShape.lineTo(-0.14, -0.78);
    mantaShape.quadraticCurveTo(0.32, -0.90, 0.72, -0.72);
    mantaShape.lineTo(0.36, -0.48);
    mantaShape.quadraticCurveTo(0.20, -0.28, 0.46, -0.18);
    mantaShape.closePath();

    const mantaGeo = new THREE.ExtrudeGeometry(mantaShape, {
      depth: 0.10,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 2,
    });
    mantaGeo.rotateX(Math.PI / 2);
    const hullMesh = new THREE.Mesh(mantaGeo, chromeMat);
    hullMesh.position.y = 0.05;
    manta.add(hullMesh);

    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), canopyMat);
    canopy.scale.set(1.55, 0.65, 0.72);
    canopy.position.set(0.08, 0.12, 0);
    manta.add(canopy);

    for (const s of [-1, 1]) {
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.10), new THREE.MeshStandardMaterial({ color: 0xff4438, emissive: 0x80100a }));
      tip.position.set(0.56, 0.02, s * 0.68);
      manta.add(tip);
    }

    manta.position.set(0, 1.24, 0.25);
    manta.rotation.set(0.22, 0.28, 0.08);
    parent.add(manta);
    this.menuManta = manta;
  }

  buildDefenderShowcase(parent) {
    this.addPedestal(parent, 0xa84014, 0x451406, 0xff9a2e);

    const ridgeMat = new THREE.MeshStandardMaterial({
      color: 0x5c2614,
      emissive: 0x3b1206,
      roughness: 0.55,
      metalness: 0.25,
      flatShading: true,
    });
    const edgeMat = new THREE.LineBasicMaterial({ color: 0xff9a2e, transparent: true, opacity: 0.9 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xeaf2ff, emissive: 0x1a2844, metalness: 0.85, roughness: 0.14 });
    const cyanMat = new THREE.MeshStandardMaterial({ color: 0x4ef6ff, emissive: 0x16b8ff, emissiveIntensity: 1.15, roughness: 0.12 });
    const landerMat = new THREE.MeshStandardMaterial({ color: 0x3ee878, emissive: 0x0e6e32, emissiveIntensity: 0.8, roughness: 0.25, metalness: 0.4 });

    // Jagged 2.5D Neon-Edged Alien Mountain Peaks across the pedestal!
    for (const [px, pz, r, h] of [[-0.82, -0.35, 0.52, 0.62], [0.02, -0.52, 0.60, 0.78], [0.82, -0.30, 0.48, 0.55]]) {
      const geo = new THREE.ConeGeometry(r, h, 4);
      const peak = new THREE.Group();
      peak.add(new THREE.Mesh(geo, ridgeMat), new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
      peak.position.set(px, 0.32 + h * 0.5, pz);
      peak.rotation.y = px;
      parent.add(peak);
    }

    // Iconic Metallic Chrome Williams Defender Needle-Nose Starfighter!
    const ship = new THREE.Group();
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.38, 4), chromeMat);
    nose.rotation.z = -Math.PI / 2;
    nose.position.set(0.24, 0, 0);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.18, 0.34), chromeMat);
    body.position.set(-0.24, 0, 0);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.28, 0.08), new THREE.MeshStandardMaterial({ color: 0xff3b4e, emissive: 0x7a0d1a }));
    fin.position.set(-0.34, 0.16, 0);
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), cyanMat);
    canopy.scale.set(1.5, 0.7, 0.75);
    canopy.position.set(0.02, 0.11, 0);
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.11, 0.52, 10),
      new THREE.MeshBasicMaterial({ color: 0xffe229, transparent: true, opacity: 0.9 })
    );
    flame.rotation.z = Math.PI / 2;
    flame.position.set(-0.84, 0, 0);
    ship.add(nose, body, fin, canopy, flame);
    ship.position.set(-0.18, 1.42, 0.34);
    ship.rotation.set(0.08, -0.24, 0.06);
    parent.add(ship);
    this.menuDefender = ship;
    this.menuDefFlame = flame;

    // Hovering Emerald Lander UFO with Translucent Tractor Beam lifting a Humanoid!
    const lander = new THREE.Group();
    const dome = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), landerMat);
    dome.scale.set(1.2, 0.78, 1.2);
    const beam = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.75, 14, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x48ff94, transparent: true, opacity: 0.28, side: THREE.DoubleSide })
    );
    beam.position.y = -0.45;
    const hum = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.06, 0.14, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0xff4eb8, emissive: 0x7a1252 })
    );
    hum.position.y = -0.56;
    lander.add(dome, beam, hum);
    lander.position.set(0.76, 1.66, -0.18);
    parent.add(lander);
    this.menuLander = lander;
  }

  buildMissileShowcase(parent) {
    this.addPedestal(parent, 0x0b4a34, 0x052418, 0x2eff8a);
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x16384f, emissive: 0x0b2638, roughness: 0.35, metalness: 0.45 });
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0x2eff8a });
    const siloMat = new THREE.MeshStandardMaterial({ color: 0x4b6884, emissive: 0x0d2233, roughness: 0.4, metalness: 0.65 });
    const towers = [[-0.78,-0.18,0.22,0.62,0.22],[-0.50,-0.22,0.24,0.94,0.24],[-0.22,-0.14,0.20,0.56,0.20],[0.48,-0.16,0.22,0.78,0.22],[0.74,-0.22,0.22,0.48,0.22]];
    for (const [x,z,w,h,d] of towers) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), towerMat);
      m.position.set(x, 0.32 + h * 0.5, z);
      parent.add(m);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w+0.02,0.04,d+0.02), edgeMat);
      cap.position.set(x, 0.32 + h + 0.01, z);
      parent.add(cap);
    }
    const silo = new THREE.Mesh(new THREE.CylinderGeometry(0.28,0.42,0.22,8), siloMat);
    silo.position.set(0.12, 0.42, 0.24);
    parent.add(silo);
    const trail = new THREE.Mesh(new THREE.CylinderGeometry(0.022,0.032,1.38,6), new THREE.MeshBasicMaterial({ color: 0x3ee8ff, transparent: true, opacity: 0.85 }));
    trail.position.set(-0.08, 1.12, 0.14);
    trail.rotation.z = 0.32;
    parent.add(trail);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.38,20,16), new THREE.MeshBasicMaterial({ color: 0x2eff8a, transparent: true, opacity: 0.62, blending: THREE.AdditiveBlending, depthWrite: false }));
    dome.position.set(-0.30, 1.72, 0.05);
    dome.add(new THREE.Mesh(new THREE.SphereGeometry(0.18,14,12), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })));
    parent.add(dome);
    this.menuMcDome = dome;
  }

  buildMarbleShowcase(parent) {
    this.addPedestal(parent, 0x0c4452, 0x06232d, 0x4fe3d4);
    const tileMatA = new THREE.MeshStandardMaterial({ color: 0x5ee6dc, emissive: 0x0e3b42, roughness: 0.32, metalness: 0.2 });
    const tileMatB = new THREE.MeshStandardMaterial({ color: 0x39b5b0, emissive: 0x08262e, roughness: 0.38, metalness: 0.2 });
    const coralMat = new THREE.MeshStandardMaterial({ color: 0xf28d9e, emissive: 0x3b1222, roughness: 0.34, metalness: 0.2 });

    // Sculpted Escher stepped pyramid blocks
    const blocks = [
      [-0.55, 0.30, -0.45, 0.72, 0.96, 0.72, tileMatA],
      [0.12, 0.30, -0.45, 0.72, 0.72, 0.72, tileMatB],
      [0.12, 0.30, 0.22, 0.72, 0.48, 0.72, coralMat],
      [-0.55, 0.30, 0.22, 0.72, 0.26, 0.72, tileMatA],
    ];
    for (const [x, y, z, w, h, d, mat] of blocks) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y + h * 0.5, z);
      parent.add(m);
    }

    // Sloped ramp strip connecting top block down toward front
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.1, 0.46), tileMatA);
    ramp.position.set(-0.08, 0.98, 0.02);
    ramp.rotation.z = -0.36;
    parent.add(ramp);

    // Glossy Cobalt Blue Player 1 Marble
    const blueMarble = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 24, 18),
      new THREE.MeshStandardMaterial({ color: 0x2288ff, emissive: 0x08286b, roughness: 0.12, metalness: 0.45 })
    );
    blueMarble.position.set(-0.42, 1.38, 0.04);
    parent.add(blueMarble);
    this.menuMarbleBlue = blueMarble;

    // Glossy Ruby Red Rival Marble
    const redMarble = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 22, 16),
      new THREE.MeshStandardMaterial({ color: 0xff3654, emissive: 0x5c0918, roughness: 0.14, metalness: 0.42 })
    );
    redMarble.position.set(0.32, 1.06, -0.14);
    parent.add(redMarble);
    this.menuMarbleRed = redMarble;
  }

  buildInvadersShowcase(parent) {
    this.addPedestal(parent, 0x0b4222, 0x052110, 0x4bff72);

    // Sculpted 3D Voxel Crab Invader hovering above the pedestal!
    const crabGroup = new THREE.Group();
    const crabMat = new THREE.MeshStandardMaterial({ color: 0x2de8ff, emissive: 0x0a5a75, roughness: 0.22, metalness: 0.5 });
    const rows = [
      '..#.....#..',
      '...#...#...',
      '..#######..',
      '.##.###.##.',
      '###########',
      '#.#######.#',
      '#.#.....#.#',
      '...##.##...',
    ];
    const vs = 0.092;
    const vGeo = new THREE.BoxGeometry(vs * 0.92, vs * 0.92, 0.22);
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        if (rows[r][c] !== '#') continue;
        const m = new THREE.Mesh(vGeo, crabMat);
        m.position.set((c - 5) * vs, (7 - r) * vs, 0);
        crabGroup.add(m);
      }
    }
    crabGroup.position.set(0, 1.32, -0.14);
    parent.add(crabGroup);
    this.menuInvader = crabGroup;

    // Mini armored green defense cannon at front
    const cannonMat = new THREE.MeshStandardMaterial({ color: 0x4bff72, emissive: 0x0d5c24, roughness: 0.25, metalness: 0.45 });
    const cannon = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.18, 0.34), cannonMat);
    cannon.position.set(0, 0.40, 0.44);
    const turret = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.22), cannonMat);
    turret.position.set(0, 0.55, 0.42);
    parent.add(cannon, turret);

    // Rising neon cyan laser bolt!
    const bolt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.34, 8),
      new THREE.MeshBasicMaterial({ color: 0x8efaff })
    );
    bolt.position.set(0, 0.92, 0.20);
    parent.add(bolt);
    this.menuInvaderBolt = bolt;
  }

  buildBilliardsShowcase(parent) {
    this.addPedestal(parent, 0x175a3c, 0x0c2e1e, 0xd4ad5c);

    // Miniature mahogany & emerald baize 9-foot pool table
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x4a2315, roughness: 0.36, metalness: 0.08 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xd4ad5c, roughness: 0.28, metalness: 0.82 });
    const feltMat = new THREE.MeshStandardMaterial({ color: 0x196342, roughness: 0.85, metalness: 0.0 });

    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.16, 0.86), woodMat);
    frame.position.set(0, 0.72, 0);
    const felt = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.04, 0.66), feltMat);
    felt.position.set(0, 0.79, 0);
    parent.add(frame, felt);

    // Brass corner pocket accents
    const capGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.18, 12);
    for (const cx of [-0.71, 0.71]) {
      for (const cz of [-0.38, 0.38]) {
        const cap = new THREE.Mesh(capGeo, brassMat);
        cap.position.set(cx, 0.72, cz);
        parent.add(cap);
      }
    }

    // Glossy cue ball + 8-ball + red & yellow balls
    const bGeo = new THREE.SphereGeometry(0.085, 18, 14);
    const cueBall = new THREE.Mesh(bGeo, new THREE.MeshStandardMaterial({ color: 0xf6f1e4, roughness: 0.14, metalness: 0.05 }));
    cueBall.position.set(-0.36, 0.895, 0.02);
    const eightBall = new THREE.Mesh(bGeo, new THREE.MeshStandardMaterial({ color: 0x16171a, roughness: 0.14, metalness: 0.08 }));
    eightBall.position.set(0.28, 0.895, 0);
    const redBall = new THREE.Mesh(bGeo, new THREE.MeshStandardMaterial({ color: 0xc92622, roughness: 0.14, metalness: 0.05 }));
    redBall.position.set(0.42, 0.895, 0.11);
    const goldBall = new THREE.Mesh(bGeo, new THREE.MeshStandardMaterial({ color: 0xe8b61e, roughness: 0.14, metalness: 0.05 }));
    goldBall.position.set(0.42, 0.895, -0.11);
    parent.add(cueBall, eightBall, redBall, goldBall);
    this.menuBilCueBall = cueBall;

    // Tapered maple cue stick poised behind cue ball
    const cueStick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.032, 1.05, 12),
      new THREE.MeshStandardMaterial({ color: 0xdec08e, roughness: 0.32 })
    );
    cueStick.rotation.z = Math.PI / 2 - 0.12;
    cueStick.position.set(-1.02, 0.96, 0.02);
    parent.add(cueStick);
    this.menuBilStick = cueStick;
  }

  animate(now) {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    this.time += dt;

    // Highlight selected game pedestal smoothly with elevation + spotlight intensity
    for (let i = 0; i < this.stages.length; i++) {
      const sel = i === this.selectedIndex;
      const targetScale = sel ? 0.88 : 0.76;
      const s = THREE.MathUtils.lerp(this.stages[i].scale.x, targetScale, Math.min(1, dt * 8));
      this.stages[i].scale.setScalar(s);

      if (this.pedestalLights[i]) {
        const targetInt = sel ? 3.8 : 1.15;
        this.pedestalLights[i].intensity = THREE.MathUtils.lerp(this.pedestalLights[i].intensity, targetInt, Math.min(1, dt * 8));
      }
      if (this.pedestalRings[i]) {
        this.pedestalRings[i].opacity = sel ? 0.72 + Math.sin(this.time * 6) * 0.28 : 0.28;
      }
    }

    // Gentle camera tracking toward selected showcase
    const targetCamX = (this.selectedIndex - 4.5) * 0.78;
    this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetCamX, Math.min(1, dt * 4.5));
    this.camera.lookAt(this.camera.position.x * 0.45, 0.72, 0);

    // Smoothly track volumetric spotlight cone & floor halo to the highlighted pedestal
    const selStage = this.stages[this.selectedIndex];
    if (selStage && this.spotlightCone && this.floorHalo) {
      const lerpT = Math.min(1, dt * 8.5);
      this.spotlightCone.position.x = THREE.MathUtils.lerp(this.spotlightCone.position.x, selStage.position.x, lerpT);
      this.spotlightCone.position.z = THREE.MathUtils.lerp(this.spotlightCone.position.z, selStage.position.z, lerpT);
      this.floorHalo.position.x = this.spotlightCone.position.x;
      this.floorHalo.position.z = this.spotlightCone.position.z;
      const targetColor = new THREE.Color(this.stageColors[this.selectedIndex] || 0xffe229);
      this.spotConeMat.uniforms.uColor.value.lerp(targetColor, lerpT);
      this.floorHaloMat.color.lerp(targetColor, lerpT);
      this.spotConeMat.uniforms.uOpacity.value = 0.24 + Math.sin(this.time * 4.5) * 0.04;
      this.floorHaloMat.opacity = 0.58 + Math.sin(this.time * 5.2) * 0.18;
      const haloScale = 0.96 + Math.sin(this.time * 4.2) * 0.035;
      this.floorHalo.scale.setScalar(haloScale);
    }

    this.sparks.rotation.y = this.time * 0.03;

    this.pacStage.rotation.y = Math.sin(this.time * 0.65) * 0.30;
    const chomp = (Math.sin(this.time * 7.5) * 0.5 + 0.5) * 0.52;
    this.pacUp.rotation.x = -0.08 - chomp;
    this.pacLow.rotation.x = 0.08 + chomp;
    this.menuGhost.position.y = 0.36 + Math.sin(this.time * 4.5) * 0.08;

    this.bmStage.rotation.y = Math.cos(this.time * 0.58) * 0.28;
    this.menuBomber.position.y = 0.33 + Math.abs(Math.sin(this.time * 4.2)) * 0.11;
    const bp = 1 + Math.sin(this.time * 9) * 0.09;
    this.menuBomb.scale.set(bp, 1 / Math.sqrt(bp), bp);
    this.menuSpark.rotation.y = this.time * 10;

    this.arkStage.rotation.y = Math.sin(this.time * 0.55 + 1.2) * 0.28;
    this.menuVaus.position.x = Math.sin(this.time * 2.4) * 0.48;
    this.menuBall.position.set(
      Math.sin(this.time * 2.4) * 0.52,
      0.86 + Math.abs(Math.sin(this.time * 4.8)) * 0.50,
      Math.cos(this.time * 4.8) * 0.52
    );

    this.astStage.rotation.y = Math.cos(this.time * 0.52 + 0.8) * 0.26;
    this.menuShip.position.y = 0.92 + Math.sin(this.time * 3.8) * 0.08;
    this.menuFlame.scale.setScalar(0.82 + Math.sin(this.time * 28) * 0.22);
    this.menuRock1.rotation.set(this.time * 0.8, this.time * 1.1, 0);
    this.menuRock2.rotation.set(-this.time * 1.3, this.time * 0.9, 0.4);
    this.menuUfo.position.y = 1.66 + Math.sin(this.time * 5.2) * 0.09;
    this.menuUfo.rotation.y = this.time * 2.4;

    this.uriStage.rotation.y = Math.sin(this.time * 0.56 + 2.0) * 0.28;
    this.menuManta.position.y = 1.24 + Math.sin(this.time * 4.2) * 0.09;
    this.menuManta.rotation.x = 0.18 + Math.sin(this.time * 3.0) * 0.24;

    this.defStage.rotation.y = Math.cos(this.time * 0.54 + 1.4) * 0.26;
    if (this.menuDefender) {
      this.menuDefender.position.y = 1.42 + Math.sin(this.time * 4.4) * 0.10;
      this.menuDefender.rotation.z = 0.06 + Math.sin(this.time * 3.1) * 0.10;
    }
    if (this.menuDefFlame) {
      this.menuDefFlame.scale.setScalar(0.82 + Math.sin(this.time * 32) * 0.26);
    }
    if (this.menuLander) {
      this.menuLander.position.y = 1.66 + Math.cos(this.time * 3.2) * 0.11;
      this.menuLander.rotation.y = this.time * 2.1;
    }
    if (this.mcStage) {
      this.mcStage.rotation.y = Math.sin(this.time * 0.52 + 2.4) * 0.28;
    }
    if (this.menuMcDome) {
      const p = 0.78 + Math.abs(Math.sin(this.time * 2.8)) * 0.42;
      this.menuMcDome.scale.setScalar(p);
      this.menuMcDome.material.opacity = 0.42 + (1 - Math.abs(Math.sin(this.time * 2.8))) * 0.45;
    }
    if (this.mmStage) {
      this.mmStage.rotation.y = Math.cos(this.time * 0.50 + 1.8) * 0.28;
    }
    if (this.menuMarbleBlue && this.menuMarbleRed) {
      const t1 = Math.sin(this.time * 2.4);
      this.menuMarbleBlue.position.set(-0.08 + t1 * 0.52, 1.28 - t1 * 0.20, 0.04);
      this.menuMarbleBlue.rotation.z = -t1 * 3.0;
      const t2 = Math.cos(this.time * 2.1);
      this.menuMarbleRed.position.set(0.12 + t2 * 0.36, 1.18 + Math.abs(Math.sin(this.time * 4.2)) * 0.14, -0.35 + t2 * 0.24);
    }
    if (this.siStage) {
      this.siStage.rotation.y = Math.sin(this.time * 0.52 + 1.1) * 0.28;
    }
    if (this.menuInvader) {
      this.menuInvader.position.y = 1.32 + Math.sin(this.time * 4.5) * 0.09;
      this.menuInvader.position.x = Math.sin(this.time * 2.2) * 0.22;
    }
    if (this.menuInvaderBolt) {
      const bt = (this.time * 1.6) % 1;
      this.menuInvaderBolt.position.y = 0.68 + bt * 0.85;
      this.menuInvaderBolt.position.z = 0.38 - bt * 0.42;
    }
    if (this.bilStage) {
      this.bilStage.rotation.y = Math.cos(this.time * 0.48 + 0.7) * 0.26;
    }
    if (this.menuBilStick) {
      this.menuBilStick.position.x = -1.04 - Math.sin(this.time * 2.2) * 0.10;
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.floorTex?.dispose?.();
    this.sparkGeo?.dispose?.();
    this.sparkMat?.dispose?.();
    this.spotConeGeo?.dispose?.();
    this.spotConeMat?.dispose?.();
    this.floorHaloGeo?.dispose?.();
    this.floorHaloMat?.dispose?.();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

const FALLBACK_GAMES = [
  { id: 'pacman', num: '01', name: 'PAC-MAN', title: 'PAC-MAN', tileClass: 'tile-pac', nameClass: 'yellow', url: 'games/pacman/index.html', hiScoreKey: 'iso_pacman_3d_highscore_v1', defaultHiScore: 0, controls: 'ARROWS / WASD MOVE · SPACE JUMP · C CAMERA · T THEME · G CRT', hasModeSelector: false },
  { id: 'bomberman', num: '02', name: 'BOMBERMAN', title: 'BOMBERMAN', tileClass: 'tile-bm', nameClass: 'orange', url: 'games/bomberman/index.html', hiScoreKey: 'iso_bomberman_3d_highscore_v1', defaultHiScore: 0, controls: 'ARROWS / WASD MOVE · SPACE BOMB · E DETONATE · C CAMERA · T THEME', hasModeSelector: true, modes: ['0', '1', '2', '3', 'multi'] },
  { id: 'arkanoid', num: '03', name: 'ARKANOID', title: 'Isometric Arkanoid', tileClass: 'tile-ark', nameClass: 'cyan', url: 'games/arkanoid/index.html', hiScoreKey: 'iso_arkanoid_hiscore', defaultHiScore: 50000, controls: 'MOUSE / ARROWS STEER · CLICK / SPACE LAUNCH · V VIEW · G CRT', hasModeSelector: false },
  { id: 'asteroids', num: '04', name: 'ASTEROIDS', title: 'ASTEROIDS', tileClass: 'tile-ast', nameClass: 'magenta', url: 'games/asteroids/index.html', hiScoreKey: 'iso_asteroids_3d_highscore_v1', defaultHiScore: 0, controls: 'LEFT/RIGHT ROTATE · UP THRUST · SPACE FIRE · DOWN HYPERSPACE · C CAMERA', hasModeSelector: false },
  { id: 'uridium', num: '05', name: 'URIDIUM', title: 'URIDIUM', tileClass: 'tile-uri', nameClass: 'chrome', url: 'games/uridium/index.html', hiScoreKey: 'iso_uridium_hiscore_v1', defaultHiScore: 0, controls: 'ARROWS / WASD FLY · SPACE FIRE · REVERSE TO BACKLOOP · J STICK · G CRT', hasModeSelector: false },
  { id: 'defender', num: '06', name: 'DEFENDER', title: 'DEFENDER', tileClass: 'tile-def', nameClass: 'amber', url: 'games/defender/index.html', hiScoreKey: 'iso_defender_hiscore_v1', defaultHiScore: 0, controls: 'ARROWS / WASD THRUST/TURN · SPACE FIRE · X SMART BOMB · H HYPERSPACE', hasModeSelector: false },
  { id: 'missile', num: '07', name: 'MISSILE', title: 'MISSILE COMMAND', tileClass: 'tile-mc', nameClass: 'emerald', url: 'games/missile/index.html', hiScoreKey: 'iso_missile_hiscore_v1', defaultHiScore: 0, controls: 'MOUSE / ARROWS AIM · CLICK / SPACE FIRE · 1/2/3 SILOS · M BGM · G CRT', hasModeSelector: false },
  { id: 'marble', num: '08', name: 'MARBLE', title: 'MARBLE MADNESS', tileClass: 'tile-mm', nameClass: 'teal', url: 'games/marble/index.html', hiScoreKey: 'iso_marble_hiscore_v1', defaultHiScore: 0, controls: 'DRAG / FLICK TRACKBALL · WASD / ARROWS · C CAM · L LOCK · G CRT', hasModeSelector: true, modes: ['1p', 'ai'] },
  { id: 'invaders', num: '09', name: 'INVADERS', title: 'SPACE INVADERS', tileClass: 'tile-si', nameClass: 'lime', url: 'games/invaders/index.html', hiScoreKey: 'iso_invaders_hiscore_v1', defaultHiScore: 0, controls: 'MOUSE / ARROWS MOVE · CLICK / SPACE FIRE · V VIEW · M BGM · G CRT', hasModeSelector: false },
  { id: 'billiards', num: '10', name: 'BILLIARDS', title: '8-BALL BILLIARDS', tileClass: 'tile-bil', nameClass: 'brass', url: 'games/billiards/index.html', hiScoreKey: 'iso_billiards_hiscore_v1', defaultHiScore: 0, controls: 'AIM · HOLD CLICK / SPACE (PC) OR LEFT CUE BAR (TOUCH) · SPIN · C CAM', hasModeSelector: true, modes: ['ai', '2p'] },
];

const MENU_IDLE_DEMO_SECONDS = 15;

function readHiScore(key, fallback = 0) {
  try {
    const v = parseInt(localStorage.getItem(key) || String(fallback), 10);
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  } catch {
    return fallback;
  }
}

function buildGameUrl(spec, params = {}) {
  const url = new URL(spec.url, window.location.href);
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

// === REGISTRY-DRIVEN ARCADE CABINET PORTAL ===
class ArcadeLauncher {
  constructor() {
    this.container = document.getElementById('canvas-container');
    this.iframe = document.getElementById('game-iframe');
    this.menuOverlay = document.getElementById('overlay-arcade-menu');
    this.choicesEl = document.getElementById('menu-choices');

    this.games = FALLBACK_GAMES.slice();
    this.activeGameId = null;
    this.menuBackdrop = null;
    this.selectedIndex = 0;
    this.bombermanAiCount = 3;
    this.marbleMode = '1p';
    this.billiardsMode = 'ai';
    this.gamepadPoller = new GamepadPoller();
    this.menuAudio = new CabinetMenuAudio();

    this.crtEnabled = getSavedCrt();
    applyCabinetCrtClass(this.crtEnabled);
    mountBuildStamp();

    this.idleSeconds = 0;
    this.demoCycleIndex = 0;
    this.menuReturnCooldown = 0;
    this.lastMenuPollTime = performance.now();

    this.renderGameTiles();
    this.bindGlobalEvents();
    this.syncGlobalToggles();
    this.showMenu();
    this.startMenuLoop();
    this.loadGamesRegistry();
  }

  async loadGamesRegistry() {
    try {
      const resp = await fetch('./portal/games.json', { cache: 'no-cache' });
      if (!resp.ok) return;
      const list = await resp.json();
      if (Array.isArray(list) && list.length > 0) {
        this.games = list;
        this.selectedIndex = Math.min(this.selectedIndex, this.games.length - 1);
        this.renderGameTiles();
        this.refreshMenuHighScores();
        this.syncMenuSelection(false);
      }
    } catch {
      // Built-in fallback list keeps portal functional even on offline loads
    }
  }

  renderGameTiles() {
    if (!this.choicesEl) return;
    this.choicesEl.innerHTML = '';

    this.games.forEach((spec, idx) => {
      const tile = document.createElement('div');
      tile.id = `arcade-pick-${spec.id}`;
      tile.className = `menu-tile ${spec.tileClass || ''}`;
      tile.setAttribute('role', 'button');
      tile.setAttribute('tabindex', '0');

      const topRow = document.createElement('div');
      topRow.className = 'tile-top-row';
      const num = document.createElement('span');
      num.className = 'tile-num';
      num.textContent = spec.num || String(idx + 1).padStart(2, '0');
      const hi = document.createElement('span');
      hi.id = `menu-hi-${spec.id}`;
      hi.className = 'tile-hi';
      hi.textContent = `HI ${String(spec.defaultHiScore || 0).padStart(6, '0')}`;
      topRow.append(num, hi);

      const name = document.createElement('h2');
      name.className = `tile-name ${spec.nameClass || ''}`;
      name.textContent = spec.name;

      tile.append(topRow, name);

      if (spec.hasModeSelector && spec.id === 'bomberman') {
        const sel = document.createElement('div');
        sel.id = 'menu-bm-ai';
        sel.className = 'ai-selector';
        sel.setAttribute('aria-label', 'AI Rivals');
        const labels = { '0': 'SOLO', '1': '1 AI', '2': '2 AI', '3': '3 AI', 'multi': 'MULTI' };
        const modes = spec.modes || ['0', '1', '2', '3', 'multi'];
        for (const m of modes) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ai-opt';
          btn.setAttribute('data-ai', String(m));
          btn.textContent = labels[String(m)] || String(m).toUpperCase();
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.resetIdleTimer();
            this.bombermanAiCount = m === 'multi' ? 'multi' : parseInt(m, 10);
            this.selectedIndex = idx;
            this.menuAudio.playMove();
            this.syncMenuSelection(false);
          });
          sel.appendChild(btn);
        }
        tile.appendChild(sel);
      } else if (spec.hasModeSelector && spec.id === 'marble') {
        const sel = document.createElement('div');
        sel.id = 'menu-mm-mode';
        sel.className = 'ai-selector';
        sel.setAttribute('aria-label', 'Marble Mode');
        const labels = { '1p': '1P', 'ai': 'VS AI' };
        const modes = spec.modes || ['1p', 'ai'];
        for (const m of modes) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ai-opt';
          btn.setAttribute('data-mm', String(m));
          btn.textContent = labels[String(m)] || String(m).toUpperCase();
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.resetIdleTimer();
            this.marbleMode = String(m);
            this.selectedIndex = idx;
            this.menuAudio.playMove();
            this.syncMenuSelection(false);
          });
          sel.appendChild(btn);
        }
        tile.appendChild(sel);
      } else if (spec.hasModeSelector && spec.id === 'billiards') {
        const sel = document.createElement('div');
        sel.id = 'menu-bil-mode';
        sel.className = 'ai-selector';
        sel.setAttribute('aria-label', 'Billiards Mode');
        const labels = { 'ai': 'VS AI', '2p': '2P' };
        const modes = spec.modes || ['ai', '2p'];
        for (const m of modes) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ai-opt';
          btn.setAttribute('data-bil', String(m));
          btn.textContent = labels[String(m)] || String(m).toUpperCase();
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.resetIdleTimer();
            this.billiardsMode = String(m);
            this.selectedIndex = idx;
            this.menuAudio.playMove();
            this.syncMenuSelection(false);
          });
          sel.appendChild(btn);
        }
        tile.appendChild(sel);
      }

      tile.addEventListener('click', () => {
        this.selectedIndex = idx;
        this.launchGame(spec.id);
      });

      tile.addEventListener('pointerenter', () => {
        if (this.selectedIndex !== idx) {
          this.selectedIndex = idx;
          this.syncMenuSelection(false);
        }
      });

      this.choicesEl.appendChild(tile);
    });
  }

  getSelectedGame() {
    return this.games[this.selectedIndex] || this.games[0];
  }

  resetIdleTimer() {
    this.idleSeconds = 0;
  }

  triggerCabinetTransition() {
    const el = document.getElementById('cabinet-transition');
    if (!el) return;
    el.classList.remove('active');
    void el.offsetWidth;
    el.classList.add('active');
  }

  toggleCrt() {
    this.crtEnabled = !this.crtEnabled;
    setSavedCrt(this.crtEnabled);
    applyCabinetCrtClass(this.crtEnabled);
    this.syncGlobalToggles();
    if (this.iframe && !this.iframe.classList.contains('hidden')) {
      this.iframe.contentWindow?.postMessage({ type: 'CABINET_CRT', enabled: this.crtEnabled }, '*');
    }
  }

  syncGlobalToggles() {
    const muted = getSavedMuted();
    const musicMuted = getSavedMusicMuted();
    const menuCrt = document.getElementById('menu-btn-crt');
    const menuMusic = document.getElementById('menu-btn-music');
    const menuMute = document.getElementById('menu-btn-mute');

    if (menuCrt) {
      menuCrt.textContent = this.crtEnabled ? 'CRT ON' : 'CRT OFF';
      menuCrt.classList.toggle('active', this.crtEnabled);
    }
    if (menuMusic) {
      menuMusic.textContent = musicMuted ? 'BGM OFF' : 'BGM ON';
      menuMusic.classList.toggle('muted', musicMuted);
    }
    if (menuMute) {
      menuMute.textContent = muted ? 'SFX OFF' : 'SFX ON';
      menuMute.classList.toggle('muted', muted);
    }
  }

  refreshMenuHighScores() {
    for (const spec of this.games) {
      const el = document.getElementById(`menu-hi-${spec.id}`);
      if (el) {
        const hi = readHiScore(spec.hiScoreKey, spec.defaultHiScore || 0);
        el.textContent = `HI ${String(hi).padStart(6, '0')}`;
      }
    }
  }

  bindGlobalEvents() {
    document.getElementById('menu-btn-start')?.addEventListener('click', () => {
      const spec = this.getSelectedGame();
      if (spec) this.launchGame(spec.id);
    });

    document.getElementById('menu-btn-crt')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.resetIdleTimer();
      this.toggleCrt();
      this.menuAudio.playMove();
    });

    document.getElementById('menu-btn-music')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.resetIdleTimer();
      const nextMuted = !getSavedMusicMuted();
      setSavedMusicMuted(nextMuted);
      this.syncGlobalToggles();
      if (this.iframe && !this.iframe.classList.contains('hidden')) {
        this.iframe.contentWindow?.postMessage({ type: 'CABINET_MUSIC', muted: nextMuted }, '*');
      }
      this.menuAudio.playMove();
    });

    document.getElementById('menu-btn-mute')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.resetIdleTimer();
      const nextMuted = !getSavedMuted();
      setSavedMuted(nextMuted);
      this.menuAudio.setMuted(nextMuted);
      this.syncGlobalToggles();
      if (!nextMuted) this.menuAudio.playMove();
    });

    window.addEventListener('pointerdown', () => { if (!this.activeGameId) this.resetIdleTimer(); }, { passive: true });
    window.addEventListener('pointermove', () => { if (!this.activeGameId) this.resetIdleTimer(); }, { passive: true });
    window.addEventListener('touchstart', () => { if (!this.activeGameId) this.resetIdleTimer(); }, { passive: true });

    window.addEventListener('message', (e) => {
      if (!e.data) return;
      if (e.data.type === 'RETURN_TO_ARCADE') {
        this.showMenu();
      } else if (e.data.type === 'CABINET_CRT_TOGGLE') {
        this.toggleCrt();
      } else if (e.data.type === 'CABINET_MUTE_SYNC') {
        setSavedMuted(Boolean(e.data.muted));
        this.menuAudio.setMuted(Boolean(e.data.muted));
        this.syncGlobalToggles();
      } else if (e.data.type === 'CABINET_MUSIC_SYNC') {
        setSavedMusicMuted(Boolean(e.data.muted));
        this.syncGlobalToggles();
      }
    });

    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (k === 'g' && !e.repeat) {
        this.toggleCrt();
        return;
      }
      if (this.activeGameId || performance.now() < this.menuReturnCooldown) return;
      this.resetIdleTimer();
      const cur = this.getSelectedGame();
      if (k === 'arrowleft' || k === 'arrowup' || k === 'a' || k === 'w') {
        this.selectedIndex = (this.selectedIndex + this.games.length - 1) % this.games.length;
        this.syncMenuSelection(true);
      } else if (k === 'arrowright' || k === 'arrowdown' || k === 'd' || k === 's') {
        this.selectedIndex = (this.selectedIndex + 1) % this.games.length;
        this.syncMenuSelection(true);
      } else if (['1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(k)) {
        if (cur?.id === 'bomberman' && ['1', '2', '3'].includes(k)) {
          this.bombermanAiCount = parseInt(k, 10);
          this.syncMenuSelection(true);
        } else if (parseInt(k, 10) <= this.games.length) {
          this.selectedIndex = parseInt(k, 10) - 1;
          this.syncMenuSelection(true);
        }
      } else if (k === '0') {
        if (cur?.id === 'bomberman') {
          this.bombermanAiCount = 0;
          this.syncMenuSelection(true);
        } else if (this.games.length >= 10) {
          this.selectedIndex = 9;
          this.syncMenuSelection(true);
        }
      } else if (k === 'm' && !e.repeat) {
        const nextMuted = !getSavedMusicMuted();
        setSavedMusicMuted(nextMuted);
        this.syncGlobalToggles();
      } else if (k === 'n' && !e.repeat) {
        const nextMuted = !getSavedMuted();
        setSavedMuted(nextMuted);
        this.menuAudio.setMuted(nextMuted);
        this.syncGlobalToggles();
      } else if ((k === 'enter' || k === ' ') && cur) {
        e.preventDefault();
        this.launchGame(cur.id);
      }
    });
  }

  syncMenuSelection(playSound = false) {
    if (playSound) this.menuAudio.playMove();
    const cur = this.getSelectedGame();
    if (!cur) return;
    this.games.forEach((g) => {
      document.getElementById(`arcade-pick-${g.id}`)?.classList.toggle('selected', g.id === cur.id);
    });
    document.querySelectorAll('#menu-bm-ai [data-ai]').forEach((b) => {
      const raw = b.getAttribute('data-ai');
      const isMatch = raw === 'multi'
        ? this.bombermanAiCount === 'multi'
        : parseInt(raw, 10) === this.bombermanAiCount;
      b.classList.toggle('active', isMatch);
    });
    document.querySelectorAll('#menu-mm-mode [data-mm]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-mm') === this.marbleMode);
    });
    document.querySelectorAll('#menu-bil-mode [data-bil]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-bil') === this.billiardsMode);
    });
    const strip = document.getElementById('menu-control-strip');
    if (strip) {
      strip.textContent = (cur.id === 'bomberman' && this.bombermanAiCount === 'multi')
        ? 'MULTI · KB + 2 PADS + MAX 1 CPU · BATTLE OR CO-OP'
        : (cur.id === 'marble' && this.marbleMode === 'ai')
          ? 'VS AI RED MARBLE · FINISH 1ST FOR +5s BONUS · DRAG / WASD / GAMEPAD'
          : (cur.id === 'billiards' && this.billiardsMode === '2p')
            ? '2P HOTSEAT 8-BALL · HOLD CLICK (PC) OR LEFT CUE BAR (TOUCH) · SPIN'
            : (cur.controls || '');
    }
    this.menuBackdrop?.setSelectedIndex(this.selectedIndex);
  }

  startMenuLoop() {
    const poll = (now) => {
      requestAnimationFrame(poll);
      const dt = Math.min((now - this.lastMenuPollTime) / 1000, 0.1);
      this.lastMenuPollTime = now;

      if (this.activeGameId) return;

      const gp = this.gamepadPoller.poll(2);
      const menuPadBadge = document.getElementById('menu-gamepad-badge');
      if (menuPadBadge) {
        menuPadBadge.classList.toggle('hidden', gp.count === 0);
        if (gp.count > 0) menuPadBadge.textContent = gp.badgeText;
      }

      if (performance.now() >= this.menuReturnCooldown && gp.pads[0]) {
        const pad = gp.pads[0];
        const anyDir = pad.dir4.left || pad.dir4.right || pad.dir4.up || pad.dir4.down;
        if (anyDir || pad.anyJustPressed()) this.resetIdleTimer();

        const cur = this.getSelectedGame();
        const bmModes = [0, 1, 2, 3, 'multi'];

        if (pad.justDir.left || pad.justDir.up || pad.just('l1')) {
          this.selectedIndex = (this.selectedIndex + this.games.length - 1) % this.games.length;
          this.menuAudio.playMove();
          this.syncMenuSelection(false);
        } else if (pad.justDir.right || pad.justDir.down || pad.just('r1')) {
          this.selectedIndex = (this.selectedIndex + 1) % this.games.length;
          this.menuAudio.playMove();
          this.syncMenuSelection(false);
        } else if (cur?.id === 'bomberman' && (pad.just('b') || pad.just('r2'))) {
          const idx = Math.max(0, bmModes.indexOf(this.bombermanAiCount));
          this.bombermanAiCount = bmModes[(idx + 1) % bmModes.length];
          this.menuAudio.playMove();
          this.syncMenuSelection(false);
        } else if (cur?.id === 'bomberman' && pad.just('l2')) {
          const idx = Math.max(0, bmModes.indexOf(this.bombermanAiCount));
          this.bombermanAiCount = bmModes[(idx + bmModes.length - 1) % bmModes.length];
          this.menuAudio.playMove();
          this.syncMenuSelection(false);
        } else if (cur?.id === 'marble' && (pad.just('b') || pad.just('l2') || pad.just('r2'))) {
          this.marbleMode = this.marbleMode === '1p' ? 'ai' : '1p';
          this.menuAudio.playMove();
          this.syncMenuSelection(false);
        } else if (cur?.id === 'billiards' && (pad.just('b') || pad.just('l2') || pad.just('r2'))) {
          this.billiardsMode = this.billiardsMode === 'ai' ? '2p' : 'ai';
          this.menuAudio.playMove();
          this.syncMenuSelection(false);
        } else if (pad.just('l2')) {
          this.selectedIndex = (this.selectedIndex + this.games.length - 1) % this.games.length;
          this.menuAudio.playMove();
          this.syncMenuSelection(false);
        } else if (pad.just('r2')) {
          this.selectedIndex = (this.selectedIndex + 1) % this.games.length;
          this.menuAudio.playMove();
          this.syncMenuSelection(false);
        } else if (pad.just('x') || pad.just('l3')) {
          const nextMuted = !getSavedMusicMuted();
          setSavedMusicMuted(nextMuted);
          this.syncGlobalToggles();
          this.menuAudio.playMove();
        } else if (pad.just('y') || pad.just('r3')) {
          const nextMuted = !getSavedMuted();
          setSavedMuted(nextMuted);
          this.menuAudio.setMuted(nextMuted);
          this.syncGlobalToggles();
          if (!nextMuted) this.menuAudio.playMove();
        } else if (pad.just('select') || pad.just('home')) {
          this.toggleCrt();
          this.menuAudio.playMove();
        } else if ((pad.just('a') || pad.just('start')) && cur) {
          this.launchGame(cur.id);
          return;
        }
      }

      this.idleSeconds += dt;
      if (this.idleSeconds >= MENU_IDLE_DEMO_SECONDS && this.games.length > 0) {
        const demoSpec = this.games[this.demoCycleIndex % this.games.length];
        this.demoCycleIndex++;
        this.idleSeconds = 0;
        this.launchGame(demoSpec.id, { demo: true });
      }
    };
    requestAnimationFrame(poll);
  }

  showMenu() {
    if (this.activeGameId) {
      this.triggerCabinetTransition();
      this.activeGameId = null;
    }
    if (this.iframe) {
      this.iframe.onload = null;
      this.iframe.src = 'about:blank';
      this.iframe.classList.add('hidden');
    }

    this.idleSeconds = 0;
    this.menuReturnCooldown = performance.now() + 280;
    this.gamepadPoller.syncHeld(2);
    this.menuOverlay?.classList.remove('hidden');
    document.body.dataset.game = 'menu';
    this.refreshMenuHighScores();
    this.syncGlobalToggles();
    if (!this.menuBackdrop) {
      this.menuBackdrop = new ArcadeMenuBackdrop(this.container);
    }
    this.syncMenuSelection(false);
  }

  launchGame(id, { demo = false } = {}) {
    const spec = this.games.find((g) => g.id === id);
    if (!spec) return;

    if (!demo) {
      this.menuAudio.playCoin();
      this.triggerCabinetTransition();
    }

    if (this.menuBackdrop) {
      this.menuBackdrop.dispose();
      this.menuBackdrop = null;
    }
    this.menuOverlay?.classList.add('hidden');
    document.body.dataset.game = id;
    this.activeGameId = id;
    this.syncGlobalToggles();

    const params = {};
    if (demo) params.demo = '1';
    if (!demo && id === 'bomberman') {
      params.ai = String(this.bombermanAiCount);
    }
    if (!demo && id === 'marble') {
      params.mode = this.marbleMode;
    }
    if (!demo && id === 'billiards') {
      params.mode = this.billiardsMode;
    }

    if (this.iframe) {
      this.iframe.title = spec.title || spec.name;
      this.iframe.classList.remove('hidden');
      this.iframe.onload = () => {
        this.iframe?.focus();
        this.iframe?.contentWindow?.focus?.();
        this.iframe?.contentWindow?.postMessage({ type: 'CABINET_CRT', enabled: this.crtEnabled }, '*');
        this.iframe?.contentWindow?.postMessage({ type: 'CABINET_MUSIC', muted: getSavedMusicMuted() }, '*');
      };
      this.iframe.src = buildGameUrl(spec, params);
      this.iframe.focus();
    }
  }
}

new ArcadeLauncher();
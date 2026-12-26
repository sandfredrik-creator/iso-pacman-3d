// ISO BILLIARDS 3D — Realistic Classic Pool Hall Three.js Top-Down Isometric Renderer

import * as THREE from '../../../shared/vendor/three.module.min.js';
import {
  APRON_HEIGHT,
  BALL_RADIUS,
  BALL_SPECS,
  CORNER_GAP,
  CUSHION_HEIGHT,
  CUSHION_WIDTH,
  HALF_L,
  HALF_W,
  HEAD_STRING_X,
  POCKETS,
  RAIL_HEIGHT,
  RAIL_WIDTH,
  SIDE_GAP,
  SLATE_THICKNESS,
  TABLE_LENGTH,
  TABLE_WIDTH,
} from './constants.js';
import {
  createBaizeTextures,
  createBallTexture,
  createContactShadowTexture,
  createMahoganyTextures,
  createParlorFloorTexture,
  createPoolHallEnvMap,
} from './textures.js';

// Spherical 3D isometric orthographic camera presets (C key cycles; manual orbit/zoom works from any angle)
export const CAMERA_MODES = [
  {
    name: 'ISOMETRIC',
    yaw: 0.177,      // ~10 deg gentle isometric offset
    pitch: 1.048,    // ~60 deg elevated 3/4 view
    zoom: 1.0,
    panX: 0,
    panZ: -0.06,
  },
  {
    name: 'PARLOR ISO',
    yaw: -0.62,      // Classic 3/4 diagonal parlor angle
    pitch: 0.90,     // ~52 deg
    zoom: 0.90,
    panX: -0.04,
    panZ: -0.10,
  },
  {
    name: 'CUE VIEW',
    yaw: -Math.PI / 2,
    pitch: 0.44,     // ~25 deg low 3D sightline behind the cue stick
    zoom: 1.32,
    panX: 0,
    panZ: 0,
    followCue: true,
  },
  {
    name: 'OVERHEAD',
    yaw: 0,
    pitch: 1.562,    // ~89.5 deg surgical top-down view
    zoom: 1.08,
    panX: 0,
    panZ: -0.05,
  },
];

const BASE_EXTENT_X = 1.76;
const BASE_EXTENT_Y = 1.12;
const ORBIT_RADIUS = 6.0;
const MIN_PITCH = 0.30;  // ~17 deg low table-level inspection
const MAX_PITCH = 1.562; // ~89.5 deg overhead (avoids gimbal lock)
const MIN_ZOOM = 0.70;
const MAX_ZOOM = 2.85;

function shortestAngleDelta(from, to) {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class BilliardsRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.cameraModeIndex = 0;
    this.isFreeCamera = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f0b09);
    // Subtle dark parlor atmospheric falloff so low-angle 3D orbits fade smoothly at floor edges
    this.scene.fog = new THREE.FogExp2(0x0f0b09, 0.042);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    // Warm overhead billiard lamp studio reflections (makes resin balls & brass shine authentically)
    this.envMap = createPoolHallEnvMap(this.renderer);
    this.scene.environment = this.envMap;

    // Orthographic camera with full 3D spherical orbit, tilt, pan & zoom
    this.camera = new THREE.OrthographicCamera(-2, 2, 1.2, -1.2, 0.1, 30);

    const p0 = CAMERA_MODES[0];
    this.targetYaw = p0.yaw;
    this.targetPitch = p0.pitch;
    this.targetZoom = p0.zoom;
    this.targetPanX = p0.panX;
    this.targetPanZ = p0.panZ;

    this.currentYaw = p0.yaw;
    this.currentPitch = p0.pitch;
    this.currentZoom = p0.zoom;
    this.currentPanX = p0.panX;
    this.currentPanZ = p0.panZ;

    // Raycaster & horizontal slate plane for exact mouse/touch -> table world-space mapping
    this.raycaster = new THREE.Raycaster();
    this.slatePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BALL_RADIUS);
    this.ndc = new THREE.Vector2();

    // Lighting, parlor floor, 9-foot mahogany table, 16 Aramith balls, cue stick, aim guides, subtle chalk dust
    this._setupLighting();
    this._buildParlorRoom();
    this._buildTable();
    this._buildBalls();
    this._buildCueStick();
    this._buildAimGuides();
    this._buildChalkDust();

    // Cue stroke visual animation state
    this.cueStrikeAnim = 0; // >0 briefly after release for authentic follow-through
    this.cueStrikeDirX = 1;
    this.cueStrikeDirZ = 0;
    this.cueStrikePower = 0;
    this.cueStrikeOriginX = 0;
    this.cueStrikeOriginZ = 0;

    this.resize();
  }

  _setupLighting() {
    // Soft warm pool hall ambient
    const hemi = new THREE.HemisphereLight(0xffe8c6, 0x152b20, 0.48);
    this.scene.add(hemi);

    // Primary overhead billiard lamp (casts soft shadows across the emerald baize)
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.55);
    keyLight.position.set(0.35, 3.8, 0.45);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 9;
    keyLight.shadow.camera.left = -2.1;
    keyLight.shadow.camera.right = 2.1;
    keyLight.shadow.camera.top = 1.4;
    keyLight.shadow.camera.bottom = -1.4;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.004;
    this.scene.add(keyLight);

    // Three warm pool-hall pendant point lights evenly illuminating the 9-foot playing bed
    const lampPositions = [-0.78, 0.0, 0.78];
    for (const lx of lampPositions) {
      const pLight = new THREE.PointLight(0xffe7c2, 1.25, 5.2, 1.6);
      pLight.position.set(lx, 1.32, 0);
      this.scene.add(pLight);
    }

    // Subtle cool back rim light to separate mahogany rails cleanly from dark parlor floor
    const rim = new THREE.DirectionalLight(0xaabbd4, 0.28);
    rim.position.set(-1.5, 2.2, -2.5);
    this.scene.add(rim);
  }

  _buildParlorRoom() {
    const floorTex = createParlorFloorTexture();
    floorTex.repeat.set(8, 8);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.78,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -SLATE_THICKNESS - APRON_HEIGHT - 0.36;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Subtle warm under-table floor shadow footprint
    const shadowTex = createContactShadowTexture();
    const underShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(TABLE_LENGTH + 0.85, TABLE_WIDTH + 0.85),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      })
    );
    underShadow.rotation.x = -Math.PI / 2;
    underShadow.position.y = floor.position.y + 0.004;
    this.scene.add(underShadow);
  }

  _buildTable() {
    const tableGroup = new THREE.Group();
    this.scene.add(tableGroup);

    const { map: baizeMap, bumpMap: baizeBump } = createBaizeTextures();
    const mahoganyMap = createMahoganyTextures();

    const baizeMat = new THREE.MeshStandardMaterial({
      map: baizeMap,
      bumpMap: baizeBump,
      bumpScale: 0.0018,
      roughness: 0.90,
      metalness: 0.0,
    });

    const cushionClothMat = new THREE.MeshStandardMaterial({
      color: 0x155437,
      bumpMap: baizeBump,
      bumpScale: 0.0014,
      roughness: 0.86,
      metalness: 0.0,
    });

    const mahoganyMat = new THREE.MeshPhysicalMaterial({
      map: mahoganyMap,
      roughness: 0.34,
      metalness: 0.04,
      clearcoat: 0.55,
      clearcoatRoughness: 0.24,
    });

    const darkApronMat = new THREE.MeshStandardMaterial({
      map: mahoganyMap,
      color: 0x8a6d62,
      roughness: 0.46,
      metalness: 0.05,
    });

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc9a152,
      roughness: 0.28,
      metalness: 0.88,
    });

    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x1e130e,
      roughness: 0.78,
      metalness: 0.04,
    });

    const pearlMat = new THREE.MeshPhysicalMaterial({
      color: 0xeee8d5,
      roughness: 0.16,
      metalness: 0.12,
      clearcoat: 0.8,
    });

    // === 1. SLATE BED (with clean pocket cutouts using ShapeGeometry so balls drop visibly into wells!) ===
    const bedOuterL = HALF_L + CUSHION_WIDTH * 0.95;
    const bedOuterW = HALF_W + CUSHION_WIDTH * 0.95;
    const bedShape = new THREE.Shape();
    bedShape.moveTo(-bedOuterL, -bedOuterW);
    bedShape.lineTo(bedOuterL, -bedOuterW);
    bedShape.lineTo(bedOuterL, bedOuterW);
    bedShape.lineTo(-bedOuterL, bedOuterW);
    bedShape.closePath();

    // Punch circular holes at each pocket well so balls descend cleanly below the felt
    for (const p of POCKETS) {
      const hole = new THREE.Path();
      // Shape is in XY, rotated -PI/2 around X -> shape (x, y) maps to world (x, -y) => y = -p.z
      hole.absarc(p.x, -p.z, p.r * 0.96, 0, Math.PI * 2, true);
      bedShape.holes.push(hole);
    }

    const bedGeo = new THREE.ShapeGeometry(bedShape, 24);
    // Remap UV cleanly across the playing area [-HALF_L, HALF_L] x [-HALF_W, HALF_W]
    const posAttr = bedGeo.attributes.position;
    const uvAttr = bedGeo.attributes.uv;
    for (let i = 0; i < posAttr.count; i++) {
      const sx = posAttr.getX(i);
      const sy = posAttr.getY(i);
      const u = (sx + HALF_L) / TABLE_LENGTH;
      const v = (sy + HALF_W) / TABLE_WIDTH;
      uvAttr.setXY(i, u, v);
    }
    uvAttr.needsUpdate = true;

    const bedMesh = new THREE.Mesh(bedGeo, baizeMat);
    bedMesh.rotation.x = -Math.PI / 2;
    bedMesh.position.y = 0;
    bedMesh.receiveShadow = true;
    tableGroup.add(bedMesh);

    // === 2. DARK LEATHER POCKET DROP WELLS & LINERS ===
    const wellMat = new THREE.MeshStandardMaterial({
      color: 0x090605,
      roughness: 0.95,
      side: THREE.BackSide,
    });

    for (const p of POCKETS) {
      // Deep dark cylinder well under each pocket opening
      const well = new THREE.Mesh(
        new THREE.CylinderGeometry(p.r * 0.96, p.r * 0.86, 0.14, 24, 1, true),
        wellMat
      );
      well.position.set(p.x, -0.07, p.z);
      tableGroup.add(well);

      // Dark bottom cap of pocket basket
      const bottom = new THREE.Mesh(
        new THREE.CircleGeometry(p.r * 0.88, 20),
        new THREE.MeshBasicMaterial({ color: 0x050303 })
      );
      bottom.rotation.x = -Math.PI / 2;
      bottom.position.set(p.x, -0.135, p.z);
      tableGroup.add(bottom);

      // Subtle dark leather collar lining the pocket opening
      const collar = new THREE.Mesh(
        new THREE.TorusGeometry(p.r * 0.98, 0.008, 10, 28),
        leatherMat
      );
      collar.rotation.x = Math.PI / 2;
      collar.position.set(p.x, 0.003, p.z);
      tableGroup.add(collar);
    }

    // === 3. SIX BEVELED RUBBER CUSHIONS (cloth-wrapped, matching physics geometry!) ===
    const makeTrapezoidCushion = (len, innerCutL, innerCutR, depth, height) => {
      // Cross-section in XZ (extruded vertically along Y)
      const shape = new THREE.Shape();
      // Back edge (against wood rail) is wider; front nose edge tapers inward at pocket mouths
      shape.moveTo(-len / 2, 0);
      shape.lineTo(len / 2, 0);
      shape.lineTo(len / 2 - innerCutR, depth);
      shape.lineTo(-len / 2 + innerCutL, depth);
      shape.closePath();

      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: height,
        bevelEnabled: true,
        bevelThickness: 0.005,
        bevelSize: 0.004,
        bevelSegments: 2,
      });
      // Extrude runs along +Z; rotate -PI/2 around X so extrusion height goes along +Y
      geo.rotateX(-Math.PI / 2);
      return geo;
    };

    const longSegLen = HALF_L - CORNER_GAP - SIDE_GAP;
    const shortSegLen = TABLE_WIDTH - CORNER_GAP * 2;
    const ch = CUSHION_HEIGHT - 0.006;
    const cw = CUSHION_WIDTH;

    // Top-left & top-right cushions (nose at z = -HALF_W, extending back to z = -HALF_W - cw)
    const addTopCushion = (xStart, xEnd, cutL, cutR) => {
      const len = xEnd - xStart;
      const geo = makeTrapezoidCushion(len + cutL + cutR, cutL, cutR, cw, ch);
      // Shape goes from y=0 (back) to y=+cw (nose); after rotateX(-PI/2), +y became -z!
      // Flip around Y by PI so back is at -z and nose is at +z
      geo.rotateY(Math.PI);
      // After rotateY(PI): back at z=0, nose at z=+cw, cutL swapped with cutR -> compensate
      const m = new THREE.Mesh(geo, cushionClothMat);
      m.position.set((xStart + xEnd) / 2 + (cutR - cutL) * 0.5, 0.002, -HALF_W - cw);
      m.castShadow = true;
      m.receiveShadow = true;
      tableGroup.add(m);
    };

    // Cleaner direct trapezoidal prism helper in exact world XZ coordinates!
    const addPrismCushion = (ptsXZ, height = CUSHION_HEIGHT) => {
      const shape = new THREE.Shape();
      shape.moveTo(ptsXZ[0][0], -ptsXZ[0][1]);
      for (let i = 1; i < ptsXZ.length; i++) {
        shape.lineTo(ptsXZ[i][0], -ptsXZ[i][1]);
      }
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: height - 0.006,
        bevelEnabled: true,
        bevelThickness: 0.0045,
        bevelSize: 0.0035,
        bevelSegments: 2,
      });
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, cushionClothMat);
      mesh.position.y = 0.002;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      tableGroup.add(mesh);
    };

    const L = HALF_L;
    const W = HALF_W;
    const cg = CORNER_GAP;
    const sg = SIDE_GAP;
    const jC = 0.036; // bevel flare into corner pocket mouth
    const jS = 0.016; // bevel flare into side pocket mouth

    // Top-left cushion
    addPrismCushion([
      [-L + cg, -W],
      [-sg, -W],
      [-sg + jS, -W - cw],
      [-L + cg - jC, -W - cw],
    ]);
    // Top-right cushion
    addPrismCushion([
      [sg, -W],
      [L - cg, -W],
      [L - cg + jC, -W - cw],
      [sg - jS, -W - cw],
    ]);
    // Bottom-left cushion
    addPrismCushion([
      [-L + cg - jC, W + cw],
      [-sg + jS, W + cw],
      [-sg, W],
      [-L + cg, W],
    ]);
    // Bottom-right cushion
    addPrismCushion([
      [sg - jS, W + cw],
      [L - cg + jC, W + cw],
      [L - cg, W],
      [sg, W],
    ]);
    // Left short cushion
    addPrismCushion([
      [-L - cw, -W + cg - jC],
      [-L, -W + cg],
      [-L, W - cg],
      [-L - cw, W - cg + jC],
    ]);
    // Right short cushion
    addPrismCushion([
      [L, -W + cg],
      [L + cw, -W + cg - jC],
      [L + cw, W - cg + jC],
      [L, W - cg],
    ]);

    // === 4. HAND-RUBBED MAHOGANY TOP RAILS ===
    const outerL = L + cw + RAIL_WIDTH;
    const outerW = W + cw + RAIL_WIDTH;
    const innerL = L + cw;
    const innerW = W + cw;

    const addMahoganyRail = (x0, x1, z0, z1) => {
      const sx = x1 - x0;
      const sz = z1 - z0;
      const geo = new THREE.BoxGeometry(sx, RAIL_HEIGHT, sz);
      const mesh = new THREE.Mesh(geo, mahoganyMat);
      mesh.position.set((x0 + x1) * 0.5, RAIL_HEIGHT * 0.5 - 0.002, (z0 + z1) * 0.5);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      tableGroup.add(mesh);
    };

    const cornerCut = 0.082;
    const sideCut = 0.068;

    // 4 long mahogany rail segments (between corner & side castings)
    addMahoganyRail(-innerL + cornerCut, -sideCut, -outerW, -innerW);
    addMahoganyRail(sideCut, innerL - cornerCut, -outerW, -innerW);
    addMahoganyRail(-innerL + cornerCut, -sideCut, innerW, outerW);
    addMahoganyRail(sideCut, innerL - cornerCut, innerW, outerW);
    // 2 short mahogany rail segments
    addMahoganyRail(-outerL, -innerL, -innerW + cornerCut, innerW - cornerCut);
    addMahoganyRail(innerL, outerL, -innerW + cornerCut, innerW - cornerCut);

    // Subtle dark recessed trim molding around outer rail perimeter
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x24100a, roughness: 0.42, metalness: 0.08 });
    const trimLongGeo = new THREE.BoxGeometry(outerL * 2 + 0.014, 0.016, 0.012);
    for (const tz of [-outerW - 0.004, outerW + 0.004]) {
      const m = new THREE.Mesh(trimLongGeo, trimMat);
      m.position.set(0, -0.005, tz);
      tableGroup.add(m);
    }
    const trimShortGeo = new THREE.BoxGeometry(0.012, 0.016, outerW * 2 + 0.014);
    for (const tx of [-outerL - 0.004, outerL + 0.004]) {
      const m = new THREE.Mesh(trimShortGeo, trimMat);
      m.position.set(tx, -0.005, 0);
      tableGroup.add(m);
    }

    // === 5. 18 MOTHER-OF-PEARL DIAMOND SIGHTS (exact regulation 1/8-table spacing!) ===
    const diamondShape = new THREE.Shape();
    diamondShape.moveTo(0, 0.011);
    diamondShape.lineTo(0.006, 0);
    diamondShape.lineTo(0, -0.011);
    diamondShape.lineTo(-0.006, 0);
    diamondShape.closePath();
    const diamondGeo = new THREE.ShapeGeometry(diamondShape);
    diamondGeo.rotateX(-Math.PI / 2);

    const railMidZ = innerW + RAIL_WIDTH * 0.52;
    const railMidX = innerL + RAIL_WIDTH * 0.52;
    const sightY = RAIL_HEIGHT - 0.0012;

    // 6 sights along top rail, 6 along bottom rail (at ±1/8, ±2/8, ±3/8 of table length)
    for (const frac of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) {
      const sx = frac * L;
      for (const sz of [-railMidZ, railMidZ]) {
        const d = new THREE.Mesh(diamondGeo, pearlMat);
        d.position.set(sx, sightY, sz);
        tableGroup.add(d);
      }
    }
    // 3 sights along left rail, 3 along right rail (at -1/4, 0, +1/4 of table width)
    for (const frac of [-0.5, 0, 0.5]) {
      const sz = frac * W;
      for (const sx of [-railMidX, railMidX]) {
        const d = new THREE.Mesh(diamondGeo, pearlMat);
        d.rotation.y = Math.PI / 2;
        d.position.set(sx, sightY, sz);
        tableGroup.add(d);
      }
    }

    // === 6. BRUSHED ANTIQUE BRASS CORNER & SIDE POCKET CASTINGS ===
    const makeCornerCasting = (signX, signZ) => {
      const grp = new THREE.Group();
      const cx = signX * (innerL + RAIL_WIDTH * 0.42);
      const cz = signZ * (innerW + RAIL_WIDTH * 0.42);
      // Curved brass corner cap wrapping the pocket smoothly
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(RAIL_WIDTH * 0.86, RAIL_WIDTH * 0.90, RAIL_HEIGHT + 0.004, 24),
        brassMat
      );
      cap.position.set(cx, RAIL_HEIGHT * 0.5 - 0.001, cz);
      cap.castShadow = true;
      grp.add(cap);

      // Inner dark leather crescent over pocket opening
      const p = POCKETS.find((pk) => Math.sign(pk.x) === signX && Math.sign(pk.z) === signZ);
      if (p) {
        const cutout = new THREE.Mesh(
          new THREE.CylinderGeometry(p.r * 0.95, p.r * 0.95, RAIL_HEIGHT + 0.008, 20),
          new THREE.MeshBasicMaterial({ color: 0x060403 })
        );
        cutout.position.set(p.x, RAIL_HEIGHT * 0.5 - 0.001, p.z);
        grp.add(cutout);

        const leatherRim = new THREE.Mesh(
          new THREE.TorusGeometry(p.r * 1.0, 0.011, 10, 24),
          leatherMat
        );
        leatherRim.rotation.x = Math.PI / 2;
        leatherRim.position.set(p.x, RAIL_HEIGHT + 0.001, p.z);
        grp.add(leatherRim);
      }

      // Flanking brass wings connecting smoothly into mahogany rails
      const wingX = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, RAIL_HEIGHT + 0.002, RAIL_WIDTH + 0.006),
        brassMat
      );
      wingX.position.set(signX * (innerL - 0.03), RAIL_HEIGHT * 0.5 - 0.001, signZ * (innerW + RAIL_WIDTH * 0.5));
      const wingZ = new THREE.Mesh(
        new THREE.BoxGeometry(RAIL_WIDTH + 0.006, RAIL_HEIGHT + 0.002, 0.11),
        brassMat
      );
      wingZ.position.set(signX * (innerL + RAIL_WIDTH * 0.5), RAIL_HEIGHT * 0.5 - 0.001, signZ * (innerW - 0.03));
      grp.add(wingX, wingZ);
      tableGroup.add(grp);
    };

    makeCornerCasting(-1, -1);
    makeCornerCasting(1, -1);
    makeCornerCasting(-1, 1);
    makeCornerCasting(1, 1);

    // Side pocket brass plates (top & bottom center)
    for (const signZ of [-1, 1]) {
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(sideCut * 2.18, RAIL_HEIGHT + 0.003, RAIL_WIDTH + 0.008),
        brassMat
      );
      plate.position.set(0, RAIL_HEIGHT * 0.5 - 0.001, signZ * (innerW + RAIL_WIDTH * 0.5));
      plate.castShadow = true;
      tableGroup.add(plate);

      const p = POCKETS.find((pk) => pk.x === 0 && Math.sign(pk.z) === signZ);
      if (p) {
        const leatherRim = new THREE.Mesh(
          new THREE.TorusGeometry(p.r * 0.99, 0.010, 10, 24),
          leatherMat
        );
        leatherRim.rotation.x = Math.PI / 2;
        leatherRim.position.set(p.x, RAIL_HEIGHT + 0.001, p.z);
        tableGroup.add(leatherRim);

        // Dark pocket aperture mask inside brass plate
        const holeMask = new THREE.Mesh(
          new THREE.CylinderGeometry(p.r * 0.94, p.r * 0.94, RAIL_HEIGHT + 0.007, 20),
          new THREE.MeshBasicMaterial({ color: 0x060403 })
        );
        holeMask.position.set(p.x, RAIL_HEIGHT * 0.5 - 0.001, p.z);
        tableGroup.add(holeMask);
      }
    }

    // === 7. MAHOGANY CABINET APRON & TURNED TABLE LEGS ===
    const cabinetBox = new THREE.Mesh(
      new THREE.BoxGeometry(outerL * 2 - 0.08, SLATE_THICKNESS + APRON_HEIGHT, outerW * 2 - 0.08),
      darkApronMat
    );
    cabinetBox.position.set(0, -(SLATE_THICKNESS + APRON_HEIGHT) * 0.5 - 0.006, 0);
    cabinetBox.castShadow = true;
    cabinetBox.receiveShadow = true;
    tableGroup.add(cabinetBox);

    // Brass nameplate plaque centered on front long apron
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.042, 0.008), brassMat);
    plaque.position.set(0, -0.09, outerW - 0.036);
    tableGroup.add(plaque);

    // 4 solid mahogany legs with brass foot collars
    const legGeo = new THREE.CylinderGeometry(0.068, 0.046, 0.42, 16);
    const footGeo = new THREE.CylinderGeometry(0.049, 0.052, 0.05, 16);
    const legY = -(SLATE_THICKNESS + APRON_HEIGHT) - 0.16;
    for (const lx of [-(outerL - 0.22), outerL - 0.22]) {
      for (const lz of [-(outerW - 0.20), outerW - 0.20]) {
        const leg = new THREE.Mesh(legGeo, darkApronMat);
        leg.position.set(lx, legY, lz);
        leg.castShadow = true;
        tableGroup.add(leg);

        const foot = new THREE.Mesh(footGeo, brassMat);
        foot.position.set(lx, legY - 0.18, lz);
        tableGroup.add(foot);
      }
    }

    // === 8. SUBTLE KITCHEN / HEAD-STRING HIGHLIGHT OVERLAY (for Break Scratch Ball-in-Hand) ===
    const kitchenWidth = HALF_L + HEAD_STRING_X;
    this.kitchenOverlay = new THREE.Mesh(
      new THREE.PlaneGeometry(kitchenWidth, TABLE_WIDTH - 0.01),
      new THREE.MeshBasicMaterial({
        color: 0xf4e3b8,
        transparent: true,
        opacity: 0.09,
        depthWrite: false,
      })
    );
    this.kitchenOverlay.rotation.x = -Math.PI / 2;
    this.kitchenOverlay.position.set(-HALF_L + kitchenWidth * 0.5, 0.0012, 0);
    this.kitchenOverlay.visible = false;
    tableGroup.add(this.kitchenOverlay);
  }

  _buildBalls() {
    this.ballMeshes = new Map();
    this.ballShadows = new Map();

    const sphereGeo = new THREE.SphereGeometry(BALL_RADIUS, 36, 28);
    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(BALL_RADIUS * 2.85, BALL_RADIUS * 2.85);

    for (const spec of BALL_SPECS) {
      const tex = createBallTexture(spec);
      const mat = new THREE.MeshPhysicalMaterial({
        map: tex,
        roughness: 0.10,
        metalness: 0.02,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.15,
      });

      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.ballMeshes.set(spec.id, mesh);

      // Soft contact shadow directly under each ball
      const shadowMesh = new THREE.Mesh(
        shadowGeo,
        new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        })
      );
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.position.y = 0.001;
      this.scene.add(shadowMesh);
      this.ballShadows.set(spec.id, shadowMesh);
    }
  }

  _buildCueStick() {
    // Cue pivot placed at cue-ball center, rotated around Y by aim angle, stick extends along -X (behind cue ball)
    this.cuePivot = new THREE.Group();
    this.cueStick = new THREE.Group();
    this.cuePivot.add(this.cueStick);
    this.scene.add(this.cuePivot);

    // Natural ~4.2 degree upward cue elevation so butt clears the mahogany rail cleanly
    this.cueStick.rotation.z = -0.072;

    const addSegment = (rFront, rBack, len, xStart, mat) => {
      const geo = new THREE.CylinderGeometry(rFront, rBack, len, 18);
      // Cylinder runs along Y; rotate +PI/2 around Z so top (+Y) points along -X? Wait:
      // Rotate -PI/2 around Z puts +Y along +X, -Y along -X.
      // We want front (tip) at x = -xStart, back at x = -(xStart + len).
      geo.rotateZ(-Math.PI / 2);
      const m = new THREE.Mesh(geo, mat);
      m.position.x = -(xStart + len * 0.5);
      m.castShadow = true;
      this.cueStick.add(m);
    };

    const tipMat = new THREE.MeshStandardMaterial({ color: 0x3b6787, roughness: 0.88 });
    const leatherTipMat = new THREE.MeshStandardMaterial({ color: 0x3a2417, roughness: 0.75 });
    const ferruleMat = new THREE.MeshStandardMaterial({ color: 0xf0e9d8, roughness: 0.25 });
    const mapleMat = new THREE.MeshPhysicalMaterial({ color: 0xdec08e, roughness: 0.28, clearcoat: 0.4 });
    const brassCollarMat = new THREE.MeshStandardMaterial({ color: 0xc9a152, roughness: 0.28, metalness: 0.88 });
    const rosewoodMat = new THREE.MeshPhysicalMaterial({ color: 0x4b1d12, roughness: 0.26, clearcoat: 0.6 });
    const wrapMat = new THREE.MeshStandardMaterial({ color: 0x1b1a19, roughness: 0.85 });
    const ebonyMat = new THREE.MeshPhysicalMaterial({ color: 0x181311, roughness: 0.24, clearcoat: 0.65 });

    // Tip starts at local x = 0 (offset backward dynamically by BALL_RADIUS + pullback)
    let cursor = 0;
    addSegment(0.0058, 0.0062, 0.004, cursor, tipMat); cursor += 0.004;
    addSegment(0.0062, 0.0064, 0.005, cursor, leatherTipMat); cursor += 0.005;
    addSegment(0.0064, 0.0067, 0.024, cursor, ferruleMat); cursor += 0.024;
    addSegment(0.0067, 0.0102, 0.68, cursor, mapleMat); cursor += 0.68;
    addSegment(0.0102, 0.0105, 0.018, cursor, brassCollarMat); cursor += 0.018;
    addSegment(0.0105, 0.0124, 0.24, cursor, rosewoodMat); cursor += 0.24;
    addSegment(0.0124, 0.0144, 0.30, cursor, wrapMat); cursor += 0.30;
    addSegment(0.0144, 0.0156, 0.14, cursor, ebonyMat); cursor += 0.14;
    addSegment(0.0154, 0.0148, 0.018, cursor, leatherTipMat);
  }

  _buildAimGuides() {
    this.guideGroup = new THREE.Group();
    this.scene.add(this.guideGroup);

    // 1. Subtle ivory primary aim line (cue ball to first contact)
    const aimGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, BALL_RADIUS, 0),
      new THREE.Vector3(1, BALL_RADIUS, 0),
    ]);
    this.aimLineMat = new THREE.LineDashedMaterial({
      color: 0xf4efe1,
      transparent: true,
      opacity: 0.44,
      dashSize: 0.032,
      gapSize: 0.022,
      depthWrite: false,
    });
    this.aimLine = new THREE.Line(aimGeo, this.aimLineMat);
    this.guideGroup.add(this.aimLine);

    // 2. Delicate translucent ghost-ball circle at contact point
    const ringGeo = new THREE.RingGeometry(BALL_RADIUS * 0.86, BALL_RADIUS * 1.0, 36);
    ringGeo.rotateX(-Math.PI / 2);
    this.ghostRingMat = new THREE.MeshBasicMaterial({
      color: 0xf4efe1,
      transparent: true,
      opacity: 0.46,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ghostRing = new THREE.Mesh(ringGeo, this.ghostRingMat);
    this.ghostRing.position.y = 0.0028;
    this.guideGroup.add(this.ghostRing);

    // 3. Short object-ball departure direction line (~0.30 m realistic guide)
    const objGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, BALL_RADIUS, 0),
      new THREE.Vector3(0.3, BALL_RADIUS, 0),
    ]);
    this.objLineMat = new THREE.LineBasicMaterial({
      color: 0xf4efe1,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    this.objLine = new THREE.Line(objGeo, this.objLineMat);
    this.guideGroup.add(this.objLine);

    // 4. Tiny cue-ball tangent departure tick (~0.13 m)
    const cueDefGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, BALL_RADIUS, 0),
      new THREE.Vector3(0.13, BALL_RADIUS, 0),
    ]);
    this.cueDefMat = new THREE.LineBasicMaterial({
      color: 0xd9cdb2,
      transparent: true,
      opacity: 0.30,
      depthWrite: false,
    });
    this.cueDefLine = new THREE.Line(cueDefGeo, this.cueDefMat);
    this.guideGroup.add(this.cueDefLine);

    // 5. Ball-in-hand placement ring
    const bihGeo = new THREE.RingGeometry(BALL_RADIUS * 1.24, BALL_RADIUS * 1.48, 36);
    bihGeo.rotateX(-Math.PI / 2);
    this.bihRingMat = new THREE.MeshBasicMaterial({
      color: 0xe6c87a,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.bihRing = new THREE.Mesh(bihGeo, this.bihRingMat);
    this.bihRing.position.y = 0.003;
    this.bihRing.visible = false;
    this.scene.add(this.bihRing);
  }

  _buildChalkDust() {
    // Restrained, realistic chalk dust puff particles on firm cue strikes
    this.dustParticles = [];
    const geo = new THREE.SphereGeometry(0.0045, 6, 6);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xcbdce6,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.dustParticles.push({ mesh, mat, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.35 });
    }
  }

  spawnChalkPuff(x, z, dirX, dirZ, power01) {
    if (power01 < 0.25) return;
    const count = Math.min(10, Math.floor(3 + power01 * 7));
    let spawned = 0;
    for (const p of this.dustParticles) {
      if (spawned >= count) break;
      p.mesh.visible = true;
      p.mesh.position.set(
        x - dirX * BALL_RADIUS * 0.9 + (Math.random() - 0.5) * 0.008,
        BALL_RADIUS + (Math.random() - 0.5) * 0.008,
        z - dirZ * BALL_RADIUS * 0.9 + (Math.random() - 0.5) * 0.008
      );
      const spread = 0.18 + power01 * 0.28;
      p.vx = dirX * (0.12 + Math.random() * 0.22) + (Math.random() - 0.5) * spread;
      p.vy = 0.05 + Math.random() * 0.14;
      p.vz = dirZ * (0.12 + Math.random() * 0.22) + (Math.random() - 0.5) * spread;
      p.maxLife = 0.22 + Math.random() * 0.22;
      p.life = p.maxLife;
      p.mesh.scale.setScalar(0.6 + Math.random() * 0.6);
      spawned++;
    }
  }

  triggerCueStrikeAnimation(cueX, cueZ, dirX, dirZ, power01) {
    this.cueStrikeAnim = 0.24;
    this.cueStrikeOriginX = cueX;
    this.cueStrikeOriginZ = cueZ;
    this.cueStrikeDirX = dirX;
    this.cueStrikeDirZ = dirZ;
    this.cueStrikePower = power01;
    this.spawnChalkPuff(cueX, cueZ, dirX, dirZ, power01);
  }

  _applyPreset(index) {
    const p = CAMERA_MODES[index] || CAMERA_MODES[0];
    this.isFreeCamera = false;
    this.targetYaw = p.yaw;
    this.targetPitch = p.pitch;
    this.targetZoom = p.zoom;
    this.targetPanX = p.panX;
    this.targetPanZ = p.panZ;
    return p.name;
  }

  cycleCamera() {
    if (this.isFreeCamera) {
      // Returning from free orbit snaps cleanly to next preset
      this.cameraModeIndex = (this.cameraModeIndex + 1) % CAMERA_MODES.length;
    } else {
      this.cameraModeIndex = (this.cameraModeIndex + 1) % CAMERA_MODES.length;
    }
    return this._applyPreset(this.cameraModeIndex);
  }

  resetCamera() {
    this.cameraModeIndex = 0;
    return this._applyPreset(0);
  }

  getCameraModeName() {
    return this.isFreeCamera ? 'FREE 3D' : CAMERA_MODES[this.cameraModeIndex].name;
  }

  getZoomPercent() {
    return Math.round(this.targetZoom * 100);
  }

  orbitBy(deltaYaw, deltaPitch) {
    if (!this.isFreeCamera) {
      this.isFreeCamera = true;
    }
    this.targetYaw += deltaYaw;
    this.targetPitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, this.targetPitch + deltaPitch));
  }

  zoomBy(factor) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    this.targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.targetZoom * factor));
    // Auto-recenter pan gently when zooming all the way back out
    if (this.targetZoom <= 1.05) {
      const pullBack = Math.min(1, (1.05 - this.targetZoom) / 0.35);
      this.targetPanX *= (1 - pullBack * 0.25);
      this.targetPanZ = THREE.MathUtils.lerp(this.targetPanZ, -0.06, pullBack * 0.25);
    }
  }

  // Pan table target smoothly along camera's current horizontal screen right/forward axes
  panByScreen(dxPx, dyPx) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    if (!this.isFreeCamera) this.isFreeCamera = true;

    const frustumW = this.camera.right - this.camera.left;
    const frustumH = this.camera.top - this.camera.bottom;
    const worldDx = -(dxPx / rect.width) * frustumW;
    const worldDy = (dyPx / rect.height) * frustumH;

    // Camera horizontal right = (cos(yaw), 0, -sin(yaw)); forward on table = (-sin(yaw), 0, -cos(yaw))
    const sinY = Math.sin(this.currentYaw);
    const cosY = Math.cos(this.currentYaw);
    const pitchScale = 1 / Math.max(0.35, Math.sin(this.currentPitch));

    this.targetPanX = Math.max(-1.25, Math.min(1.25, this.targetPanX + worldDx * cosY - worldDy * sinY * pitchScale));
    this.targetPanZ = Math.max(-0.72, Math.min(0.72, this.targetPanZ - worldDx * sinY - worldDy * cosY * pitchScale));
  }

  resize() {
    const parent = this.canvas.parentElement || document.body;
    const w = Math.max(1, parent.clientWidth || window.innerWidth);
    const h = Math.max(1, parent.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.aspect = w / h;
    this._updateCameraFrustum();
  }

  _updateCameraFrustum() {
    const aspect = this.aspect || 16 / 9;
    const invZoom = 1 / Math.max(MIN_ZOOM, this.currentZoom);
    // Slightly widen base framing when camera is rotated diagonally around the 2:1 table
    const diagFactor = 1 + 0.14 * Math.abs(Math.sin(this.currentYaw * 2));
    let halfW = BASE_EXTENT_X * diagFactor * invZoom;
    let halfH = BASE_EXTENT_Y * diagFactor * invZoom;

    // Preserve full table framing on both ultrawide and narrow/portrait screens
    if (aspect > halfW / halfH) {
      halfW = halfH * aspect;
    } else {
      halfH = halfW / aspect;
    }

    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
  }

  // Project screen client coordinates cleanly onto the horizontal ball-center plane (y = BALL_RADIUS)
  screenToTable(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const out = new THREE.Vector3();
    const hit = this.raycaster.ray.intersectPlane(this.slatePlane, out);
    return hit ? { x: out.x, z: out.z } : null;
  }

  // Sync 3D meshes, cue stick, aim guides, chalk particles, and camera each frame
  render(dt, state) {
    const {
      balls,
      showCue,
      cueAngle,
      pullback01,
      spinX,
      spinY,
      aimHit,
      aimLegal,
      ballInHand,
      behindHeadString,
      bihValid,
    } = state;

    // 1. Update CUE VIEW auto-alignment behind the cue stick when active and not manually overridden
    const activePreset = CAMERA_MODES[this.cameraModeIndex];
    const cueBall = balls[0];
    if (!this.isFreeCamera && activePreset?.followCue && cueBall && !cueBall.pocketed) {
      const desiredYaw = Math.atan2(-Math.cos(cueAngle), -Math.sin(cueAngle));
      this.targetYaw = this.currentYaw + shortestAngleDelta(this.currentYaw, desiredYaw);
      this.targetPanX = Math.max(-0.85, Math.min(0.85, cueBall.x * 0.42 + Math.cos(cueAngle) * 0.22));
      this.targetPanZ = Math.max(-0.45, Math.min(0.45, cueBall.z * 0.42 + Math.sin(cueAngle) * 0.22));
    }

    // Smoothly damp spherical orbit, tilt, pan & zoom
    const camLerp = Math.min(1, dt * 9.0);
    this.currentYaw += shortestAngleDelta(this.currentYaw, this.targetYaw) * camLerp;
    this.currentPitch = THREE.MathUtils.lerp(this.currentPitch, this.targetPitch, camLerp);
    this.currentZoom = THREE.MathUtils.lerp(this.currentZoom, this.targetZoom, camLerp);
    this.currentPanX = THREE.MathUtils.lerp(this.currentPanX, this.targetPanX, camLerp);
    this.currentPanZ = THREE.MathUtils.lerp(this.currentPanZ, this.targetPanZ, camLerp);

    const cosP = Math.cos(this.currentPitch);
    const sinP = Math.sin(this.currentPitch);
    const camX = this.currentPanX + ORBIT_RADIUS * cosP * Math.sin(this.currentYaw);
    const camY = -0.02 + ORBIT_RADIUS * sinP;
    const camZ = this.currentPanZ + ORBIT_RADIUS * cosP * Math.cos(this.currentYaw);

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(this.currentPanX, -0.02, this.currentPanZ);
    this._updateCameraFrustum();

    // 2. Sync all 16 Aramith balls + contact shadows
    for (const b of balls) {
      const mesh = this.ballMeshes.get(b.id);
      const shadow = this.ballShadows.get(b.id);
      if (!mesh || !shadow) continue;

      if (b.pocketed) {
        mesh.visible = false;
        shadow.visible = false;
        continue;
      }

      mesh.visible = true;
      mesh.position.set(b.x, b.y, b.z);
      mesh.quaternion.set(b.quat.x, b.quat.y, b.quat.z, b.quat.w);

      // Contact shadow fades smoothly as a ball drops into a pocket well
      if (b.dropping) {
        const fade = Math.max(0, 1 - b.dropProgress * 2.2);
        shadow.visible = fade > 0.02;
        shadow.material.opacity = 0.72 * fade;
      } else {
        shadow.visible = true;
        shadow.material.opacity = 0.72;
      }
      shadow.position.set(b.x + 0.003, 0.0011, b.z + 0.003);
    }

    // 3. Kitchen highlight & Ball-in-Hand placement ring
    this.kitchenOverlay.visible = Boolean(ballInHand && behindHeadString);
    if (ballInHand && cueBall && !cueBall.pocketed) {
      this.bihRing.visible = true;
      this.bihRing.position.set(cueBall.x, 0.003, cueBall.z);
      const pulse = 1 + Math.sin(performance.now() * 0.006) * 0.05;
      this.bihRing.scale.setScalar(pulse);
      this.bihRingMat.color.setHex(bihValid ? 0xe8c97a : 0xd94848);
    } else {
      this.bihRing.visible = false;
    }

    // 4. Cue stick positioning & smooth follow-through stroke animation
    if (this.cueStrikeAnim > 0) {
      this.cueStrikeAnim = Math.max(0, this.cueStrikeAnim - dt);
      const t = 1 - this.cueStrikeAnim / 0.24; // 0 -> 1
      this.cuePivot.visible = true;
      this.cuePivot.position.set(this.cueStrikeOriginX, BALL_RADIUS, this.cueStrikeOriginZ);
      this.cuePivot.rotation.y = -Math.atan2(this.cueStrikeDirZ, this.cueStrikeDirX);
      // Fast snap forward through contact, then smooth settle
      const followThrough = Math.sin(Math.min(1, t * 2.2) * Math.PI * 0.5) * (0.045 + this.cueStrikePower * 0.075);
      this.cueStick.position.set(-BALL_RADIUS + followThrough, 0, 0);
    } else if (showCue && cueBall && !cueBall.pocketed && !cueBall.dropping) {
      this.cuePivot.visible = true;
      this.cuePivot.position.set(cueBall.x, BALL_RADIUS, cueBall.z);
      // Rotating around +Y by -atan2(dz, dx) aligns local +X with (dx, dz)!
      this.cuePivot.rotation.y = -cueAngle;

      // Subtle visual offset on cue tip matching selected follow/draw/English spin
      const tipPull = BALL_RADIUS + 0.018 + pullback01 * 0.34;
      const tipOffY = (spinY || 0) * BALL_RADIUS * 0.45;
      const tipOffZ = (spinX || 0) * BALL_RADIUS * 0.45;
      this.cueStick.position.set(-tipPull, tipOffY, tipOffZ);
    } else {
      this.cuePivot.visible = false;
    }

    // 5. Subtle short ghost-ball aim guide
    if (showCue && aimHit && cueBall && !cueBall.pocketed && !ballInHand) {
      this.guideGroup.visible = true;
      const y = BALL_RADIUS;

      const aimPos = this.aimLine.geometry.attributes.position;
      aimPos.setXYZ(0, cueBall.x, y, cueBall.z);
      aimPos.setXYZ(1, aimHit.ghostX, y, aimHit.ghostZ);
      aimPos.needsUpdate = true;
      this.aimLine.computeLineDistances();

      const guideColor = aimLegal === false ? 0xd96055 : 0xf4efe1;
      this.aimLineMat.color.setHex(guideColor);
      this.ghostRingMat.color.setHex(guideColor);
      this.objLineMat.color.setHex(guideColor);

      this.ghostRing.position.set(aimHit.ghostX, 0.0028, aimHit.ghostZ);
      this.ghostRing.visible = true;

      if (aimHit.hitType === 'ball' && aimHit.hitBall) {
        const ob = aimHit.hitBall;
        const stubLen = 0.28;
        const objPos = this.objLine.geometry.attributes.position;
        objPos.setXYZ(0, ob.x, y, ob.z);
        objPos.setXYZ(1, ob.x + aimHit.objDirX * stubLen, y, ob.z + aimHit.objDirZ * stubLen);
        objPos.needsUpdate = true;
        this.objLine.visible = true;

        // Subtle cue-ball tangent departure tick (0.12 m)
        const defLen = 0.12;
        if (Math.hypot(aimHit.cueDeflectX, aimHit.cueDeflectZ) > 0.15) {
          const defPos = this.cueDefLine.geometry.attributes.position;
          defPos.setXYZ(0, aimHit.ghostX, y, aimHit.ghostZ);
          defPos.setXYZ(1, aimHit.ghostX + aimHit.cueDeflectX * defLen, y, aimHit.ghostZ + aimHit.cueDeflectZ * defLen);
          defPos.needsUpdate = true;
          this.cueDefLine.visible = true;
        } else {
          this.cueDefLine.visible = false;
        }
      } else {
        this.objLine.visible = false;
        this.cueDefLine.visible = false;
      }
    } else {
      this.guideGroup.visible = false;
    }

    // 6. Update subtle chalk dust puff particles
    for (const p of this.dustParticles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.vx *= Math.max(0, 1 - dt * 5.5);
      p.vy *= Math.max(0, 1 - dt * 4.5);
      p.vz *= Math.max(0, 1 - dt * 5.5);
      const frac = p.life / p.maxLife;
      p.mat.opacity = frac * 0.34;
      p.mesh.scale.setScalar(0.65 + (1 - frac) * 1.4);
    }

    this.renderer.render(this.scene, this.camera);
  }
}

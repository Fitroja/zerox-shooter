import * as THREE from 'three';

export interface PBRMaterialSet {
  asphalt: THREE.MeshStandardMaterial;
  concreteFloor: THREE.MeshStandardMaterial;
  concreteWall: THREE.MeshStandardMaterial;
  brickWall: THREE.MeshStandardMaterial;
  containerRed: THREE.MeshStandardMaterial;
  containerOlive: THREE.MeshStandardMaterial;
  containerBlue: THREE.MeshStandardMaterial;
  woodCrate: THREE.MeshStandardMaterial;
  catwalkMetal: THREE.MeshStandardMaterial;
  steelBeam: THREE.MeshStandardMaterial;
  hazardTrim: THREE.MeshStandardMaterial;
  glassWindow: THREE.MeshPhysicalMaterial;
  tacticalFabric: THREE.MeshStandardMaterial;
  gunMetal: THREE.MeshStandardMaterial;
  gunMetalDark: THREE.MeshStandardMaterial;
  polymerFDE: THREE.MeshStandardMaterial;
  brassCasing: THREE.MeshStandardMaterial;
  holoReticleMap: THREE.CanvasTexture;
  bulletHoleTexture: THREE.CanvasTexture;
}

function makeCanvas(size = 512): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function toTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 2;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function addNoise(ctx: CanvasRenderingContext2D, size: number, amount: number, monochrome = true): void {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n1 = (Math.random() - 0.5) * amount;
    const n2 = monochrome ? n1 : (Math.random() - 0.5) * amount;
    const n3 = monochrome ? n1 : (Math.random() - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + n1));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n2));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n3));
  }
  ctx.putImageData(img, 0, 0);
}

function createAsphaltMaps(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture; rough: THREE.CanvasTexture } {
  const size = 512;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);
  const [cRough, ctxRough] = makeCanvas(size);

  ctxCol.fillStyle = '#24272b';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = '#808080';
  ctxBump.fillRect(0, 0, size, size);
  ctxRough.fillStyle = '#d8d8d8';
  ctxRough.fillRect(0, 0, size, size);

  // Aggregate speckles
  for (let i = 0; i < 6000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 0.6 + Math.random() * 1.8;
    const v = 25 + Math.floor(Math.random() * 45);
    ctxCol.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
    ctxCol.fillRect(x, y, r, r);

    const b = 90 + Math.floor(Math.random() * 90);
    ctxBump.fillStyle = `rgb(${b},${b},${b})`;
    ctxBump.fillRect(x, y, r, r);
  }

  // Heavy rain-soaked puddles covering asphalt (darkened wet surface + mirror-like glossy roughness)
  for (let p = 0; p < 14; p++) {
    const px = Math.random() * size;
    const py = Math.random() * size;
    const rx = 46 + Math.random() * 92;
    const ry = 34 + Math.random() * 72;
    const angle = Math.random() * Math.PI;

    const gradCol = ctxCol.createRadialGradient(px, py, 6, px, py, Math.max(rx, ry));
    gradCol.addColorStop(0, 'rgba(8, 10, 13, 0.82)');
    gradCol.addColorStop(0.68, 'rgba(13, 16, 20, 0.45)');
    gradCol.addColorStop(1, 'rgba(16, 18, 22, 0)');
    ctxCol.fillStyle = gradCol;
    ctxCol.beginPath();
    ctxCol.ellipse(px, py, rx, ry, angle, 0, Math.PI * 2);
    ctxCol.fill();

    const gradRough = ctxRough.createRadialGradient(px, py, 8, px, py, Math.max(rx, ry));
    gradRough.addColorStop(0, 'rgba(14, 14, 14, 0.98)');
    gradRough.addColorStop(0.65, 'rgba(42, 42, 42, 0.72)');
    gradRough.addColorStop(1, 'rgba(180, 180, 180, 0)');
    ctxRough.fillStyle = gradRough;
    ctxRough.beginPath();
    ctxRough.ellipse(px, py, rx, ry, angle, 0, Math.PI * 2);
    ctxRough.fill();
  }

  // Cracks
  ctxCol.strokeStyle = 'rgba(10,10,12,0.85)';
  ctxBump.strokeStyle = 'rgba(20,20,20,0.9)';
  for (let c = 0; c < 6; c++) {
    let cx = Math.random() * size;
    let cy = Math.random() * size;
    ctxCol.lineWidth = 1.2 + Math.random() * 1.4;
    ctxBump.lineWidth = ctxCol.lineWidth;
    ctxCol.beginPath();
    ctxBump.beginPath();
    ctxCol.moveTo(cx, cy);
    ctxBump.moveTo(cx, cy);
    for (let s = 0; s < 12; s++) {
      cx += (Math.random() - 0.5) * 44;
      cy += (Math.random() - 0.5) * 44;
      ctxCol.lineTo(cx, cy);
      ctxBump.lineTo(cx, cy);
    }
    ctxCol.stroke();
    ctxBump.stroke();
  }

  addNoise(ctxCol, size, 16);

  return {
    map: toTexture(cCol, 8, 8, true),
    bump: toTexture(cBump, 8, 8, false),
    rough: toTexture(cRough, 8, 8, false),
  };
}

function createConcreteFloorMaps(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture; rough: THREE.CanvasTexture } {
  const size = 512;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);
  const [cRough, ctxRough] = makeCanvas(size);

  ctxCol.fillStyle = '#56595d';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = '#828282';
  ctxBump.fillRect(0, 0, size, size);
  ctxRough.fillStyle = '#bcbcbc';
  ctxRough.fillRect(0, 0, size, size);

  // Grime mottling
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 24 + Math.random() * 75;
    const dark = Math.random() > 0.45;
    const g = ctxCol.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, dark ? 'rgba(34,36,38,0.22)' : 'rgba(115,118,120,0.16)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctxCol.fillStyle = g;
    ctxCol.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Expansion joint grid
  ctxCol.strokeStyle = 'rgba(26,28,30,0.82)';
  ctxCol.lineWidth = 3;
  ctxBump.strokeStyle = '#202020';
  ctxBump.lineWidth = 4;
  for (const pos of [0, 256]) {
    ctxCol.beginPath();
    ctxCol.moveTo(pos, 0);
    ctxCol.lineTo(pos, size);
    ctxCol.moveTo(0, pos);
    ctxCol.lineTo(size, pos);
    ctxCol.stroke();

    ctxBump.beginPath();
    ctxBump.moveTo(pos, 0);
    ctxBump.lineTo(pos, size);
    ctxBump.moveTo(0, pos);
    ctxBump.lineTo(size, pos);
    ctxBump.stroke();
  }

  // Subtle oil stain
  const ox = 150 + Math.random() * 200;
  const oy = 150 + Math.random() * 200;
  const og = ctxRough.createRadialGradient(ox, oy, 5, ox, oy, 55);
  og.addColorStop(0, 'rgba(38,38,38,0.8)');
  og.addColorStop(1, 'rgba(188,188,188,0)');
  ctxRough.fillStyle = og;
  ctxRough.fillRect(ox - 60, oy - 60, 120, 120);

  addNoise(ctxCol, size, 22);
  addNoise(ctxBump, size, 28);

  return {
    map: toTexture(cCol, 6, 6, true),
    bump: toTexture(cBump, 6, 6, false),
    rough: toTexture(cRough, 6, 6, false),
  };
}

function createConcreteWallMaps(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 512;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);

  ctxCol.fillStyle = '#686b6e';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = '#808080';
  ctxBump.fillRect(0, 0, size, size);

  // Cinderblock courses
  const rows = 8;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const bx = c * colW + offset;
      const by = r * rowH;
      const shade = 95 + Math.floor((Math.random() - 0.5) * 18);
      ctxCol.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 4})`;
      ctxCol.fillRect(bx + 2, by + 2, colW - 4, rowH - 4);

      ctxBump.fillStyle = `rgb(${128 + Math.floor(Math.random() * 20)},128,128)`;
      ctxBump.fillRect(bx + 3, by + 3, colW - 6, rowH - 6);
    }
  }

  // Vertical water streaks from top & grime at bottom
  const bottomGrime = ctxCol.createLinearGradient(0, size * 0.65, 0, size);
  bottomGrime.addColorStop(0, 'rgba(20,22,20,0)');
  bottomGrime.addColorStop(1, 'rgba(20,22,20,0.45)');
  ctxCol.fillStyle = bottomGrime;
  ctxCol.fillRect(0, size * 0.65, size, size * 0.35);

  for (let s = 0; s < 16; s++) {
    const sx = Math.random() * size;
    const len = 80 + Math.random() * 240;
    const g = ctxCol.createLinearGradient(sx, 0, sx, len);
    g.addColorStop(0, 'rgba(28,30,28,0.28)');
    g.addColorStop(1, 'rgba(28,30,28,0)');
    ctxCol.fillStyle = g;
    ctxCol.fillRect(sx, 0, 4 + Math.random() * 8, len);
  }

  addNoise(ctxCol, size, 20);
  addNoise(ctxBump, size, 24);

  return {
    map: toTexture(cCol, 2, 1.5, true),
    bump: toTexture(cBump, 2, 1.5, false),
  };
}

function createBrickWallMaps(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 512;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);

  ctxCol.fillStyle = '#474340';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = '#454545';
  ctxBump.fillRect(0, 0, size, size);

  const rows = 14;
  const cols = 6;
  const rowH = size / rows;
  const colW = size / cols;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const bx = c * colW + offset;
      const by = r * rowH;
      const red = 95 + Math.floor(Math.random() * 38);
      const green = 46 + Math.floor(Math.random() * 20);
      const blue = 38 + Math.floor(Math.random() * 16);
      ctxCol.fillStyle = `rgb(${red},${green},${blue})`;
      ctxCol.fillRect(bx + 2, by + 2, colW - 4, rowH - 4);

      const bv = 135 + Math.floor(Math.random() * 45);
      ctxBump.fillStyle = `rgb(${bv},${bv},${bv})`;
      ctxBump.fillRect(bx + 2, by + 2, colW - 4, rowH - 4);
    }
  }

  addNoise(ctxCol, size, 24);
  return {
    map: toTexture(cCol, 2, 1.5, true),
    bump: toTexture(cBump, 2, 1.5, false),
  };
}

function createContainerMaps(baseHex: string): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture; rough: THREE.CanvasTexture } {
  const size = 512;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);
  const [cRough, ctxRough] = makeCanvas(size);

  const col = new THREE.Color(baseHex);
  const ribs = 16;
  const ribW = size / ribs;

  for (let i = 0; i < ribs; i++) {
    const x = i * ribW;
    const grad = ctxCol.createLinearGradient(x, 0, x + ribW, 0);
    grad.addColorStop(0, col.clone().multiplyScalar(0.65).getStyle());
    grad.addColorStop(0.25, col.clone().multiplyScalar(1.08).getStyle());
    grad.addColorStop(0.55, col.getStyle());
    grad.addColorStop(0.85, col.clone().multiplyScalar(0.55).getStyle());
    grad.addColorStop(1, col.clone().multiplyScalar(0.65).getStyle());
    ctxCol.fillStyle = grad;
    ctxCol.fillRect(x, 0, ribW + 1, size);

    const bGrad = ctxBump.createLinearGradient(x, 0, x + ribW, 0);
    bGrad.addColorStop(0, '#404040');
    bGrad.addColorStop(0.3, '#e0e0e0');
    bGrad.addColorStop(0.7, '#d0d0d0');
    bGrad.addColorStop(1, '#404040');
    ctxBump.fillStyle = bGrad;
    ctxBump.fillRect(x, 0, ribW + 1, size);
  }

  ctxRough.fillStyle = '#909090';
  ctxRough.fillRect(0, 0, size, size);

  // Rust streaks and scratches
  for (let i = 0; i < 32; i++) {
    const rx = Math.random() * size;
    const ry = Math.random() * size;
    const h = 25 + Math.random() * 110;
    const w = 3 + Math.random() * 14;
    const g = ctxCol.createLinearGradient(rx, ry, rx, ry + h);
    g.addColorStop(0, 'rgba(98, 46, 24, 0.65)');
    g.addColorStop(1, 'rgba(98, 46, 24, 0)');
    ctxCol.fillStyle = g;
    ctxCol.fillRect(rx, ry, w, h);

    ctxRough.fillStyle = 'rgba(235,235,235,0.65)';
    ctxRough.fillRect(rx, ry, w, h * 0.6);
  }

  addNoise(ctxCol, size, 14);
  return {
    map: toTexture(cCol, 2, 1, true),
    bump: toTexture(cBump, 2, 1, false),
    rough: toTexture(cRough, 2, 1, false),
  };
}

function createWoodCrateMaps(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 512;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);

  ctxCol.fillStyle = '#7e5d3b';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = '#909090';
  ctxBump.fillRect(0, 0, size, size);

  // Horizontal planks
  const planks = 6;
  const ph = size / planks;
  for (let p = 0; p < planks; p++) {
    const y = p * ph;
    const tint = (Math.random() - 0.5) * 20;
    ctxCol.fillStyle = `rgb(${126 + tint}, ${93 + tint * 0.7}, ${59 + tint * 0.5})`;
    ctxCol.fillRect(0, y + 2, size, ph - 4);
    ctxCol.fillStyle = '#2d2013';
    ctxCol.fillRect(0, y, size, 3);
    ctxBump.fillStyle = '#222222';
    ctxBump.fillRect(0, y, size, 4);

    // Wood grain lines
    ctxCol.strokeStyle = 'rgba(55,36,18,0.22)';
    ctxCol.lineWidth = 1.5;
    for (let g = 0; g < 12; g++) {
      const gy = y + 6 + Math.random() * (ph - 12);
      ctxCol.beginPath();
      ctxCol.moveTo(0, gy);
      ctxCol.bezierCurveTo(size * 0.3, gy + (Math.random() - 0.5) * 10, size * 0.6, gy + (Math.random() - 0.5) * 10, size, gy);
      ctxCol.stroke();
    }
  }

  // Border frame & diagonal brace
  ctxCol.strokeStyle = '#62462b';
  ctxCol.lineWidth = 28;
  ctxCol.strokeRect(14, 14, size - 28, size - 28);
  ctxBump.strokeStyle = '#c8c8c8';
  ctxBump.lineWidth = 28;
  ctxBump.strokeRect(14, 14, size - 28, size - 28);

  // Tactical stencil
  ctxCol.fillStyle = 'rgba(20, 20, 18, 0.55)';
  ctxCol.font = 'bold 28px monospace';
  ctxCol.fillText('5.56MM NATO', 58, 250);
  ctxCol.font = 'bold 20px monospace';
  ctxCol.fillText('LOT 04-882 // DEPOT', 58, 282);

  addNoise(ctxCol, size, 16);
  return {
    map: toTexture(cCol, 1, 1, true),
    bump: toTexture(cBump, 1, 1, false),
  };
}

function createCatwalkMaps(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 256;
  const [cCol, ctxCol] = makeCanvas(size);
  const [cBump, ctxBump] = makeCanvas(size);

  ctxCol.fillStyle = '#3c4147';
  ctxCol.fillRect(0, 0, size, size);
  ctxBump.fillStyle = '#606060';
  ctxBump.fillRect(0, 0, size, size);

  // Diamond plate pattern
  const step = 32;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const alt = ((x + y) / step) % 2 === 0;
      ctxCol.save();
      ctxCol.translate(x + step / 2, y + step / 2);
      ctxCol.rotate(alt ? Math.PI / 4 : -Math.PI / 4);
      ctxCol.fillStyle = '#5a6169';
      ctxCol.fillRect(-3, -10, 6, 20);
      ctxCol.restore();

      ctxBump.save();
      ctxBump.translate(x + step / 2, y + step / 2);
      ctxBump.rotate(alt ? Math.PI / 4 : -Math.PI / 4);
      ctxBump.fillStyle = '#e5e5e5';
      ctxBump.fillRect(-3, -10, 6, 20);
      ctxBump.restore();
    }
  }

  addNoise(ctxCol, size, 14);
  return {
    map: toTexture(cCol, 6, 3, true),
    bump: toTexture(cBump, 6, 3, false),
  };
}

function createHazardTexture(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  ctx.fillStyle = '#cfa01e';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#18191b';
  for (let i = -size; i < size * 2; i += 48) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 24, 0);
    ctx.lineTo(i + 24 - size, size);
    ctx.lineTo(i - size, size);
    ctx.closePath();
    ctx.fill();
  }
  addNoise(ctx, size, 24);
  return toTexture(c, 4, 1, true);
}

function createHoloReticleTexture(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;

  // Soft outer glow
  const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 62);
  glow.addColorStop(0, 'rgba(255, 50, 40, 0.35)');
  glow.addColorStop(1, 'rgba(255, 20, 20, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  // 65 MOA segmented ring
  ctx.strokeStyle = 'rgba(255, 52, 42, 0.95)';
  ctx.lineWidth = 4.5;
  const r = 46;
  const gaps = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
  for (const angle of gaps) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, angle + 0.18, angle + Math.PI / 2 - 0.18);
    ctx.stroke();

    // Ticks
    const tx1 = cx + Math.cos(angle) * (r - 12);
    const ty1 = cy + Math.sin(angle) * (r - 12);
    const tx2 = cx + Math.cos(angle) * (r + 12);
    const ty2 = cy + Math.sin(angle) * (r + 12);
    ctx.beginPath();
    ctx.moveTo(tx1, ty1);
    ctx.lineTo(tx2, ty2);
    ctx.stroke();
  }

  // Crisp center 1-MOA dot
  ctx.fillStyle = '#ff3d32';
  ctx.beginPath();
  ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBulletHoleTexture(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;

  // Outer dust ring / scorch
  const g = ctx.createRadialGradient(cx, cy, 6, cx, cy, 48);
  g.addColorStop(0, 'rgba(10, 10, 10, 0.96)');
  g.addColorStop(0.28, 'rgba(28, 26, 24, 0.85)');
  g.addColorStop(0.55, 'rgba(70, 68, 65, 0.35)');
  g.addColorStop(1, 'rgba(70, 68, 65, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Cracks radiating out
  ctx.strokeStyle = 'rgba(25,25,25,0.75)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
    const len = 18 + Math.random() * 24;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 8, cy + Math.sin(a) * 8);
    ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createPBRMaterials(): PBRMaterialSet {
  const asphaltMaps = createAsphaltMaps();
  const concreteFloorMaps = createConcreteFloorMaps();
  const concreteWallMaps = createConcreteWallMaps();
  const brickMaps = createBrickWallMaps();
  const contRed = createContainerMaps('#6d2924');
  const contOlive = createContainerMaps('#3c4a38');
  const contBlue = createContainerMaps('#2b3d52');
  const woodMaps = createWoodCrateMaps();
  const catwalkMaps = createCatwalkMaps();
  const hazardMap = createHazardTexture();

  return {
    asphalt: new THREE.MeshStandardMaterial({
      map: asphaltMaps.map,
      bumpMap: asphaltMaps.bump,
      bumpScale: 0.055,
      roughnessMap: asphaltMaps.rough,
      roughness: 0.62,
      metalness: 0.08,
    }),
    concreteFloor: new THREE.MeshStandardMaterial({
      map: concreteFloorMaps.map,
      bumpMap: concreteFloorMaps.bump,
      bumpScale: 0.032,
      roughnessMap: concreteFloorMaps.rough,
      roughness: 0.80,
      metalness: 0.06,
    }),
    concreteWall: new THREE.MeshStandardMaterial({
      map: concreteWallMaps.map,
      bumpMap: concreteWallMaps.bump,
      bumpScale: 0.048,
      roughness: 0.78,
      metalness: 0.05,
    }),
    brickWall: new THREE.MeshStandardMaterial({
      map: brickMaps.map,
      bumpMap: brickMaps.bump,
      bumpScale: 0.05,
      roughness: 0.92,
      metalness: 0.02,
    }),
    containerRed: new THREE.MeshStandardMaterial({
      map: contRed.map,
      bumpMap: contRed.bump,
      bumpScale: 0.08,
      roughnessMap: contRed.rough,
      roughness: 0.62,
      metalness: 0.42,
    }),
    containerOlive: new THREE.MeshStandardMaterial({
      map: contOlive.map,
      bumpMap: contOlive.bump,
      bumpScale: 0.08,
      roughnessMap: contOlive.rough,
      roughness: 0.65,
      metalness: 0.38,
    }),
    containerBlue: new THREE.MeshStandardMaterial({
      map: contBlue.map,
      bumpMap: contBlue.bump,
      bumpScale: 0.08,
      roughnessMap: contBlue.rough,
      roughness: 0.62,
      metalness: 0.44,
    }),
    woodCrate: new THREE.MeshStandardMaterial({
      map: woodMaps.map,
      bumpMap: woodMaps.bump,
      bumpScale: 0.04,
      roughness: 0.86,
      metalness: 0.04,
    }),
    catwalkMetal: new THREE.MeshStandardMaterial({
      map: catwalkMaps.map,
      bumpMap: catwalkMaps.bump,
      bumpScale: 0.035,
      roughness: 0.48,
      metalness: 0.72,
    }),
    steelBeam: new THREE.MeshStandardMaterial({
      color: 0x2c3138,
      roughness: 0.5,
      metalness: 0.78,
    }),
    hazardTrim: new THREE.MeshStandardMaterial({
      map: hazardMap,
      roughness: 0.72,
      metalness: 0.15,
    }),
    glassWindow: new THREE.MeshPhysicalMaterial({
      color: 0x8fb0c2,
      roughness: 0.12,
      metalness: 0.1,
      reflectivity: 0.9,
      transparent: true,
      opacity: 0.36,
    }),
    tacticalFabric: new THREE.MeshStandardMaterial({
      color: 0x252824,
      roughness: 0.92,
      metalness: 0.03,
    }),
    gunMetal: new THREE.MeshStandardMaterial({
      color: 0x2b2e33,
      roughness: 0.36,
      metalness: 0.84,
    }),
    gunMetalDark: new THREE.MeshStandardMaterial({
      color: 0x16181b,
      roughness: 0.42,
      metalness: 0.78,
    }),
    polymerFDE: new THREE.MeshStandardMaterial({
      color: 0x6c604c,
      roughness: 0.68,
      metalness: 0.12,
    }),
    brassCasing: new THREE.MeshStandardMaterial({
      color: 0xd4a948,
      roughness: 0.24,
      metalness: 0.92,
    }),
    holoReticleMap: createHoloReticleTexture(),
    bulletHoleTexture: createBulletHoleTexture(),
  };
}

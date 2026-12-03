'use strict';

const canvas = document.querySelector('#scene');
const ctx = canvas.getContext('2d');
const scene = canvas.parentElement;
const instructions = document.querySelector('#instructions');
const cameraButton = document.querySelector('#camera');
const cameraStatus = document.querySelector('#camera-status');
const video = document.querySelector('#video');
const preview = document.querySelector('.camera-preview');
const overlay = document.querySelector('#hand-overlay');
const overlayInk = overlay.getContext('2d');
const motion = matchMedia('(prefers-reduced-motion: reduce)');

const width = 840;
const height = 560;
const tau = Math.PI * 2;
const center = 420;
const baseY = 446;
const tipY = 91;
const starY = tipY - 21;
const starSize = 22;
const starJoinY = starY;
const treeHeight = baseY - tipY;
const treeMidY = (tipY + baseY) / 2;
const bloomDuration = motion.matches ? 800 : 6900;
const magicDuration = motion.matches ? 700 : 2930;
let view = { scale: 1, x: 0, y: 0, w: width, h: height };
const parts = [
  { type: 'front', x: 161, y: 329, drop: [center, 302] },
  { type: 'back', x: 673, y: 329, drop: [center, 302] },
  { type: 'star', x: 654, y: 288, drop: [center, starY] },
  { type: 'can', x: 669, y: 415 },
];

const hints = {
  assemble: ['任选一片纸板拖进底座，再把另一片卡进去。', '任选一片纸板捏起，移到底座后松手，再卡入另一片。'],
  star: ['把右边的星星拖到树顶。', '捏住右边的星星，移到树顶后松手。'],
  can: ['把水壶拖到纸树的任意部位。', '做横着的点赞手势，把手移到想浇水的枝头。'],
  bloom: ['看，松针正顺着纸板向外长。'],
  circle: ['按住鼠标，在画面任意位置轻轻挥过。', '伸一根手指，在摄像头前挥动或小幅画圈。'],
  lighting: ['金色光轨就快碰到星星了。'],
  done: ['拖动画面转树，滚动缩放，照片图标可打开照片。', '捏住左右拖动可转树。张开手拉近，握拳复位。另一只手伸出食指，对准相片或摆件停留片刻可放大。'],
};
const stageIndex = { assemble: 0, star: 1, can: 2, bloom: 2, circle: 3, lighting: 3, done: 4 };

let stage = 'assemble';
const installed = new Set();
let grabbed = null;
let parkedCan = null;
let pointerId = null;
let water = 0;
let bloomStart = 0;
let lightingStart = 0;
let magicDirection = 0;
let hand = null;
let handPinched = false;
let handPouring = false;
let wandStart = null;
let wandPrevious = null;
let wandTravel = 0;
let thumbSeenAt = 0;
let lastHandAt = 0;
let stream = null;
let detector = null;
let lastVideoTime = -1;
let lastDetection = 0;
let nextFrame = 0;
let yaw = 0;
let targetYaw = 0;
let zoom = 1;
let targetZoom = 1;
let snowZoom = '1.000';
let previousTurn = null;
let pinchDrag = null;
let turnHand = null;
let photoHand = null;
let zoomHand = null;
let photoLastSeen = 0;
let photoCursor = null;

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = t => t * t * (3 - 2 * t);

function refreshGuide() {
  canvas.dataset.stage = stage;
  canvas.toggleAttribute('data-ready', stage === 'circle');
  winterGallery.setReady(stage === 'done');
  instructions.textContent = hints[stage][stream ? 1 : 0] ?? hints[stage][0];
}

function setStage(value) {
  stage = value;
  refreshGuide();
}

function reset() {
  winterAudio.water(false);
  grabbed = null;
  parkedCan = null;
  water = 0;
  bloomStart = 0;
  lightingStart = 0;
  magicDirection = 0;
  resetWand();
  stopHandPour();
  canvas.removeAttribute('data-grabbed');
  installed.clear();
  yaw = targetYaw = 0;
  zoom = targetZoom = 1;
  resetCompletedHands();
  winterGallery.close();
  setStage('assemble');
}

function polygon(target, points) {
  target.beginPath();
  for (const [index, [x, y]] of points.entries()) {
    if (index === 0) target.moveTo(x, y);
    else target.lineTo(x, y);
  }
  target.closePath();
}

function oval(target, x, y, rx, ry, color, angle = 0) {
  target.beginPath();
  target.ellipse(x, y, rx, ry, angle, 0, tau);
  target.fillStyle = color;
  target.fill();
}

function glow(x, y, radius, core, edge) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, core);
  fill.addColorStop(1, edge);
  oval(ctx, x, y, radius, radius, fill);
}

function seeded(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const random = seeded(415);
const snow = Array.from({ length: 145 }, (_, index) => ({
  x: random() * (width + 32),
  y: random() * (height + 24),
  size: index < 19 ? 2.5 + random() * 3.4 : .55 + random() * 1.45,
  speed: index < 19 ? 35 + random() * 32 : 12 + random() * 24,
  alpha: .18 + random() * .62,
  near: index < 19,
}));

function drawSnow(seconds, foreground) {
  const t = motion.matches ? 0 : seconds;
  for (const flake of snow) {
    if (flake.near !== foreground) continue;
    const { x: left, y: top, w, h } = view;
    const x = left + (flake.x / (width + 32) * (w + 32) + t * flake.speed * .34 + Math.sin(t + flake.y) * 6 + 16) % (w + 32) - 16;
    const y = top + (flake.y / (height + 24) * (h + 24) + t * flake.speed) % (h + 24) - 12;
    ctx.globalAlpha = flake.alpha;
    if (foreground) glow(x, y, flake.size * 1.55, '#ffffffeb', '#ffffff00');
    else oval(ctx, x, y, flake.size, flake.size * 1.12, '#f6fbff');
  }
  ctx.globalAlpha = 1;
}

const props = Object.fromEntries(
  ['paper-top', 'paper-bottom', 'dish', 'can', 'star', 'bauble', 'icicle'].map(name => {
    const image = new Image();
    image.src = './props/' + name + '.webp';
    return [name, image];
  })
);

const fallingProps = [
  ['gingerbread-man', 63, 12500, .13, .78], ['brass-bell', 51, 10100, .31, .44],
  ['pinecone', 48, 11900, .35, .62], ['stocking', 61, 14100, .18, 1.02],
  ['gingerbread-house', 68, 11100, .32, .51], ['wooden-fir', 55, 12600, .15, .76],
  ['holly', 46, 15700, .105, 1.19], ['snow-globe', 65, 9850, .42, .32],
  ['snowman', 62, 12000, .34, .67], ['nutcracker', 64, 12100, .21, .51],
  ['snowflake', 43, 15400, .09, 1.15], ['gift-box', 61, 11200, .30, .57],
  ['reindeer', 64, 12500, .34, .58],
].map(([name, size, duration, thickness, wind]) => {
  const image = new Image();
  image.src = './props/miniatures/' + name + '.webp';
  return { name, image, size, duration, thickness, wind };
});
const propCadence = 1780;
const propCycle = fallingProps.length * propCadence;

function floatingPropPose(item, index, elapsed) {
  const offset = elapsed - index * propCadence + 4440;
  if (offset < 0) return null;
  const pass = Math.floor(offset / propCycle);
  const time = offset % propCycle;
  const duration = item.duration * (.83 + winterDrift.unit(index, pass, 1) * .32);
  if (time >= duration) return null;
  const drift = winterDrift.sample(index, pass, time, duration, view.w, view.h, 64, item.wind, elapsed);
  const opacity = (.76 + drift.size * .24) * smooth(clamp(time / 680)) * smooth(clamp((duration - time) / 680));
  return {
    x: view.x + drift.x, y: view.y + drift.y, back: drift.back,
    size: item.size * (.66 + .63 * drift.size) * Math.min(1, view.w / 700) * (drift.back ? .82 : 1),
    pitch: Math.sin(drift.phase * .86) * (item.name === 'brass-bell' ? .98 : .49),
    yaw: Math.sin(drift.phase * .63 + 1) * (['gift-box', 'brass-bell', 'pinecone'].includes(item.name) ? 1.32 : .76),
    roll: Math.sin(drift.phase * .48 + index) * .46,
    opacity: opacity * (drift.back ? .76 : 1),
  };
}

function floatingPropFrame(now) {
  if (stage !== 'done') return null;
  const elapsed = motion.matches ? 8100 : now - lightingStart - magicDuration;
  const items = fallingProps.flatMap((item, index) => {
    const pose = item.image.naturalWidth ? floatingPropPose(item, index, elapsed) : null;
    return pose ? [{ item, pose }] : [];
  });
  const rect = canvas.getBoundingClientRect();
  winterGallery.setProps(items.filter(({ pose }) => pose.opacity > .15).map(({ item, pose }) => ({
    id: item.name, image: item.image, back: pose.back, radius: pose.size * view.scale * .53,
    x: rect.left + (pose.x - view.x) * view.scale,
    y: rect.top + (pose.y - view.y) * view.scale,
  })));
  const selected = winterGallery.inspectedProp();
  const detail = selected && fallingProps.find(item => item.name === selected);
  const time = motion.matches ? 0 : elapsed / 1000;
  const inspected = detail ? { item: detail, pose: {
    pitch: -.12 + Math.sin(time * .83) * .28,
    yaw: .32 + Math.sin(time * .61) * .70,
    roll: Math.sin(time * .75) * .12,
  } } : null;
  const atlas = miniatureVolume?.render(items, inspected);
  if (detail) winterGallery.drawInspect(atlas, detail.image);
  return { items, atlas, selected, opacity: smooth(clamp(elapsed / 850)) };
}

function drawFloatingProps(frame, back) {
  if (!frame) return;
  const { items, atlas, selected, opacity } = frame;
  const aimed = winterGallery.aimedProp();
  items.forEach(({ item, pose: p }, index) => {
    if (p.back !== back || item.name === selected) return;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha = p.opacity * opacity;
    if (item.name === aimed) {
      ctx.strokeStyle = '#f8e1a6';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(0, 0, p.size * .57, 0, tau);
      ctx.stroke();
    }
    if (atlas) {
      const { canvas, tile, columns } = atlas;
      const span = p.size * 1.54;
      ctx.drawImage(canvas, index % columns * tile, Math.floor(index / columns) * tile,
        tile, tile, -span / 2, -span / 2, span, span);
    } else {
      const aspect = item.image.naturalWidth / item.image.naturalHeight;
      const w = p.size * Math.min(1, aspect);
      const h = p.size / Math.max(1, aspect);
      ctx.rotate(p.roll);
      ctx.drawImage(item.image, -w / 2, -h / 2, w, h);
    }
    ctx.restore();
  });
}

function prop(name, x, y, w, h) {
  const image = props[name];
  if (image.naturalWidth) ctx.drawImage(image, x - w / 2, y - h / 2, w, h);
}

function softShadow(x, y, w, h, alpha = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, h / w);
  const shade = ctx.createRadialGradient(0, 0, 1, 0, 0, w);
  shade.addColorStop(0, '#17273782');
  shade.addColorStop(.58, '#17273745');
  shade.addColorStop(1, '#17273700');
  ctx.globalAlpha *= alpha;
  oval(ctx, 0, 0, w, w, shade);
  ctx.restore();
}

function drawPaper(type, x, y, scale, lean = 0, widthFactor = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(lean);
  const size = 258 * scale;
  ctx.shadowColor = '#19273851';
  ctx.shadowBlur = 2.5;
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 1;
  prop(type === 'front' ? 'paper-top' : 'paper-bottom', 0, 0, size * .77 * widthFactor, size);
  ctx.restore();
}

function drawBase(now, growth) {
  const covered = bloomStart ? smooth(clamp((now - bloomStart - bloomDuration) / (motion.matches ? 1 : 900))) : 0;
  if (covered === 1) return;
  ctx.save();
  ctx.globalAlpha *= 1 - covered;
  softShadow(center + 4, baseY + 16, 121, 27, .85);
  prop('dish', center, baseY - 5 + covered * 9, 189, 72);
  if (water <= 0 || growth === 1) {
    ctx.restore();
    return;
  }
  ctx.globalAlpha *= water * .33 * (1 - growth);
  oval(ctx, center - 1, baseY - 14, 77, 19, '#93bdc7');
  if (pourTarget()) {
    const phase = now % 650 / 650;
    ctx.globalAlpha *= 1 - phase;
    ctx.strokeStyle = '#d8eeed';
    ctx.beginPath();
    ctx.ellipse(center, baseY - 13, 6 + phase * 45, 2 + phase * 11, 0, 0, tau);
    ctx.stroke();
  }
  ctx.restore();
}

const starCorners = Array.from({ length: 10 }, (_, index) => {
  const angle = Math.PI / 2 + index * Math.PI / 5;
  const radius = index % 2 === 0 ? .45 : 1;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
});

function drawStar(x, y, size, lit, now) {
  const age = lit ? Math.max(0, now - lightingStart - magicDuration) : 0;
  const changed = lit ? smooth(clamp(age / (motion.matches ? 1 : 175))) : 0;
  if (changed < 1) {
    ctx.save();
    ctx.globalAlpha *= 1 - changed;
    prop('star', x, y, size * 2.05, size * 2);
    ctx.restore();
  }
  if (!lit) return;

  const flash = motion.matches ? .38 : Math.sin(Math.PI * clamp(age / 520)) ** 2;
  const breathPhase = (age % 2400) / 2400;
  const beat = (peak, width) => Math.exp(-(((breathPhase - peak) / width) ** 2));
  const breath = motion.matches ? .5 : .19 + .23 * Math.sin(breathPhase * tau - .7) + .58 * beat(.23, .093) + .31 * beat(.42, .11);
  const resonance = .88 + .27 * clamp(breath);
  const shimmer = .58 + .39 * breath;
  ctx.save();
  ctx.globalAlpha = Math.max(changed * .70 * shimmer, flash * .72);
  glow(x, y, 58 + 22 * breath + 45 * flash, '#ffe5a7ce', '#f5cc7700');
  ctx.globalAlpha = changed * .94;
  const sizeNow = size * resonance;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = '#ffce7a';
  ctx.shadowBlur = 11 + 9 * flash;
  polygon(ctx, starCorners.map(point => [x + point.x * sizeNow, y + point.y * sizeNow]));
  const emission = ctx.createRadialGradient(x, y, 0, x, y, sizeNow);
  emission.addColorStop(0, '#fffdf0');
  emission.addColorStop(.58, '#fff6cf');
  emission.addColorStop(1, '#ffd882');
  ctx.fillStyle = emission;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#fff3c67d';
  ctx.stroke();
  ctx.shadowBlur = 0;
  const tip = starCorners[motion.matches ? 5 : (Math.floor(age / 510) * 2 + 5) % starCorners.length];
  const twinkle = motion.matches ? .35 : Math.sin(Math.PI * (age / 510 % 1)) ** 8;
  ctx.globalAlpha = changed * twinkle;
  const px = x + tip.x * sizeNow;
  const py = y + tip.y * sizeNow;
  glow(px, py, 15, '#fff4c8bd', '#ffdf8200');
  sparkle(px, py, 8.5, '#fff7d9');
  ctx.restore();
}

function sparkle(x, y, size, color) {
  polygon(ctx, [[x, y - size], [x + size * .15, y - size * .14], [x + size * .66, y],
    [x + size * .15, y + size * .14], [x, y + size], [x - size * .15, y + size * .14],
    [x - size * .66, y], [x - size * .15, y - size * .14]]);
  ctx.fillStyle = color;
  ctx.fill();
}

const fir = new Image();
const firRect = { x: center - 137, y: tipY, w: 274, h: treeHeight };
const firGrade = document.createElement('canvas');
const reveal = document.createElement('canvas');
const windFir = document.createElement('canvas');
const turnFir = document.createElement('canvas');
const lightSurface = document.createElement('canvas');
const growthMask = document.createElement('canvas');
firGrade.width = windFir.width = turnFir.width = reveal.width = lightSurface.width = firRect.w * 2;
firGrade.height = windFir.height = turnFir.height = reveal.height = lightSurface.height = firRect.h * 2;
growthMask.width = firRect.w;
growthMask.height = firRect.h;
const revealInk = reveal.getContext('2d');
const windInk = windFir.getContext('2d');
const turnInk = turnFir.getContext('2d');
const lightInk = lightSurface.getContext('2d');
const maskInk = growthMask.getContext('2d');
const maskPixels = maskInk.createImageData(firRect.w, firRect.h);
const growthTimes = new Float32Array(firRect.w * firRect.h);
const bulbs = [];
const ornaments = [];
let firReady = false;

function gradeFir(image, target) {
  const { w, h } = firRect;
  const gradeInk = target.getContext('2d');
  gradeInk.setTransform(2, 0, 0, 2, 0, 0);
  gradeInk.drawImage(image, 0, 0, w, h);
  const graded = gradeInk.getImageData(0, 0, target.width, target.height);
  const rgba = graded.data;
  for (let row = 0; row < target.height; row += 1) {
    for (let col = 0; col < target.width; col += 1) {
      const i = (row * target.width + col) * 4;
      if (!rgba[i + 3]) continue;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const luminance = .2126 * r + .7152 * g + .0722 * b;
      const across = col / target.width;
      const down = row / target.height;
      const light = 1.01 + .11 * (1 - across) + .045 * down;
      const sky = .048 + .097 * (1 - across) + down * .03;
      rgba[i] = mix(mix(luminance, r, .59) * light, 115, sky * .67);
      rgba[i + 1] = mix(mix(luminance, g, .71) * light, 135, sky * .80);
      rgba[i + 2] = mix(mix(luminance, b, .66) * light, 159, sky * .99);
    }
  }
  gradeInk.putImageData(graded, 0, 0);
}

const turnViews = [firGrade, null, null, null];
const viewProfiles = [];
const branchAnchors = new WeakMap();
const ornamentSprigs = new Map();

function placeDecorations() {
  const random = seeded(2180);
  const tiers = [[140, 5], [175, 6], [214, 8], [255, 9], [300, 11], [343, 12], [385, 14], [418, 12]];
  tiers.forEach(([height, count], tier) => {
    for (let slot = 0; slot < count; slot += 1) {
      const y = height + (random() - .5) * 16;
      const azimuth = (slot + tier * .38 + (random() - .5) * .40) * tau / count;
      const radius = branchRadius(y, 0) * (.72 + random() * .21);
      const size = 17 + tier * .78 + random() * 8;
      const item = {
        kind: (slot + tier * 2) % 3 === 1 ? 'icicle' : 'bauble',
        x: center + Math.sin(azimuth) * radius,
        y: y + size * .38,
        size,
      };
      branchAnchors.set(item, { y, azimuth, radius });
      ornaments.push(item);
    }
  });
  for (let tier = 0; tier < 13; tier += 1) {
    const count = 10 + tier;
    for (let slot = 0; slot < count; slot += 1) {
      const y = 115 + tier * 25 + (random() - .5) * 19;
      const azimuth = (slot + tier * .39 + (random() - .5) * .52) * tau / count;
      const radius = branchRadius(y, 0) * (.42 + random() * .55);
      const near = random() > .87;
      const bulb = { y, r: near ? 1.26 + random() : .55 + random() * .72,
        intensity: near ? .89 : .38 + random() * .47, offset: random(), near };
      branchAnchors.set(bulb, { y, azimuth, radius });
      bulbs.push(bulb);
    }
  }
}

function buildOrnamentSprigs() {
  const size = 38;
  for (const item of ornaments) {
    const sprig = document.createElement('canvas');
    sprig.width = sprig.height = size * 2;
    const ink = sprig.getContext('2d');
    ink.drawImage(firGrade, (item.x - firRect.x - size / 2) * 2,
      (item.y - item.size * .38 - firRect.y - size * .69) * 2, sprig.width, sprig.height,
      0, 0, sprig.width, sprig.height);
    ink.globalCompositeOperation = 'destination-in';
    const edge = ink.createRadialGradient(size, size, 3, size, size, size);
    edge.addColorStop(0, '#fff');
    edge.addColorStop(.62, '#ffffffdb');
    edge.addColorStop(1, '#fff0');
    ink.fillStyle = edge;
    ink.fillRect(0, 0, sprig.width, sprig.height);
    ornamentSprigs.set(item, sprig);
  }
}

function measureBranches(plate, viewIndex) {
  const pixels = plate.getContext('2d').getImageData(0, 0, plate.width, plate.height).data;
  const profile = Array.from({ length: firRect.h }, (_, y) => {
    const radii = [];
    for (let offset = -9; offset <= 9; offset += 3) {
      const row = clamp(2 * (y + offset), 0, plate.height - 1);
      let left = 0;
      let right = plate.width - 1;
      while (left < right && pixels[(row * plate.width + left) * 4 + 3] < 142) left += 1;
      while (right > left && pixels[(row * plate.width + right) * 4 + 3] < 142) right -= 1;
      if (right > left) radii.push((right - left) / 4);
    }
    radii.sort((a, b) => a - b);
    return Math.max(8, radii[Math.floor(radii.length * .72)] || 8);
  });
  viewProfiles[viewIndex] = profile;
}

function treeView() {
  const position = ((yaw % tau + tau) % tau) / tau * turnViews.length;
  const first = Math.floor(position);
  const second = (first + 1) % turnViews.length;
  return { first, second, blend: smooth(position % 1) };
}

function branchRadius(y, viewIndex) {
  const row = clamp(Math.round(y - tipY), 0, firRect.h - 1);
  return (viewProfiles[viewIndex] ?? viewProfiles[0])?.[row] ?? (14 + row * .31);
}
for (let index = 1; index <= 3; index += 1) {
  const angle = new Image();
  angle.addEventListener('load', () => {
    const plate = document.createElement('canvas');
    plate.width = firGrade.width;
    plate.height = firGrade.height;
    gradeFir(angle, plate);
    turnViews[index] = plate;
    measureBranches(plate, index);
  });
  angle.src = './views/fir-' + index + '.webp';
}

fir.addEventListener('load', () => {
  const { w, h } = firRect;
  gradeFir(fir, firGrade);
  measureBranches(firGrade, 0);
  placeDecorations();
  buildOrnamentSprigs();
  const sample = document.createElement('canvas');
  sample.width = w;
  sample.height = h;
  const ink = sample.getContext('2d');
  ink.drawImage(firGrade, 0, 0, w, h);
  const pixels = ink.getImageData(0, 0, w, h).data;
  winterGallery.setCanopyAlpha(pixels, w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (pixels[(x + y * w) * 4 + 3] === 0) continue;
      const horizontal = x - w / 2;
      const side = horizontal < 0 ? -1 : 1;
      let earliest = .94;
      for (const bough of boughs) {
        if (bough.side !== side) continue;
        const along = Math.abs(horizontal) / bough.length;
        if (along > 1.38) continue;
        const branchY = bough.y - firRect.y + bough.bend * along * along - Math.sin(along * Math.PI) * 5;
        const distance = Math.abs(y - branchY);
        const delay = bough.start + along * bough.duration + distance * .0105 + .038;
        earliest = Math.min(earliest, delay);
      }
      const needleTexture = Math.sin(y * .88 + x * 1.91) * .014 + Math.sin(y * .25 - x * .44) * .025;
      growthTimes[x + y * w] = clamp(earliest + needleTexture, .035, .83);
    }
  }
  firReady = true;
});
fir.src = './fir.webp';

const needleRandom = seeded(14736);
const boughs = [-1, 1, -0.55, 0.55].flatMap(direction => {
  const side = Math.sign(direction);
  const near = Math.abs(direction) < 1;
  const count = near ? 10 : 18;
  return Array.from({ length: count }, (_, index) => {
    const level = clamp((index + needleRandom() * 1.4) / count);
    const y = tipY + 7 + level * (treeHeight - 26);
    const length = (11 + 140 * Math.pow(level, .86)) * (.69 + needleRandom() * .34) * Math.abs(direction);
    const start = .045 + Math.abs(level - .47) * .16 + Math.pow(needleRandom(), 1.18) * .46 + (near ? .036 : 0);
    const duration = .245 + needleRandom() * .16;
    const bend = (needleRandom() - .33) * (12 + level * 20) + (near ? 7 : 0);
    const tips = Array.from({ length: 13 + Math.round(needleRandom() * 14) }, () => ({
      along: .10 + needleRandom() * .87,
      length: 3.1 + needleRandom() * (4 + level * 6),
      tilt: .25 + needleRandom() * .83,
      direction: needleRandom() < .52 ? 1 : -1,
      delay: needleRandom() * .16,
      tint: needleRandom() < .21 ? '#879982' : needleRandom() < .45 ? '#6a816c' : '#4f6b58',
    })).sort((a, b) => a.along - b.along);
    return { side, y, length, start, duration, bend, tips };
  });
});

function drawNewNeedles(progress) {
  ctx.save();
  ctx.lineCap = 'round';
  for (const bough of boughs) {
    const { side, y, length, start, duration, bend, tips } = bough;
    const age = progress - start;
    const bud = Math.sin(Math.PI * clamp((age + .035) / .10));
    if (bud > .01) {
      ctx.globalAlpha = bud * .86;
      oval(ctx, center + side * 2.5, y, 2.8, 1.25, '#78916a', side * .3);
    }
    const grown = smooth(clamp(age / duration));
    if (!grown) continue;
    const settle = firReady ? 1 - smooth(clamp((progress - start - duration * .78) / .28)) : 1;
    if (!settle) continue;
    ctx.globalAlpha = settle * .79;
    ctx.strokeStyle = '#53684f';
    ctx.lineWidth = 1.25;
    const end = y + bend * grown * grown;
    ctx.beginPath();
    ctx.moveTo(center, y);
    ctx.quadraticCurveTo(center + side * length * grown * .47, y - 7 * grown, center + side * length * grown, end);
    ctx.stroke();

    for (const tip of tips) {
      if (tip.along >= grown) break;
      const sprouted = clamp((grown - tip.along - tip.delay) * 4.9);
      const strength = smooth(clamp((sprouted - .12) / .88));
      const px = center + side * length * tip.along;
      const py = y - Math.sin(tip.along * Math.PI) * 5 + bend * tip.along * tip.along;
      const bud = Math.sin(Math.PI * Math.min(1, sprouted)) * settle;
      if (bud > .05) {
        ctx.globalAlpha = bud * .90;
        oval(ctx, px + side * (1 + sprouted), py + tip.direction * .6, 1.4 + sprouted, .85 + sprouted * .45,
          '#899d77', side * tip.direction * .35);
      }
      const needle = tip.length * strength;
      ctx.globalAlpha = settle * (.47 + strength * .38);
      ctx.lineWidth = .74 + strength * .28;
      ctx.strokeStyle = tip.tint;
      ctx.beginPath();
      ctx.moveTo(px, py);
      const spread = .23 + .77 * smooth(sprouted);
      ctx.quadraticCurveTo(px + side * needle * .42, py + tip.direction * needle * .27 * spread,
        px + side * needle * tip.tilt, py + tip.direction * needle * spread);
      ctx.stroke();
    }
  }
  ctx.restore();
}

const windClumps = [
  [-27, 175, 21, 16], [33, 195, 22, 21],
  [56, 239, 29, 18], [-48, 252, 23, 19],
  [-71, 301, 23, 20], [79, 319, 31, 24],
  [-88, 350, 30, 21], [66, 364, 27, 22],
  [104, 401, 31, 20], [-110, 417, 29, 19],
];

function windAt(x, y, now) {
  if (motion.matches) return 0;
  const lateral = x - center;
  let offset = 0;
  for (const [dx, cy, radiusX, radiusY] of windClumps) {
    if (Math.abs(y - cy) >= radiusY || Math.abs(lateral - dx) >= radiusX) continue;
    const influence = smooth(clamp(1 - Math.hypot((lateral - dx) / radiusX, (y - cy) / radiusY)));
    const gust = .52 + .48 * Math.sin(now * .00061 + cy * .013);
    offset += influence * gust * (2.8 * Math.sin(now * .0021 + dx * .12) + .95 * Math.sin(now * .0033 + cy));
  }
  return offset;
}

function currentFirAngle(angleFrame) {
  const first = turnViews[angleFrame.first] ?? firGrade;
  const second = turnViews[angleFrame.second] ?? first;
  const angle = angleFrame.blend;
  if (first === firGrade && (angle < .002 || first === second)) return firGrade;

  turnInk.globalCompositeOperation = 'source-over';
  turnInk.clearRect(0, 0, turnFir.width, turnFir.height);
  turnInk.drawImage(firGrade, 0, 0);
  turnInk.globalCompositeOperation = 'source-atop';
  const drawRegisteredView = (source, index, opacity) => {
    if (source === firGrade || opacity < .002) return;
    turnInk.globalAlpha = opacity;
    for (let row = 0; row < firRect.h; row += 8) {
      const rows = Math.min(8, firRect.h - row) * 2;
      const y = tipY + row + 4;
      const scale = clamp(branchRadius(y, 0) / branchRadius(y, index), .77, 1.27);
      const wide = source.width * scale;
      turnInk.drawImage(source, 0, row * 2, source.width, rows,
        (source.width - wide) / 2, row * 2, wide, rows);
    }
  };
  drawRegisteredView(first, angleFrame.first, (1 - angle) * .89);
  drawRegisteredView(second, angleFrame.second, angle * .89);
  turnInk.globalAlpha = 1;
  turnInk.globalCompositeOperation = 'source-over';
  return turnFir;
}

function renderWind(now, angleFrame) {
  const source = currentFirAngle(angleFrame);
  if (motion.matches) return source;
  const { x, y, w, h } = firRect;
  windInk.clearRect(0, 0, w * 2, h * 2);
  for (let row = 0; row < h; row += 8) {
    const rows = Math.min(8, h - row);
    for (let col = 0; col < w; col += 23) {
      const cols = Math.min(23, w - col);
      const shiftLeft = windAt(x + col, y + row + rows / 2, now);
      const shiftRight = windAt(x + col + cols, y + row + rows / 2, now);
      windInk.drawImage(source, col * 2, row * 2, cols * 2, rows * 2,
        (col + shiftLeft) * 2, row * 2, (cols + shiftRight - shiftLeft) * 2 + .30, rows * 2);
    }
  }
  return windFir;
}

function drawBloom(progress, canopy) {
  const { x, y, w, h } = firRect;
  if (firReady && progress >= 1) {
    ctx.drawImage(canopy, x, y, w, h);
    return;
  }
  if (firReady) {
    const pixels = maskPixels.data;
    for (let i = 0; i < growthTimes.length; i += 1) {
      pixels[i * 4 + 3] = 255 * smooth(clamp((progress - growthTimes[i]) / .17));
    }
    maskInk.putImageData(maskPixels, 0, 0);
    revealInk.globalCompositeOperation = 'copy';
    revealInk.drawImage(firGrade, 0, 0);
    revealInk.globalCompositeOperation = 'destination-in';
    revealInk.drawImage(growthMask, 0, 0, w * 2, h * 2);
    ctx.drawImage(reveal, x, y, w, h);
  }
  drawNewNeedles(progress);
}

function drawTreeContact(growth) {
  if (!growth) return;
  softShadow(center + 26, baseY + 13, 117, 21, .34 * growth);
  softShadow(center + 3, baseY + 4, 45, 10, .76 * growth);
  softShadow(center, baseY + 1, 20, 4, .88 * growth);
}

function lightingWave(now, y) {
  if (stage !== 'done') return 0;
  const duration = motion.matches ? 420 : 1180;
  const depth = clamp((y - starY) / (baseY - starY));
  return (now - lightingStart - magicDuration - (motion.matches ? 170 : 1160) - depth * duration) / 520;
}

function drawNeedleLight(progress, now, canopy) {
  if (!firReady || !progress) return;
  const { x, y, w, h } = firRect;
  lightInk.setTransform(2, 0, 0, 2, 0, 0);
  lightInk.clearRect(0, 0, w, h);
  lightInk.globalCompositeOperation = 'source-over';
  function wash(cx, cy, radius, opacity) {
    const fill = lightInk.createRadialGradient(cx - x, cy - y, 0, cx - x, cy - y, radius);
    fill.addColorStop(0, '#ffd994cc');
    fill.addColorStop(.38, '#ecc37565');
    fill.addColorStop(1, '#e7b56300');
    lightInk.globalAlpha = opacity;
    oval(lightInk, cx - x, cy - y, radius, radius, fill);
  }
  if (stage === 'lighting') {
    for (let t = Math.max(0, progress - .12); t <= progress; t += .041) {
      const point = trailPoint(t);
      wash(point.x, point.y, point.depth > 0 ? 47 : 31, (1 - (progress - t) * 3.6) * (point.depth > 0 ? .32 : .12));
    }
  } else {
    for (let row = 0; row < 9; row += 1) {
      const cy = y + 18 + row * 39;
      const phase = lightingWave(now, cy);
      const band = Math.sin(Math.PI * clamp(phase)) * .63;
      wash(center, cy, 47 + row * 6, band + (phase > 0 ? .10 : 0));
    }

  }
  lightInk.globalAlpha = 1;
  lightInk.globalCompositeOperation = 'destination-in';
  lightInk.drawImage(canopy, 0, 0, w, h);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(lightSurface, x, y, w, h);
  ctx.restore();
}

function drawReflectedSnow(now, progress) {
  if (!progress) return;
  const wave = lightingWave(now, baseY);
  const strength = stage === 'lighting' ? Math.max(0, .21 - progress * .57)
    : wave > 0 ? .115 + Math.sin(Math.PI * clamp(wave)) * .59 + .13 * Math.exp(-wave * .8) : .04;
  const cx = center + 14;
  const cy = baseY + 22;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, .30);
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = strength;
  const reflected = ctx.createRadialGradient(0, 0, 4, 0, 0, 183);
  reflected.addColorStop(0, '#ffd88bba');
  reflected.addColorStop(.40, '#ffd68b65');
  reflected.addColorStop(1, '#ffd68b00');
  oval(ctx, 0, 0, 183, 183, reflected);
  ctx.restore();
}

function decorationAngle(item, now) {
  const anchor = branchAnchors.get(item);
  const direction = anchor.azimuth + yaw;
  const depth = Math.cos(direction);
  const x = center + Math.sin(direction) * anchor.radius;
  const y = anchor.y + depth * Math.min(6, anchor.radius * .10);
  return { x: x + windAt(x, y, now), y, depth, scale: 1 + .068 * depth };
}

function drawDecorations(now, back) {
  if (stage !== 'done' || !firReady) return;
  for (let index = 0; index < ornaments.length; index += 1) {
    const item = ornaments[index];
    const pos = decorationAngle(item, now);
    const front = smooth(clamp((pos.depth + .13) / .26));
    const layer = back ? 1 - front : front;
    if (!layer) continue;
    const phase = stage === 'done' ? lightingWave(now, item.y) : 0;
    const settled = smooth(clamp(phase * 1.75)) * (.72 + .28 * clamp(pos.depth)) * layer;
    const plate = props[item.kind];
    if (settled <= 0 || !plate.naturalWidth) continue;
    const radius = item.size * .50;
    const shimmer = motion.matches ? .55 : .52 + .48 * Math.sin(now * .0021 + index * 1.6);
    const flashPhase = ((now * .001 + index * .467) % 5.3) / 5.3;
    const flash = motion.matches ? 0 : Math.max(0, 1 - Math.abs(flashPhase - .52) * 44) ** 2;
    const warmth = Math.sin(Math.PI * clamp(phase)) * .63 + shimmer * .17 + flash * .28;
    const hanging = motion.matches ? 0 : Math.sin(now * .00205 + index * 1.62) * .081;
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.scale(pos.scale, pos.scale);
    ctx.rotate(.074 * Math.sin(index * 4.7) + hanging);
    ctx.globalAlpha = settled;
    const offset = item.size * .46;
    const hook = offset - item.size / 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-3, -5);
    ctx.bezierCurveTo(-4, -8, 3, -7, 2, -3);
    ctx.lineTo(0, hook + 2);
    ctx.strokeStyle = '#39362a';
    ctx.lineWidth = 1.9;
    ctx.stroke();
    ctx.strokeStyle = '#d4c093';
    ctx.lineWidth = .78;
    ctx.stroke();
    prop(item.kind, 0, offset, item.size * plate.naturalWidth / plate.naturalHeight, item.size);
    ctx.globalAlpha = settled * warmth;
    glow(-radius * .17, offset - radius * .12, radius, '#fff5d8d4', '#ffe1a300');
    if (flash > .13) {
      const refraction = item.kind === 'icicle' ? 4 : 9;
      ctx.globalAlpha = settled * flash;
      glow(-3, offset - 3, 14 + flash * 8, '#fff5d0eb', '#f7db9100');
      sparkle(-3, offset - 3, refraction + flash * 8, '#fffbea');
    }
    ctx.restore();
    const sprig = ornamentSprigs.get(item);
    if (!back && sprig) {
      const w = 22 + 12 * clamp(pos.depth);
      ctx.globalAlpha = settled * .94;
      ctx.drawImage(sprig, pos.x - w / 2, pos.y - w * .80, w, w);
      ctx.globalAlpha = 1;
    }
  }
  for (const bulb of bulbs) {
    const pos = decorationAngle(bulb, now);
    const front = smooth(clamp((pos.depth + .13) / .26));
    const layer = back ? 1 - front : front;
    if (!layer) continue;
    const phase = lightingWave(now, bulb.y) - bulb.offset * .26;
    if (phase <= 0) continue;
    const twinkle = motion.matches ? .74 : .61 + .33 * Math.sin(now * (.0013 + bulb.offset * .0018) + bulb.offset * 51);
    const pulse = smooth(clamp(phase * 2.6));
    const sweep = Math.sin(Math.PI * clamp(phase)) * .36;
    const flashPhase = (now * .00024 + bulb.offset * 10) % 1;
    const gleam = bulb.near && !motion.matches ? Math.max(0, 1 - Math.abs(flashPhase - .66) * 39) ** 2 : 0;
    const { x, y } = pos;
    ctx.globalAlpha = clamp((.39 + twinkle * .64 + sweep + gleam * .72) * bulb.intensity * pulse * (.68 + .32 * clamp(pos.depth)) * layer);
    if (bulb.near) glow(x, y, 8 + bulb.r * 4 + gleam * 10, '#fbe1a7b5', '#e6b56500');
    oval(ctx, x, y, bulb.r * pos.scale, bulb.r * pos.scale, '#fff2c7');
    if (gleam > .34) sparkle(x, y, 4 + gleam * 7, '#fff9e1');
  }
  ctx.globalAlpha = 1;
}

function drawCan(x, y, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  prop('can', 0, 0, 134, 58);
  ctx.restore();
}

function drawLoosePart(part, x, y, now) {
  if (part.type === 'star') drawStar(x, y, 33, false, now);
  else if (part.type === 'can') drawCan(x, y);
  else drawPaper(part.type, x, y, .73, part.type === 'front' ? -.14 : .13);
}

function drawProps(now) {
  const index = stageIndex[stage];
  for (const part of parts) {
    const paperPart = part.type === 'front' || part.type === 'back';
    const visible = paperPart ? index === 0 && !installed.has(part.type)
      : part.type === 'star' ? index === 1 : stage === 'can';
    if (!visible || grabbed?.type === part.type || (part.type === 'can' && parkedCan)) continue;
    if (paperPart || part.type === 'can') {
      softShadow(part.x, part.y + (paperPart ? 97 : 28), paperPart ? 61 : 48, 11, .6);
    }
    drawLoosePart(part, part.x, part.y, now);
  }
}

function drawWater(now, target) {
  const x = target.x + 15;
  const y = target.y - 56;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x - 17, y + 12, target.x, target.y);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#c8e9f072';
  ctx.stroke();
  for (let index = 0; index < 16; index += 1) {
    const t = (index / 16 + now / 395) % 1;
    const tx = mix(x, target.x, t) - (4 + index % 3) * Math.sin(Math.PI * t);
    const ty = mix(y, target.y, t * t);
    oval(ctx, tx, ty, .8 + index % 3 * .22, 1.5, '#d8f3f2c0', .2);
  }
  for (let index = 0; index < 5; index += 1) {
    const t = (now / 280 + index / 5) % 1;
    ctx.globalAlpha = (1 - t) * .7;
    oval(ctx, target.x + (index - 2) * 7 * t, target.y - Math.sin(Math.PI * t) * 7, 1.6, 1.2, '#d8eeeb');
  }
  ctx.restore();
  drawCan(x + 67, y - 17, -.56);
}

function trailPoint(t, rotation = 0) {
  const turn = t * tau * 3.75 * (magicDirection || 1) + .44 + rotation;
  const radius = 164 * Math.pow(1 - t, .81) * smooth(clamp((1 - t) / .085));
  return { x: center + Math.cos(turn) * radius, y: mix(baseY - 10, starJoinY, t) + Math.sin(turn) * radius * .22, depth: Math.sin(turn) };
}

const sparkRandom = seeded(781);
const trailSparks = Array.from({ length: 296 }, (_, index) => ({
  birth: (index + sparkRandom()) / 296,
  life: .27 + sparkRandom() * .42,
  scatter: (sparkRandom() - .5) * (sparkRandom() > .75 ? 63 : 18),
  rise: (sparkRandom() - .56) * 22,
  size: .62 + sparkRandom() ** 2.5 * 2.9,
  phase: sparkRandom() * tau,
}));

const fireworkSparks = Array.from({ length: 168 }, (_, index) => {
  const burst = index < 54;
  const angle = sparkRandom() * tau;
  const speed = burst ? 94 + sparkRandom() * 139 : 21 + sparkRandom() * 56;
  return {
    delay: burst ? .22 + sparkRandom() * .053 : .50 + sparkRandom() * .40,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed * (burst ? .56 : .16) + (burst ? -10 : 42),
    gravity: burst ? 110 : 118,
    life: (burst ? .66 : 1.12) + sparkRandom() * (burst ? .44 : .45),
    depth: sparkRandom() * 2 - 1,
    size: burst ? 1.25 + sparkRandom() ** 2 * 3.5 : .62 + sparkRandom() * 1.42,
    phase: sparkRandom() * tau,
  };
});

function magicPoint(x, y, size, opacity, sharp) {
  ctx.globalAlpha = clamp(opacity);
  if (size > 1.8) {
    glow(x, y, size * (sharp ? 4.3 : 3.5), '#ffe4a1bc', '#f5b95700');
    if (sharp) sparkle(x, y, size * 2.4, '#fff0c9');
  }
  oval(ctx, x, y, size, size * .86, sharp ? '#fff8dc' : '#edc983');
}

function drawTrail(progress, back, now) {
  if (!progress) return;
  const finish = stage === 'done' ? (now - lightingStart - magicDuration) / 720 : 0;
  if (finish > 1) return;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (const mote of trailSparks) {
    const age = progress - mote.birth + finish * .34;
    if (age < 0 || age > mote.life || mote.birth > progress) continue;
    const t = Math.min(1, mote.birth + age * .19);
    const point = trailPoint(t);
    if ((t < .985 && point.depth < 0) !== back) continue;
    const fade = 1 - age / mote.life;
    const front = .48 + .52 * clamp(point.depth + .2);
    const glint = .49 + .51 * Math.sin(now * .018 + mote.phase) ** 2;
    const spread = smooth(clamp(age / .23));
    const cluster = Math.sin(t * 92) > .64 ? 1.22 : .78;
    magicPoint(point.x + mote.scatter * spread, point.y + mote.rise * spread,
      mote.size * cluster * (back ? .76 : 1), fade ** .72 * front * glint * (back ? .64 : 1), front > .62);
  }
  if (stage === 'lighting') {
    for (let offset = 0; offset < 6; offset += 1) {
      const t = Math.max(0, progress - offset * .009);
      const point = trailPoint(t);
      if ((t < .985 && point.depth < 0) !== back) continue;
      const small = 1 - offset / 7;
      magicPoint(point.x + Math.sin(offset * 3.1) * offset, point.y - offset * 1.15,
        .9 + small * 2.6, (.30 + small * .64) * (back ? .50 : 1), !back);
    }
  }
  ctx.restore();
}

function drawFinishedSpiral(now, back) {
  if (stage !== 'done') return;
  const elapsed = now - lightingStart - magicDuration;
  const visible = smooth(clamp((elapsed - 1500) / 1100));
  if (!visible) return;
  const rotation = motion.matches ? .86 : elapsed * .00076 * (magicDirection || 1);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.lineCap = 'round';
  for (let i = 0; i < 150; i += 1) {
    const t = .034 + i * .00615;
    const a = trailPoint(t, rotation);
    const b = trailPoint(t + .0063, rotation);
    if ((a.depth < 0) !== back || (b.depth < 0) !== back) continue;
    const strength = .35 + .65 * Math.abs(a.depth);
    const wave = motion.matches ? .58 : .55 + .45 * Math.sin(t * 31 - elapsed * .0053) ** 2;
    const taper = smooth(clamp(t / .09)) * smooth(clamp((1 - t) / .13));
    const alpha = strength * wave * taper * visible * (back ? .31 : .80);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.globalAlpha = alpha * .27;
    ctx.strokeStyle = '#e3ab55';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#ffe5a5';
    ctx.lineWidth = 1.38;
    ctx.stroke();
    if (i % 5 === 0) magicPoint(a.x, a.y, 1.3 + wave * .62, alpha, !back);
  }
  ctx.restore();
}

function drawFireworks(now, back) {
  if (motion.matches || stage !== 'done') return;
  const elapsed = (now - lightingStart - magicDuration) / 1000;
  if (elapsed < .22 || elapsed > 2.52) return;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  if (!back && elapsed < .64) {
    ctx.globalAlpha = .74 * Math.exp(-(elapsed - .25) * 10);
    glow(center, starY, 42 + (elapsed - .25) * 76, '#fff1bcda', '#ffd68000');
  }
  for (const mote of fireworkSparks) {
    if ((mote.depth < 0) !== back) continue;
    const age = elapsed - mote.delay;
    if (age < 0 || age > mote.life) continue;
    const life = age / mote.life;
    const x = center + mote.vx * age + Math.sin(age * 4 + mote.phase) * age * 5;
    const y = starY + mote.vy * age + mote.gravity * age * age;
    const twinkle = .72 + .28 * Math.sin(now * .024 + mote.phase) ** 2;
    const fade = 1 - smooth(clamp((life - .48) / .52));
    const opacity = smooth(clamp(age / .05)) * fade * twinkle;
    if (mote.size > 2 && age < .28) {
      magicPoint(x - mote.vx * .035, y - (mote.vy + mote.gravity * age * 2) * .035,
        mote.size * .45, opacity * .39, false);
    }
    magicPoint(x, y, mote.size * (1 - life * .3), opacity * (back ? .56 : 1), !back);
  }
  ctx.restore();
}

function pourTarget(vessel = parkedCan ?? grabbed) {
  if (vessel?.type !== 'can' || vessel.y < tipY - 28 || vessel.y > baseY + 13) return null;
  const y = clamp(vessel.y, tipY + 3, baseY - 14);
  const spread = 15 + (y - tipY) * .45;
  if (Math.abs(vessel.x - center) > spread + 20) return null;
  return { x: clamp(vessel.x, center - spread, center + spread), y };
}

function pick(point, source) {
  if (grabbed || parkedCan) return;
  const paperPart = stage === 'assemble';
  const radius = (paperPart ? 78 : 57) + (source === 'camera' ? 22 : 0);
  const part = parts.find(item => {
    const available = paperPart ? ['front', 'back'].includes(item.type) && !installed.has(item.type) : item.type === stage;
    return available && Math.hypot(point.x - item.x, (point.y - item.y) * (paperPart ? .7 : 1)) <= radius;
  });
  if (!part) return;
  grabbed = { type: part.type, x: point.x, y: point.y, source };
  canvas.setAttribute('data-grabbed', '');
}

function moveGrab(point, source) {
  if (grabbed?.source !== source) return;
  grabbed.x = point.x;
  grabbed.y = point.y;
}

function release(source, accept = true) {
  if (grabbed?.source !== source) return;
  const part = grabbed;
  const { type, x, y } = part;
  grabbed = null;
  canvas.removeAttribute('data-grabbed');
  const paperPart = stage === 'assemble' && ['front', 'back'].includes(type);
  if (!accept || (!paperPart && stage !== type)) return;
  if (type === 'can') {
    if (pourTarget(part)) parkedCan = part;
    return;
  }
  const [targetX, targetY] = parts.find(part => part.type === type).drop;
  const fitsSlot = type === 'star'
    ? Math.hypot(x - targetX, y - targetY) < 52
    : Math.abs(x - targetX) < 80 && Math.abs(y - targetY) < 166;
  if (fitsSlot) {
    winterAudio.effect('snap');
    if (paperPart) {
      installed.add(type);
      if (installed.size === 2) setStage('star');
    } else setStage('can');
  }
}

function position(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: view.x + (event.clientX - rect.left) / view.scale, y: view.y + (event.clientY - rect.top) / view.scale };
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointerId !== null || winterGallery.capturesPointer(event)) return;
  void winterAudio.start();
  pointerId = event.pointerId;
  canvas.setPointerCapture(pointerId);
  stopHandPour();
  resetWand();
  const point = position(event);
  pick(point, 'pointer');
  if (stage === 'circle') traceWand(point, performance.now());
  if (stage === 'done') {
    previousTurn = null;
    dragTree(point);
  }
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointerId) return;
  const point = position(event);
  moveGrab(point, 'pointer');
  if (stage === 'circle') traceWand(point, performance.now());
  if (stage === 'done') dragTree(point);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId !== pointerId) return;
    if (type === 'pointerup') moveGrab(position(event), 'pointer');
    release('pointer', type === 'pointerup');
    pointerId = null;
    resetWand();
    previousTurn = null;
  });
}
canvas.addEventListener('wheel', event => {
  if (stage !== 'done') return;
  event.preventDefault();
  targetZoom = clamp(targetZoom - event.deltaY * .001, 1, 1.37);
}, { passive: false });
document.querySelector('#reset').addEventListener('click', reset);

function stopCamera(message = '也可以用鼠标或触屏拖动') {
  stream?.getTracks().forEach(track => track.stop());
  video.srcObject = null;
  preview.hidden = true;
  stream = null;
  hand = null;
  handPinched = false;
  stopHandPour();
  resetWand();
  resetCompletedHands();
  lastHandAt = 0;
  lastVideoTime = -1;
  release('camera', false);
  cameraButton.setAttribute('aria-pressed', 'false');
  delete cameraButton.dataset.camera;
  cameraStatus.textContent = message;
  refreshGuide();
}

const joints = [
  [0,1],[1,2],[2,3],[3,4], [0,5],[5,6],[6,7],[7,8],
  [5,9],[9,10],[10,11],[11,12], [9,13],[13,14],[14,15],[15,16],
  [13,17],[17,0],[17,18],[18,19],[19,20],
];

function drawHandOverlay(landmarks, activeTips = [], clear = true) {
  if (overlay.width !== video.videoWidth || overlay.height !== video.videoHeight) {
    overlay.width = video.videoWidth;
    overlay.height = video.videoHeight;
  }
  const w = overlay.width;
  const h = overlay.height;
  if (clear) overlayInk.clearRect(0, 0, w, h);
  if (!landmarks) return;
  const line = (from, to, color, size) => {
    overlayInk.beginPath();
    overlayInk.moveTo(landmarks[from].x * w, landmarks[from].y * h);
    overlayInk.lineTo(landmarks[to].x * w, landmarks[to].y * h);
    overlayInk.strokeStyle = color;
    overlayInk.lineWidth = size;
    overlayInk.stroke();
  };
  for (const [a, b] of joints) {
    line(a, b, '#152b29', 7);
    line(a, b, '#a0e5ad', 3);
  }
  if (activeTips.length === 2) line(activeTips[0], activeTips[1], '#ffda84', 4);
  landmarks.forEach((point, index) => {
    const active = activeTips.includes(index);
    oval(overlayInk, point.x * w, point.y * h, active ? 11 : 5.5, active ? 11 : 5.5, '#152b29');
    oval(overlayInk, point.x * w, point.y * h, active ? 7 : 3, active ? 7 : 3, active ? '#ffda84' : '#b5f1bd');
  });
}

function stopHandPour() {
  if (parkedCan?.source === 'camera-tilt') parkedCan = null;
  handPouring = false;
  thumbSeenAt = 0;
}

function resetWand() {
  wandStart = null;
  wandPrevious = null;
  wandTravel = 0;
}

function traceWand(point, now) {
  if (!wandStart || now - wandStart.time > 780) {
    wandStart = { ...point, time: now };
    wandPrevious = point;
    wandTravel = 0;
    return;
  }
  const travel = Math.hypot(point.x - wandPrevious.x, point.y - wandPrevious.y);
  if (travel < 5) return;
  wandTravel += travel;
  wandPrevious = point;
  const dx = point.x - wandStart.x;
  const shift = Math.hypot(dx, point.y - wandStart.y);
  if (shift < 54 && wandTravel < 91) return;
  magicDirection = dx < 0 ? -1 : 1;
  lightingStart = now;
  setStage('lighting');
}

async function loadDetector() {
  const { FilesetResolver, HandLandmarker } = await import('./hand/vision_bundle.mjs');
  const base = new URL('./hand/', document.baseURI);
  const files = await FilesetResolver.forVisionTasks(new URL('wasm', base).href);
  return HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: new URL('hand_landmarker.task', base).href, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: .41,
    minHandPresenceConfidence: .45,
    minTrackingConfidence: .43,
  });
}

cameraButton.addEventListener('click', async () => {
  void winterAudio.start();
  if (stream) {
    stopCamera();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    cameraButton.dataset.camera = 'blocked';
    cameraStatus.textContent = '当前窗口不支持摄像头，可以在新窗口打开。';
    return;
  }
  cameraButton.disabled = true;
  cameraButton.dataset.camera = 'pending';
  cameraStatus.textContent = '请允许浏览器使用摄像头。';
  try {
    const cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    });
    stream = cameraStream;
    video.srcObject = stream;
    await video.play();
    preview.hidden = false;
    cameraStatus.textContent = '正在加载手势识别模型…';
    detector ??= await loadDetector();
    if (stream !== cameraStream) return;
    delete cameraButton.dataset.camera;
    cameraButton.setAttribute('aria-pressed', 'true');
    cameraStatus.textContent = '把一只手放在摄像头画面里。';
    refreshGuide();
    for (const track of stream.getVideoTracks()) {
      track.addEventListener('ended', () => {
        if (stream === cameraStream) stopCamera('摄像头已断开，仍可用鼠标操作。');
      });
    }
  } catch (error) {
    const message = error.name === 'NotAllowedError' ? '摄像头权限未开启，仍可用鼠标操作。'
      : error.name === 'NotFoundError' ? '没有可用的摄像头，仍可用鼠标操作。'
      : '暂时无法启动手势，请检查摄像头和网络。';
    stopCamera(message);
    cameraButton.dataset.camera = 'blocked';
    console.warn('Hand tracking could not start', error);
  } finally {
    cameraButton.disabled = false;
  }
});

function resetCompletedHands() {
  winterGallery.endPointing();
  previousTurn = null;
  pinchDrag = turnHand = photoHand = zoomHand = photoCursor = null;
  photoLastSeen = 0;
}

function dragTree(point) {
  if (previousTurn) targetYaw += (point.x - previousTurn.x) * .018;
  previousTurn = point;
  pinchDrag = null;
}

function turnWithPinch(point, now) {
  if (!pinchDrag || now - pinchDrag.time > 150) {
    pinchDrag = { x: point.x, time: now };
    return;
  }
  pinchDrag.time = now;
  const dx = point.x - pinchDrag.x;
  if (Math.abs(dx) < 2.8) return;
  targetYaw += dx * tau / Math.min(view.w * .55, 500);
  pinchDrag.x = point.x;
}

function finalPose(landmarks, identity) {
  const aspect = video.videoWidth / video.videoHeight || 4 / 3;
  const distance = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
  const wrist = landmarks[0];
  const palm = landmarks[9];
  const index = landmarks[8];
  const thumb = landmarks[4];
  const size = Math.max(.018, distance(wrist, palm));
  const extended = [8, 12, 16, 20].map(tip => {
    const root = landmarks[tip - 3];
    const pip = landmarks[tip - 2];
    return distance(landmarks[tip], root) > distance(pip, root) * 1.46
      && distance(landmarks[tip], wrist) > distance(pip, wrist) * 1.065;
  });
  const digits = extended.filter(Boolean).length;
  const span = distance(thumb, landmarks[20]);
  const reach = [8, 12, 16, 20].map(tip => {
    const root = landmarks[tip - 3];
    const pip = landmarks[tip - 2];
    const relative = distance(landmarks[tip], root) / Math.max(.006, distance(pip, root));
    return smooth(clamp((relative - 1.06) / 1.55));
  });
  const spread = smooth(clamp((span / size - .36) / 1.15));
  const openness = .65 * reach.reduce((sum, value) => sum + value, 0) / 4 + .35 * spread;
  return {
    landmarks, identity, wrist, index, openness,
    point: extended[0] && digits === 1,
    pinch: { x: (thumb.x + index.x) / 2, y: (thumb.y + index.y) / 2 },
    pinchRatio: distance(index, thumb) / size,
    pinchShape: distance(index, palm) > size * .50 && distance(thumb, palm) > size * .45,
    open: digits === 4 && span > size * .86,
    fist: digits <= 1 && !extended[0],
  };
}

function completedPoint(point) {
  const x = clamp((.94 - point.x) / .88);
  const y = clamp((point.y - .06) / .88);
  return { x: view.x + x * view.w, y: view.y + y * view.h };
}

function sameHand(poses, anchor) {
  if (!anchor) return null;
  const distance = pose => Math.hypot(anchor.wrist.x - pose.wrist.x, anchor.wrist.y - pose.wrist.y);
  const nearby = poses.filter(pose => distance(pose) < .30);
  return nearby.find(pose => anchor.identity && pose.identity === anchor.identity)
    ?? nearby.filter(pose => !anchor.identity || !pose.identity)
      .sort((first, second) => distance(first) - distance(second))[0] ?? null;
}

function updateCompletedHands(hands, handedness, now) {
  const poses = hands.map((landmarks, index) => finalPose(landmarks, handedness[index]?.[0]?.categoryName));
  const continuingTurn = sameHand(poses, turnHand);
  const continuingPhoto = sameHand(poses, photoHand);
  const pinched = (pose, held = false) => pose?.pinchShape && pose.pinchRatio < (held ? .58 : .38);

  const canTurn = pose => !photoCursor || pose !== continuingPhoto;
  const turner = pinched(continuingTurn, !!pinchDrag) && canTurn(continuingTurn)
    ? continuingTurn : poses.find(pose => canTurn(pose) && pinched(pose));
  const available = poses.filter(pose => pose !== turner);
  const isPointing = pose => pose?.point && !pinched(pose);
  const pointing = isPointing(continuingPhoto) && continuingPhoto !== turner
    ? continuingPhoto : !photoCursor ? available.find(isPointing) : null;

  if (pointerId === null && turner) {
    if (turner !== continuingTurn) pinchDrag = null;
    turnWithPinch(completedPoint(turner.pinch), now);
  } else pinchDrag = null;
  turnHand = turner ?? null;

  if (pointing) {
    photoLastSeen = now;
    photoHand = pointing;
    const target = completedPoint(pointing.index);
    photoCursor = photoCursor && pointing === continuingPhoto
      ? { x: mix(photoCursor.x, target.x, .71), y: mix(photoCursor.y, target.y, .71) } : target;
    if (pointerId === null) {
      const rect = canvas.getBoundingClientRect();
      winterGallery.aim({ x: rect.left + (photoCursor.x - view.x) * view.scale,
        y: rect.top + (photoCursor.y - view.y) * view.scale }, now);
    }
  } else if (photoCursor && now - photoLastSeen > 170) {
    winterGallery.endPointing();
    photoCursor = null;
  }
  if (!pointing && !photoCursor && (!continuingPhoto || continuingPhoto.open || continuingPhoto === turner)) {
    photoHand = null;
  }

  // Keep a briefly retracted pointing hand out of zoom while it puts a photo back.
  const zoomCandidates = available.filter(pose => pose !== pointing && (!photoHand || pose !== continuingPhoto)
    && !pinched(pose) && !pose.point);
  const zoomer = sameHand(zoomCandidates, zoomHand)
    ?? zoomCandidates.find(pose => pose.open || pose.fist);
  zoomHand = zoomer ?? null;
  if (pointerId === null && zoomer) {
    targetZoom = zoomer.fist ? 1 : 1 + .37 * smooth(clamp((zoomer.openness - .16) / .78));
  }

  const display = poses.map(pose => ({ pose, tips: pose === turner ? [4, 8]
    : pose === pointing ? [8] : pose === zoomer ? [4, 8, 12, 16, 20] : [] }));
  if (!display.length) drawHandOverlay(null);
  for (const [index, { pose, tips }] of display.entries()) drawHandOverlay(pose.landmarks, tips, index === 0);
  handPinched = !!turner && !pointing;
  hand = pointing ? photoCursor : turner ? completedPoint(turner.pinch) : null;
}

function readHand(now) {
  if (winterGallery.isManaging() || !stream || !detector || preview.hidden || video.readyState < 2
      || now - lastDetection < 32 || lastVideoTime === video.currentTime) return;
  lastDetection = now;
  lastVideoTime = video.currentTime;
  let result;
  try {
    result = detector.detectForVideo(video, now);
  } catch (error) {
    detector?.close();
    detector = null;
    stopCamera('手势识别中断，仍可用鼠标操作。');
    cameraButton.dataset.camera = 'blocked';
    console.warn('Hand tracking was interrupted', error);
    return;
  }
  if (stage === 'done') {
    updateCompletedHands(result.landmarks, result.handedness ?? result.handednesses ?? [], now);
    return;
  }
  const [landmarks] = result.landmarks;
  if (!landmarks) {
    if (hand && now - lastHandAt > 350) {
      hand = null;
      handPinched = false;
      stopHandPour();
      resetWand();
      drawHandOverlay(null);
      release('camera', false);
      cameraStatus.textContent = '把一只手放在摄像头画面里。';
    }
    return;
  }
  lastHandAt = now;
  const [wrist, thumb, index, palm] = [0, 4, 8, 9].map(i => landmarks[i]);
  const distance = (a, b) => Math.hypot((a.x - b.x) * (video.videoWidth / video.videoHeight), a.y - b.y);
  const palmSize = Math.max(.015, distance(wrist, palm));
  const ratio = distance(thumb, index) / palmSize;
  const pinched = ratio < (handPinched ? .56 : .39);
  const grip = ['assemble', 'star'].includes(stage) && (pinched || handPinched);
  const origin = stage === 'can' ? thumb
    : grip ? { x: (thumb.x + index.x) / 2, y: (thumb.y + index.y) / 2 } : index;
  const x = clamp((.93 - origin.x) / .86) * width;
  const y = clamp((origin.y - .07) / .86) * height;
  if (!hand) cameraStatus.textContent = '已识别到手。';
  hand = { x: hand ? mix(hand.x, x, .55) : x, y: hand ? mix(hand.y, y, .55) : y };
  const folded = tip => {
    const joint = landmarks[tip - 2];
    const knuckle = landmarks[tip - 3];
    return distance(landmarks[tip], knuckle) < distance(joint, knuckle) * 1.40
      || distance(landmarks[tip], wrist) < distance(joint, wrist) * 1.06;
  };
  const dx = Math.abs(thumb.x - landmarks[2].x) * video.videoWidth / video.videoHeight;
  const dy = Math.abs(thumb.y - landmarks[2].y);
  const enoughThumb = distance(thumb, landmarks[2]) > palmSize * (handPouring ? .25 : .32);
  const horizontalThumb = dx >= dy * (handPouring ? .43 : .64);
  const otherFingersFolded = [12, 16, 20].filter(folded).length >= 2;
  const wand = otherFingersFolded && distance(index, landmarks[5]) > palmSize * .64;
  drawHandOverlay(landmarks, stage === 'can' ? [4] : stage === 'circle' ? [8] : [4,8]);
  if (pointerId === null) {
    if (stage === 'can') {
      if (enoughThumb && horizontalThumb && otherFingersFolded
          && (folded(8) || distance(index, landmarks[5]) < palmSize * .71)) {
        thumbSeenAt = now;
        handPouring = true;
      }
      if (handPouring && now - thumbSeenAt < 245) {
        parkedCan = { ...hand, type: 'can', source: 'camera-tilt' };
      } else stopHandPour();
    } else if (stage === 'circle') {
      if (wand) traceWand(hand, now);
      else resetWand();
    } else {
      if (grip && pinched && !grabbed) pick(hand, 'camera');
      if (pinched) moveGrab(hand, 'camera');
      if (!pinched && handPinched) release('camera');
    }
  }
  handPinched = pinched;
}

window.addEventListener('pagehide', () => {
  cancelAnimationFrame(nextFrame);
  stopCamera();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) nextFrame = requestAnimationFrame(frame);
});

function drawScene(now) {
  const index = stageIndex[stage];
  const growth = bloomStart ? clamp((now - bloomStart) / bloomDuration) : 0;
  const angleFrame = treeView();
  const canopy = firReady && growth === 1 ? renderWind(now, angleFrame) : firGrade;
  const phase = clamp((now - lightingStart) / magicDuration);
  const progress = stage === 'lighting' ? smooth(phase) : stage === 'done' ? 1 : 0;

  ctx.clearRect(view.x, view.y, view.w, view.h);
  drawSnow(now / 1000, false);
  const falling = floatingPropFrame(now);
  drawFloatingProps(falling, true);
  ctx.save();
  if (stage === 'done' && zoom !== 1) {
    ctx.translate(center, 201);
    ctx.scale(zoom, zoom);
    ctx.translate(-center, -201);
  }
  drawReflectedSnow(now, progress);
  drawTreeContact(growth);
  drawBase(now, growth);
  drawTrail(progress, true, now);
  drawFireworks(now, true);
  drawFinishedSpiral(now, true);
  drawDecorations(now, true);
  if (growth < .99 || !firReady) {
    ctx.globalAlpha = firReady ? 1 - smooth(clamp((growth - .68) / .31)) : 1;
    if (installed.has('front')) drawPaper('front', center, treeMidY, treeHeight / 258);
    if (installed.has('back')) drawPaper('back', center, treeMidY, treeHeight / 258, 0, installed.has('front') ? .42 : 1);
    ctx.globalAlpha = 1;
  }
  if (growth > 0) drawBloom(growth, canopy);
  drawNeedleLight(progress, now, canopy);
  drawDecorations(now, false);
  drawTrail(progress, false, now);
  drawFinishedSpiral(now, false);
  if (index >= 2) drawStar(center, starY, starSize, stage === 'done', now);
  drawFireworks(now, false);
  ctx.restore();

  const target = stage === 'can' ? pourTarget() : null;
  drawProps(now);
  if (target) drawWater(now, target);
  else if (grabbed) drawLoosePart(grabbed, grabbed.x, grabbed.y, now);
  if (parkedCan && !target && parkedCan.source === 'camera-tilt') drawCan(parkedCan.x + 40, parkedCan.y - 30);
  drawFloatingProps(falling, false);
  drawSnow(now / 1000, true);
  if (hand && pointerId === null) {
    ctx.beginPath();
    ctx.arc(hand.x, hand.y, handPinched ? 8 : 12, 0, tau);
    ctx.fillStyle = handPinched ? '#efd497' : '#162934b0';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff0c6';
    ctx.stroke();
  }
  return growth;
}

let lastFrame = 0;

function frame(now) {
  const delta = Math.min(now - (lastFrame || now), 100);
  lastFrame = now;
  readHand(now);
  const ease = motion.matches ? 1 : 1 - Math.exp(-delta * .012);
  yaw = mix(yaw, targetYaw, ease);
  zoom = Math.abs(zoom - targetZoom) < .0005 ? targetZoom : mix(zoom, targetZoom, ease);
  const zoomStyle = (1 + (zoom - 1) * .54).toFixed(3);
  if (zoomStyle !== snowZoom) {
    snowZoom = zoomStyle;
    scene.style.setProperty('--snow-zoom', snowZoom);
    updatePhotoCanopy();
  }
  const pouring = stage === 'can' && !!pourTarget();
  winterAudio.water(pouring);
  if (pouring) {
    water = clamp(water + delta / 1250);
    if (water === 1) {
      bloomStart = now;
      if (grabbed) release(grabbed.source, false);
      parkedCan = null;
      stopHandPour();
      winterAudio.effect('bloom');
      setStage('bloom');
    }
  }
  if (stage === 'lighting' && now - lightingStart >= magicDuration) {
    winterAudio.effect('star');
    setStage('done');
  }
  const growth = drawScene(now);
  if (stage === 'bloom' && growth >= 1) setStage('circle');
  nextFrame = requestAnimationFrame(frame);
}

function updatePhotoCanopy() {
  const x = (center + (firRect.x - center) * zoom - view.x) * view.scale;
  const y = (201 + (firRect.y - 201) * zoom - view.y) * view.scale;
  winterGallery.setCanopyBox(x, y, firRect.w * zoom * view.scale, firRect.h * zoom * view.scale);
}

function resizeCanvas() {
  const w = Math.max(1, canvas.clientWidth);
  const h = Math.max(1, canvas.clientHeight);
  const density = Math.min(2, devicePixelRatio || 1);
  const scale = Math.min(w / width, h / height);
  view = { scale, x: (width - w / scale) / 2, y: (height - h / scale) / 2, w: w / scale, h: h / scale };
  canvas.width = Math.round(w * density);
  canvas.height = Math.round(h * density);
  ctx.setTransform(scale * density, 0, 0, scale * density, -view.x * scale * density, -view.y * scale * density);
  updatePhotoCanopy();
}

new ResizeObserver(resizeCanvas).observe(canvas);
resizeCanvas();
refreshGuide();
nextFrame = requestAnimationFrame(frame);

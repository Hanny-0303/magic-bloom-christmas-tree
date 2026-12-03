'use strict';

const winterGallery = (() => {
  const input = document.querySelector('#photo-files');
  const add = document.querySelector('#add-photos');
  const toggle = document.querySelector('#show-photos');
  const gallery = document.querySelector('#photo-gallery');
  const list = document.querySelector('#photo-thumbnails');
  const focus = document.querySelector('#viewed-photo');
  const enlarged = focus.querySelector('img');
  const status = document.querySelector('#photo-status');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const photos = [];
  let ready = false;
  let viewing = false;
  let started = 0;
  let frame = 0;
  let aimed = null;
  let candidate = null;
  let dwell = 0;
  let lastAimFrame = 0;
  let lastOnTarget = 0;
  let gestureFocus = false;
  let selected = null;
  let flight = null;
  let returning = false;

  function updateToggle() {
    toggle.hidden = !ready || photos.length === 0;
    toggle.setAttribute('aria-expanded', String(viewing));
    toggle.setAttribute('aria-label', viewing ? '退出照片查看' : '选择飘落的照片');
    gallery.hidden = toggle.hidden;
    gallery.toggleAttribute('data-viewing', viewing);
    list.inert = !viewing;
  }

  function position(index, now) {
    const width = list.clientWidth;
    const height = list.clientHeight;
    const side = index % 2 ? 1 : -1;
    const slot = Math.floor(index / 2);
    const seed = 1 + (index * 37 % 97) / 97;
    const fall = 10300 + (index * 1537 % 4800);
    const cycle = Math.max(15900, photos.length * 1850);
    const elapsed = now - started + cycle - index * 1850 % cycle;
    const pass = Math.floor(elapsed / cycle);
    const time = (elapsed % cycle + cycle) % cycle + 720;
    const variation = (index * 37 + pass * 61) % 101 / 100;
    const progress = time / fall;
    const phase = progress * Math.PI * 2;
    const breeze = Math.min(width * .067, 65);
    const lane = width * (.32 + .024 * (slot % 3));
    return {
      x: width * .5 + side * lane + breeze * (.64 * Math.sin(phase * 1.2 + seed) + .34 * Math.sin(phase * 2.7 + seed * 3)),
      y: -76 + (height + 166) * progress + Math.sin(phase * 1.55 + seed) * 20,
      angle: 13 * Math.sin(phase * 1.42 + seed) + 5.5 * Math.sin(phase * 2.6 - seed),
      scale: (.65 + .46 * variation) * (1 + .07 * Math.sin(phase * 2 + seed)),
      flutter: 33 * Math.sin(phase * 2.1 + seed * 1.7),
      visible: progress <= 1,
    };
  }

  function fallPhotos(now) {
    frame = 0;
    if (!ready || !photos.length || motion.matches) return;
    photos.forEach(({ card }, index) => {
      const p = position(index, now);
      card.hidden = !p.visible && card !== selected;
      if (!card.hidden) card.style.transform =
        `translate3d(${p.x}px,${p.y}px,0) translate(-50%,-50%) rotate(${p.angle}deg) perspective(650px) rotateY(${p.flutter}deg) scale(${p.scale})`;
    });
    frame = requestAnimationFrame(fallPhotos);
  }

  function refreshMotion() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (gallery.hidden) return;
    if (motion.matches) {
      for (const { card } of photos) {
        card.hidden = false;
        card.style.removeProperty('transform');
      }
    } else {
      frame = requestAnimationFrame(fallPhotos);
    }
  }

  function clearFocus() {
    flight?.cancel();
    flight = null;
    selected?.removeAttribute('data-in-flight');
    selected = null;
    returning = false;
    gestureFocus = false;
    focus.hidden = true;
    enlarged.removeAttribute('src');
  }

  function highlight(card) {
    if (card === aimed) return;
    aimed?.removeAttribute('data-aimed');
    aimed?.style.removeProperty('--dwell');
    aimed = card;
    aimed?.setAttribute('data-aimed', '');
  }

  function close() {
    viewing = false;
    clearAim();
    clearFocus();
    updateToggle();
  }

  function open() {
    if (!ready || photos.length === 0 || viewing) return false;
    viewing = true;
    updateToggle();
    return true;
  }

  function clearAim() {
    candidate = null;
    dwell = lastAimFrame = lastOnTarget = 0;
    highlight(null);
  }

  function nearestPhoto(point) {
    let target = null;
    let closest = Infinity;
    for (const { card } of photos) {
      if (card.hidden || card === selected) continue;
      const box = card.getBoundingClientRect();
      if (!box.width || box.bottom < 0 || box.top > innerHeight) continue;
      const gapX = Math.max(box.left - point.x, point.x - box.right, 0);
      const gapY = Math.max(box.top - point.y, point.y - box.bottom, 0);
      const gap = Math.hypot(gapX, gapY);
      const tolerance = Math.min(18, Math.max(7, Math.min(box.width, box.height) * .18));
      if (gap > tolerance) continue;
      const center = Math.hypot(point.x - box.left - box.width / 2, point.y - box.top - box.height / 2);
      const score = center + gap * 1.5;
      if (score < closest) {
        closest = score;
        target = card;
      }
    }
    return target;
  }

  function aim(point, now = performance.now()) {
    if (!point || gallery.hidden || selected) return;
    const next = nearestPhoto(point);
    const step = lastAimFrame ? Math.max(0, Math.min(65, now - lastAimFrame)) : 0;
    lastAimFrame = now;
    if (!next) {
      if (now - lastOnTarget > 110) clearAim();
      return;
    }
    if (candidate !== next) dwell = 0;
    else if (now - lastOnTarget <= 100) dwell += step;
    candidate = next;
    lastOnTarget = now;
    highlight(next);
    next.style.setProperty('--dwell', Math.min(1, dwell / 520));
    if (dwell >= 520) grab(next, true);
  }

  function endPointing() {
    clearAim();
    if (gestureFocus) release();
  }

  function fly(from, to, duration, onfinish) {
    flight?.cancel();
    if (motion.matches) {
      onfinish();
      return;
    }
    flight = focus.animate([from, to], {
      duration, easing: 'cubic-bezier(.23,.72,.2,1)', fill: 'both',
    });
    const animation = flight;
    animation.onfinish = () => {
      if (animation !== flight) return;
      flight = null;
      animation.cancel();
      onfinish();
    };
  }

  function transform(x, y, scale, angle = 0) {
    return `translate(${x}px,${y}px) rotate(${angle}deg) scale(${scale})`;
  }

  function release() {
    if (!selected || returning) return false;
    returning = true;
    const live = focus.getBoundingClientRect();
    flight?.cancel();
    const large = focus.getBoundingClientRect();
    const p = position(Number(selected.dataset.photo), performance.now() + 410);
    const x = p.x - (large.left + large.width / 2);
    const y = (p.visible ? p.y : -65) - (large.top + large.height / 2);
    const scale = selected.offsetWidth / large.width * p.scale;
    fly({ transform: transform(live.left + live.width / 2 - large.left - large.width / 2,
      live.top + live.height / 2 - large.top - large.height / 2, live.width / large.width) },
    { transform: transform(x, y, scale, p.angle), opacity: p.visible ? 1 : .05 }, 410, clearFocus);
    return true;
  }

  function grab(card, withGesture = false) {
    if (!card || (!viewing && !withGesture) || gallery.hidden || selected) return false;
    const box = card.getBoundingClientRect();
    selected = card;
    gestureFocus = withGesture;
    const thumb = card.querySelector('img');
    enlarged.src = thumb.src;
    enlarged.style.setProperty('--photo-ratio', thumb.naturalWidth / thumb.naturalHeight);
    focus.hidden = false;
    card.setAttribute('data-in-flight', '');
    clearAim();
    const large = focus.getBoundingClientRect();
    const p = position(Number(card.dataset.photo), performance.now());
    fly({ transform: transform(box.left + box.width / 2 - large.left - large.width / 2,
      box.top + box.height / 2 - large.top - large.height / 2, box.width / large.width, p.angle) },
    { transform: 'none' }, 460, () => {});
    return true;
  }

  function setReady(value) {
    if (ready === value) return;
    ready = value;
    if (!ready) close();
    else {
      started = performance.now();
      updateToggle();
    }
    refreshMotion();
  }

  add.addEventListener('click', () => input.click());
  toggle.addEventListener('click', () => {
    if (viewing) close();
    else open();
  });
  focus.addEventListener('click', release);
  motion.addEventListener('change', refreshMotion);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (viewing || selected)) {
      if (!release()) close();
      toggle.focus();
    }
  });
  input.addEventListener('change', () => {
    for (const file of input.files) {
      if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|avif|heic)$/i.test(file.name)) continue;
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.decoding = 'async';
      image.alt = '';
      image.onload = () => {
        const index = photos.length;
        const card = document.createElement('button');
        card.type = 'button';
        card.dataset.photo = String(index);
        const ratio = Math.max(.73, Math.min(1.42, image.naturalWidth / image.naturalHeight));
        card.style.setProperty('--print-ratio', ratio * .87);
        card.setAttribute('aria-label', '放大第 ' + (index + 1) + ' 张照片');
        card.append(image);
        list.append(card);
        photos.push({ url, card });
        card.addEventListener('click', () => grab(card));
        if (index === 0 && ready) started = performance.now();
        updateToggle();
        if (!frame) refreshMotion();
        status.textContent = '已添加 ' + photos.length + ' 张本机照片。';
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        status.textContent = '这张照片无法读取，请试试 JPEG、PNG 或 WebP。';
      };
      image.src = url;
    }
    input.value = '';
  });
  window.addEventListener('pagehide', event => {
    if (!event.persisted) for (const { url } of photos) URL.revokeObjectURL(url);
  });
  return { close, aim, endPointing, setReady, hasPhotos: () => photos.length > 0 };
})();

'use strict';

const winterGallery = (() => {
  const input = document.querySelector('#photo-files');
  const add = document.querySelector('#add-photos');
  const toggle = document.querySelector('#show-photos');
  const manager = document.querySelector('#photo-manager');
  const managedPhotos = document.querySelector('#saved-photos');
  const managerStatus = document.querySelector('#photo-manager-status');
  const choose = document.querySelector('#choose-photos');
  const sceneCanvas = document.querySelector('#scene');
  const modeStatus = document.querySelector('#gallery-mode-status');
  const gallery = document.querySelector('#photo-gallery');
  const list = document.querySelector('#photo-thumbnails');
  const rearLayer = document.querySelector('#photos-behind-tree');
  const focus = document.querySelector('#viewed-photo');
  const enlarged = focus.querySelector('img');
  const propFocus = document.querySelector('#viewed-prop');
  const propInk = propFocus.querySelector('canvas').getContext('2d');
  const status = document.querySelector('#photo-status');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const photos = [];
  let database;
  let props = [];
  let mouseDown = null;
  let mouseTarget = null;
  let mousePosition = null;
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
  let canopyAlpha = null;
  let canopyBox = null;

  function updateToggle() {
    toggle.hidden = !ready;
    toggle.setAttribute('aria-expanded', String(viewing));
    toggle.setAttribute('aria-label', viewing ? '退出查看' : '选择飘落的照片和摆件');
    gallery.hidden = toggle.hidden;
    gallery.toggleAttribute('data-viewing', viewing);
    modeStatus.hidden = !viewing;
    if (viewing) toggle.setAttribute('aria-describedby', modeStatus.id);
    else toggle.removeAttribute('aria-describedby');
    sceneCanvas.toggleAttribute('data-gallery-viewing', ready && viewing);
    updatePointerTarget();
    if (!viewing) mouseDown = null;
    list.inert = !viewing;
  }

  function setCanopyAlpha(pixels, width, height) {
    canopyAlpha = { pixels, width, height };
  }

  function setCanopyBox(x, y, w, h) {
    canopyBox = { x, y, w, h };
    for (const [key, value] of Object.entries(canopyBox)) {
      rearLayer.style.setProperty('--photo-tree-' + key, value + 'px');
    }
  }

  function obscured(card, x, y) {
    return card.parentElement === rearLayer && behindCanopy(x, y);
  }

  function behindCanopy(x, y) {
    if (!canopyBox || !canopyAlpha) return false;
    const u = (x - canopyBox.x) / canopyBox.w;
    const v = (y - canopyBox.y) / canopyBox.h;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return false;
    const { pixels, width, height } = canopyAlpha;
    return pixels[(Math.floor(v * height) * width + Math.floor(u * width)) * 4 + 3] > 173;
  }

  function position(index, now) {
    const width = list.clientWidth;
    const height = list.clientHeight;
    const cycle = Math.max(16500, photos.length * 1880);
    const elapsed = now - started + cycle - index * 1880 % cycle;
    const pass = Math.floor(elapsed / cycle);
    const time = (elapsed % cycle + cycle) % cycle + 800;
    const duration = 10200 + winterDrift.unit(index, pass, 0) * 5200;
    const drift = winterDrift.sample(index + 19, pass, time, duration, width, height, 102, 1.15, now);
    return {
      x: drift.x, y: drift.y, angle: 17 * Math.sin(drift.phase * 1.1), back: drift.back,
      scale: (.66 + .49 * drift.size) * (drift.back ? .87 : 1),
      flutter: 37 * Math.sin(drift.phase * 1.42), visible: time <= duration,
    };
  }

  function fallPhotos(now) {
    frame = 0;
    if (!ready || !photos.length || motion.matches) return;
    photos.forEach(({ card }, index) => {
      const p = position(index, now);
      card.hidden = !p.visible && card !== selected;
      const depth = p.back ? rearLayer : list;
      if (card.parentElement !== depth) depth.append(card);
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
        if (card.parentElement !== list) list.append(card);
        card.style.removeProperty('transform');
      }
    } else {
      frame = requestAnimationFrame(fallPhotos);
    }
  }

  function clearFocus() {
    flight?.cancel();
    flight = null;
    if (selected instanceof HTMLElement) selected.removeAttribute('data-in-flight');
    selected = null;
    returning = false;
    gestureFocus = false;
    focus.hidden = true;
    propFocus.hidden = true;
    enlarged.removeAttribute('src');
  }

  function highlight(card) {
    if (card === aimed) return;
    if (aimed instanceof HTMLElement) {
      aimed.removeAttribute('data-aimed');
      aimed.style.removeProperty('--dwell');
    }
    aimed = card;
    if (aimed instanceof HTMLElement) aimed.setAttribute('data-aimed', '');
  }

  function close() {
    viewing = false;
    clearAim();
    clearFocus();
    updateToggle();
  }

  function open() {
    if (!ready || viewing) return false;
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
      if (card.hidden || card === selected || obscured(card, point.x, point.y)) continue;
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

  function setProps(targets) {
    props = targets;
    updatePointerTarget();
  }

  function targetAt(point) {
    return nearestPhoto(point) ?? nearestProp(point);
  }

  function updatePointerTarget() {
    const target = ready && viewing && !selected && !manager.open && mousePosition ? targetAt(mousePosition) : null;
    mouseTarget = target?.id ?? null;
    sceneCanvas.toggleAttribute('data-gallery-target', !!target);
  }

  function nearestProp(point) {
    let nearest = null;
    let distance = Infinity;
    const limit = props.length;
    for (let i = 0; i < limit; i += 1) {
      const prop = props[i];
      if (prop.back && behindCanopy(point.x, point.y)) continue;
      const gap = Math.hypot(point.x - prop.x, point.y - prop.y);
      if (gap < prop.radius + 8 && gap < distance) {
        distance = gap;
        nearest = prop;
      }
    }
    return nearest;
  }

  function aim(point, now = performance.now()) {
    if (!point || gallery.hidden || selected || manager.open) return;
    const next = nearestPhoto(point) ?? nearestProp(point)?.id ?? null;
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
    if (next instanceof HTMLElement) {
      next.style.setProperty('--dwell', Math.min(1, dwell / 520));
      if (dwell >= 520) grab(next, true);
    } else if (dwell >= 640) grabProp(props.find(prop => prop.id === next), true);
  }

  function endPointing() {
    clearAim();
    if (gestureFocus) release();
  }

  function fly(element, from, to, duration, onfinish) {
    flight?.cancel();
    if (motion.matches) {
      onfinish();
      return;
    }
    flight = element.animate([from, to], {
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
    if (typeof selected === 'string') return releaseProp();
    const live = focus.getBoundingClientRect();
    flight?.cancel();
    const large = focus.getBoundingClientRect();
    const p = position(Number(selected.dataset.photo), performance.now() + 410);
    const x = p.x - (large.left + large.width / 2);
    const y = (p.visible ? p.y : -65) - (large.top + large.height / 2);
    const scale = selected.offsetWidth / large.width * p.scale;
    fly(focus, { transform: transform(live.left + live.width / 2 - large.left - large.width / 2,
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
    fly(focus, { transform: transform(box.left + box.width / 2 - large.left - large.width / 2,
      box.top + box.height / 2 - large.top - large.height / 2, box.width / large.width, p.angle) },
    { transform: 'none' }, 460, () => {});
    return true;
  }

  function drawInspect(atlas, image) {
    const size = propInk.canvas.width;
    propInk.clearRect(0, 0, size, size);
    if (atlas?.detail) {
      const tile = atlas.detail;
      propInk.drawImage(atlas.canvas, tile.x, tile.y, tile.size, tile.size, 0, 0, size, size);
    } else if (image?.naturalWidth) {
      const scale = Math.min(size / image.naturalWidth, size / image.naturalHeight) * .86;
      const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      propInk.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
    }
  }

  function grabProp(target, withGesture) {
    if (!target || selected || !ready) return;
    selected = target.id;
    gestureFocus = withGesture;
    propFocus.hidden = false;
    clearAim();
    const box = propFocus.getBoundingClientRect();
    drawInspect(null, target.image);
    fly(propFocus, { transform: transform(target.x - box.left - box.width / 2,
      target.y - box.top - box.height / 2, target.radius * 2.8 / box.width) },
    { transform: 'none' }, 400, () => {});
  }

  function releaseProp() {
    const target = props.find(prop => prop.id === selected);
    const live = propFocus.getBoundingClientRect();
    flight?.cancel();
    const box = propFocus.getBoundingClientRect();
    const from = transform(live.left + live.width / 2 - box.left - box.width / 2,
      live.top + live.height / 2 - box.top - box.height / 2, live.width / box.width);
    const x = target ? target.x - box.left - box.width / 2 : 0;
    const y = (target?.y ?? -40) - box.top - box.height / 2;
    const scale = target ? target.radius * 2.8 / box.width : .20;
    fly(propFocus, { transform: from }, { transform: transform(x, y, scale), opacity: target ? 1 : 0 }, 360, clearFocus);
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

  function openDatabase() {
    return database ??= new Promise((resolve, reject) => {
      try {
        const request = indexedDB.open('winter-photo-library', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('photos', { keyPath: 'id' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Photo storage is unavailable'));
      } catch (error) {
        reject(error);
      }
    });
  }

  async function localPhotos(mode, operation) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('photos', mode);
      const request = operation(transaction.objectStore('photos'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  }

  function refreshCards() {
    photos.forEach(({ card, remove }, index) => {
      card.dataset.photo = String(index);
      card.setAttribute('aria-label', '放大第 ' + (index + 1) + ' 张照片');
      remove.setAttribute('aria-label', '删除第 ' + (index + 1) + ' 张照片');
    });
    status.textContent = '本机照片 ' + photos.length + ' 张。';
    if (!photos.length) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else if (!frame) refreshMotion();
  }

  async function attachPhoto(entry, saved) {
    const url = URL.createObjectURL(entry.blob);
    const image = new Image();
    image.decoding = 'async';
    image.alt = '';
    image.src = url;
    try {
      await image.decode();
    } catch {
      URL.revokeObjectURL(url);
      return null;
    }
    const card = document.createElement('button');
    card.type = 'button';
    const ratio = Math.max(.73, Math.min(1.42, image.naturalWidth / image.naturalHeight));
    card.style.setProperty('--print-ratio', ratio * .87);
    card.append(image);
    card.addEventListener('click', event => {
      if (!event.detail || !obscured(card, event.clientX, event.clientY)) grab(card);
    });
    const row = document.createElement('article');
    const thumb = image.cloneNode();
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '删除';
    row.append(thumb, remove);
    const photo = { id: entry.id, url, card, row, remove, saved };
    remove.addEventListener('click', () => void deletePhoto(photo));
    if (!photos.length && ready) started = performance.now();
    photos.push(photo);
    list.append(card);
    managedPhotos.append(row);
    refreshCards();
    return photo;
  }

  async function deletePhoto(photo) {
    photo.remove.disabled = true;
    try {
      if (photo.saved) await localPhotos('readwrite', store => store.delete(photo.id));
    } catch {
      managerStatus.textContent = '这张照片暂时无法删除，请再试一次。';
      photo.remove.disabled = false;
      return;
    }
    if (selected === photo.card) clearFocus();
    if (candidate === photo.card) clearAim();
    photos.splice(photos.indexOf(photo), 1);
    photo.card.remove();
    photo.row.remove();
    URL.revokeObjectURL(photo.url);
    managerStatus.textContent = '已删除。';
    refreshCards();
  }

  const restore = localPhotos('readonly', store => store.getAll()).then(async entries => {
    entries.sort((a, b) => a.added - b.added);
    for (const entry of entries) await attachPhoto(entry, true);
  }).catch(() => {
    managerStatus.textContent = '这个浏览器目前无法保存照片，本次仍可添加和查看。';
  });

  add.addEventListener('click', () => {
    close();
    manager.showModal();
  });
  choose.addEventListener('click', () => input.click());
  document.querySelector('#close-photo-manager').addEventListener('click', () => manager.close());
  toggle.addEventListener('click', () => {
    if (viewing || selected) close();
    else open();
  });
  focus.addEventListener('click', release);
  propFocus.addEventListener('click', release);
  sceneCanvas.addEventListener('pointermove', event => {
    mousePosition = { x: event.clientX, y: event.clientY };
    updatePointerTarget();
  });
  sceneCanvas.addEventListener('pointerleave', () => {
    mousePosition = null;
    updatePointerTarget();
  });
  sceneCanvas.addEventListener('pointerdown', event => {
    if (!ready || !viewing || selected || event.button !== 0) return;
    const point = { x: event.clientX, y: event.clientY };
    const target = targetAt(point);
    if (target) mouseDown = { ...point, target, pointerId: event.pointerId };
  });
  sceneCanvas.addEventListener('pointerup', event => {
    if (mouseDown?.pointerId !== event.pointerId) return;
    if (Math.hypot(mouseDown.x - event.clientX, mouseDown.y - event.clientY) < 10) {
      const target = mouseDown.target;
      if (target instanceof HTMLElement) grab(target);
      else grabProp(props.find(prop => prop.id === target.id) ?? target, false);
    }
    mouseDown = null;
  });
  sceneCanvas.addEventListener('pointercancel', () => { mouseDown = null; });
  motion.addEventListener('change', refreshMotion);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !manager.open && (viewing || selected)) {
      if (!release()) close();
      toggle.focus();
    }
  });
  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = '';
    if (!files.length) return;
    choose.disabled = true;
    managerStatus.textContent = '正在添加照片…';
    await restore;
    let added = 0;
    let unsaved = 0;
    for (const file of files) {
      if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|avif|heic)$/i.test(file.name)) continue;
      const entry = { id: crypto.randomUUID(), blob: file, added: Date.now() };
      const photo = await attachPhoto(entry, false);
      if (!photo) continue;
      photo.remove.disabled = true;
      added += 1;
      try {
        await localPhotos('readwrite', store => store.put(entry));
        photo.saved = true;
      } catch {
        unsaved += 1;
      }
      photo.remove.disabled = false;
    }
    choose.disabled = false;
    managerStatus.textContent = unsaved ? '部分照片只能在本次打开时查看，浏览器存储不可用或空间不足。'
      : added === files.length ? '已添加 ' + added + ' 张照片。' : '部分照片无法读取，请试试 JPEG、PNG 或 WebP。';
  });
  window.addEventListener('pagehide', event => {
    if (!event.persisted) for (const { url } of photos) URL.revokeObjectURL(url);
  });
  return {
    close, aim, endPointing, setReady, setCanopyAlpha, setCanopyBox, setProps, drawInspect,
    isManaging: () => manager.open,
    capturesPointer: event => mouseDown?.pointerId === event.pointerId,
    inspectedProp: () => typeof selected === 'string' ? selected : null,
    aimedProp: () => typeof aimed === 'string' ? aimed : mouseTarget,
  };
})();

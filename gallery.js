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
  const photos = [];
  let ready = false;
  let aimed = null;
  let candidate = null;
  let candidateSince = 0;
  let aimedUntil = 0;
  let selected = null;
  let flight = null;
  let returning = false;

  function updateToggle() {
    toggle.hidden = !ready || photos.length === 0;
    toggle.setAttribute('aria-expanded', String(!gallery.hidden));
    toggle.setAttribute('aria-label', gallery.hidden ? '查看照片' : '退出照片查看');
  }

  function clearFocus() {
    flight?.cancel();
    flight = null;
    selected?.removeAttribute('data-in-flight');
    selected = null;
    returning = false;
    focus.hidden = true;
    enlarged.removeAttribute('src');
  }

  function highlight(card) {
    if (card === aimed) return;
    aimed?.removeAttribute('data-aimed');
    aimed = card;
    aimed?.setAttribute('data-aimed', '');
  }

  function close() {
    gallery.hidden = true;
    candidate = null;
    highlight(null);
    clearFocus();
    updateToggle();
  }

  function open() {
    if (!ready || photos.length === 0 || !gallery.hidden) return false;
    gallery.hidden = false;
    updateToggle();
    return true;
  }

  function aim(point, now = performance.now()) {
    if (!point || gallery.hidden || selected) return;
    const bounds = list.getBoundingClientRect();
    if (point.x >= bounds.left && point.x <= bounds.right) {
      if (Math.abs(point.y - bounds.top) < 14) list.scrollTop -= 7;
      else if (Math.abs(point.y - bounds.bottom) < 14) list.scrollTop += 7;
    }
    const card = document.elementFromPoint(point.x, point.y)?.closest('button[data-photo]');
    const next = card && list.contains(card) ? card : null;
    if (next !== candidate) {
      candidate = next;
      candidateSince = now;
    }
    if (next && (next === aimed || now - candidateSince >= 65)) {
      highlight(next);
      aimedUntil = now + 190;
    } else if (now > aimedUntil) highlight(null);
  }

  function thumbnailTransform(card, large) {
    const thumb = card.querySelector('img');
    const box = thumb.getBoundingClientRect();
    const scale = Math.min(box.width / large.width, box.height / large.height);
    const x = box.left + (box.width - large.width * scale) / 2 - large.left;
    const y = box.top + (box.height - large.height * scale) / 2 - large.top;
    return `translate(${x}px, ${y}px) scale(${scale})`;
  }

  function animatePhoto(back) {
    const card = selected;
    const live = enlarged.getBoundingClientRect();
    flight?.cancel();
    const large = enlarged.getBoundingClientRect();
    if (!large.width || !large.height || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (back) clearFocus();
      return;
    }
    const thumbnail = thumbnailTransform(card, large);
    const home = 'translate(0, 0) scale(1)';
    const current = `translate(${live.left - large.left}px, ${live.top - large.top}px) scale(${live.width / large.width})`;
    const animation = enlarged.animate(
      [{ transform: back ? current : thumbnail }, { transform: back ? thumbnail : home }],
      { duration: back ? 390 : 475, easing: 'cubic-bezier(.23,.72,.2,1)', fill: 'both' });
    flight = animation;
    animation.onfinish = () => {
      if (flight !== animation) return;
      if (back) clearFocus();
      else {
        animation.cancel();
        flight = null;
      }
    };
  }

  function release() {
    if (!selected || returning) return false;
    returning = true;
    animatePhoto(true);
    return true;
  }

  function grab(card) {
    if (!card && performance.now() > aimedUntil + 230) return false;
    card ??= aimed;
    if (!card || gallery.hidden || selected) return false;
    selected = card;
    const thumb = card.querySelector('img');
    enlarged.src = thumb.src;
    enlarged.width = thumb.naturalWidth;
    enlarged.height = thumb.naturalHeight;
    focus.hidden = false;
    card.setAttribute('data-in-flight', '');
    highlight(null);
    candidate = null;
    animatePhoto(false);
    return true;
  }

  function setReady(value) {
    ready = value;
    if (!ready) close();
    else updateToggle();
  }

  add.addEventListener('click', () => input.click());
  toggle.addEventListener('click', () => {
    if (gallery.hidden) open();
    else close();
  });
  focus.addEventListener('click', release);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !gallery.hidden) {
      close();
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
        photos.push(url);
        const card = document.createElement('button');
        card.type = 'button';
        card.dataset.photo = String(index);
        card.setAttribute('aria-label', '放大第 ' + (index + 1) + ' 张照片');
        card.style.setProperty('--entry-delay', Math.min(index, 9) * 44 + 'ms');
        card.append(image);
        list.append(card);
        card.addEventListener('click', () => grab(card));
        updateToggle();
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
    if (!event.persisted) for (const url of photos) URL.revokeObjectURL(url);
  });
  return { open, close, aim, grab, release, setReady, hasAim: () => !!aimed, hasFocus: () => !!selected };
})();

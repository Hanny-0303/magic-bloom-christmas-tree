'use strict';

const winterAudio = (() => {
  const button = document.querySelector('#sound');
  const musicButton = document.querySelector('#music');
  const fileInput = document.querySelector('#music-file');
  const musicStatus = document.querySelector('#music-status');
  const music = document.querySelector('#background-music');
  const musicLevel = .47;
  let musicGain;
  let duckedForWater = false;
  let starUntil = 0;
  let restoreMusic;
  let musicURL;
  let selectedMusic = null;
  let database;

  let enabled = true;
  let context;
  let master;
  let waterSource;
  let waterGain;
  let waterBuffer;
  let bells;
  function note(pitch, start, length, level, kind = 'sine') {
    const sound = context.createOscillator();
    const envelope = context.createGain();
    sound.type = kind;
    sound.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(level, start + .022);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
    sound.connect(envelope).connect(master);
    sound.start(start);
    sound.stop(start + length + .02);
  }

  function musicDatabase() {
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('winter-music', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('audio');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return database;
  }

  async function musicFile(file) {
    try {
      const db = await musicDatabase();
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction('audio', file ? 'readwrite' : 'readonly');
        const tracks = transaction.objectStore('audio');
        const request = file ? tracks.put(file, 'background') : tracks.get('background');
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error);
        transaction.onerror = () => reject(transaction.error);
      });
    } catch {
      return null;
    }
  }

  function playMusic() {
    if (!enabled || !music.paused) return;
    music.play().catch(() => {
      musicStatus.textContent = '互动后可播放所选配乐。';
    });
  }

  function loadMusic(file) {
    if (musicURL) URL.revokeObjectURL(musicURL);
    musicURL = URL.createObjectURL(file);
    music.src = musicURL;
    musicButton.dataset.loaded = '';
    musicStatus.textContent = '已选择本机配乐。';
    playMusic();
  }

  musicButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const [file] = fileInput.files;
    if (!file) return;
    selectedMusic = file;
    loadMusic(file);
  });
  music.addEventListener('playing', () => {
    musicButton.setAttribute('data-playing', '');
    if (selectedMusic) {
      const file = selectedMusic;
      selectedMusic = null;
      void musicFile(file);
    }
  });
  for (const event of ['pause', 'ended', 'error']) {
    music.addEventListener(event, () => musicButton.removeAttribute('data-playing'));
  }
  music.addEventListener('error', () => {
    selectedMusic = null;
    musicStatus.textContent = '这个音频文件无法播放，请选择 MP3 或 M4A 文件。';
  });
  void musicFile().then(file => {
    if (file instanceof Blob && !musicURL) loadMusic(file);
  });
  // If audible autoplay is blocked, retry within a real first gesture.
  function unlockMusic(event) {
    if (event.target instanceof Node && button.contains(event.target)) return;
    void start();
  }
  document.addEventListener('pointerup', unlockMusic, { passive: true });
  document.addEventListener('keydown', unlockMusic);

  function blendMusic(seconds = .30) {
    const level = duckedForWater || performance.now() < starUntil ? musicLevel * .48 : musicLevel;
    if (musicGain) musicGain.gain.setTargetAtTime(level, context.currentTime, seconds);
    else music.volume = level;
  }

  async function start() {
    if (!enabled) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (Audio && !context) {
        context = new Audio();
        master = context.createGain();
        master.gain.value = .58;
        master.connect(context.destination);
        const source = context.createMediaElementSource(music);
        musicGain = context.createGain();
        musicGain.gain.value = 0;
        source.connect(musicGain).connect(context.destination);
        blendMusic();
      }
      const resuming = context?.state === 'suspended' ? context.resume() : null;
      playMusic();
      await resuming;
    } catch {
      blendMusic();
      playMusic();
    }
  }

  function effect(name) {
    if (enabled && name === 'star') {
      starUntil = performance.now() + 1800;
      blendMusic(.08);
      clearTimeout(restoreMusic);
      restoreMusic = setTimeout(() => blendMusic(), 1850);
    }
    if (!enabled || context?.state !== 'running') return;
    const now = context.currentTime + .012;
    if (name === 'snap') {
      note(45, now, .10, .08, 'triangle');
      note(74, now + .022, .13, .04);
    }
    if (name === 'bloom') {
      for (const [index, tone] of [67,72,76,79,84].entries()) {
        const time = now + index * .19;
        note(tone, time, .49, .023);
        jingle(time, .013);
      }
    }
    if (name === 'star') [72,79,84,88,91].forEach((tone, index) => note(tone, now + index * .076, 1.1, .065));
  }

  function jingle(time, level) {
    if (!bells) {
      bells = context.createBuffer(1, Math.floor(context.sampleRate * .28), context.sampleRate);
      const samples = bells.getChannelData(0);
      const partials = [1780, 2518, 3690, 4875];
      for (let i = 0; i < samples.length; i += 1) {
        const t = i / context.sampleRate;
        const ring = partials.reduce((sum, frequency, partial) => {
          const delay = t - partial * .009;
          return delay <= 0 ? sum : sum + Math.sin(delay * Math.PI * 2 * frequency)
            * Math.exp(-delay * (27 + partial * 2)) * Math.min(1, delay * 450) / (3 + partial);
        }, 0);
        samples[i] = ring;
      }
    }
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = bells;
    gain.gain.value = level;
    source.connect(gain).connect(master);
    source.start(time);
  }

  function makeWater() {
    const rate = context.sampleRate;
    const buffer = context.createBuffer(1, rate * 3, rate);
    const data = buffer.getChannelData(0);
    let softNoise = 0;
    for (let i = 0; i < data.length; i += 1) {
      softNoise += ((Math.random() * 2 - 1) - softNoise) * .085;
      const fade = Math.min(1, i / 1800, (data.length - i) / 1800);
      data[i] = softNoise * .25 * fade;
    }
    for (let start = 1500; start < data.length - rate * .08; start += rate * (.016 + Math.random() * .040)) {
      const pitch = 510 + Math.random() * 900;
      const volume = .027 + Math.random() * .075;
      const decay = 72 + Math.random() * 70;
      for (let i = 0; i < rate * .07; i += 1) {
        const t = i / rate;
        const phase = 2 * Math.PI * (pitch * t - 1200 * t * t);
        data[Math.floor(start) + i] += Math.sin(phase) * Math.min(1, t * 720) * Math.exp(-decay * t) * volume;
      }
    }
    return buffer;
  }

  function water(active) {
    const duck = active && enabled;
    if (duck !== duckedForWater) {
      duckedForWater = duck;
      blendMusic(duck ? .10 : .34);
    }
    if (!context || context.state !== 'running') return;
    const now = context.currentTime;
    if (active && enabled && !waterSource) {
      waterBuffer ??= makeWater();
      waterSource = context.createBufferSource();
      waterSource.buffer = waterBuffer;
      waterSource.loop = true;
      waterGain = context.createGain();
      waterGain.gain.value = 0;
      waterSource.connect(waterGain).connect(master);
      waterGain.gain.setTargetAtTime(.32, now, .06);
      waterSource.start();
    } else if ((!active || !enabled) && waterSource) {
      waterGain.gain.setTargetAtTime(0, now, .04);
      waterSource.stop(now + .21);
      waterSource = null;
    }
  }

  button.addEventListener('click', () => {
    enabled = !enabled;
    button.setAttribute('aria-pressed', String(enabled));
    if (master) master.gain.setTargetAtTime(enabled ? .58 : 0, context.currentTime, .05);
    if (enabled) void start();
    else {
      music.pause();
      water(false);
    }
  });

  return { start, effect, water };
})();

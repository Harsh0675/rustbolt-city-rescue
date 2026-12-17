// Screen, input, effects and sound. Rules live in logic.js.
(function () {
  'use strict';
  const T = 40, KEY = 'rustbolt-save';
  const $ = id => document.getElementById(id);
  const canvas = $('city'), ctx = canvas.getContext('2d'), overlay = $('overlay');

  const blank = () => ({ shift: 1, parts: 0, upgrades: { speed: 0, battery: 0, armor: 0 } });
  let save = Object.assign(blank(), { muted: false, music: true, best: 0 });
  try { Object.assign(save, JSON.parse(localStorage.getItem(KEY))); } catch (e) { /* no saved game */ }
  const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) { /* private mode */ } };

  const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  const enter = touch ? '' : ' (Enter)';
  let s, screen = 'title', drawn = { x: 0, y: 0 }, morph = 0, flash = 0, shake = 0, clock = 0;
  let queued = null; // a tap made while still busy
  let goal = null;   // tile picked by clicking the map
  let particles = [], texts = [], radio = { text: '', time: 0 };
  const held = [];

  const fresh = () => Rust.newGame({ shift: save.shift, parts: save.parts, upgrades: save.upgrades, seed: Date.now() });

  // --- sound ---
  let audio, beat = 0, beatWait = 0;
  const SOUNDS = {
    transform: [[180, 90], [320, 90], [540, 120]], pickup: [[660, 70], [880, 90]],
    deliver: [[520, 80], [660, 80], [990, 150]], combo: [[660, 90], [880, 90], [1100, 90], [1320, 220]],
    clear: [[110, 140]], hurt: [[80, 90]], lost: [[300, 150], [200, 250]],
    won: [[520, 120], [660, 120], [780, 120], [1040, 300]]
  };
  function tone(freq, start, seconds, type, volume) {
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + seconds);
    osc.connect(gain).connect(audio.destination);
    osc.start(start);
    osc.stop(start + seconds);
  }
  function wake() {
    try { audio = audio || new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch (e) { audio = null; }
  }
  function play(name) {
    if (save.muted || !audio || !SOUNDS[name]) return;
    let at = audio.currentTime;
    for (const [freq, ms] of SOUNDS[name]) { tone(freq, at, ms / 1000, 'square', 0.05); at += ms / 1000; }
  }
  // A small looping bass line that speeds up in the last 20 seconds.
  const TUNE = [110, 0, 165, 110, 131, 0, 196, 165, 98, 0, 147, 98, 123, 0, 185, 147];
  function music(dt) {
    if (save.muted || !save.music || !audio) return;
    beatWait -= dt;
    if (beatWait > 0) return;
    beatWait = s.timeLeft < 20 ? 0.15 : 0.22;
    const note = TUNE[beat++ % TUNE.length];
    if (note) tone(note, audio.currentTime, 0.2, 'triangle', 0.07);
    if (beat % 4 === 0) tone(note * 4 || 660, audio.currentTime, 0.05, 'sine', 0.02);
  }

  // --- effects ---
  const centre = p => ({ x: p.x * T + T / 2, y: p.y * T + T / 2 });
  function burst(at, colors, count, speed, gravity) {
    for (let i = 0; i < count && particles.length < 300; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random());
      particles.push({ x: at.x, y: at.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: gravity,
        life: 0.4 + Math.random() * 0.5, size: 2 + Math.random() * 3, color: colors[i % colors.length] });
    }
  }
  const float = (at, text, color) => texts.push({ x: Math.max(60, Math.min(740, at.x)), y: Math.max(20, at.y), text, color, life: 1.2 });
  const say = text => { radio = { text, time: 3 }; };
  function react(name) {
    const me = centre(s);
    play(name);
    if (name === 'transform') burst(me, ['#ffd23f', '#3ff0d0', '#fff'], 24, 120, 0);
    if (name === 'pickup') float(me, 'Got you!', '#7dffa6');
    if (name === 'deliver') { burst(me, ['#ff9a3c', '#4fd1ff', '#7dffa6', '#ffd23f'], 40, 160, 220); float(me, 'Safe at HQ', '#ffd23f'); }
    if (name === 'combo') { float({ x: me.x, y: me.y - 24 }, 'FULL LOAD +2 parts', '#3ff0d0'); say('Outstanding, Rustbolt. A full truck.'); }
    if (name === 'clear') burst(me, ['#a59a8b', '#ffd23f', '#ef4f22'], 26, 130, 200);
    if (name === 'hurt') shake = 0.25;
    if (name === 'lost' && s.lastLost) { flash = 0.3; float(centre(s.lastLost), 'Too late', '#ff6b6b'); say('We lost someone. Keep moving.'); }
  }

  // Sparks and smoke rise from fires.
  function ambient(dt) {
    for (const f of s.fires) {
      if (particles.length > 250 || Math.random() > dt * 5) continue;
      const smoke = Math.random() < 0.45;
      particles.push({ x: f.x * T + 8 + Math.random() * 24, y: f.y * T + 14, vx: (Math.random() - 0.5) * 14,
        vy: -22 - Math.random() * 28, g: 0, life: smoke ? 1.4 : 0.6, size: smoke ? 7 : 2,
        color: smoke ? 'rgba(150,150,160,.25)' : '#ffb03a' });
    }
    particles = particles.filter(p => { p.life -= dt; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; return p.life > 0; });
    texts = texts.filter(t => { t.life -= dt; t.y -= 24 * dt; return t.life > 0; });
    radio.time -= dt;
  }

  // --- screens ---
  function show(name) {
    screen = name;
    overlay.hidden = name === 'play';
    held.length = 0;
    queued = goal = null;
    if (name === 'play') return;
    overlay.textContent = '';
    let parent = overlay;
    const add = (tag, text, cls, click) => {
      const el = document.createElement(tag);
      el.textContent = text;
      if (cls) el.className = cls;
      if (click) el.onclick = click;
      parent.appendChild(el);
      return el;
    };
    const row = cls => { const el = document.createElement('div'); el.className = cls; overlay.appendChild(el); parent = el; return el; };
    if (name === 'title') {
      add('h2', 'Shift ' + save.shift);
      add('p', 'Rescue ' + s.quota + ' people in 2 minutes. Keep the city safe.');
      row('cards');
      for (const [form, title, text] of [['robot', 'Robot', 'Punches out fire and rubble'], ['truck', 'Truck', 'Fast, carries 3 people'], ['jet', 'Jet', 'Flies to rooftops, thirsty']]) {
        const card = document.createElement('div');
        card.className = 'card';
        const icon = document.createElement('canvas');
        icon.width = icon.height = 64;
        const g = icon.getContext('2d');
        g.translate(32, 32); g.scale(1.2, 1.2);
        hero(g, form, 0);
        card.appendChild(icon);
        row0(card, 'b', title);
        row0(card, 'span', text);
        parent.appendChild(card);
      }
      parent = overlay;
      add('button', 'Start shift' + enter, 'go', start);
      if (save.best) add('p', 'Best shift: ' + save.best + ' rescued', 'small');
      if (save.shift > 1 || save.parts) add('button', 'New career', '', () => {
        Object.assign(save, blank()); store(); s = fresh(); show('title');
      });
    } else if (name === 'pause') {
      add('h2', 'Paused');
      add('button', 'Resume' + enter, 'go', start);
      add('button', 'Restart shift', '', () => { s = fresh(); start(); });
    } else {
      const won = s.over === 'won', stars = Rust.stars(s);
      add('h2', won ? 'Shift complete!' : s.safety <= 0 ? 'The city was overrun' : 'Quota missed');
      if (won) add('p', '★'.repeat(stars) + '☆'.repeat(3 - stars), 'stars');
      add('p', 'Rescued ' + s.saved + ' of ' + s.quota + ' needed. Missed ' + s.lost + '.');
      add('p', 'Parts to spend: ' + save.parts, 'small');
      row('shop');
      for (const [key, label] of [['speed', 'Speed'], ['battery', 'Battery'], ['armor', 'Armor']]) {
        const level = save.upgrades[key], max = level >= Rust.MAX_LEVEL;
        const b = add('button', label + ' ' + level + '/' + Rust.MAX_LEVEL + (max ? ' (max)' : ' · ' + Rust.price(level) + ' parts'), '', () => {
          const shop = { parts: save.parts, upgrades: save.upgrades };
          if (Rust.buy(shop, key)) { save.parts = shop.parts; store(); show('end'); }
        });
        b.disabled = max || save.parts < Rust.price(level);
      }
      parent = overlay;
      add('button', (won ? 'Next shift' : 'Try again') + enter, 'go', () => { s = fresh(); show('title'); });
    }
  }
  function row0(parent, tag, text) { const el = document.createElement(tag); el.textContent = text; parent.appendChild(el); }

  function start() {
    wake();
    if (s.timeLeft === 120) { particles = []; texts = []; say('Rustbolt, the city needs you. Go!'); }
    drawn = { x: s.x, y: s.y };
    show('play');
  }

  function finish() {
    save.parts = s.parts;
    save.best = Math.max(save.best, s.saved);
    if (s.over === 'won') save.shift = s.shift + 1;
    store();
    show('end');
  }

  // --- input ---
  const DIRS = { arrowup: '0,-1', w: '0,-1', arrowdown: '0,1', s: '0,1', arrowleft: '-1,0', a: '-1,0', arrowright: '1,0', d: '1,0' };
  const press = dir => { wake(); goal = null; if (!held.includes(dir)) held.push(dir); queued = dir; drive(); };
  const release = dir => { const i = held.indexOf(dir); if (i >= 0) held.splice(i, 1); };
  function drive() {
    if (screen !== 'play' || s.cooldown > 0) return;
    const dir = queued || held[held.length - 1];
    if (dir) {
      queued = null;
      const [dx, dy] = dir.split(',').map(Number);
      Rust.move(s, dx, dy);
    } else if (goal) {
      const path = Rust.route(s, goal.x, goal.y);
      if (!path || !path.length) { if (!path) say('No way through in this form.'); goal = null; }
      else Rust.move(s, path[0][0], path[0][1]);
    }
  }
  const change = form => { wake(); if (screen === 'play' && Rust.transform(s, form)) morph = 0.3; };
  const togglePause = () => { if (screen === 'play') show('pause'); else if (screen === 'pause') start(); };

  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (DIRS[k]) { e.preventDefault(); if (!e.repeat) press(DIRS[k]); }
    else if (k === '1') change('robot');
    else if (k === '2') change('truck');
    else if (k === '3') change('jet');
    else if (k === 'p' || k === 'escape') togglePause();
    else if (k === 'enter' && screen !== 'play') {
      e.preventDefault();
      const go = overlay.querySelector('.go');
      if (go) go.click();
    }
  });
  addEventListener('keyup', e => { const d = DIRS[e.key.toLowerCase()]; if (d) release(d); });
  addEventListener('blur', () => { held.length = 0; queued = null; });
  document.addEventListener('visibilitychange', () => { if (document.hidden && screen === 'play') show('pause'); });

  // Tap or drag on the map. Fingers are imprecise, so a tap next to a person means that person.
  let aiming = null;
  function aim(e) {
    const r = canvas.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width * Rust.W, fy = (e.clientY - r.top) / r.height * Rust.H;
    let tile = { x: Math.floor(fx), y: Math.floor(fy) }, best = 1.2;
    for (const p of s.people) {
      const d = Math.hypot(p.x + 0.5 - fx, p.y + 0.5 - fy);
      if (d < best) { best = d; tile = { x: p.x, y: p.y }; }
    }
    goal = tile;
    queued = null;
    if (s.form !== 'jet' && Rust.MAP[tile.y] && Rust.MAP[tile.y][tile.x] === '#') say(touch ? 'Rooftop! Tap Jet.' : 'Rooftop! Press 3 for Jet.');
  }
  canvas.addEventListener('pointerdown', e => {
    if (screen !== 'play') return;
    e.preventDefault();
    wake();
    aiming = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    aim(e);
  });
  canvas.addEventListener('pointermove', e => { if (e.pointerId === aiming && screen === 'play') aim(e); });
  for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => { aiming = null; });

  // The arrow pad follows the thumb, so sliding from one arrow to another turns without lifting.
  const pad = $('pad');
  let thumb = null, thumbDir = null;
  function steer(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const dir = el && el.dataset && el.dataset.dir;
    if (!dir || dir === thumbDir) return;
    if (thumbDir) release(thumbDir);
    thumbDir = dir;
    press(dir);
  }
  pad.addEventListener('pointerdown', e => {
    e.preventDefault();
    thumb = e.pointerId;
    pad.setPointerCapture(thumb);
    steer(e);
  });
  pad.addEventListener('pointermove', e => { if (e.pointerId === thumb) steer(e); });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(end, e => {
    if (e.pointerId !== thumb) return;
    if (thumbDir) release(thumbDir);
    thumb = thumbDir = null;
  });
  document.querySelector('main').addEventListener('contextmenu', e => e.preventDefault());
  // Change on touch-down, so a form button works while the other thumb holds an arrow.
  for (const b of document.querySelectorAll('[data-form]')) {
    b.addEventListener('pointerdown', () => change(b.dataset.form));
    b.onclick = () => { change(b.dataset.form); b.blur(); };
  }
  if (touch) {
    $('pause').textContent = 'Pause';
    for (const b of document.querySelectorAll('[data-form]')) b.textContent = b.textContent.replace(/^\d · /, '');
    document.querySelector('p.hint').textContent = 'Tap or drag on the map to drive there, or use the arrows. Carry people to the orange HQ, which also recharges and repairs you. Only the robot clears fire and rubble; only the jet crosses the river and reaches rooftops.';
  }
  $('pause').onclick = e => { togglePause(); e.target.blur(); };
  const labels = () => {
    $('mute').textContent = 'Sound: ' + (save.muted ? 'off' : 'on');
    $('music').textContent = 'Music: ' + (save.music ? 'on' : 'off');
  };
  $('mute').onclick = e => { wake(); save.muted = !save.muted; store(); labels(); e.target.blur(); };
  $('music').onclick = e => { wake(); save.music = !save.music; store(); labels(); e.target.blur(); };

  // --- drawing ---
  function box(g, x, y, w, h, color) { g.fillStyle = color; g.fillRect(x, y, w, h); }
  function circle(g, x, y, r, color) { g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
  function shape(g, points, color) {
    g.fillStyle = color; g.beginPath();
    points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
    g.fill();
  }
  function glow(x, y, r, color) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, r);
    fill.addColorStop(0, color); fill.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fill; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // The streets and buildings never change, so they are painted once.
  const city = document.createElement('canvas');
  city.width = canvas.width; city.height = canvas.height;
  (function paintCity() {
    const g = city.getContext('2d'), at = (x, y) => (Rust.MAP[y] || '')[x];
    Rust.MAP.forEach((line, y) => [...line].forEach((c, x) => {
      const px = x * T, py = y * T;
      box(g, px, py, T, T, '#262c38');
      if (c === '~') box(g, px, py, T, T, '#15527f');
      else if (c === '#') {
        box(g, px, py, T, T, '#343c4b');
        box(g, px + 6, py + 7, T - 8, T - 8, 'rgba(0,0,0,.35)');
        const roof = ['#53627a', '#6a5a72', '#4d6b6d', '#725c51'][(x * 5 + y * 3) % 4];
        box(g, px + 3, py + 3, T - 8, T - 8, roof);
        box(g, px + 3, py + 3, T - 8, 3, 'rgba(255,255,255,.18)');
        for (let i = 0; i < 4; i++) box(g, px + 8 + (i % 2) * 14, py + 9 + (i > 1) * 13, 8, 7, (x * 7 + y + i) % 3 ? '#202735' : '#ffd97a');
      } else {
        const side = (nx, ny) => at(nx, ny) !== undefined && at(nx, ny) !== '#' && at(nx, ny) !== '~';
        g.fillStyle = 'rgba(210,205,150,.35)';
        if (side(x - 1, y) || side(x + 1, y)) g.fillRect(px + 14, py + 19, 12, 2);
        else g.fillRect(px + 19, py + 14, 2, 12);
        if (at(x - 1, y) === '~' || at(x + 1, y) === '~' || at(x, y - 1) === '~' || at(x, y + 1) === '~') {
          if (at(x, y - 1) === '~') box(g, px, py, T, 3, '#9aa4b5');
          if (at(x, y + 1) === '~') box(g, px, py + T - 3, T, 3, '#9aa4b5');
        }
        if (c === 'H') {
          box(g, px + 2, py + 2, T - 4, T - 4, '#ff9a3c');
          box(g, px + 6, py + 6, T - 12, T - 12, '#ffb566');
          g.fillStyle = '#201204'; g.font = 'bold 15px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText('HQ', px + T / 2, py + T / 2 + 1);
        }
      }
    }));
  })();

  function drawCity() {
    ctx.drawImage(city, 0, 0);
    Rust.MAP.forEach((line, y) => [...line].forEach((c, x) => {
      if (c !== '~') return;
      const px = x * T, py = y * T;
      box(ctx, px + 6 + Math.sin(clock * 2 + y) * 4, py + 12, 14, 2, '#5cb0e0');
      box(ctx, px + 18 - Math.sin(clock * 2 + x) * 4, py + 28, 14, 2, '#3d8fc4');
    }));
    const hq = centre(s.base);
    glow(hq.x, hq.y, 44 + Math.sin(clock * 3) * 8, 'rgba(255,154,60,.45)');
  }

  function drawThings() {
    for (const d of s.debris) {
      const px = d.x * T, py = d.y * T;
      shape(ctx, [[px + 4, py + 34], [px + 13, py + 14], [px + 22, py + 34]], '#8d8478');
      shape(ctx, [[px + 16, py + 34], [px + 28, py + 19], [px + 37, py + 34]], '#a59a8b');
      circle(ctx, px + 10, py + 33, 4, '#6f685f');
    }
    for (const f of s.fires) {
      const px = f.x * T, py = f.y * T, w = Math.sin(clock * 9 + f.x * 3 + f.y) * 3;
      glow(px + 20, py + 24, 48, 'rgba(255,110,30,.4)');
      shape(ctx, [[px + 7, py + 36], [px + 10, py + 17], [px + 16, py + 24], [px + 20 + w, py + 3], [px + 27, py + 22], [px + 33, py + 15], [px + 34, py + 36]], '#ef4f22');
      shape(ctx, [[px + 13, py + 36], [px + 20 - w, py + 18], [px + 28, py + 36]], '#ffd23f');
    }
    for (const p of s.people) {
      const { x, y } = centre(p), urgent = p.time < 10;
      const bob = Math.sin(clock * (urgent ? 14 : 5) + p.x) * 2;
      circle(ctx, x, y, 15, 'rgba(10,15,22,.6)');
      ctx.strokeStyle = urgent ? '#ff5a5a' : '#7dffa6';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(x, y, 15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.time / p.max); ctx.stroke();
      circle(ctx, x, y - 6 + bob, 5, '#ffe0c2');
      box(ctx, x - 5, y + bob, 10, 10, '#4fd1ff');
      box(ctx, x - 9, y - 4 - bob, 3, 8, '#ffe0c2'); // waving arm
      if (urgent) { ctx.fillStyle = '#ff6b6b'; ctx.font = 'bold 14px system-ui'; ctx.fillText('!', x + 14, y - 14); }
    }
  }

  // Rustbolt: rust-orange plating, teal visor. Drawn around (0, 0).
  function hero(g, form, time) {
    if (form === 'robot') {
      const step = Math.sin(time * 8);
      box(g, -10, 9 + step, 7, 10, '#7a3b14'); box(g, 3, 9 - step, 7, 10, '#7a3b14');
      box(g, -12, -6, 24, 16, '#e8722a'); box(g, -12, -6, 24, 4, '#ff9a4d');
      box(g, -18, -5, 6, 14, '#b9551c'); box(g, 12, -5, 6, 14, '#b9551c');
      box(g, -8, -18, 16, 12, '#e8722a'); box(g, -5, -15, 12, 4, '#3ff0d0');
      box(g, -9, -21, 2, 6, '#b9551c');
      circle(g, 0, 3, 4, '#3ff0d0');
    } else if (form === 'truck') {
      box(g, -19, -8, 24, 18, '#e8722a'); box(g, -19, -8, 24, 4, '#ff9a4d');
      box(g, 5, -13, 14, 23, '#b9551c'); box(g, 9, -9, 9, 7, '#3ff0d0');
      box(g, 6, -17, 8, 4, Math.sin(time * 12) > 0 ? '#ff5a5a' : '#4fd1ff');
      for (const x of [-11, 11]) { circle(g, x, 12, 6, '#111'); circle(g, x, 12, 2, '#ccc'); }
    } else {
      shape(g, [[-19, -4], [-28 - Math.sin(time * 30) * 4, 0], [-19, 4]], '#ffd23f');
      shape(g, [[21, 0], [2, -7], [-16, -5], [-19, 0], [-16, 5], [2, 7]], '#e8722a');
      shape(g, [[4, -4], [-10, -20], [-12, -4]], '#b9551c'); shape(g, [[4, 4], [-10, 20], [-12, 4]], '#b9551c');
      circle(g, 8, 0, 4, '#3ff0d0');
    }
  }

  function drawHero() {
    const x = drawn.x * T + T / 2, y = drawn.y * T + T / 2;
    glow(x, y, 70, 'rgba(120,230,255,.16)');
    if (s.form === 'jet') circle(ctx, x + 6, y + 20, 9, 'rgba(0,0,0,.35)');
    ctx.save();
    ctx.translate(x, y);
    if (s.health < 50 && Math.sin(clock * 12) > 0) ctx.globalAlpha = 0.6;
    if (morph > 0) {
      const k = morph / 0.3;
      ctx.rotate(k * Math.PI * 2);
      ctx.scale(1 - k * 0.4, 1 - k * 0.4);
    }
    ctx.scale(s.facing, 1);
    hero(ctx, s.form, clock);
    ctx.restore();
    for (let i = 0; i < s.aboard; i++) circle(ctx, x - 12 + i * 12, y - 24, 4, '#4fd1ff');
  }

  function drawGoal() {
    if (!goal) return;
    const path = Rust.route(s, goal.x, goal.y);
    if (!path) return;
    let x = s.x, y = s.y;
    for (const [dx, dy] of path) { x += dx; y += dy; circle(ctx, x * T + 20, y * T + 20, 3, 'rgba(63,240,208,.8)'); }
    ctx.strokeStyle = '#3ff0d0'; ctx.lineWidth = 2;
    ctx.strokeRect(goal.x * T + 3, goal.y * T + 3, T - 6, T - 6);
  }

  function draw() {
    ctx.save();
    if (shake > 0) ctx.translate((Math.random() - 0.5) * 12 * shake * 4, (Math.random() - 0.5) * 12 * shake * 4);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    drawCity(); drawGoal(); drawThings(); drawHero();
    for (const p of particles) {
      ctx.globalAlpha = Math.min(1, p.life * 2);
      circle(ctx, p.x, p.y, p.size, p.color);
    }
    ctx.font = 'bold 17px system-ui';
    for (const t of texts) {
      ctx.globalAlpha = Math.min(1, t.life * 2);
      ctx.lineWidth = 4; ctx.strokeStyle = '#10141b'; ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color; ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    if (radio.time > 0 && screen === 'play') {
      ctx.globalAlpha = Math.min(1, radio.time * 2);
      box(ctx, 190, 6, 420, 28, 'rgba(10,14,20,.85)');
      ctx.fillStyle = '#3ff0d0'; ctx.font = '15px system-ui';
      ctx.fillText('📻 ' + radio.text, 400, 21);
      ctx.globalAlpha = 1;
    }
    if (screen === 'play' && s.timeLeft < 10) {
      ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.font = 'bold 44px system-ui';
      ctx.fillText(Math.ceil(s.timeLeft), 750, 40);
    }
    if (flash > 0) box(ctx, 0, 0, canvas.width, canvas.height, 'rgba(255,60,60,' + flash + ')');

    $('safety').value = s.safety;
    $('energy').max = s.maxEnergy; $('energy').value = s.energy;
    $('health').value = s.health;
    const stats = 'Shift ' + s.shift + ' · Rescued ' + s.saved + '/' + s.quota +
      ' · Aboard ' + s.aboard + '/' + Rust.FORMS[s.form].seats + ' · Time ' + Math.ceil(s.timeLeft) + 's' +
      (s.energy <= 0 ? ' · BATTERY EMPTY' : s.energy < 25 ? ' · LOW BATTERY' : '');
    if ($('stats').textContent !== stats) $('stats').textContent = stats;
    for (const b of document.querySelectorAll('[data-form]')) b.classList.toggle('on', b.dataset.form === s.form);
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (screen !== 'pause') { clock += dt; ambient(dt); }
    if (screen === 'play') {
      Rust.step(s, dt);
      drive();
      music(dt);
      for (const name of s.events.splice(0)) react(name);
      if (s.over) finish();
    }
    const ease = Math.min(1, dt * 22);
    drawn.x += (s.x - drawn.x) * ease;
    drawn.y += (s.y - drawn.y) * ease;
    morph = Math.max(0, morph - dt);
    flash = Math.max(0, flash - dt);
    shake = Math.max(0, shake - dt);
    draw();
    requestAnimationFrame(frame);
  }

  // Keep the shift in progress when the hosted page reloads for a new version.
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ s, screen }));
  function boot(data) {
    labels();
    s = data && data.s ? data.s : fresh();
    drawn = { x: s.x, y: s.y };
    show(data && data.s ? (data.screen === 'play' ? 'pause' : data.screen) : 'title');
    requestAnimationFrame(frame);
  }
  if (hot && hot.ready) hot.ready(boot); else boot((hot && hot.data) || null);
})();

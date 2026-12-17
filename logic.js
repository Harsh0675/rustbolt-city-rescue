// Rustbolt rules: no drawing, no DOM. State is plain JSON.
(function (root) {
  'use strict';

  // . road   # building   ~ river   H base
  const MAP = [
    '.##..##..~~..##..##.',
    '....................',
    '.##.##.#.~~.##.##.#.',
    '.##.##.#.~~.##.##.#.',
    '....................',
    '.###..##.~~..###.##.',
    '.###..##.~~..###.##.',
    '.........H..........',
    '.##.###..~~.##..##..',
    '.##.###..~~.##..##..',
    '....................',
    '.##..##.#~~..##.###.',
    '.##..##.#~~..##.###.',
    '....................'
  ];
  const W = MAP[0].length, H = MAP.length;
  const BASE = { x: MAP[7].indexOf('H'), y: 7 };
  const FORMS = {
    robot: { delay: 0.2, cost: 0.4, seats: 1 },
    truck: { delay: 0.09, cost: 0.3, seats: 3 },
    jet: { delay: 0.12, cost: 1.4, seats: 1 }
  };
  const MAX_LEVEL = 3, MAX_FIRES = 12, MAX_DEBRIS = 6, SHIFT_SECONDS = 120;

  function random(s) {
    s.rng = (s.rng + 0x6D2B79F5) >>> 0;
    let t = s.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const same = (x, y) => o => o.x === x && o.y === y;
  const tile = (x, y) => (MAP[y] || '')[x];
  const solid = (x, y) => tile(x, y) === '#' || tile(x, y) === '~';
  const emit = (s, name) => { s.events.push(name); };

  function randomTile(s, ok) {
    const list = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (!(x === s.x && y === s.y) && ok(x, y)) list.push({ x, y });
    return list[Math.floor(random(s) * list.length)];
  }

  function spawnPerson(s) {
    if (s.people.length >= 8) return;
    const p = randomTile(s, (x, y) => (tile(x, y) === '.' || tile(x, y) === '#') &&
      !s.people.some(same(x, y)));
    p.time = p.max = tile(p.x, p.y) === '#' ? 45 : 35;
    s.people.push(p);
  }
  function spawnFire(s) {
    if (s.fires.length >= MAX_FIRES) return;
    s.fires.push(randomTile(s, (x, y) => (tile(x, y) === '.' || tile(x, y) === '#') &&
      !s.fires.some(same(x, y)) && !s.debris.some(same(x, y))));
  }
  function spawnDebris(s) {
    if (s.debris.length >= MAX_DEBRIS) return;
    s.debris.push(randomTile(s, (x, y) => tile(x, y) === '.' &&
      !s.fires.some(same(x, y)) && !s.debris.some(same(x, y))));
  }
  function spreadFire(s) {
    if (!s.fires.length || s.fires.length >= MAX_FIRES) return;
    const from = s.fires[Math.floor(random(s) * s.fires.length)];
    const next = [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([dx, dy]) => ({ x: from.x + dx, y: from.y + dy }))
      .filter(p => (tile(p.x, p.y) === '.' || tile(p.x, p.y) === '#') &&
        !s.fires.some(same(p.x, p.y)) && !s.debris.some(same(p.x, p.y)) &&
        !(p.x === s.x && p.y === s.y));
    if (next.length) s.fires.push(next[Math.floor(random(s) * next.length)]);
  }

  function intervals(shift) {
    const k = Math.min(shift - 1, 8);
    return { person: 7 - 0.4 * k, fire: 16 - k, debris: 14 - 0.8 * k, spread: 12 - 0.9 * k };
  }

  function newGame(opts) {
    const o = opts || {};
    const shift = o.shift || 1;
    const upgrades = Object.assign({ speed: 0, battery: 0, armor: 0 }, o.upgrades);
    const s = {
      shift, upgrades, parts: o.parts || 0, rng: (o.seed === undefined ? 1 : o.seed) >>> 0,
      x: BASE.x, y: BASE.y, base: BASE, facing: 1, form: 'robot', cooldown: 0,
      maxEnergy: 100 + 25 * upgrades.battery, health: 100, safety: 100,
      aboard: 0, saved: 0, lost: 0, quota: Math.min(5 + 2 * (shift - 1), 19),
      timeLeft: SHIFT_SECONDS, over: null, people: [], fires: [], debris: [],
      spawn: intervals(shift), events: []
    };
    s.energy = s.maxEnergy;
    spawnPerson(s); spawnPerson(s); spawnFire(s); spawnDebris(s);
    return s;
  }

  function drain(s, amount) { s.energy = Math.max(0, s.energy - amount); }
  function hurt(s, amount) {
    s.health = Math.max(0, s.health - amount * (1 - 0.2 * s.upgrades.armor));
    emit(s, 'hurt');
  }
  // An empty battery or heavy damage slows every action.
  function delay(s, base) {
    let d = base * (1 - 0.12 * s.upgrades.speed) * (s.health < 50 ? 1.5 : 1);
    if (s.energy <= 0) d = Math.max(0.6, d);
    return d;
  }

  function arrive(s) {
    while (s.aboard < FORMS[s.form].seats) {
      const i = s.people.findIndex(same(s.x, s.y));
      if (i < 0) break;
      s.people.splice(i, 1);
      s.aboard++;
      emit(s, 'pickup');
    }
    if (s.x === BASE.x && s.y === BASE.y && s.aboard) {
      s.saved += s.aboard;
      s.parts += s.aboard;
      s.safety = Math.min(100, s.safety + 3 * s.aboard);
      if (s.aboard >= 3) { s.parts += 2; s.safety = Math.min(100, s.safety + 5); emit(s, 'combo'); }
      s.aboard = 0;
      emit(s, 'deliver');
    }
  }

  function move(s, dx, dy) {
    if (s.over || s.cooldown > 0) return false;
    if (dx) s.facing = dx;
    const x = s.x + dx, y = s.y + dy;
    if (tile(x, y) === undefined) return false;
    const fire = s.fires.findIndex(same(x, y));
    const junk = s.debris.findIndex(same(x, y));

    if (s.form === 'robot' && (fire >= 0 || junk >= 0)) {
      s.cooldown = delay(s, 0.55);
      drain(s, 4);
      hurt(s, fire >= 0 ? 8 : 3);
      if (fire >= 0) s.fires.splice(fire, 1); else s.debris.splice(junk, 1);
      emit(s, 'clear');
      return true;
    }
    if (s.form !== 'jet' && solid(x, y)) return false;
    if (s.form === 'truck' && (fire >= 0 || junk >= 0)) return false;

    s.cooldown = delay(s, FORMS[s.form].delay);
    drain(s, FORMS[s.form].cost);
    s.x = x; s.y = y;
    if (fire >= 0) hurt(s, 6);
    arrive(s);
    return true;
  }

  function transform(s, form) {
    if (s.over || !FORMS[form] || form === s.form) return false;
    if (form !== 'jet' && solid(s.x, s.y)) return false;
    if (s.aboard > FORMS[form].seats) return false;
    s.form = form;
    drain(s, 3);
    s.cooldown = 0.3;
    emit(s, 'transform');
    arrive(s);
    return true;
  }

  function step(s, dt) {
    if (s.over) return;
    dt = Math.min(dt, 0.1);
    s.cooldown = Math.max(0, s.cooldown - dt);
    s.timeLeft = Math.max(0, s.timeLeft - dt);

    s.people = s.people.filter(p => {
      p.time -= dt * (s.fires.some(same(p.x, p.y)) ? 2 : 1);
      if (p.time > 0) return true;
      s.lost++;
      s.lastLost = { x: p.x, y: p.y };
      s.safety -= 10;
      emit(s, 'lost');
      return false;
    });
    s.safety -= 0.1 * dt * s.fires.length;

    if (s.x === BASE.x && s.y === BASE.y) {
      s.energy = Math.min(s.maxEnergy, s.energy + 40 * dt);
      s.health = Math.min(100, s.health + 25 * dt);
    }

    const every = intervals(s.shift);
    const actions = { person: spawnPerson, fire: spawnFire, debris: spawnDebris, spread: spreadFire };
    for (const key in actions) {
      s.spawn[key] -= dt;
      if (s.spawn[key] <= 0) { actions[key](s); s.spawn[key] += every[key]; }
    }
    arrive(s);

    if (s.safety <= 0) { s.safety = 0; s.over = 'lost'; }
    else if (s.timeLeft <= 0) s.over = s.saved >= s.quota ? 'won' : 'lost';
    if (s.over) emit(s, s.over);
  }

  // Shortest list of [dx, dy] steps for the current form, or null if it cannot get there.
  function route(s, tx, ty) {
    const open = (x, y) => tile(x, y) !== undefined && (s.form === 'jet' || !solid(x, y)) &&
      !(s.form === 'truck' && (s.fires.some(same(x, y)) || s.debris.some(same(x, y))));
    if (!open(tx, ty)) return null;
    const seen = new Set([s.x + ',' + s.y]);
    const queue = [{ x: s.x, y: s.y, path: [] }];
    for (let i = 0; i < queue.length; i++) {
      const { x, y, path } = queue[i];
      if (x === tx && y === ty) return path;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = (x + dx) + ',' + (y + dy);
        if (seen.has(k) || !open(x + dx, y + dy)) continue;
        seen.add(k);
        queue.push({ x: x + dx, y: y + dy, path: path.concat([[dx, dy]]) });
      }
    }
    return null;
  }

  // 0 for a lost shift; extra rescues earn a second star, losing nobody too earns a third.
  function stars(s) {
    if (s.over !== 'won') return 0;
    if (s.saved < s.quota + 3) return 1;
    return s.lost ? 2 : 3;
  }

  const price = level => 3 * (level + 1);
  function buy(s, key) {
    const level = s.upgrades[key];
    if (level === undefined || level >= MAX_LEVEL || s.parts < price(level)) return false;
    s.parts -= price(level);
    s.upgrades[key] = level + 1;
    return true;
  }

  const api = { MAP, W, H, FORMS, MAX_LEVEL, newGame, step, move, transform, buy, price, route, stars };
  if (typeof module === 'object') module.exports = api;
  else root.Rust = api;
})(this);

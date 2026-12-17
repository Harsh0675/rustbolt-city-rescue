const test = require('node:test');
const assert = require('node:assert');
const G = require('../logic.js');

// A quiet game: no random events, so each rule can be checked alone.
function quiet(opts) {
  const s = G.newGame(Object.assign({ seed: 1 }, opts));
  s.spawn = { person: 1e9, fire: 1e9, debris: 1e9, spread: 1e9 };
  s.people = []; s.fires = []; s.debris = [];
  return s;
}
function at(s, x, y, form) { s.x = x; s.y = y; if (form) s.form = form; s.cooldown = 0; }
function find(ch) {
  for (let y = 0; y < G.H; y++) for (let x = 1; x < G.W; x++)
    if (G.MAP[y][x] === ch && G.MAP[y][x - 1] === '.') return { x, y };
}
const water = find('~'), roof = find('#');

test('map is rectangular and has one base', () => {
  assert.ok(G.MAP.every(r => r.length === G.W));
  assert.strictEqual(G.MAP.join('').split('H').length - 1, 1);
});

test('only the jet crosses water and buildings', () => {
  for (const tile of [water, roof]) {
    for (const form of ['robot', 'truck']) {
      const s = quiet(); at(s, tile.x - 1, tile.y, form);
      assert.strictEqual(G.move(s, 1, 0), false);
    }
    const s = quiet(); at(s, tile.x - 1, tile.y, 'jet');
    assert.strictEqual(G.move(s, 1, 0), true);
    for (const form of ['robot', 'truck']) assert.strictEqual(G.transform(s, form), false);
  }
});

test('robot clears fire and debris, truck is blocked', () => {
  for (const list of ['fires', 'debris']) {
    const s = quiet(); s[list].push({ x: 2, y: 1 });
    at(s, 1, 1, 'truck');
    assert.strictEqual(G.move(s, 1, 0), false);
    at(s, 1, 1, 'robot');
    assert.strictEqual(G.move(s, 1, 0), true);
    assert.strictEqual(s[list].length, 0);
    assert.strictEqual(s.x, 1, 'clearing does not move the robot');
    assert.ok(s.health < 100);
  }
});

test('seats limit pickups and block smaller forms', () => {
  const s = quiet(); at(s, 1, 1, 'truck');
  for (let i = 0; i < 4; i++) s.people.push({ x: 2, y: 1, time: 30 });
  G.move(s, 1, 0);
  assert.strictEqual(s.aboard, 3);
  assert.strictEqual(s.people.length, 1);
  assert.strictEqual(G.transform(s, 'robot'), false);
});

test('delivering at base scores, pays parts, recharges and repairs', () => {
  const s = quiet(); at(s, s.base.x + 1, s.base.y, 'truck');
  s.aboard = 2; s.energy = 10; s.health = 40;
  G.move(s, -1, 0);
  assert.strictEqual(s.saved, 2);
  assert.strictEqual(s.parts, 2);
  assert.strictEqual(s.aboard, 0);
  for (let i = 0; i < 40; i++) G.step(s, 0.1);
  assert.strictEqual(s.energy, s.maxEnergy);
  assert.strictEqual(s.health, 100);
});

test('empty battery still lets you crawl and change form', () => {
  const s = quiet(); at(s, water.x - 1, water.y, 'jet'); s.energy = 0;
  assert.strictEqual(G.move(s, 1, 0), true);
  assert.ok(s.cooldown >= 0.5);
  assert.strictEqual(s.energy, 0);
  at(s, 1, 1);
  assert.strictEqual(G.transform(s, 'truck'), true);
});

test('missed people lower safety and zero safety loses', () => {
  const s = quiet(); s.people.push({ x: 5, y: 1, time: 0.05 });
  G.step(s, 0.1);
  assert.strictEqual(s.lost, 1);
  assert.ok(s.safety < 100);
  s.safety = 0.01; s.fires.push({ x: 2, y: 1 });
  G.step(s, 0.1);
  assert.strictEqual(s.over, 'lost');
});

test('shift end wins only with the quota', () => {
  for (const [saved, result] of [[99, 'won'], [0, 'lost']]) {
    const s = quiet(); s.saved = saved; s.timeLeft = 0.05;
    G.step(s, 0.1);
    assert.strictEqual(s.over, result);
  }
});

test('a long frame advances at most 0.1 seconds', () => {
  const s = quiet(), before = s.timeLeft;
  G.step(s, 120);
  assert.ok(before - s.timeLeft <= 0.1001);
});

test('upgrades cost parts and stop at level 3', () => {
  const s = quiet({ parts: 100 });
  for (let i = 0; i < 3; i++) assert.strictEqual(G.buy(s, 'battery'), true);
  assert.strictEqual(G.buy(s, 'battery'), false);
  assert.strictEqual(s.parts, 100 - 3 - 6 - 9);
  assert.strictEqual(G.buy(quiet(), 'speed'), false);
  assert.strictEqual(quiet({ upgrades: s.upgrades }).maxEnergy, 175);
});

test('a busy city stays consistent and survives a JSON round trip', () => {
  let s = G.newGame({ seed: 7, shift: 4 });
  s.timeLeft = 1000; s.safety = 1e9;
  for (let i = 0; i < 3000; i++) G.step(s, 0.1);
  s = JSON.parse(JSON.stringify(s));
  G.step(s, 0.1);
  assert.ok(s.fires.length <= 12 && s.debris.length <= 6);
  for (const f of s.fires) assert.ok(!['~', 'H'].includes(G.MAP[f.y][f.x]));
  for (const d of s.debris) assert.strictEqual(G.MAP[d.y][d.x], '.');
});

test('route goes around the river for the truck and straight over it for the jet', () => {
  const s = quiet(); at(s, water.x - 1, water.y, 'truck');
  const truck = G.route(s, water.x + 3, water.y);
  assert.ok(truck.length > 4);
  s.form = 'jet';
  assert.strictEqual(G.route(s, water.x + 3, water.y).length, 4);
  s.form = 'truck';
  assert.strictEqual(G.route(s, water.x, water.y), null);
});

test('robot routes through rubble, truck goes around it', () => {
  const s = quiet(); s.debris.push({ x: 2, y: 1 }); at(s, 1, 1, 'robot');
  assert.strictEqual(G.route(s, 3, 1).length, 2);
  s.form = 'truck';
  assert.ok(G.route(s, 3, 1).length > 2);
});

test('a full truck earns a delivery bonus', () => {
  const s = quiet(); at(s, s.base.x + 1, s.base.y, 'truck'); s.aboard = 3;
  G.move(s, -1, 0);
  assert.strictEqual(s.parts, 5);
  assert.ok(s.events.includes('combo'));
});

test('stars reward extra rescues and losing nobody', () => {
  const stars = (over, saved, lost) => G.stars({ over, saved, lost, quota: 5 });
  assert.deepStrictEqual([stars('lost', 9, 0), stars('won', 5, 0), stars('won', 8, 1), stars('won', 8, 0)], [0, 1, 2, 3]);
});

// A simple player: nearest person by truck, jet when the truck cannot get there.
function botShift(seed, shift) {
  const s = G.newGame({ seed, shift });
  let path = [], charging = false;
  while (!s.over) {
    G.step(s, 0.05);
    if (s.cooldown > 0) continue;
    const full = s.aboard >= G.FORMS[s.form].seats;
    charging = s.energy < 25 || (charging && s.energy < 90);
    const goals = (charging || full || (!s.people.length && s.aboard)) ? [s.base] : s.people;
    let best = null;
    for (const form of ['truck', 'jet']) {
      for (const g of goals) {
        const p = G.route(Object.assign({}, s, { form }), g.x, g.y);
        if (p && p.length && (!best || p.length < best.p.length)) best = { form, p };
      }
      if (best) break;
    }
    if (!best) continue;
    if (best.form !== s.form && G.transform(s, best.form)) continue;
    path = G.route(s, ...((t => [t.x, t.y])(goals[0]))) || [];
    const [dx, dy] = best.form === s.form ? best.p[0] : (path[0] || [0, 0]);
    G.move(s, dx, dy);
  }
  return s;
}

test('shift 1 is winnable by a simple player', () => {
  let wins = 0;
  for (let seed = 1; seed <= 30; seed++) if (botShift(seed, 1).over === 'won') wins++;
  assert.ok(wins >= 24, 'wins: ' + wins);
});

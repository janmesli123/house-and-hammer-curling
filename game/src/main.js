'use strict';
/* House & Hammer — an original top-down curling game.
   You skip the crimson stones against the teal rink computer over a short
   match of ends. Aim with the mouse, set weight and turn, deliver, then
   sweep to carry the stone farther and hold its line. Real scoring: only
   the team with the closest stone counts, one point per stone inside the
   house that beats the opponent's best. Hammer goes to the team that did
   not score (a blank end keeps the hammer where it was). */

const W = 1280, H = 720;
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');

/* ---- sheet geometry (pixels, top-down, play runs left to right) ---- */
const SHEET = { x0: 64, x1: 1216, y0: 168, y1: 548 };
const CY = (SHEET.y0 + SHEET.y1) / 2;          // centre line y = 358
const HACK_X = 118;                            // delivery point
const HOG_FAR = 852;                           // far hog line
const HOUSE_X = 1052;                          // tee / button
const BACK_X = 1196;                           // back line
const R12 = 152, R8 = 102, R4 = 52, RB = 20;   // house rings
const SR = 15;                                 // stone radius
const FRICTION = 58;                           // px/s^2 on clean ice
const STONES_PER_END = 8;

const TEAMS = [
  { name: 'YOU',  skip: 'You',        main: '#c8102e', dark: '#7d0a1f', light: '#ff5d73' },
  { name: 'TEAL', skip: 'Rink Computer', main: '#0e7c86', dark: '#084f57', light: '#3fd2dd' },
];

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------------- audio (all synthesized, no files) ---------------- */
const AudioBox = {
  ac: null, muted: false, slideGain: null,
  ensure() {
    if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
    try {
      this.ac = new (window.AudioContext || window.webkitAudioContext)();
      const len = this.ac.sampleRate * 2;
      const buf = this.ac.createBuffer(1, len, this.ac.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      const src = this.ac.createBufferSource();
      src.buffer = buf; src.loop = true;
      const filt = this.ac.createBiquadFilter();
      filt.type = 'bandpass'; filt.frequency.value = 900; filt.Q.value = 0.6;
      this.slideGain = this.ac.createGain(); this.slideGain.gain.value = 0;
      src.connect(filt).connect(this.slideGain).connect(this.ac.destination);
      src.start();
    } catch (e) { this.ac = null; }
  },
  setSlide(level) {
    if (!this.ac || !this.slideGain) return;
    const t = this.ac.currentTime;
    this.slideGain.gain.setTargetAtTime(this.muted ? 0 : clamp(level, 0, 0.16), t, 0.08);
  },
  click(strength) {
    if (!this.ac || this.muted) return;
    const t = this.ac.currentTime;
    const o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(1900 + strength * 900, t);
    o.frequency.exponentialRampToValueAtTime(700, t + 0.07);
    g.gain.setValueAtTime(clamp(0.05 + strength * 0.22, 0, 0.3), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(g).connect(this.ac.destination); o.start(t); o.stop(t + 0.14);
  },
  swish() {
    if (!this.ac || this.muted) return;
    const t = this.ac.currentTime;
    const src = this.ac.createBufferSource(); src.buffer = this.noiseBuf;
    const f = this.ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2600;
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    src.connect(f).connect(g).connect(this.ac.destination);
    src.start(t, Math.random()); src.stop(t + 0.25);
  },
  chime(good) {
    if (!this.ac || this.muted) return;
    const notes = good ? [523.25, 659.25, 783.99] : [392, 329.63, 261.63];
    notes.forEach((fr, i) => {
      const t = this.ac.currentTime + i * 0.13;
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = 'sine'; o.frequency.value = fr;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(this.ac.destination); o.start(t); o.stop(t + 0.55);
    });
  },
};

/* ---------------- game state ---------------- */
const G = {
  screen: 'menu',           // menu | play | endBanner | matchEnd
  endsTotal: 4,
  difficulty: 1,            // 0 club, 1 pro
  end: 1,
  hammer: 1,                // team index with last stone (AI starts, you get it after scoring against you)
  turn: 0,                  // team to throw
  thrown: [0, 0],
  stones: [],               // {x,y,vx,vy,team,spin,angle,moving,dead,trail:[]}
  scores: [],               // per-end [you, teal]
  totals: [0, 0],
  phase: 'aim',             // aim | aiThink | sliding | settle
  aimAngle: 0, aimPower: 318, aimSpin: 1,
  sweeping: false,
  message: '', messageT: 0,
  lastShot: '',
  banner: null,
  time: 0,
  mouse: { x: HOUSE_X, y: CY, down: false },
  keys: {},
  brushMarks: [],           // {x,y,a,life} swept-ice streaks
  particles: [],
  aiPlan: null,
  shotClock: 0,
  winner: -1,
};

function resetMatch() {
  G.end = 1; G.scores = []; G.totals = [0, 0];
  G.hammer = 1; G.winner = -1;
  startEnd();
}
function startEnd() {
  G.stones = []; G.thrown = [0, 0]; G.brushMarks = []; G.particles = [];
  G.turn = 1 - G.hammer;    // hammer throws last, so the other team leads
  G.phase = 'aim'; G.aiPlan = null; G.lastShot = '';
  setMessage('End ' + G.end + ' — ' + (G.turn === 0 ? 'your lead stone' : 'teal leads off'));
  maybeAiTurn();
}
function setMessage(m) { G.message = m; G.messageT = 4.2; }

/* Stones still in play (not removed). */
function liveStones() { return G.stones.filter(s => !s.dead); }
function inHouse(s) { return dist(s.x, s.y, HOUSE_X, CY) <= R12 + SR * 0.4; }

/* Curling scoring for the current position. Returns {team, points} or blank. */
function scorePosition(stones) {
  const inPlay = stones.filter(s => !s.dead && inHouse(s))
    .map(s => ({ team: s.team, d: dist(s.x, s.y, HOUSE_X, CY) }))
    .sort((a, b) => a.d - b.d);
  if (!inPlay.length) return { team: -1, points: 0 };
  const best = inPlay[0];
  const oppBest = inPlay.find(s => s.team !== best.team);
  const limit = oppBest ? oppBest.d : Infinity;
  const points = inPlay.filter(s => s.team === best.team && s.d < limit).length;
  return { team: best.team, points };
}

/* ---------------- physics ----------------
   One integrator used by the live game, the aim preview and the AI search,
   so what you preview is what you get. Stones are equal discs; collisions
   are elastic with a little energy loss. Curl is a lateral acceleration
   that grows as the stone slows (the classic late break). Sweeping cuts
   friction and straightens the line. */
function stepPhysics(stones, dt, sweepTeam) {
  let anyMoving = false;
  for (const s of stones) {
    if (s.dead) continue;
    const sp = Math.hypot(s.vx, s.vy);
    if (sp <= 0) continue;
    anyMoving = true;
    const swept = sweepTeam === s.team && s.isDelivered;
    const fric = FRICTION * (swept ? 0.52 : 1);
    const ux = s.vx / sp, uy = s.vy / sp;
    // lateral curl: perpendicular to travel, stronger late
    const curl = s.spin * 15.5 * clamp(1.25 - sp / 330, 0.12, 1.15) * (swept ? 0.45 : 1);
    s.vx += (-uy * curl) * dt;
    s.vy += (ux * curl) * dt;
    const nsp = Math.max(0, sp - fric * dt);
    if (nsp === 0) { s.vx = 0; s.vy = 0; }
    else { const k = nsp / Math.hypot(s.vx, s.vy); s.vx *= k; s.vy *= k; }
    s.x += s.vx * dt; s.y += s.vy * dt;
    s.angle += s.spin * dt * clamp(sp / 160, 0.15, 1.6);
  }
  // collisions (a few relaxation passes keep piles stable)
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < stones.length; i++) {
      const a = stones[i]; if (a.dead) continue;
      for (let j = i + 1; j < stones.length; j++) {
        const b = stones[j]; if (b.dead) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy, min = SR * 2;
        if (d2 >= min * min || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
        const overlap = (min - d) / 2;
        a.x -= nx * overlap; a.y -= ny * overlap;
        b.x += nx * overlap; b.y += ny * overlap;
        const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
        const vn = rvx * nx + rvy * ny;
        if (vn < 0) {
          const rest = 0.94;
          const imp = -(1 + rest) * vn / 2;
          a.vx -= imp * nx; a.vy -= imp * ny;
          b.vx += imp * nx; b.vy += imp * ny;
          if (pass === 0 && Math.abs(vn) > 26 && stones === G.stones) {
            AudioBox.click(clamp(Math.abs(vn) / 320, 0, 1));
            burst((a.x + b.x) / 2, (a.y + b.y) / 2, 7, '#ffffff');
          }
          if (!a.isDelivered) a.spin = a.spin || 0;
          if (!b.isDelivered) b.spin = b.spin || 0;
        }
      }
    }
  }
  // out of play: side boards, back line, or stopped short of the far hog
  for (const s of stones) {
    if (s.dead) continue;
    const sp = Math.hypot(s.vx, s.vy);
    if (s.y < SHEET.y0 + 4 || s.y > SHEET.y1 - 4 || s.x > BACK_X + SR) {
      if (sp > 0 || s.x > BACK_X + SR) { s.dead = true; s.vx = s.vy = 0; }
    }
  }
  return anyMoving;
}

function burst(x, y, n, color) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 30 + Math.random() * 90;
    G.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 20,
                       life: 0.5 + Math.random() * 0.4, color, r: 1.6 + Math.random() * 2.2 });
  }
}

/* Simulate a candidate delivery on a copy; returns final stones + path. */
function simulate(angle, power, spin, team, recordPath) {
  const copy = G.stones.filter(s => !s.dead).map(s => ({ ...s, trail: null }));
  const shot = { x: HACK_X, y: CY, vx: Math.cos(angle) * power, vy: Math.sin(angle) * power,
                 team, spin, angle: 0, dead: false, isDelivered: true, trail: null };
  copy.push(shot);
  const path = recordPath ? [{ x: shot.x, y: shot.y }] : null;
  const dt = 1 / 120;
  for (let i = 0; i < 120 * 16; i++) {
    const moving = stepPhysics(copy, dt, -1);
    if (recordPath && i % 6 === 0) path.push({ x: shot.x, y: shot.y });
    if (!moving) break;
  }
  // hog-line rule on the delivered stone
  if (!shot.dead && shot.x < HOG_FAR) shot.dead = true;
  return { stones: copy, shot, path };
}

/* ---------------- the rink computer ----------------
   It reads the house, picks a call (draw, guard, freeze, takeout, peel),
   then searches angle/power/turn with the same simulator the preview uses
   and keeps the delivery whose final position scores best. Difficulty is
   execution error added after the search, so club misses more. */
function evaluatePosition(stones, team) {
  const sc = scorePosition(stones);
  let v = 0;
  if (sc.team === team) v += 100 + sc.points * 46;
  else if (sc.team === 1 - team) v -= 100 + sc.points * 46;
  for (const s of stones) {
    if (s.dead) continue;
    const d = dist(s.x, s.y, HOUSE_X, CY);
    const closeness = clamp(1 - d / (R12 * 1.7), 0, 1);
    if (s.team === team) v += closeness * closeness * 26;
    else v -= closeness * closeness * 26;
    // a guard in front of the house is worth a little
    if (s.x > HOG_FAR && s.x < HOUSE_X - R12 && Math.abs(s.y - CY) < 90) {
      v += s.team === team ? 5 : -5;
    }
  }
  return v;
}

function aiChooseShot(team) {
  const mine = liveStones().filter(s => s.team === team);
  const theirs = liveStones().filter(s => s.team !== team);
  const sc = scorePosition(G.stones);
  const stonesLeft = STONES_PER_END - G.thrown[team];
  const lastStone = stonesLeft === 1;
  let call = 'draw';
  const oppInHouse = theirs.filter(inHouse)
    .sort((a, b) => dist(a.x, a.y, HOUSE_X, CY) - dist(b.x, b.y, HOUSE_X, CY));
  if (oppInHouse.length && (sc.team !== team || lastStone)) call = 'takeout';
  else if (!mine.some(inHouse) && G.thrown[team] >= 1 && Math.random() < 0.4) call = 'guard';
  else if (sc.team === team && sc.points >= 1 && !lastStone && Math.random() < 0.35) call = 'guard';

  // candidate deliveries around sensible weights for the call
  const basePower = call === 'takeout' ? 470 : call === 'guard' ? 292 : 326;
  let best = null;
  for (const spin of [-1, 1]) {
    for (let ai = -7; ai <= 7; ai++) {
      const angle = ai * 0.011;
      for (let pi = -4; pi <= 4; pi++) {
        const power = basePower + pi * 13;
        const r = simulate(angle, power, spin, team, false);
        let v = evaluatePosition(r.stones, team);
        if (call === 'guard' && !r.shot.dead &&
            r.shot.x > HOG_FAR && r.shot.x < HOUSE_X - R12 + 10) v += 16;
        if (call === 'takeout') {
          const removed = oppInHouse.filter(o => {
            const after = r.stones.find(s => s.team === o.team &&
              Math.abs(s.x - o.x) < 2 && Math.abs(s.y - o.y) < 2);
            return !after;
          }).length;
          v += removed * 22;
        }
        if (r.shot.dead) v -= 30;
        if (!best || v > best.v) best = { v, angle, power, spin, call };
      }
    }
  }
  // execution error by difficulty
  const err = G.difficulty === 0 ? 1 : 0.45;
  best.angle += (Math.random() - 0.5) * 0.016 * err;
  best.power += (Math.random() - 0.5) * 26 * err;
  return best;
}

function maybeAiTurn() {
  if (G.screen !== 'play') return;
  if (G.turn === 1 && G.thrown[1] < STONES_PER_END) {
    G.phase = 'aiThink';
    G.shotClock = 0;
    G.aiPlan = aiChooseShot(1);
    setMessage('Teal calls a ' + G.aiPlan.call + '…');
  } else {
    G.phase = 'aim';
  }
}

function deliver(team, angle, power, spin) {
  const s = { x: HACK_X, y: CY, vx: Math.cos(angle) * power, vy: Math.sin(angle) * power,
              team, spin, angle: 0, dead: false, isDelivered: true, trail: [] };
  G.stones.push(s);
  G.thrown[team]++;
  G.phase = 'sliding';
  G.sweeping = false;
  const weight = power < 300 ? 'guard weight' : power < 345 ? 'draw weight' :
                 power < 400 ? 'firm draw' : power < 470 ? 'hit weight' : 'peel weight';
  G.lastShot = (team === 0 ? 'You' : 'Teal') + ' delivered at ' + weight +
               (spin > 0 ? ', in-turn' : ', out-turn') + '.';
  AudioBox.ensure();
}

function finishShot() {
  // hog-line rule + tidy stopped stones outside the house approach
  for (const s of G.stones) {
    if (s.isDelivered && !s.dead && s.x < HOG_FAR) {
      s.dead = true;
      setMessage('Hogged — short of the far hog line, stone removed.');
    }
    s.isDelivered = false;
  }
  AudioBox.setSlide(0);
  const totalThrown = G.thrown[0] + G.thrown[1];
  if (totalThrown >= STONES_PER_END * 2) { finishEnd(); return; }
  G.turn = 1 - G.turn;
  // if a team has somehow thrown all of theirs, the other keeps throwing
  if (G.thrown[G.turn] >= STONES_PER_END) G.turn = 1 - G.turn;
  maybeAiTurn();
  if (G.phase === 'aim') {
    const sc = scorePosition(G.stones);
    setMessage(sc.team === -1 ? 'House is open — your stone.' :
      sc.team === 0 ? 'You sit ' + sc.points + ' — your stone.' :
                      'Teal sits ' + sc.points + ' — your stone.');
  }
}

function finishEnd() {
  const sc = scorePosition(G.stones);
  const row = [0, 0];
  if (sc.team >= 0) row[sc.team] = sc.points;
  G.scores.push(row);
  G.totals[0] += row[0]; G.totals[1] += row[1];
  if (sc.team >= 0) G.hammer = 1 - sc.team;   // blank end: hammer stays
  const blank = sc.team === -1;
  G.banner = {
    title: blank ? 'Blank end' :
      (sc.team === 0 ? 'You score ' + sc.points : 'Teal scores ' + sc.points),
    sub: 'End ' + G.end + ' of ' + G.endsTotal + '  ·  You ' + G.totals[0] +
         ' — ' + G.totals[1] + ' Teal' +
         (G.end < G.endsTotal ? '  ·  ' + (G.hammer === 0 ? 'You hold' : 'Teal holds') + ' the hammer' : ''),
  };
  AudioBox.chime(sc.team === 0);
  G.screen = 'endBanner';
}

function advanceAfterEnd() {
  if (G.end >= G.endsTotal) {
    if (G.totals[0] === G.totals[1]) {          // tied: one extra end
      G.endsTotal++; G.end++;
      G.screen = 'play'; startEnd();
      setMessage('Tied — extra end decides it.');
      return;
    }
    G.winner = G.totals[0] > G.totals[1] ? 0 : 1;
    G.screen = 'matchEnd';
    return;
  }
  G.end++;
  G.screen = 'play';
  startEnd();
}

/* ---------------- update ---------------- */
let sweepSwishT = 0;
function update(dt) {
  G.time += dt;
  if (G.messageT > 0) G.messageT -= dt;
  for (const p of G.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 140 * dt; p.life -= dt;
  }
  G.particles = G.particles.filter(p => p.life > 0);
  for (const m of G.brushMarks) m.life -= dt * 0.16;
  G.brushMarks = G.brushMarks.filter(m => m.life > 0);

  if (G.screen !== 'play') { AudioBox.setSlide(0); return; }

  if (G.phase === 'aiThink') {
    G.shotClock += dt;
    if (G.shotClock > 1.15) {
      const p = G.aiPlan;
      deliver(1, p.angle, p.power, p.spin);
    }
    return;
  }

  if (G.phase === 'aim') {
    // keyboard fine-aim
    const fine = G.keys['shift'] ? 0.25 : 1;
    if (G.keys['arrowup'] || G.keys['w']) G.aimPower = clamp(G.aimPower + 60 * dt * fine, 210, 540);
    if (G.keys['arrowdown'] || G.keys['s']) G.aimPower = clamp(G.aimPower - 60 * dt * fine, 210, 540);
    if (G.keys['arrowleft'] || G.keys['a']) G.aimAngle = clamp(G.aimAngle - 0.05 * dt * fine, -0.14, 0.14);
    if (G.keys['arrowright'] || G.keys['d']) G.aimAngle = clamp(G.aimAngle + 0.05 * dt * fine, -0.14, 0.14);
    return;
  }

  if (G.phase === 'sliding') {
    const delivered = G.stones.find(s => s.isDelivered);
    const wantSweep = (G.keys[' '] || G.mouse.down) && delivered && !delivered.dead &&
                      Math.hypot(delivered.vx, delivered.vy) > 12;
    G.sweeping = !!wantSweep;
    const sub = 4, sdt = dt / sub;
    let moving = false;
    for (let i = 0; i < sub; i++) {
      moving = stepPhysics(G.stones, sdt, G.sweeping ? delivered.team : -1) || moving;
    }
    if (delivered && !delivered.dead) {
      const sp = Math.hypot(delivered.vx, delivered.vy);
      delivered.trail.push({ x: delivered.x, y: delivered.y });
      if (delivered.trail.length > 260) delivered.trail.shift();
      AudioBox.setSlide(sp / 2600 + (G.sweeping ? 0.02 : 0));
      if (G.sweeping && sp > 20) {
        // brush trail: paired streaks just ahead of the stone
        const ux = delivered.vx / sp, uy = delivered.vy / sp;
        for (const side of [-1, 1]) {
          G.brushMarks.push({
            x: delivered.x + ux * (SR + 13) - uy * side * 13,
            y: delivered.y + uy * (SR + 13) + ux * side * 13,
            a: Math.atan2(uy, ux), life: 1,
          });
        }
        sweepSwishT -= dt;
        if (sweepSwishT <= 0) { AudioBox.swish(); sweepSwishT = 0.24; }
        if (Math.random() < 0.5) {
          G.particles.push({ x: delivered.x + ux * 26, y: delivered.y + uy * 26,
            vx: -ux * 30 + (Math.random() - 0.5) * 40, vy: -uy * 30 + (Math.random() - 0.5) * 40,
            life: 0.35, color: '#eaf6ff', r: 1.8 });
        }
      }
    }
    const stillMoving = G.stones.some(s => !s.dead && Math.hypot(s.vx, s.vy) > 2.5);
    if (!stillMoving) {
      for (const s of G.stones) { s.vx = 0; s.vy = 0; }
      G.phase = 'settle';
      G.shotClock = 0;
    }
    return;
  }

  if (G.phase === 'settle') {
    G.shotClock += dt;
    if (G.shotClock > 0.55) finishShot();
  }
}

/* ---------------- rendering ---------------- */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size, color, align, weight) {
  ctx.font = (weight || 600) + ' ' + size + 'px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = align || 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}

function drawSheet() {
  // arena surround
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#10263c'); bg.addColorStop(1, '#0a1826');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // crowd hints: rows of soft dots top and bottom
  for (let i = 0; i < 130; i++) {
    const x = (i * 97) % W, y = 18 + ((i * 53) % 44);
    ctx.fillStyle = 'rgba(160,195,230,' + (0.05 + (i % 5) * 0.02) + ')';
    ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc((x + 41) % W, H - 14 - ((i * 37) % 30), 3.2, 0, 7); ctx.fill();
  }
  // boards
  rr(SHEET.x0 - 14, SHEET.y0 - 14, SHEET.x1 - SHEET.x0 + 28, SHEET.y1 - SHEET.y0 + 28, 16);
  ctx.fillStyle = '#274b6b'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 2; ctx.stroke();
  // ice
  const ice = ctx.createLinearGradient(SHEET.x0, SHEET.y0, SHEET.x0, SHEET.y1);
  ice.addColorStop(0, '#e8f3fb'); ice.addColorStop(0.5, '#f6fbff'); ice.addColorStop(1, '#dfeef9');
  rr(SHEET.x0, SHEET.y0, SHEET.x1 - SHEET.x0, SHEET.y1 - SHEET.y0, 8);
  ctx.fillStyle = ice; ctx.fill();
  ctx.save();
  rr(SHEET.x0, SHEET.y0, SHEET.x1 - SHEET.x0, SHEET.y1 - SHEET.y0, 8); ctx.clip();
  // pebble sparkle (deterministic so it does not shimmer)
  for (let i = 0; i < 420; i++) {
    const x = SHEET.x0 + ((i * 173) % (SHEET.x1 - SHEET.x0));
    const y = SHEET.y0 + ((i * 271) % (SHEET.y1 - SHEET.y0));
    ctx.fillStyle = 'rgba(140,180,215,' + (0.05 + (i % 4) * 0.03) + ')';
    ctx.fillRect(x, y, 2.4, 1.4);
  }
  // house rings
  const rings = [[R12, '#2f6fb4'], [R8, '#ffffff'], [R4, '#c8102e'], [RB, '#ffffff']];
  for (const [r, c] of rings) {
    ctx.beginPath(); ctx.arc(HOUSE_X, CY, r, 0, 7); ctx.fillStyle = c; ctx.fill();
    ctx.strokeStyle = 'rgba(20,50,80,.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  // lines
  ctx.strokeStyle = 'rgba(30,70,110,.55)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(SHEET.x0, CY); ctx.lineTo(SHEET.x1, CY); ctx.stroke();
  ctx.lineWidth = 3; ctx.strokeStyle = '#2f6fb4';
  ctx.beginPath(); ctx.moveTo(HOUSE_X, SHEET.y0); ctx.lineTo(HOUSE_X, SHEET.y1); ctx.stroke(); // tee
  ctx.strokeStyle = '#c8102e'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(HOG_FAR, SHEET.y0); ctx.lineTo(HOG_FAR, SHEET.y1); ctx.stroke(); // far hog
  ctx.beginPath(); ctx.moveTo(330, SHEET.y0); ctx.lineTo(330, SHEET.y1); ctx.stroke();          // near hog
  ctx.strokeStyle = 'rgba(30,70,110,.7)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(BACK_X, SHEET.y0); ctx.lineTo(BACK_X, SHEET.y1); ctx.stroke();   // back
  // hack
  ctx.fillStyle = '#33475e';
  rr(HACK_X - 26, CY - 26, 12, 52, 4); ctx.fill();
  ctx.fillStyle = '#5b7a99';
  rr(HACK_X - 24, CY - 22, 8, 18, 3); ctx.fill();
  rr(HACK_X - 24, CY + 4, 8, 18, 3); ctx.fill();
  // labels
  text('HOG LINE', HOG_FAR, SHEET.y0 + 14, 11, 'rgba(160,20,40,.75)', 'center', 700);
  text('TEE', HOUSE_X, SHEET.y1 - 13, 11, 'rgba(30,70,110,.7)', 'center', 700);
  text('BACK LINE', BACK_X - 4, SHEET.y0 + 14, 11, 'rgba(30,70,110,.7)', 'right', 700);
  // swept-ice brush trail
  for (const m of G.brushMarks) {
    ctx.save();
    ctx.translate(m.x, m.y); ctx.rotate(m.a);
    ctx.fillStyle = 'rgba(120,190,235,' + (0.34 * m.life) + ')';
    rr(-16, -4.5, 32, 9, 4.5); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,' + (0.5 * m.life) + ')';
    rr(-16, -1.6, 32, 3.2, 1.6); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawStone(s) {
  // shadow
  ctx.beginPath();
  ctx.ellipse(s.x + 3, s.y + 5, SR, SR * 0.82, 0, 0, 7);
  ctx.fillStyle = 'rgba(25,55,85,.28)'; ctx.fill();
  // granite body
  const g = ctx.createRadialGradient(s.x - 5, s.y - 6, 3, s.x, s.y, SR);
  g.addColorStop(0, '#f4f7fa'); g.addColorStop(0.65, '#c9d4de'); g.addColorStop(1, '#8fa2b2');
  ctx.beginPath(); ctx.arc(s.x, s.y, SR, 0, 7); ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(40,65,90,.55)'; ctx.lineWidth = 1.4; ctx.stroke();
  // running band
  ctx.beginPath(); ctx.arc(s.x, s.y, SR * 0.78, 0, 7);
  ctx.strokeStyle = 'rgba(90,115,140,.5)'; ctx.lineWidth = 2.4; ctx.stroke();
  // handle, rotated by the stone's turn
  const t = TEAMS[s.team];
  ctx.save();
  ctx.translate(s.x, s.y); ctx.rotate(s.angle);
  ctx.fillStyle = t.dark;
  rr(-SR * 0.72, -3.4, SR * 1.44, 6.8, 3.4); ctx.fill();
  ctx.fillStyle = t.main;
  rr(-SR * 0.72, -3.4, SR * 1.44, 4.4, 2.2); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, 4.6, 0, 7); ctx.fillStyle = t.light; ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.3)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
}

function drawSweepers(s) {
  const sp = Math.hypot(s.vx, s.vy);
  if (sp < 8) return;
  const ux = s.vx / sp, uy = s.vy / sp;
  const wig = Math.sin(G.time * 26) * 7;
  for (const side of [-1, 1]) {
    const bx = s.x + ux * (SR + 16) - uy * side * (15 + wig * side * 0.4);
    const by = s.y + uy * (SR + 16) + ux * side * (15 + wig * side * 0.4);
    // broom head
    ctx.save();
    ctx.translate(bx, by); ctx.rotate(Math.atan2(uy, ux));
    ctx.fillStyle = TEAMS[s.team].main;
    rr(-4, -15, 8, 30, 3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    for (let i = -12; i <= 12; i += 6) ctx.fillRect(3.4, i, 3.4, 2.2);
    ctx.restore();
    // sweeper figure (top-down: shoulders + head) trailing the broom
    const px = bx - ux * 26 - uy * side * 10, py = by - uy * 26 + ux * side * 10;
    ctx.beginPath(); ctx.ellipse(px + 2, py + 4, 13, 10, Math.atan2(uy, ux), 0, 7);
    ctx.fillStyle = 'rgba(25,55,85,.25)'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(px, py, 13, 10.5, Math.atan2(uy, ux), 0, 7);
    ctx.fillStyle = TEAMS[s.team].dark; ctx.fill();
    ctx.beginPath(); ctx.arc(px + ux * 4, py + uy * 4, 6.4, 0, 7);
    ctx.fillStyle = '#e8b98d'; ctx.fill();
    ctx.beginPath(); ctx.arc(px + ux * 4, py + uy * 4, 6.4, Math.PI, Math.PI * 2);
    ctx.fillStyle = TEAMS[s.team].main; ctx.fill();
    // arms to broom
    ctx.strokeStyle = TEAMS[s.team].dark; ctx.lineWidth = 4.5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(bx, by); ctx.stroke();
  }
}

function drawAimPreview() {
  const r = simulate(G.aimAngle, G.aimPower, G.aimSpin, 0, true);
  ctx.save();
  ctx.setLineDash([2, 9]);
  ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(200,16,46,.75)';
  ctx.beginPath();
  r.path.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.stroke();
  ctx.setLineDash([]);
  // projected rest spot
  if (!r.shot.dead) {
    ctx.beginPath(); ctx.arc(r.shot.x, r.shot.y, SR, 0, 7);
    ctx.strokeStyle = 'rgba(200,16,46,.85)'; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.beginPath(); ctx.arc(r.shot.x, r.shot.y, 3, 0, 7);
    ctx.fillStyle = 'rgba(200,16,46,.9)'; ctx.fill();
  } else {
    text('✕ out', clamp(r.shot.x, 90, 1180), clamp(r.shot.y - 26, 190, 530),
         15, '#c8102e', 'center', 800);
  }
  ctx.restore();
  return r;
}

function drawScoreboard() {
  // top bar: title, end, hammer, totals, per-end table
  rr(36, 78, W - 72, 66, 12);
  ctx.fillStyle = 'rgba(13,32,50,.92)'; ctx.fill();
  ctx.strokeStyle = 'rgba(140,190,235,.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  text('HOUSE & HAMMER', 58, 102, 21, '#ffffff', 'left', 800);
  text('END ' + Math.min(G.end, G.endsTotal) + ' / ' + G.endsTotal, 58, 128, 14, '#9fc6e8', 'left', 700);
  // team rows with hammer + stones left
  for (let t = 0; t < 2; t++) {
    const x = 330 + t * 300;
    ctx.beginPath(); ctx.arc(x, 102, 10, 0, 7);
    ctx.fillStyle = TEAMS[t].main; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    text(TEAMS[t].name + '  ' + G.totals[t], x + 18, 102, 20, '#ffffff', 'left', 800);
    if (G.hammer === t) text('🔨 hammer', x + 18, 128, 13, '#ffd166', 'left', 700);
    else text('lead', x + 18, 128, 13, '#8fb4d4', 'left', 600);
    // stones remaining pips
    for (let i = 0; i < STONES_PER_END; i++) {
      ctx.beginPath(); ctx.arc(x + 128 + i * 17, 102, 6.4, 0, 7);
      ctx.fillStyle = i < STONES_PER_END - G.thrown[t] ? TEAMS[t].light : 'rgba(255,255,255,.14)';
      ctx.fill();
    }
    if (G.screen === 'play' && G.turn === t && G.phase !== 'sliding') {
      text('● to throw', x + 128, 128, 13, '#7ee787', 'left', 700);
    }
  }
  // per-end mini table
  const tx = 1010;
  text('ENDS', tx, 92, 11, '#8fb4d4', 'left', 700);
  for (let e = 0; e < Math.max(G.endsTotal, G.scores.length); e++) {
    const x = tx + e * 34;
    text(String(e + 1), x + 12, 92, 11, '#8fb4d4', 'center', 700);
    const row = G.scores[e];
    text(row ? String(row[0]) : '·', x + 12, 112, 15, '#ff8fa0', 'center', 800);
    text(row ? String(row[1]) : '·', x + 12, 132, 15, '#7fe3ec', 'center', 800);
  }
}

function weightLabel(p) {
  return p < 300 ? 'GUARD' : p < 345 ? 'DRAW' : p < 400 ? 'FIRM DRAW' :
         p < 470 ? 'HIT' : 'PEEL';
}

function drawControls(preview) {
  // bottom panel
  rr(36, 566, W - 72, 128, 12);
  ctx.fillStyle = 'rgba(13,32,50,.92)'; ctx.fill();
  ctx.strokeStyle = 'rgba(140,190,235,.35)'; ctx.lineWidth = 1.5; ctx.stroke();

  if (G.messageT > 0 && G.message) {
    text(G.message, 58, 590, 17, '#ffffff', 'left', 700);
  } else if (G.lastShot) {
    text(G.lastShot, 58, 590, 15, '#b9d6ee', 'left', 600);
  }
  const sc = scorePosition(G.stones);
  const sit = sc.team === -1 ? 'House open' :
    (sc.team === 0 ? 'You sit ' : 'Teal sits ') + sc.points;
  text(sit, W - 58, 590, 16, sc.team === 0 ? '#7ee787' : sc.team === 1 ? '#7fe3ec' : '#b9d6ee',
       'right', 800);

  if (G.screen === 'play' && G.phase === 'aim' && G.turn === 0) {
    // power meter
    const mx = 58, mw = 430;
    text('WEIGHT', mx, 622, 12, '#8fb4d4', 'left', 700);
    rr(mx, 634, mw, 18, 9); ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fill();
    const frac = (G.aimPower - 210) / (540 - 210);
    const grad = ctx.createLinearGradient(mx, 0, mx + mw, 0);
    grad.addColorStop(0, '#3fd2dd'); grad.addColorStop(0.55, '#ffd166'); grad.addColorStop(1, '#ff5d73');
    rr(mx, 634, mw * frac, 18, 9); ctx.fillStyle = grad; ctx.fill();
    text(weightLabel(G.aimPower), mx + mw + 14, 643, 16, '#ffffff', 'left', 800);
    // turn selector
    text('TURN', 640, 622, 12, '#8fb4d4', 'left', 700);
    for (const [spin, label] of [[1, '↻ in-turn (Q)'], [-1, '↺ out-turn (E)']]) {
      const x = spin === 1 ? 640 : 790;
      rr(x, 632, 140, 24, 8);
      ctx.fillStyle = G.aimSpin === spin ? '#c8102e' : 'rgba(255,255,255,.12)'; ctx.fill();
      text(label, x + 70, 644, 13.5, '#ffffff', 'center', 700);
    }
    // throw button
    rr(1052, 618, 170, 44, 10);
    ctx.fillStyle = '#1d9e57'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1.5; ctx.stroke();
    text('DELIVER ⏎', 1137, 640, 18, '#ffffff', 'center', 800);
    text('Mouse aims · W/S weight · A/D line · hold SPACE or mouse while sliding to sweep',
         58, 678, 13.5, '#8fb4d4', 'left', 600);
  } else if (G.screen === 'play' && G.phase === 'sliding') {
    const d = G.stones.find(s => s.isDelivered);
    const sp = d ? Math.hypot(d.vx, d.vy) : 0;
    text(G.sweeping ? 'SWEEPING — carrying it farther, holding the line!' :
         'Hold SPACE (or mouse) to sweep · sweeping adds distance and straightens curl',
         58, 630, 16, G.sweeping ? '#7ee787' : '#d7ecff', 'left', 700);
    rr(58, 648, 430, 14, 7); ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fill();
    rr(58, 648, 430 * clamp(sp / 540, 0, 1), 14, 7);
    ctx.fillStyle = G.sweeping ? '#7ee787' : '#3fd2dd'; ctx.fill();
    text('stone speed', 502, 655, 13, '#8fb4d4', 'left', 600);
  } else if (G.screen === 'play') {
    text(G.phase === 'aiThink' ? 'Teal is reading the house…' : 'Stones settling…',
         58, 636, 16, '#d7ecff', 'left', 700);
  }
  text(AudioBox.muted ? 'M: sound off' : 'M: sound on', W - 58, 678, 12.5, '#6d93b5', 'right', 600);
}

const BUTTONS = [];
function button(id, x, y, w, h, label, fill) {
  BUTTONS.push({ id, x, y, w, h });
  rr(x, y, w, h, 10); ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = 1.5; ctx.stroke();
  text(label, x + w / 2, y + h / 2, 17, '#ffffff', 'center', 800);
}

function drawMenu() {
  drawSheet();
  // demo stones in the house for the cover look
  const demo = [
    { x: HOUSE_X - 18, y: CY - 30, team: 0, angle: 0.6 },
    { x: HOUSE_X + 42, y: CY + 26, team: 1, angle: 2.1 },
    { x: HOUSE_X - 96, y: CY + 8, team: 0, angle: 1.2 },
    { x: HOUSE_X - 210, y: CY - 64, team: 1, angle: 0.2 },
  ];
  for (const s of demo) drawStone({ ...s, vx: 0, vy: 0 });
  ctx.fillStyle = 'rgba(7,20,34,.72)'; ctx.fillRect(0, 0, W, H);
  text('HOUSE & HAMMER', W / 2, 168, 58, '#ffffff', 'center', 800);
  text('C U R L I N G', W / 2, 214, 22, '#7fe3ec', 'center', 700);
  text('Skip the crimson stones against the rink computer. Eight stones a side,',
       W / 2, 262, 17, '#d7ecff', 'center', 600);
  text('real scoring, hammer to the team that did not score. Sweep to carry your stone home.',
       W / 2, 288, 17, '#d7ecff', 'center', 600);
  text('MATCH LENGTH', W / 2, 338, 13, '#8fb4d4', 'center', 700);
  [2, 4, 6].forEach((n, i) => {
    button('ends' + n, W / 2 - 210 + i * 145, 356, 130, 44, n + ' ends',
           G.endsTotal === n ? '#c8102e' : 'rgba(255,255,255,.14)');
  });
  text('OPPONENT', W / 2, 434, 13, '#8fb4d4', 'center', 700);
  button('diff0', W / 2 - 210, 452, 200, 44, 'Club curler',
         G.difficulty === 0 ? '#0e7c86' : 'rgba(255,255,255,.14)');
  button('diff1', W / 2 + 10, 452, 200, 44, 'Pro skip',
         G.difficulty === 1 ? '#0e7c86' : 'rgba(255,255,255,.14)');
  button('start', W / 2 - 130, 528, 260, 56, '▶  TAKE THE ICE', '#1d9e57');
  text('Mouse aims · W/S weight · A/D line · Q/E turn · hold SPACE to sweep · M sound',
       W / 2, 624, 14.5, '#9fc6e8', 'center', 600);
  text('Closest stone counts. Every stone of yours inside the house that beats their best scores one.',
       W / 2, 650, 14.5, '#9fc6e8', 'center', 600);
}

function drawBanner() {
  ctx.fillStyle = 'rgba(7,20,34,.55)'; ctx.fillRect(0, 0, W, H);
  rr(W / 2 - 330, 238, 660, 220, 16);
  ctx.fillStyle = 'rgba(13,32,50,.96)'; ctx.fill();
  ctx.strokeStyle = 'rgba(140,190,235,.5)'; ctx.lineWidth = 2; ctx.stroke();
  if (G.screen === 'matchEnd') {
    text(G.winner === 0 ? '🏆 YOU WIN THE MATCH' : 'TEAL TAKES THE MATCH',
         W / 2, 300, 36, '#ffffff', 'center', 800);
    text('Final: You ' + G.totals[0] + ' — ' + G.totals[1] + ' Teal over ' + G.endsTotal + ' ends',
         W / 2, 344, 18, '#d7ecff', 'center', 600);
    button('again', W / 2 - 130, 378, 260, 52, '↻  PLAY AGAIN', '#1d9e57');
  } else {
    text(G.banner.title, W / 2, 300, 38, '#ffffff', 'center', 800);
    text(G.banner.sub, W / 2, 344, 17, '#d7ecff', 'center', 600);
    button('nextEnd', W / 2 - 130, 378, 260, 52,
           G.end >= G.endsTotal && G.totals[0] !== G.totals[1] ? 'FINAL RESULT' : 'NEXT END ▶',
           '#1d9e57');
  }
}

function render() {
  BUTTONS.length = 0;
  if (G.screen === 'menu') { drawMenu(); return; }
  drawSheet();
  let preview = null;
  if (G.screen === 'play' && G.phase === 'aim' && G.turn === 0) preview = drawAimPreview();
  if (G.screen === 'play' && G.phase === 'aiThink' && G.aiPlan) {
    // teal's intended line, faint
    const r = simulate(G.aiPlan.angle, G.aiPlan.power, G.aiPlan.spin, 1, true);
    ctx.save(); ctx.setLineDash([2, 10]); ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(14,124,134,.55)';
    ctx.beginPath();
    r.path.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
    ctx.stroke(); ctx.restore();
  }
  // delivered stone trail
  for (const s of G.stones) {
    if (s.dead || !s.trail || s.trail.length < 2) continue;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2;
    ctx.beginPath();
    s.trail.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
    ctx.stroke(); ctx.restore();
  }
  const sorted = [...G.stones].filter(s => !s.dead).sort((a, b) => a.y - b.y);
  for (const s of sorted) drawStone(s);
  const delivered = G.stones.find(s => s.isDelivered && !s.dead);
  if (delivered && G.phase === 'sliding' && G.sweeping) drawSweepers(delivered);
  for (const p of G.particles) {
    ctx.globalAlpha = clamp(p.life * 1.6, 0, 1);
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7);
    ctx.fillStyle = p.color; ctx.fill();
  }
  ctx.globalAlpha = 1;
  drawScoreboard();
  drawControls(preview);
  if (G.screen === 'endBanner' || G.screen === 'matchEnd') drawBanner();
}

/* ---------------- input ---------------- */
function toGame(e) {
  const r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
cv.addEventListener('mousemove', e => {
  const p = toGame(e); G.mouse.x = p.x; G.mouse.y = p.y;
  if (G.screen === 'play' && G.phase === 'aim' && G.turn === 0 && p.x > HACK_X + 60) {
    // aim line follows the cursor; weight follows cursor distance band
    G.aimAngle = clamp(Math.atan2(p.y - CY, p.x - HACK_X), -0.14, 0.14);
  }
});
cv.addEventListener('mousedown', e => {
  AudioBox.ensure();
  const p = toGame(e); G.mouse.down = true; G.mouse.x = p.x; G.mouse.y = p.y;
  for (const b of BUTTONS) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      handleButton(b.id); return;
    }
  }
  if (G.screen === 'play' && G.phase === 'aim' && G.turn === 0) {
    if (p.x >= 1052 && p.x <= 1222 && p.y >= 618 && p.y <= 662) {
      deliver(0, G.aimAngle, G.aimPower, G.aimSpin); return;
    }
    if (p.y >= 632 && p.y <= 656 && p.x >= 640 && p.x <= 780) G.aimSpin = 1;
    if (p.y >= 632 && p.y <= 656 && p.x >= 790 && p.x <= 930) G.aimSpin = -1;
    if (p.y >= 630 && p.y <= 656 && p.x >= 58 && p.x <= 488) {
      G.aimPower = 210 + (p.x - 58) / 430 * 330;
    }
  }
});
window.addEventListener('mouseup', () => { G.mouse.down = false; });
cv.addEventListener('wheel', e => {
  if (G.screen === 'play' && G.phase === 'aim') {
    e.preventDefault();
    G.aimPower = clamp(G.aimPower - Math.sign(e.deltaY) * 7, 210, 540);
  }
}, { passive: false });

function handleButton(id) {
  AudioBox.ensure();
  if (id.startsWith('ends')) G.endsTotal = Number(id.slice(4));
  else if (id === 'diff0') G.difficulty = 0;
  else if (id === 'diff1') G.difficulty = 1;
  else if (id === 'start') { G.screen = 'play'; resetMatch(); }
  else if (id === 'nextEnd') advanceAfterEnd();
  else if (id === 'again') { G.screen = 'menu'; }
}

window.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  G.keys[k] = true;
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
  AudioBox.ensure();
  if (k === 'm') { AudioBox.muted = !AudioBox.muted; if (AudioBox.muted) AudioBox.setSlide(0); }
  if (k === 'q') G.aimSpin = 1;
  if (k === 'e') G.aimSpin = -1;
  if (k === 'enter') {
    if (G.screen === 'menu') { G.screen = 'play'; resetMatch(); }
    else if (G.screen === 'endBanner') advanceAfterEnd();
    else if (G.screen === 'matchEnd') G.screen = 'menu';
    else if (G.phase === 'aim' && G.turn === 0) deliver(0, G.aimAngle, G.aimPower, G.aimSpin);
  }
});
window.addEventListener('keyup', e => { G.keys[e.key.toLowerCase()] = false; });

/* ---------------- screenshot presets (?shot=…) ----------------
   Deterministic staged positions so the cover shots show the real game:
   aiming with preview, a swept delivery with brush trail, a crowded house,
   and the end score. */
function stageShot(name) {
  G.screen = 'play'; G.endsTotal = 4; G.end = 3;
  G.scores = [[2, 0], [0, 1]]; G.totals = [2, 1]; G.hammer = 0;
  const put = (x, y, team, angle) => G.stones.push(
    { x, y, vx: 0, vy: 0, team, spin: 1, angle, dead: false, isDelivered: false, trail: [] });
  if (name === 'aim') {
    G.thrown = [3, 3]; G.turn = 0; G.phase = 'aim';
    put(HOUSE_X - 14, CY - 34, 1, 0.7); put(HOUSE_X + 48, CY + 30, 0, 2.0);
    put(HOUSE_X - 150, CY - 66, 0, 1.1); put(HOUSE_X - 232, CY + 44, 1, 0.3);
    G.aimAngle = -0.035; G.aimPower = 338; G.aimSpin = 1;
    setMessage('Your stone — draw around the guard.');
  } else if (name === 'sweep') {
    G.thrown = [4, 4]; G.turn = 0; G.phase = 'sliding'; G.sweeping = true;
    put(HOUSE_X - 20, CY + 40, 1, 0.9); put(HOUSE_X + 56, CY - 22, 0, 1.8);
    put(HOUSE_X - 168, CY - 58, 1, 0.4);
    const s = { x: 742, y: CY - 26, vx: 210, vy: 16, team: 0, spin: 1, angle: 2.4,
                dead: false, isDelivered: true, trail: [] };
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      s.trail.push({ x: lerp(HACK_X, 742, t), y: CY - 46 * Math.sin(t * Math.PI * 0.62) });
    }
    G.stones.push(s);
    for (let i = 0; i < 46; i++) {
      const t = i / 46;
      for (const side of [-1, 1]) {
        G.brushMarks.push({ x: lerp(430, 756, t), y: CY - 46 * Math.sin(t * Math.PI * 0.62) + side * 15,
                            a: 0.05, life: 0.35 + t * 0.65 });
      }
    }
    setMessage('Sweep! Carry it past the guard.');
  } else if (name === 'house') {
    G.thrown = [7, 7]; G.turn = 0; G.phase = 'aim';
    put(HOUSE_X - 10, CY - 16, 0, 0.5); put(HOUSE_X + 34, CY + 28, 1, 1.9);
    put(HOUSE_X - 58, CY + 44, 0, 2.6); put(HOUSE_X + 78, CY - 52, 1, 0.2);
    put(HOUSE_X - 112, CY - 30, 0, 1.4); put(HOUSE_X - 196, CY + 58, 1, 0.8);
    put(HOUSE_X + 118, CY + 66, 0, 2.2);
    G.aimAngle = 0.02; G.aimPower = 452; G.aimSpin = -1;
    setMessage('Last stones — takeout weight.');
  } else if (name === 'score') {
    G.thrown = [8, 8]; G.turn = 0; G.phase = 'settle';
    put(HOUSE_X - 12, CY - 14, 0, 0.5); put(HOUSE_X + 40, CY + 34, 0, 1.9);
    put(HOUSE_X + 86, CY - 48, 1, 0.2); put(HOUSE_X - 120, CY + 52, 1, 1.1);
    G.banner = { title: 'You score 2', sub: 'End 3 of 4  ·  You 4 — 1 Teal  ·  Teal holds the hammer' };
    G.screen = 'endBanner';
  }
}
const shotParam = new URLSearchParams(location.search).get('shot');
if (shotParam) stageShot(shotParam);

/* ---------------- main loop ---------------- */
let lastT = performance.now();
function frame(now) {
  const dt = clamp((now - lastT) / 1000, 0, 0.05);
  lastT = now;
  if (!shotParam) update(dt);
  else { G.time += dt; }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

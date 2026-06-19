/* ============================================================
   WHO LIVES HERE — NYC population race/ethnicity bar-chart race.
   One clock runs the calendar year across the decennial censuses
   1900 -> 2020. Between censuses we interpolate each group's value
   to a fractional year so the bars flow continuously, then rank and
   ease each bar toward its place for smooth overtakes.

   Two modes:
     count  — number of people in each group (all five groups, incl.
              Hispanic/Latino shown as a non-additive ethnicity overlay)
     share  — each group's share of the city, race-alone groups only
              (White, Black, Asian/PI, Other) so the bars sum to ~100%
   ============================================================ */

const ROW = 64;                 // px height per bar lane (keep in sync with css --row-h)
const MAX_BAR = 84;             // leader bar caps here (% of track) leaving room for the value
const SECONDS_PER_DECADE = 1.9; // base pace; scaled by the speed control
const HOLD_END = 3.0;           // seconds to linger on the final frame
const EASE = 0.18;              // row-position easing toward target rank

const fmt = new Intl.NumberFormat('en-US');
const $ = (s, r = document) => r.querySelector(s);

let DATA, GROUPS, YEARS, TOTALS, FIRST, LAST, STEP, SPAN;
let mode = 'count';
let T = 0;                       // fractional decades elapsed from FIRST
let playing = true, speed = 1, last = 0, endHold = 0;
const rows = new Map();          // id -> row dom refs

/* ---- interpolation helpers ------------------------------------------------ */
// linear interpolate an array indexed by census step, at fractional index fi.
// nulls (group not yet counted) read as 0 going in, hold flat coming out.
function lerp(arr, fi){
  const i = Math.floor(fi);
  const frac = fi - i;
  const a = arr[i];
  const b = (i + 1 < arr.length) ? arr[i + 1] : a;
  if (a == null && b == null) return null;
  if (a == null) return b * frac;        // group enters: grow from zero
  if (b == null) return a;               // (not used here) hold last
  return a + (b - a) * frac;
}

function countAt(g, fi){
  const p = lerp(g.pct, fi);
  const total = lerp(TOTALS, fi);
  if (p == null) return null;
  return (p / 100) * total;
}
function shareAt(g, fi){ return lerp(g.pct, fi); }

// value used for ranking + bar length in the current mode
function valueAt(g, fi){
  return mode === 'count' ? countAt(g, fi) : shareAt(g, fi);
}

function fmtVal(v){
  if (v == null) return '';
  return mode === 'count' ? fmt.format(Math.round(v)) : v.toFixed(1) + '%';
}

/* ---- which groups race in this mode --------------------------------------- */
function activeGroups(){
  // share mode drops the Hispanic overlay so the bars sum to ~100%
  return mode === 'count' ? GROUPS : GROUPS.filter(g => !g.overlay);
}

/* ---- dom ------------------------------------------------------------------ */
function buildRows(){
  const track = $('#track');
  track.innerHTML = '';
  rows.clear();
  GROUPS.forEach((g, idx) => {
    const el = document.createElement('div');
    el.className = 'lane' + (g.overlay ? ' lane-overlay' : '');
    el.style.setProperty('--c', g.color);
    el.innerHTML = `
      <div class="lane-bar">
        <div class="lane-fill"></div>
        <span class="lane-name">${g.name}</span>
      </div>
      <div class="lane-meta">
        <span class="lane-val">&mdash;</span>
        <span class="lane-sub"></span>
      </div>`;
    el.style.transform = `translate3d(0, ${idx * ROW}px, 0)`;
    el.style.opacity = '0';   // fade in only once a group is actually being counted
    track.appendChild(el);
    rows.set(g.id, {
      g, el,
      fill: $('.lane-fill', el),
      name: $('.lane-name', el),
      val: $('.lane-val', el),
      sub: $('.lane-sub', el),
      y: idx * ROW, vis: false
    });
  });
  track.style.height = (GROUPS.length * ROW) + 'px';
}

/* ---- render one frame ----------------------------------------------------- */
function render(fi, snap){
  const groups = activeGroups();
  const scored = [];
  for (const g of groups){
    const v = valueAt(g, fi);
    if (v != null && v > 0) scored.push([g, v]);
  }
  scored.sort((p, q) => q[1] - p[1]);
  const maxV = scored.length ? scored[0][1] : 1;

  const visible = new Set();
  scored.forEach(([g, v], r) => {
    visible.add(g.id);
    const row = rows.get(g.id);
    const targetY = r * ROW;
    if (snap) row.y = targetY;
    else {
      row.y += (targetY - row.y) * EASE;
      if (Math.abs(targetY - row.y) < 0.5) row.y = targetY;
    }
    row.el.style.transform = `translate3d(0, ${row.y}px, 0)`;
    row.el.style.opacity = '1';
    row.vis = true;

    const w = Math.max(1.2, (v / maxV) * MAX_BAR);
    row.fill.style.width = w + '%';
    row.el.style.setProperty('--w', w + '%');

    // value + sub-label
    if (mode === 'count'){
      const share = shareAt(g, fi);
      row.val.textContent = fmtVal(v);
      row.sub.textContent = share != null ? share.toFixed(1) + '% of city' : '';
    } else {
      row.val.textContent = fmtVal(v);
      row.sub.textContent = '';
    }

    row.name.classList.toggle('outside', w < 24);
  });

  // hide any group not racing in this mode (e.g. Hispanic in share mode)
  for (const [id, row] of rows){
    if (!visible.has(id)){ row.el.style.opacity = '0'; row.vis = false; }
  }
}

/* ---- clock ---------------------------------------------------------------- */
const yearEl = $('#year'), eraEl = $('#era'), scrub = $('#scrub'),
      playBtn = $('#play'), restartBtn = $('#restart');

function eraLabel(y){
  if (y < 1930) return 'the immigrant city';
  if (y < 1970) return 'the great migration';
  if (y < 2000) return 'the new immigration';
  return 'the plural city';
}

function frame(now){
  const dt = last ? (now - last) / 1000 : 0;
  last = now;
  if (playing){
    if (T < SPAN){
      T += (dt / SECONDS_PER_DECADE) * speed;
      if (T >= SPAN){ T = SPAN; endHold = HOLD_END; }
    } else if (endHold > 0){
      endHold -= dt;
      if (endHold <= 0) T = 0;
    }
    scrub.value = Math.round((T / SPAN) * 1000);
  }
  paint();
  requestAnimationFrame(frame);
}

function paint(snap){
  const fi = Math.min(T, SPAN);
  const yf = FIRST + fi * STEP;
  const Y = Math.round(yf);
  yearEl.textContent = Y;
  eraEl.textContent = eraLabel(Y);
  render(fi, snap);
}

function setPlaying(p){
  playing = p;
  playBtn.innerHTML = p ? '&#10073;&#10073;' : '&#9654;';
  playBtn.classList.toggle('paused', !p);
}

function setMode(m){
  if (m === mode) return;
  mode = m;
  document.querySelectorAll('.mode').forEach(b => b.classList.toggle('is-active', b.dataset.mode === m));
  $('#modeHint').textContent = m === 'count'
    ? 'number of New Yorkers in each group, decade by decade'
    : 'each group as a share of the city (race-alone groups, summing to ~100%)';
  $('#hispNote').hidden = (m !== 'count');
  // reset eased positions so the reshuffle reads cleanly
  let i = 0;
  for (const [, row] of rows){ row.y = i++ * ROW; }
  paint(true);
}

async function init(){
  DATA = await (await fetch('data/data.json')).json();
  GROUPS = DATA.groups;
  YEARS = DATA.years;
  TOTALS = DATA.totals;
  FIRST = DATA.timeline.first;
  LAST  = DATA.timeline.last;
  STEP  = DATA.timeline.step;
  SPAN  = (LAST - FIRST) / STEP;     // number of decade intervals

  buildRows();

  playBtn.addEventListener('click', () => setPlaying(!playing));
  restartBtn.addEventListener('click', () => { T = 0; endHold = 0; setPlaying(true); });
  scrub.addEventListener('input', () => { T = (scrub.value / 1000) * SPAN; endHold = 0; paint(true); });
  scrub.addEventListener('pointerdown', () => setPlaying(false));
  for (const b of document.querySelectorAll('.speed')){
    b.addEventListener('click', () => {
      speed = parseFloat(b.dataset.speed);
      document.querySelectorAll('.speed').forEach(x => x.classList.toggle('is-active', x === b));
    });
  }
  for (const b of document.querySelectorAll('.mode')){
    b.addEventListener('click', () => setMode(b.dataset.mode));
  }
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space'){ e.preventDefault(); setPlaying(!playing); }
  });

  const cautionBullets = [
    'Every figure traces to the U.S. Census Bureau — the 1900-1990 numbers from the bureau’s historical compilation (Gibson and Jung, Working Paper No. 76, New York city table) and 2000-2020 from the decennial census. Nothing is estimated or invented.',
    'White, Black, Asian and Pacific Islander, and Other or multiracial are “race alone” categories and sum to about 100% in every year.',
    'Hispanic or Latino is an ethnicity, counted separately by the census. Most Hispanic New Yorkers are also inside a race bar (historically most often White), so the Hispanic bar is not additive with the others. It is shown only in the count view, with this caveat on screen.',
    'The 2020 drop in race-alone White and the jump in “Other or multiracial” partly reflects a change in how the census coded race that year, especially for Hispanic respondents — not only real population change.',
    'Person counts are derived from each group’s published percentage times the census total, so they can differ from published counts by small rounding amounts. Between censuses, values are smoothly interpolated; they are exact only at each decade. See the methodology for details.'
  ];
  $('#cautionList').innerHTML = cautionBullets.map(b => `<li>${b}</li>`).join('');
  const pop = $('#caution');
  $('#aiCaution').addEventListener('click', () => pop.hidden = false);
  $('#cautionClose').addEventListener('click', () => pop.hidden = true);
  pop.addEventListener('click', (e) => { if (e.target === pop) pop.hidden = true; });

  $('#modeHint').textContent = 'number of New Yorkers in each group, decade by decade';
  requestAnimationFrame(frame);
}

init();

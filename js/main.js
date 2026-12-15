// шапка: фон после начала прокрутки
const nav = document.getElementById('nav');
const onScroll = () => nav.classList.toggle('scrolled', scrollY > 40);
addEventListener('scroll', onScroll, { passive: true });
onScroll();

// плавное появление блоков
// карусели на телефоне («Что в наборе», «Про смазки»): карточки появляются все сразу,
// потом лента один раз «подёргивается» вбок — подсказка, что её можно листать
const revealRow = (el, obs) => {
  const row = el.parentElement;
  const group = row.matches('.prods, .lubes') ? [...row.children] : [el];
  group.forEach(c => { c.classList.add('in'); obs.unobserve(c); });
  if (group.length > 1 && MOBILE.matches && !row.dataset.nudged && row.scrollWidth > row.clientWidth + 10) {
    row.dataset.nudged = '1';
    setTimeout(() => {
      row.classList.add('settled', 'nudge');   // settled: анимация появления уже отыграла и не перезапустится
      setTimeout(() => row.classList.remove('nudge'), 1300);
    }, 1400);
  }
};
const io = new IntersectionObserver(entries => entries.forEach(e => {
  if (e.isIntersecting) revealRow(e.target, io);
}), { threshold: .12 });
document.querySelectorAll('.rv-in').forEach(el => io.observe(el));
// карточки «Что в наборе» — запускаем, когда блок реально на экране (не во время анимации первого экрана)
const ioCards = new IntersectionObserver(entries => entries.forEach(e => {
  if (e.isIntersecting) revealRow(e.target, ioCards);
}), { threshold: .3, rootMargin: '0px 0px -8% 0px' });
document.querySelectorAll('.prod-reveal').forEach(el => ioCards.observe(el));

// телефон: «выбранная» карточка (та, что в ленте целиком на экране) подсвечивается сама, без тапа
const prodRow = document.querySelector('.prods');
const ioCur = new IntersectionObserver(entries => entries.forEach(e => {
  e.target.classList.toggle('cur', MOBILE.matches && e.intersectionRatio >= .6);
}), { root: prodRow, threshold: [0, .6, 1] });
[...prodRow.children].forEach(el => ioCur.observe(el));

// при открытии/обновлении всегда начинаем с самого верха — сначала только персонаж и облачка
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
scrollTo(0, 0);

// ===== первый экран: анимация по скроллу =====
// 0 → 1 пока «трек» героя проезжает: заголовок уезжает в шапку, предметы вырастают из облака
const heroTrack = document.getElementById('heroTrack');
const slot = document.getElementById('titleSlot');
const tagSlot = document.getElementById('tagSlot');
const heroTitle = document.getElementById('heroTitle');
const heroTag = document.getElementById('heroTag');
const heroPin = document.querySelector('.hero-pin');
const heroHeader = document.getElementById('top');
const stageEl = document.getElementById('stage');
const heroChar = document.getElementById('heroChar');
const thoughts = [...document.querySelectorAll('#heroThoughts .th')];
const cloud = stageEl.querySelector('.cloud');
const pops = [...stageEl.querySelectorAll('.item')].map(item => ({ item, pop: item.querySelector('.pop') }));

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOutBack = t => { const c = 1.5; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

// порядок появления: сумка, потом амаретто, потом гибрид  [начало, длительность] в долях прокрутки
const POP = { bag: [.2, .42], am: [.38, .4], hy: [.52, .4] };

// прогресс прокрутки трека 0..1
const scrollProgress = () => clamp(-heroTrack.getBoundingClientRect().top / (heroTrack.offsetHeight - innerHeight));
// после этой точки анимация доигрывает до конца сама
const AUTO_FINISH = .5;
const MOBILE = matchMedia('(max-width:700px)');

// компьютер: облачка-мысли — цепочкой от виска персонажа к правому верхнему краю большого облака
// (облако стоит по центру, персонаж — у правого края, поэтому считаем по их реальному положению на старте)
const thoughtsBox = document.getElementById('heroThoughts');
function placeThoughts(st, s0, sy) {
  const cs = getComputedStyle(cloud);
  const cl = parseFloat(cs.left), ct = parseFloat(cs.top), cw = parseFloat(cs.width), ch = parseFloat(cs.height);
  const ox = st.width / 2;                                 // transform-origin сцены: 50% 0
  const cloudX = st.left + ox + (cl - ox) * s0, cloudY = st.top + sy + ct * s0;
  const bx = cloudX + cw * s0 * .86, by = cloudY + ch * s0 * .18;     // край облака
  const box = thoughtsBox.getBoundingClientRect();
  const ax = box.left + box.width * .26, ay = box.top + box.height * .36;   // висок
  [[.3, thoughts[0]], [.66, thoughts[1]]].forEach(([k, th]) => {
    const w = th.offsetWidth, h = th.offsetHeight;
    th.style.left = (lerp(ax, bx, k) - box.left - w / 2) + 'px';
    th.style.top = (lerp(ay, by, k) - box.top - h / 2) + 'px';
  });
}
const clearThoughts = () => thoughts.forEach(th => { th.style.left = th.style.top = ''; });

function renderHero(p) {
  const vh = innerHeight, vw = innerWidth;
  const t = easeInOut(clamp(p / .6));          // общий ход: заголовок в шапку + облако на место

  // --- «Juicy Fruit» + «набор для двоих» → в центр шапки ---
  const navH = nav.offsetHeight;
  const r = slot.getBoundingClientRect();
  const dockW = vw < 700 ? 88 : 150;
  const dockH = dockW * 780 / 2352;
  const tagW = heroTag.offsetWidth, tagH = heroTag.offsetHeight;
  const tagK = (vw < 700 ? 14 : 19) / parseFloat(getComputedStyle(heroTag).fontSize);
  const blockH = dockH + tagH * tagK - 4;        // заголовок + подпись в шапке
  const dockTop = (navH - blockH) / 2;

  const tr = tagSlot.getBoundingClientRect();
  const mob = MOBILE.matches;
  heroTitle.style.width = r.width + 'px';
  // телефон: заголовок и подпись живут внутри закреплённого экрана и уезжают вместе с ним,
  // на компьютере — fixed, «паркуются» в шапке
  if (mob !== (heroTitle.parentNode === heroPin)) {
    if (mob) heroPin.append(heroTitle, heroTag);
    else heroHeader.before(heroTitle, heroTag);
  }
  if (mob) {
    // шапка уезжает со страницей; «Juicy Fruit» поднимается к верху экрана и остаётся,
    // под ним проявляется «набор для двоих»
    const pr = heroPin.getBoundingClientRect();
    const TOP = 26;
    const y = lerp(r.top - pr.top, TOP, t);
    heroTitle.style.transform = `translate3d(${r.left - pr.left}px,${y}px,0)`;
    const o = clamp((t - .45) / .55);
    heroTag.style.opacity = o;
    heroTag.style.transform = `translate3d(${(vw - tagW) / 2 - pr.left}px,${TOP + r.height + 2 + 14 * (1 - o)}px,0)`;
  } else {
    heroTag.style.opacity = '';
    const k = lerp(1, dockW / r.width, t);
    heroTitle.style.transform = `translate3d(${lerp(r.left, (vw - dockW) / 2, t)}px,${lerp(r.top, dockTop, t)}px,0) scale(${k})`;
    const tk = lerp(1, tagK, t);
    const tx = lerp(tr.left + (tr.width - tagW) / 2, (vw - tagW * tagK) / 2, t);
    const ty = lerp(tr.top, dockTop + dockH - 4, t);
    heroTag.style.transform = `translate3d(${tx}px,${ty}px,0) scale(${tk})`;
  }
  heroTitle.classList.add('on'); heroTag.classList.add('on');

  // --- персонаж: облако с предметами «выталкивает» её вправо за экран ---
  const c = clamp(p / .4);
  heroChar.style.transform = `translate3d(${c * c * 45}vw,${c * 6}vh,0) rotate(${c * 8}deg)`;
  heroChar.style.opacity = 1 - clamp((c - .5) / .5);
  // облачка-мысли не едут за ней — просто тают на месте, по очереди
  thoughts.forEach((th, i) => {
    const q = easeInOut(clamp(c * 1.8 - i * .25));
    th.style.transform = `scale(${1 - q})`;
    th.style.opacity = 1 - q;
  });

  // --- облако: в начале меньше и ниже заголовка, в конце — крупно на своём месте ---
  stageEl.style.transform = 'none';
  const st = stageEl.getBoundingClientRect();                 // «родное» положение
  const cr = cloud.getBoundingClientRect();                   // центр облака — в координатах сцены
  const cx = cr.left - st.left + cr.width / 2;
  const cy = cr.top - st.top + cr.height / 2;
  let scale;
  if (mob) {
    clearThoughts();
    // телефон: в начале облако — «мысль» с заголовком внутри: его центр совпадает с центром «Juicy Fruit + набор для двоих»
    // ширина облака без учёта его анимации появления (getBoundingClientRect в этот момент даёт почти 0)
    const cw = parseFloat(getComputedStyle(cloud).width) || cr.width;
    const s0 = clamp(.62 * vw / cw, .3, 1);
    const ox = st.width / 2;                                   // transform-origin: 50% 0
    const tx = vw / 2 - st.left - ox - (cx - ox) * s0;
    const ty = (r.top + r.bottom) / 2 - st.top - cy * s0;   // «Juicy Fruit» — по центру облака
    scale = lerp(s0, 1, t);
    cloud.style.opacity = lerp(.8, 1, t);                     // в начале облако слегка прозрачное
    stageEl.style.transform = `translate3d(${tx * (1 - t)}px,${ty * (1 - t)}px,0) scale(${scale})`;
  } else {
    cloud.style.opacity = '';
    const startTop = tr.bottom + 18;
    const s0 = clamp((vh - startTop - 16) / st.height, .3, .8);
    const sy = Math.max(0, startTop - st.top);
    scale = lerp(s0, 1, t);
    stageEl.style.transform = `translate3d(0,${sy * (1 - t)}px,0) scale(${scale})`;
    placeThoughts(st, s0, sy);
  }
  stageEl.style.setProperty('--inv', 1 / scale);        // подсказки внутри сцены не уменьшаются вместе с ней
  stageEl.classList.toggle('at-start', p < .03);        // «листай вниз» — только пока не начали листать

  // --- предметы вырастают из центра облака ---
  let allIn = true;
  pops.forEach(({ item, pop }) => {
    const [start, len] = POP[item.dataset.item];
    const e = clamp((p - start) / len);
    if (e < 1) allIn = false;
    const s = e === 0 ? 0 : easeOutBack(e);
    const dx = (cx - (item.offsetLeft + item.offsetWidth / 2)) * (1 - e);
    const dy = (cy - (item.offsetTop + item.offsetHeight / 2)) * (1 - e);
    pop.style.opacity = clamp(e * 4);
    pop.style.transform = `translate3d(${dx}px,${dy}px,0) scale(${Math.max(s, .001)})`;
  });
  stageEl.classList.toggle('ready', allIn);
  if (!allIn && stageEl.dataset.active) delete stageEl.dataset.active;
}
// показываемый прогресс:
//  • до AUTO_FINISH — мягко следует за скроллом (инерция);
//  • после — спокойно доигрывает до конца сам, по времени (FINISH_MS на всю оставшуюся половину)
const FINISH_MS = 2600;
const easeSine = k => -(Math.cos(Math.PI * k) - 1) / 2;
let shown = 0, target = 0, running = false, tween = null;
function tick(now) {
  if (tween) {
    const k = clamp((now - tween.start) / tween.dur);
    shown = tween.from + (1 - tween.from) * easeSine(k);
    if (k === 1) tween = null;
  } else {
    const d = target - shown;
    shown = Math.abs(d) < .0005 ? target : shown + d * .08;
  }
  renderHero(shown);
  running = !!tween || shown !== target;
  if (running) requestAnimationFrame(tick);
}
let userScrolled = false;           // доводка — только после того, как человек сам начал листать
['wheel', 'touchmove', 'keydown', 'pointerdown'].forEach(ev => addEventListener(ev, () => { userScrolled = true; }, { passive: true }));
const requestHero = () => {
  const p = scrollProgress();
  if (p >= AUTO_FINISH && userScrolled) {
    if (target !== 1) {               // запуск доводки
      target = 1;
      tween = { from: shown, start: performance.now(), dur: Math.max(900, FINISH_MS * (1 - shown) / (1 - AUTO_FINISH)) };
    }
  } else {
    tween = null;                      // пользователь вернулся назад — снова следуем за скроллом
    target = p;
  }
  if (!running) { running = true; requestAnimationFrame(tick); }
};
const heroFrame = () => renderHero(shown);   // перерисовать без изменения прогресса
addEventListener('scroll', requestHero, { passive: true });
addEventListener('resize', requestHero);
addEventListener('load', requestHero);
nav.addEventListener('transitionend', heroFrame); // шапка меняет высоту — подровнять заголовок
addEventListener('resize', heroFrame);
heroFrame();
requestHero();

// первый экран: наведение на предмет → он приближается, рисуется стрелка, появляется подпись
const stage = document.getElementById('stage');
const setActive = key => key ? (stage.dataset.active = key) : delete stage.dataset.active;
let pointer = 'mouse';
addEventListener('pointerdown', e => { pointer = e.pointerType; }, { capture: true });

stage.querySelectorAll('.item').forEach(el => {
  const key = el.dataset.item;
  const hit = el.querySelector('.hit');        // зона по контуру предмета
  hit.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') setActive(key); });
  hit.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && stage.dataset.active === key) setActive(null); });
  el.addEventListener('focus', () => { if (el.matches(':focus-visible')) setActive(key); }); // только с клавиатуры
  el.addEventListener('blur', () => setActive(null));
  // на телефоне — по тапу (повторный тап закрывает)
  hit.addEventListener('click', e => {
    if (pointer === 'mouse') return;
    e.stopPropagation();
    setActive(stage.dataset.active === key ? null : key);
  });
});
document.addEventListener('click', () => { if (pointer !== 'mouse') setActive(null); });

// ===== отзывы: бесконечная лента =====
// копии отзывов слева и справа; когда уезжаем в копию — незаметно перескакиваем в оригинал
const track = document.getElementById('rvTrack');
const originals = [...track.children];
const mkClone = el => { const c = el.cloneNode(true); c.setAttribute('aria-hidden', 'true'); return c; };
track.prepend(...originals.map(mkClone));
track.append(...originals.map(mkClone));

const setWidth = () => originals[0].offsetLeft - track.children[0].offsetLeft;   // ширина одного набора
const stepWidth = () => originals[1].offsetLeft - originals[0].offsetLeft;        // один отзыв + отступ
const jumpTo = x => { track.style.scrollSnapType = 'none'; track.scrollLeft = x; track.offsetWidth; track.style.scrollSnapType = ''; };
const recenter = () => {
  const w = setWidth(), x = track.scrollLeft;
  if (x < w * .5) jumpTo(x + w);
  else if (x > w * 1.5) jumpTo(x - w);
};
const startPos = () => jumpTo(setWidth());
startPos();
addEventListener('load', startPos);
addEventListener('resize', startPos);

let settle;
if ('onscrollend' in window) track.addEventListener('scrollend', recenter);
else track.addEventListener('scroll', () => { clearTimeout(settle); settle = setTimeout(recenter, 140); }, { passive: true });

const go = dir => track.scrollBy({ left: stepWidth() * dir, behavior: 'smooth' });
document.querySelectorAll('.rv-nav button').forEach(b => b.addEventListener('click', () => { go(Number(b.dataset.dir)); restartAuto(); }));

// лента сама листается по кругу; пауза, пока курсор или палец на ней
let auto;
const AUTO_OK = !matchMedia('(prefers-reduced-motion: reduce)').matches;
const restartAuto = () => { clearInterval(auto); if (AUTO_OK) auto = setInterval(() => go(1), 4500); };
const stopAuto = () => clearInterval(auto);
track.addEventListener('pointerenter', stopAuto);
track.addEventListener('pointerleave', restartAuto);
track.addEventListener('touchstart', stopAuto, { passive: true });
track.addEventListener('touchend', restartAuto, { passive: true });
document.addEventListener('visibilitychange', () => document.hidden ? stopAuto() : restartAuto());
restartAuto();

// ===== остаток наборов: число из stock.json, полоска заполняется при появлении на экране =====
(() => {
  const box = document.getElementById('stock');
  if (!box) return;
  const fill = document.getElementById('stockFill'), bar = box.querySelector('.stock-bar');
  const nf = n => n.toLocaleString('ru-RU').replace(/\s/g, '\u00a0');
  // контрольные точки (доля остатка → цвет), между ними — плавный переход
  const STOPS = [[0.2, [196, 12, 28]], [0.5, [229, 51, 42]], [0.75, [255, 122, 46]], [1, [255, 207, 61]]];
  const colorAt = f => {
    if (f <= STOPS[0][0]) return STOPS[0][1];
    for (let i = 1; i < STOPS.length; i++) {
      const [f1, c1] = STOPS[i], [f0, c0] = STOPS[i - 1];
      if (f <= f1) { const k = (f - f0) / (f1 - f0); return c0.map((v, j) => Math.round(v + (c1[j] - v) * k)); }
    }
    return STOPS[STOPS.length - 1][1];
  };
  let total = +box.dataset.total || 2500, left = +box.dataset.left, shown = false;
  const render = () => {
    left = Math.max(0, Math.min(total, left));
    const f = total ? left / total : 0;
    box.style.setProperty('--sc', `rgb(${colorAt(f).join(',')})`);
    document.getElementById('stockLeft').textContent = nf(left);
    document.getElementById('stockTotal').textContent = nf(total);
    bar.setAttribute('aria-valuemax', total); bar.setAttribute('aria-valuenow', left);
    if (shown) fill.style.setProperty('--w', (f * 100).toFixed(2) + '%');
  };
  render();
  new IntersectionObserver((es, io) => {
    if (es.some(e => e.isIntersecting)) { shown = true; render(); io.disconnect(); }
  }, { threshold: 0.3 }).observe(bar);
  // живой остаток с сервера заказов; если он недоступен — запасной stock.json
  fetch('/api/config', { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
    .then(c => c && Number.isFinite(+c.free) && +c.stock_total > 0 ? { total: +c.stock_total, left: +c.free } : null)
    .catch(() => null)
    .then(d => d || fetch('stock.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null))
    .then(d => {
    if (!d) return;
    if (Number.isFinite(+d.total) && +d.total > 0) total = +d.total;
    if (Number.isFinite(+d.left)) left = +d.left;
    const test = new URLSearchParams(location.search).get('stock');   // ?stock=1200 — только посмотреть цвет
    if (test !== null && Number.isFinite(+test)) left = +test;
    render();
  }).catch(() => {});
})();

'use strict';
// Оформление заказа: окно с формой → /api/order (сервер заказов на этом же домене) → оплата ЮKassa.
// Пункт выдачи выбирается на отдельном экране с картой (MapLibre + OpenFreeMap, библиотека лежит в vendor/
// и грузится только при открытии карты). Пункты Ozon — с нашего сервера (/api/pvz), с координатами.
// Пока продажи не открыты (config.open = false), кнопка «Купить» ведёт на /delivery.html (её href).
// Пробный заказ: /skazka/?shoptest=<код> — открывает окно, даже пока продажи закрыты.
(function () {
  const $ = id => document.getElementById(id);
  const rub = n => n == null ? '—' : Math.round(n).toLocaleString('ru-RU') + ' ₽';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TEST = new URLSearchParams(location.search).get('shoptest') || '';
  const NAMES = { cdek: 'СДЭК', ozon: 'Ozon', test: 'Самовывоз (тест)' };
  const POPULAR = ['Москва', 'Санкт-Петербург', 'Казань', 'Екатеринбург', 'Новосибирск', 'Краснодар', 'Нижний Новгород'];
  // OpenFreeMap — через наш домен (/mt/ → tiles.openfreemap.org): у части российских провайдеров Cloudflare тормозит
  const OFM = 'https://tiles.openfreemap.org/', MT = location.origin + '/mt/';
  const MAP_STYLE = MT + 'styles/dark';   // тёмная карта — в тон сайту
  const MOBILE = () => matchMedia('(max-width:760px)').matches;

  let CFG = null;
  const S = { service: null, city: null, pvz: null, ship: null };
  const dlg = $('orderDlg');

  // Ошибку, которую увидел покупатель, отправляем на сервер (видно в «Оке»). Без персональных данных.
  function report(where, msg) {
    try {
      const body = JSON.stringify({ where, msg: String(msg || '').slice(0, 200), online: navigator.onLine });
      navigator.sendBeacon('/api/clienterr', new Blob([body], { type: 'application/json' }));
    } catch (e) { /* не мешаем покупателю */ }
  }

  // Настройки магазина: до трёх попыток — один сбой сети не должен ломать кнопку «Купить».
  async function loadCfg() {
    for (let i = 0; ; i++) {
      try {
        const r = await fetch('/api/config', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return await r.json();
      } catch (e) {
        if (i >= 2) { report('config', e.message); throw e; }
        await new Promise(z => setTimeout(z, 700 * (i + 1)));
      }
    }
  }
  const selling = c => !!(c && c.price && (c.open || TEST));
  let setupDone = false;
  function setup() {
    if (setupDone) return;
    setupDone = true;
    const services = CFG.services || [];
    $('odShip').innerHTML = services.map((s, i) =>
      `<label class="od-opt"><input type="radio" name="odService" value="${s}"${i ? '' : ' checked'}> ${NAMES[s] || s}</label>`).join('');
    $('odShip').hidden = services.length < 2;
    $('odFree').hidden = !CFG.ship_free;
    $('odTrustFree').hidden = !CFG.ship_free;
    document.querySelectorAll('input[name=odService]').forEach(r => r.addEventListener('change', setService));
    setService();
  }
  function start() {
    return loadCfg().then(c => { CFG = c; if (selling(c)) setup(); return c; });
  }
  let ready = start();

  // Кнопка «Купить» перехватывается сразу, не дожидаясь настроек: раньше клик до их загрузки
  // (или при сбое запроса) уводил покупателя на страницу «Доставка и оплата».
  document.querySelectorAll('[data-buy]').forEach(a => a.addEventListener('click', async e => {
    e.preventDefault();
    const lbl = a.querySelector('.btn-label'), text = lbl ? lbl.textContent : '';
    if (a.dataset.busy) return;
    a.dataset.busy = '1';
    if (lbl && !CFG) lbl.textContent = 'Загрузка…';
    let c = await ready.catch(() => null);
    if (!c) { ready = start(); c = await ready.catch(() => null); }
    delete a.dataset.busy;
    if (lbl) lbl.textContent = text;
    if (!c) {
      if (lbl) { lbl.textContent = 'Нет связи — нажмите ещё раз'; setTimeout(() => { lbl.textContent = text; }, 4000); }
      return;
    }
    if (!selling(c)) { location.href = a.getAttribute('href'); return; }
    open();
  }));

  function init() {
    ready.then(c => { if (selling(c) && TEST) open(); }).catch(() => {});
  }

  function open() {
    if (!CFG.available) { $('odErr').textContent = 'Сейчас все наборы разобраны'; $('odPay').disabled = true; }
    recalc();
    dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
  }
  $('odClose').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('cancel', e => { if (!$('odMapV').hidden) { e.preventDefault(); closeMap(); } });
  dlg.addEventListener('close', closeMap);

  function setService() {
    S.service = (document.querySelector('input[name=odService]:checked') || {}).value;
    S.city = S.pvz = S.ship = null;
    const test = S.service === 'test';
    $('odPick').hidden = test;
    if (test) {
      S.city = { code: TEST, name: 'Тест' };
      fetch(`/api/pvz?service=test&city=${encodeURIComponent(TEST)}`).then(r => r.json())
        .then(r => { S.pvz = (r.points || [])[0] || null; quote(); }).catch(() => {});
    }
    renderPick(); recalc();
  }

  function qty(d) {
    const q = Math.min(CFG.max_qty || 5, Math.max(1, (+$('odQty').value || 1) + d));
    if (q === +$('odQty').value) return;
    $('odQty').value = q; S.ship = null; quote();
  }
  // телефон: сразу «+7», дальше — «+7 999 123-45-67»; 8 или 7 в начале (вставка из контактов) убираем
  function fmtPhone(v) {
    v = v.trim();
    const at = v.indexOf('+7');
    if (at > 0 && /^\d+$/.test(v.slice(0, at))) v = '+7' + v.slice(at + 2) + v.slice(0, at);
    let d = (v.startsWith('+7') ? v.slice(2) : v).replace(/\D/g, '');
    if (d.length >= 11 && /^[78]/.test(d) || !v.startsWith('+7') && /^8/.test(d)) d = d.slice(1);
    d = d.slice(0, 10);
    return '+7 ' + d.slice(0, 3) + (d.length > 3 ? ' ' + d.slice(3, 6) : '') + (d.length > 6 ? '-' + d.slice(6, 8) : '') + (d.length > 8 ? '-' + d.slice(8, 10) : '');
  }
  const ph = $('odPhone');
  // курсор — строго после «+7 », иначе первая цифра встаёт перед «+7» и номер портится
  const toEnd = () => { const n = ph.value.length; try { ph.setSelectionRange(n, n); } catch (e) { /* старые браузеры */ } };
  ph.addEventListener('focus', () => { if (!ph.value) { ph.value = '+7 '; toEnd(); requestAnimationFrame(toEnd); } });
  ph.addEventListener('blur', () => { if (ph.value.replace(/\D/g, '').length <= 1) ph.value = ''; });
  ph.addEventListener('input', () => { ph.value = fmtPhone(ph.value); });
  $('odMinus').addEventListener('click', () => qty(-1));
  $('odPlus').addEventListener('click', () => qty(1));

  const freeTag = days => `<span class="is-free">Бесплатно</span>${days ? ' · ' + esc(days) : ''}`;
  function recalc() {
    const q = +$('odQty').value || 1, goods = CFG.price * q;
    $('odGoods').textContent = rub(goods);
    if (S.ship) $('odShipSum').innerHTML = S.ship.cost ? rub(S.ship.cost) + (S.ship.days ? ' · ' + esc(S.ship.days) : '') : freeTag(S.ship.days);
    else $('odShipSum').innerHTML = CFG.ship_free ? freeTag('') : 'после выбора пункта';
    $('odTotal').textContent = S.ship ? rub(goods + S.ship.cost) : CFG.ship_free ? rub(goods) : rub(goods) + ' + доставка';
    payLabel();
    const max = CFG.max_qty || 5;
    $('odLeft').textContent = q >= max ? `не больше ${max} в одни руки`
      : CFG.free != null && CFG.stock_total ? `осталось ${CFG.free.toLocaleString('ru-RU')} из ${CFG.stock_total.toLocaleString('ru-RU')}` : '';
    $('odMinus').disabled = q <= 1; $('odPlus').disabled = q >= max;
  }
  // на кнопке — сумма к оплате
  function payLabel() {
    const q = +$('odQty').value || 1, goods = CFG.price * q;
    const sum = S.ship ? goods + S.ship.cost : goods;
    $('odPay').querySelector('.btn-label').textContent = 'Оплатить ' + rub(sum) + (!S.ship && !CFG.ship_free ? ' + доставка' : '');
  }

  // ── проверка полей прямо у поля: красная рамка и подсказка под ним, зелёная галочка — если всё верно ──
  const CHECKS = {
    odName: v => v.trim().length >= 3 ? '' : 'Укажите имя и фамилию получателя',
    // только мобильный: +7 9XX… — Ozon выдаёт посылку по SMS-коду; «+7 999 999-99-99» и подобные отсекаем
    odPhone: v => {
      const d = v.replace(/\D/g, '').replace(/^[78](?=\d{10}$)/, '');
      if (d.length < 10) return 'Введите номер полностью: +7 и 10 цифр';
      if (d[0] !== '9') return 'Нужен мобильный номер — он начинается с +7 9…';
      if (/^9(\d)\1{8}$/.test(d) || /^9(0{9}|123456789)$/.test(d)) return 'Проверьте номер — похоже, он ненастоящий';
      return '';
    },
    odEmail: v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim()) ? '' : 'Проверьте e-mail — на него придёт чек',
  };
  function mark(id, force) {
    const el = $(id), f = el.closest('.od-f'), h = f.querySelector('.od-fh');
    const v = el.value, msg = CHECKS[id](v);
    const empty = !v.trim() || (id === 'odPhone' && v.replace(/\D/g, '').length <= 1);
    f.classList.toggle('is-ok', !msg);
    const bad = !!msg && (force || !empty);
    f.classList.toggle('is-bad', bad);
    h.textContent = bad ? msg : h.dataset.hint;
    return !msg;
  }
  Object.keys(CHECKS).forEach(id => {
    const el = $(id);
    el.addEventListener('blur', () => mark(id, false));
    el.addEventListener('input', () => {
      const f = el.closest('.od-f');
      if (f.classList.contains('is-bad')) mark(id, false);          // исправляет — сразу снимаем ошибку
      else if (!CHECKS[id](el.value)) f.classList.add('is-ok');      // дописал верно — сразу галочка
      else f.classList.remove('is-ok');
    });
  });
  ['odAgree', 'odAdult'].forEach(id => $(id).addEventListener('change', () => {
    if ($(id).checked) { $(id + 'L').classList.remove('is-bad'); if (/оферт|18 лет/.test($('odErr').textContent)) $('odErr').textContent = ''; }
  }));

  function pvzMeta(p, ship) {
    return [p.work_time, p.note, ship && ship.days ? 'доставка ' + ship.days : ''].filter(Boolean).join(' · ');
  }
  function renderPick() {
    const b = $('odPick');
    if (S.pvz && S.service !== 'test') {
      $('odPickT').innerHTML = `<b>${esc(S.pvz.address)}</b><small>${esc(S.city.name)} · ${esc(pvzMeta(S.pvz, S.ship))}</small>`;
      b.querySelector('.od-pick-a').textContent = 'Изменить';
      b.classList.add('is-set'); b.classList.remove('is-bad');
    } else {
      $('odPickT').innerHTML = '<b>Выбрать пункт выдачи Ozon</b><small>Более 90 000 пунктов по России · на карте или списком</small>';
      b.querySelector('.od-pick-a').textContent = '›';
      b.classList.remove('is-set');
    }
  }

  async function fetchQuote(p, city) {
    const url = `/api/quote?service=${S.service}&city=${encodeURIComponent((city || S.city).code)}` +
      `&pvz=${encodeURIComponent(p.code)}&qty=${+$('odQty').value || 1}`;
    let r;
    for (let i = 0; ; i++) {                     // сбой сети (VPN, мобильный интернет) — ещё две попытки
      try { r = await (await fetch(url)).json(); break; }
      catch (e) { if (i >= 2) throw new Error('нет связи с сайтом — проверьте интернет и попробуйте ещё раз'); await new Promise(z => setTimeout(z, 800 * (i + 1))); }
    }
    if (r.error) throw new Error(r.error);
    return r;
  }
  let quoteSeq = 0;
  async function quote() {
    recalc();
    if (!S.city || !S.pvz) return;
    const my = ++quoteSeq;                         // быстрые клики «+/−»: применяем только последний ответ
    $('odShipSum').textContent = '…'; $('odErr').textContent = '';
    let ship = null, err = '';
    try { ship = await fetchQuote(S.pvz); } catch (e) { err = 'Не удалось рассчитать доставку: ' + e.message; report('quote', e.message); }
    if (my !== quoteSeq) return;
    S.ship = ship; $('odErr').textContent = err;
    renderPick(); recalc();
  }

  // ═════════════ экран выбора пункта на карте ═════════════
  const M = { map: null, ready: null, ok: false, pts: [], flt: [], words: null, city: null, sel: -1, selShip: null, q: 0, me: null, meMarker: null };

  $('odPick').addEventListener('click', openMap);
  $('odBack').addEventListener('click', closeMap);

  function openMap() {
    $('odForm').hidden = true; $('odMapV').hidden = false; dlg.classList.add('od--map');
    $('odErr').textContent = '';
    ensureMap();
    if (M.map) requestAnimationFrame(() => M.map.resize());
    if (S.city && M.city !== S.city.code) setCity(S.city);
    else if (!M.pts.length) showStart();
    if (S.pvz && M.city === (S.city || {}).code) { const i = M.pts.findIndex(p => p.code === S.pvz.code); if (i >= 0) select(i, true); }
    if (!MOBILE() && !M.pts.length) $('odCity').focus();
  }
  function closeMap() {
    if ($('odMapV').hidden) return;
    $('odMapV').hidden = true; $('odForm').hidden = false; dlg.classList.remove('od--map');
    $('odCities').hidden = true;
  }

  function showStart() {
    $('odChips').innerHTML = POPULAR.map(c => `<button type="button" data-c="${esc(c)}">${esc(c)}</button>`).join('');
    $('odLHead').textContent = '';
    $('odList').innerHTML = '<div class="od-empty">Введите город или нажмите «Рядом» — покажем ближайшие пункты выдачи Ozon. Доставка в любой пункт бесплатная.</div>';
  }
  $('odChips').addEventListener('click', async e => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    try {
      const r = await (await fetch(`/api/cities?service=${S.service}&q=${encodeURIComponent(b.dataset.c)}`)).json();
      const c = (r.cities || []).find(x => x.name === b.dataset.c) || (r.cities || [])[0];
      if (c) setCity(c);
    } catch (e2) { /* сеть */ }
  });

  // библиотека карты — лениво, при первом открытии
  function loadLib() {
    if (window.maplibregl) return Promise.resolve();
    return new Promise((res, rej) => {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'vendor/maplibre/maplibre-gl.css'; document.head.appendChild(l);
      const s = document.createElement('script'); s.src = 'vendor/maplibre/maplibre-gl.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s);
    });
  }

  function ensureMap() {
    if (M.ready) return M.ready;
    const box = $('odMapEl');
    box.innerHTML = '<div class="od-mload">Загружаем карту…</div>';
    M.ready = loadLib().then(() => new Promise((res, rej) => {
      box.innerHTML = '';
      const map = new maplibregl.Map({ container: box, style: MAP_STYLE, bounds: [[30, 43], [135, 69]], fitBoundsOptions: { padding: 10 }, minZoom: 1, maxZoom: 18,
        dragRotate: false, pitchWithRotate: false, attributionControl: { compact: true },
        transformRequest: url => (url.startsWith(OFM) ? { url: MT + url.slice(OFM.length) } : { url }) });
      map.touchZoomRotate.disableRotation();
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      const t = setTimeout(() => rej(new Error('timeout')), 15000);
      map.on('load', () => {
        clearTimeout(t);
        // подписи только по-русски (в стиле по умолчанию — «Kazan / Казань»)
        for (const l of map.getStyle().layers) {
          const tf = l.type === 'symbol' && l.layout && l.layout['text-field'];
          if (tf && JSON.stringify(tf).includes('name')) map.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:ru'], ['get', 'name']]);
        }
        // тёмная карта в тон сайту: фон и вода с винным оттенком
        const tint = { background: ['background-color', '#170b0e'], water: ['fill-color', '#24121a'] };
        for (const id in tint) if (map.getLayer(id)) map.setPaintProperty(id, tint[id][0], tint[id][1]);
        map.addSource('pvz', { type: 'geojson', data: geo([]), cluster: true, clusterRadius: 46, clusterMaxZoom: 15 });
        map.addLayer({ id: 'cl', type: 'circle', source: 'pvz', filter: ['has', 'point_count'], paint: {
          'circle-color': '#ff8a3d', 'circle-stroke-color': 'rgba(255,210,150,.55)', 'circle-stroke-width': 4,
          'circle-radius': ['step', ['get', 'point_count'], 15, 10, 18, 50, 22, 200, 27] } });
        map.addLayer({ id: 'cl-n', type: 'symbol', source: 'pvz', filter: ['has', 'point_count'], layout: {
          'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-allow-overlap': true },
          paint: { 'text-color': '#1d0609' } });
        map.addLayer({ id: 'pt', type: 'circle', source: 'pvz', filter: ['!', ['has', 'point_count']], paint: {
          'circle-color': '#ff8a3d', 'circle-radius': 7, 'circle-stroke-color': '#1d0609', 'circle-stroke-width': 2 } });
        map.addLayer({ id: 'pt-sel', type: 'circle', source: 'pvz', filter: ['==', ['get', 'i'], -1], paint: {
          'circle-color': '#ffc860', 'circle-radius': 12, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3.5 } });
        map.on('click', 'cl', async e => {
          const f = e.features[0];
          try {
            const z = await map.getSource('pvz').getClusterExpansionZoom(f.properties.cluster_id);
            map.easeTo({ center: f.geometry.coordinates, zoom: Math.min(z + 0.3, 17) });
          } catch (e2) { map.easeTo({ center: f.geometry.coordinates, zoom: map.getZoom() + 2 }); }
        });
        map.on('click', 'pt', e => select(e.features[0].properties.i, false));
        for (const id of ['cl', 'pt']) {
          map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
          map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
        }
        map.on('moveend', renderList);
        M.map = map; M.ok = true; res(map);
        if (M.pts.length) showPts(true);
      });
    })).catch(() => {
      // без карты тоже можно: остаётся список пунктов
      M.ok = false; box.innerHTML = '<div class="od-mload">Карта не загрузилась — выберите пункт из списка</div>';
      renderList();
    });
    return M.ready;
  }

  const geo = idx => ({ type: 'FeatureCollection', features: idx.filter(i => M.pts[i].lat != null).map(i => (
    { type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: [M.pts[i].lon, M.pts[i].lat] } })) });

  // поиск по адресу внутри города: каждое слово запроса — начало какого-то слова адреса («твер 9» → «Тверская улица, 9»)
  const norm = t => t.toLowerCase().replace(/ё/g, 'е').split(/[^0-9a-zа-я]+/).filter(Boolean);
  const SKIP = new Set(['ул', 'улица', 'д', 'дом', 'пр', 'просп', 'проспект', 'пер', 'переулок', 'стр', 'строение', 'к', 'корп', 'корпус', 'ш', 'шоссе', 'б', 'р', 'бул', 'бульвар', 'пл', 'площадь']);
  function shown() {
    const all = M.pts.map((p, i) => i);
    if (!M.flt.length) return all;
    if (!M.words) M.words = M.pts.map(p => norm(p.address));
    return all.filter(i => M.flt.every(t => M.words[i].some(w => w.startsWith(t))));
  }
  let fltT = null;
  $('odStreet').addEventListener('input', () => {
    clearTimeout(fltT);
    fltT = setTimeout(() => {
      M.flt = norm($('odStreet').value).filter(t => !SKIP.has(t));
      if (M.ok) showPts(true); else renderList();
    }, 150);
  });

  async function setCity(c, center) {
    M.city = c.code; M.cityObj = c; M.pts = []; M.words = null; M.flt = []; M.sel = -1; $('odCard').hidden = true;
    $('odStreet').value = ''; $('odFltBox').hidden = true;
    $('odCity').value = c.name; $('odCities').hidden = true; $('odChips').innerHTML = '';
    $('odLHead').textContent = ''; $('odList').innerHTML = '<div class="od-empty">Загружаем пункты выдачи…</div>';
    try {
      const r = await (await fetch(`/api/pvz?service=${S.service}&city=${encodeURIComponent(c.code)}`)).json();
      if (M.city !== c.code) return;
      M.pts = r.points || [];
      $('odFltBox').hidden = !M.pts.length;
      if (!M.pts.length) { $('odList').innerHTML = `<div class="od-empty">${esc(r.error || 'В этом городе пока нет пунктов Ozon. Попробуйте соседний город.')}</div>`; }
    } catch (e) { report('pvz', e.message); $('odList').innerHTML = '<div class="od-empty">Не удалось загрузить пункты, попробуйте ещё раз</div>'; return; }
    if (M.ok) showPts(!center, center); else renderList();
  }

  function showPts(fit, center) {
    const map = M.map;
    const idx = shown();
    map.getSource('pvz').setData(geo(idx));
    map.setFilter('pt-sel', ['==', ['get', 'i'], M.sel]);
    if (center) { map.jumpTo({ center, zoom: 14 }); }
    else if (fit) {
      const ll = idx.map(i => M.pts[i]).filter(p => p.lat != null);
      if (!ll.length) return renderList();
      if (ll.length < 3) { map.easeTo({ center: [ll[0].lon, ll[0].lat], zoom: 16.5, duration: 400 }); return renderList(); }
      // границы по 2–98 перцентилю, чтобы один дальний пункт не уменьшал карту
      const la = ll.map(p => p.lat).sort((a, b) => a - b), lo = ll.map(p => p.lon).sort((a, b) => a - b);
      const k = Math.floor(ll.length * 0.02), m = ll.length - 1 - k;
      map.fitBounds([[lo[k], la[k]], [lo[m], la[m]]], { padding: 50, maxZoom: M.flt.length ? 16 : 14, duration: M.flt.length ? 400 : 0 });
    }
    renderList();
  }

  function dist(a, b) {  // км
    const r = Math.PI / 180, x = (b.lon - a.lon) * Math.cos((a.lat + b.lat) / 2 * r), y = b.lat - a.lat;
    return Math.sqrt(x * x + y * y) * 111.2;
  }
  const km = d => d < 1 ? Math.round(d * 1000 / 10) * 10 + ' м' : d.toFixed(d < 10 ? 1 : 0).replace('.', ',') + ' км';

  function renderList() {
    if (!M.pts.length) return;
    let vis = shown(), ref = null, near = false;
    const flt = M.flt.length > 0;
    if (M.ok) {
      const b = M.map.getBounds();
      if (!flt) vis = vis.filter(i => M.pts[i].lat != null && b.contains([M.pts[i].lon, M.pts[i].lat]));
      const c = M.map.getCenter();
      near = !!(M.me && b.contains([M.me.lon, M.me.lat]));
      ref = near ? M.me : { lat: c.lat, lon: c.lng };
      vis.sort((x, y) => dist(ref, M.pts[x]) - dist(ref, M.pts[y]));
    }
    const n = vis.length;
    const word = `${n.toLocaleString('ru-RU')} ${plural(n, 'пункт', 'пункта', 'пунктов')}`;
    $('odLHead').textContent = flt ? (n ? `Нашли ${word}` : '') : !M.ok ? `${word} в городе` :
      n ? `${word} на карте${near ? ' · ближайшие к вам' : ''}` : '';
    if (!n) {
      $('odList').innerHTML = flt ? '<div class="od-empty">По такому адресу пунктов нет. Проверьте название улицы или найдите пункт на карте.</div>'
        : '<div class="od-empty">Здесь нет пунктов — отдалите или передвиньте карту</div>';
      return;
    }
    $('odList').innerHTML = vis.slice(0, 80).map(i => {
      const p = M.pts[i];
      const d = near && p.lat != null ? `<em>${km(dist(M.me, p))}</em>` : '';
      return `<button type="button" class="od-it${i === M.sel ? ' is-sel' : ''}" data-i="${i}"><b>${esc(p.address)}</b>` +
        `<small>${d}${p.work_time ? `<span>${esc(p.work_time)}</span>` : ''}${p.note ? `<span>${esc(p.note)}</span>` : ''}</small></button>`;
    }).join('') + (n > 80 ? `<div class="od-empty">${flt ? 'Уточните адрес — например, добавьте номер дома' : 'Приблизьте карту, чтобы увидеть остальные'}</div>` : '');
  }
  const plural = (n, a, b, c) => { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; };

  $('odList').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) select(+b.dataset.i, true); });

  async function select(i, fly) {
    const p = M.pts[i]; if (!p) return;
    M.sel = i; M.selShip = null;
    if (M.ok) {
      M.map.setFilter('pt-sel', ['==', ['get', 'i'], i]);
      if (fly && p.lat != null) M.map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(M.map.getZoom(), 15), duration: 500 });
    }
    document.querySelectorAll('.od-it.is-sel').forEach(x => x.classList.remove('is-sel'));
    const li = document.querySelector(`.od-it[data-i="${i}"]`); if (li) li.classList.add('is-sel');
    const card = $('odCard');
    const meta = [p.work_time && esc(p.work_time), p.note && esc(p.note)].filter(Boolean).map(x => `<span>${x}</span>`).join('');
    card.innerHTML = `<button type="button" class="od-cx" aria-label="Закрыть">×</button><h4>${esc(p.address)}</h4>` +
      `<p>Пункт выдачи Ozon · ${esc(M.cityObj.name)}</p><div class="od-cmeta">${meta}<span id="odCShip">считаем доставку…</span></div>` +
      `<button type="button" class="od-take" id="odTake" disabled>Заберу отсюда</button>`;
    card.hidden = false;
    if (!M.ok) card.scrollIntoView({ block: 'nearest' });
    const q = ++M.q;
    try {
      const r = await fetchQuote(p, M.cityObj);
      if (q !== M.q) return;
      M.selShip = r;
      $('odCShip').innerHTML = (r.cost ? 'Доставка ' + rub(r.cost) : '<span class="ok">Доставка бесплатно</span>') + (r.days ? ` · ${esc(r.days)}` : '');
      $('odTake').disabled = false;
    } catch (e) {
      if (q !== M.q) return;
      $('odCShip').textContent = 'Сюда доставить не получится: ' + e.message;
      report('select', e.message);
    }
  }
  $('odCard').addEventListener('click', e => {
    if (e.target.closest('.od-cx')) {
      $('odCard').hidden = true; M.sel = -1; if (M.ok) M.map.setFilter('pt-sel', ['==', ['get', 'i'], -1]);
      document.querySelectorAll('.od-it.is-sel').forEach(x => x.classList.remove('is-sel'));
    } else if (e.target.closest('#odTake') && M.selShip) {
      S.city = M.cityObj; S.pvz = M.pts[M.sel]; S.ship = M.selShip;
      closeMap(); renderPick(); recalc();
      $('odPick').scrollIntoView({ block: 'nearest' });
    }
  });

  // ── «Рядом со мной» ──
  function geoMsg(t) {
    $('odLHead').textContent = '';
    const old = $('odGeoMsg'); if (old) old.remove();
    if (!M.pts.length) $('odList').innerHTML = '';
    $('odList').insertAdjacentHTML('afterbegin', `<div class="od-empty od-warn" id="odGeoMsg">${esc(t)}</div>`);
    (M.pts.length ? $('odStreet') : $('odCity')).focus();
  }
  $('odGeo').addEventListener('click', () => {
    const b = $('odGeo');
    if (!navigator.geolocation) { $('odLHead').textContent = 'Браузер не умеет определять местоположение — введите город'; return; }
    b.classList.add('is-busy');
    navigator.geolocation.getCurrentPosition(async pos => {
      M.me = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      try {
        await ensureMap();
        if (M.ok) {
          if (!M.meMarker) { const el = document.createElement('div'); el.className = 'od-me'; M.meMarker = new maplibregl.Marker({ element: el }); }
          M.meMarker.setLngLat([M.me.lon, M.me.lat]).addTo(M.map);
        }
        const r = await (await fetch(`/api/pvz/near?service=${S.service}&lat=${M.me.lat}&lon=${M.me.lon}`)).json();
        if (!r.city) { $('odLHead').textContent = 'Рядом с вами пунктов не нашли — введите город'; return; }
        if (r.city.code !== M.city) await setCity(r.city, [M.me.lon, M.me.lat]);
        else if (M.ok) M.map.easeTo({ center: [M.me.lon, M.me.lat], zoom: 14 });
        else renderList();
      } catch (e) { $('odLHead').textContent = 'Не получилось — введите город'; }
      finally { b.classList.remove('is-busy'); }
    }, err => {
      b.classList.remove('is-busy');
      geoMsg(err && err.code === 1
        ? 'Определение местоположения выключено в браузере или в настройках устройства. Введите город и улицу — пункты найдутся сразу.'
        : 'Не удалось определить местоположение. Введите город и улицу — пункты найдутся сразу.');
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
  });

  // ── поиск города ──
  let cityT = null, cityItems = [];
  $('odCity').addEventListener('input', () => {
    clearTimeout(cityT);
    const q = $('odCity').value.trim();
    if (q.length < 2) { $('odCities').hidden = true; return; }
    cityT = setTimeout(async () => {
      try {
        const r = await (await fetch(`/api/cities?service=${S.service}&q=${encodeURIComponent(q)}`)).json();
        cityItems = r.cities || [];
        $('odCities').innerHTML = cityItems.length ? cityItems.map((c, i) =>
          `<div data-i="${i}">${esc(c.name)} <span>${esc(c.region || '')}</span></div>`).join('') : '<div class="od-none">Не нашли такой город</div>';
        $('odCities').hidden = false;
      } catch (e) { /* допечатает */ }
    }, 220);
  });
  $('odCity').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); if (cityItems[0] && !$('odCities').hidden) setCity(cityItems[0]); }
  });
  $('odCity').addEventListener('focus', () => { if (cityItems.length && $('odCity').value.trim().length >= 2) $('odCities').hidden = false; });
  $('odCities').addEventListener('click', e => {
    const el = e.target.closest('[data-i]'); if (el) { setCity(cityItems[+el.dataset.i]); $('odCity').blur(); }
  });
  document.addEventListener('click', e => { if (!e.target.closest('.od-city')) $('odCities').hidden = true; });

  // ═════════════ отправка ═════════════
  $('odForm').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('odErr'); err.textContent = '';
    const phone = $('odPhone').value.replace(/[^\d+]/g, '');
    // подсвечиваем сразу всё, что не так; общий текст — только для того, у чего нет своей подсказки
    const fields = Object.keys(CHECKS).filter(id => !mark(id, true));
    $('odPick').classList.toggle('is-bad', !(S.city && S.pvz));
    $('odAgreeL').classList.toggle('is-bad', !$('odAgree').checked);
    $('odAdultL').classList.toggle('is-bad', !$('odAdult').checked);
    const bad = [
      [S.city && S.pvz, 'Выберите пункт выдачи', 'odPick'],
      [S.ship, 'Дождитесь расчёта доставки'],
      [!fields.length, 'Проверьте отмеченные поля', fields[0]],
      [$('odAgree').checked, 'Подтвердите согласие с офертой и политикой'],
      [$('odAdult').checked, 'Подтвердите, что вам есть 18 лет'],
    ].find(c => !c[0]);
    if (bad) {
      err.textContent = bad[1];
      const el = bad[2] ? $(bad[2]) : err;
      if (bad[2]) el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const btn = $('odPay'); btn.disabled = true; btn.querySelector('.btn-label').textContent = 'Создаём заказ…';
    try {
      const r = await fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qty: +$('odQty').value || 1, name: $('odName').value.trim(), phone,
          email: $('odEmail').value.trim(), service: S.service, city_code: S.city.code, city_name: S.city.name,
          pvz_code: S.pvz.code, pvz_address: S.pvz.address, ship_quote: S.ship.token, website: $('odNx7').value, test: TEST || undefined }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.error) throw new Error(d.error || d.detail || ('Ошибка ' + r.status));
      location.href = d.payment_url;
    } catch (e2) {
      err.textContent = e2.message;
      report('order', e2.message);
      btn.disabled = false; payLabel();
    }
  });

  init();
})();

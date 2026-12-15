'use strict';
// Оформление заказа: окно с формой → /api/order (сервер заказов на этом же домене) → оплата ЮKassa.
// Пока продажи не открыты (config.open = false), кнопки «Купить» ведут на /delivery.html.
// Пробный заказ: /skazka/?shoptest=<код> — тестовый самовывоз без доставки.
(function () {
  const $ = id => document.getElementById(id);
  const rub = n => n == null ? '—' : Math.round(n).toLocaleString('ru-RU') + ' ₽';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TEST = new URLSearchParams(location.search).get('shoptest') || '';
  const NAMES = { cdek: 'СДЭК', ozon: 'Ozon', test: 'Самовывоз (тест)' };

  let CFG = null;
  const S = { service: null, city: null, pvz: null, ship: null, pvzList: [] };
  const dlg = $('orderDlg');

  async function init() {
    try { CFG = await (await fetch('/api/config', { cache: 'no-store' })).json(); } catch (e) { return; }
    if (!CFG || !CFG.price || !(CFG.open || TEST)) return;
    const services = TEST ? (CFG.services || []).concat('test') : (CFG.services || []);
    $('odShip').innerHTML = services.map((s, i) =>
      `<label class="od-opt"><input type="radio" name="odService" value="${s}"${i ? '' : ' checked'}> ${NAMES[s] || s}</label>`).join('');
    $('odShip').hidden = services.length < 2;
    document.querySelectorAll('input[name=odService]').forEach(r => r.addEventListener('change', setService));
    setService();
    document.querySelectorAll('[data-buy]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); open(); }));
    if (TEST) open();
  }

  function open() {
    if (!CFG.available) { $('odErr').textContent = 'Сейчас все наборы разобраны'; $('odPay').disabled = true; }
    recalc();
    dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
  }
  $('odClose').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

  function setService() {
    S.service = (document.querySelector('input[name=odService]:checked') || {}).value;
    S.city = S.pvz = S.ship = null; $('odCity').value = ''; resetPvz('Сначала выберите город');
    const test = S.service === 'test';
    $('odWhere').hidden = test;
    if (test) { S.city = { code: TEST, name: 'Тест' }; loadPvz(true); }
    recalc();
  }

  function qty(d) {
    const q = Math.min(CFG.max_qty || 5, Math.max(1, (+$('odQty').value || 1) + d));
    $('odQty').value = q; S.ship = null; quote();
  }
  $('odMinus').addEventListener('click', () => qty(-1));
  $('odPlus').addEventListener('click', () => qty(1));

  function recalc() {
    const q = +$('odQty').value || 1, goods = CFG.price * q;
    $('odGoods').textContent = rub(goods);
    $('odShipSum').textContent = S.ship ? (S.ship.cost ? rub(S.ship.cost) : 'бесплатно') + (S.ship.days ? ` · ${S.ship.days}` : '') : '—';
    $('odTotal').textContent = S.ship ? rub(goods + S.ship.cost) : rub(goods) + ' + доставка';
  }

  // ── город и пункт выдачи ──
  let cityT = null, cityItems = [];
  $('odCity').addEventListener('input', () => {
    S.city = S.pvz = S.ship = null; resetPvz('Сначала выберите город'); recalc();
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
    }, 250);
  });
  $('odCities').addEventListener('click', e => {
    const el = e.target.closest('[data-i]'); if (!el) return;
    S.city = cityItems[+el.dataset.i]; $('odCity').value = S.city.name; $('odCities').hidden = true; loadPvz();
  });

  async function loadPvz(auto) {
    resetPvz('Загружаем пункты выдачи…');
    try {
      const r = await (await fetch(`/api/pvz?service=${S.service}&city=${encodeURIComponent(S.city.code)}`)).json();
      S.pvzList = r.points || [];
      if (!S.pvzList.length) { resetPvz(r.error || 'В этом городе нет пунктов выдачи'); return; }
      const sel = $('odPvz');
      sel.innerHTML = '<option value="">Выберите пункт выдачи</option>' + S.pvzList.map((p, k) =>
        `<option value="${k}">${esc(p.address)}${p.type === 'POSTAMAT' ? ' (постамат)' : ''}</option>`).join('');
      sel.disabled = false;
      if (auto) { sel.value = '0'; pickPvz(); }
    } catch (e) { resetPvz('Не удалось загрузить пункты, попробуйте ещё раз'); }
  }
  function resetPvz(t) { const s = $('odPvz'); s.innerHTML = `<option value="">${esc(t)}</option>`; s.disabled = true; $('odPvzInfo').textContent = ''; }
  function pickPvz() {
    const p = S.pvzList[+$('odPvz').value];
    S.pvz = $('odPvz').value === '' ? null : p;
    $('odPvzInfo').textContent = p ? [p.work_time, p.note].filter(Boolean).join(' · ') : '';
    S.ship = null; quote();
  }
  $('odPvz').addEventListener('change', pickPvz);

  async function quote() {
    recalc();
    if (!S.city || !S.pvz) return;
    $('odShipSum').textContent = '…'; $('odErr').textContent = '';
    try {
      const r = await (await fetch(`/api/quote?service=${S.service}&city=${encodeURIComponent(S.city.code)}` +
        `&pvz=${encodeURIComponent(S.pvz.code)}&qty=${+$('odQty').value || 1}`)).json();
      if (r.error) throw new Error(r.error);
      S.ship = r;
    } catch (e) { S.ship = null; $('odErr').textContent = 'Не удалось рассчитать доставку: ' + e.message; }
    recalc();
  }

  // ── отправка ──
  $('odForm').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('odErr'); err.textContent = '';
    const phone = $('odPhone').value.replace(/[^\d+]/g, '');
    const bad = [
      [$('odName').value.trim().length >= 3, 'Укажите имя и фамилию получателя'],
      [/^(\+7|8|7)\d{10}$/.test(phone), 'Проверьте телефон: нужен российский номер'],
      [/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test($('odEmail').value.trim()), 'Проверьте e-mail — на него придёт чек'],
      [S.city && S.pvz, 'Выберите город и пункт выдачи'],
      [S.ship, 'Дождитесь расчёта доставки'],
      [$('odAgree').checked, 'Подтвердите согласие с офертой и политикой'],
      [$('odAdult').checked, 'Подтвердите, что вам есть 18 лет'],
    ].find(c => !c[0]);
    if (bad) { err.textContent = bad[1]; return; }
    const btn = $('odPay'); btn.disabled = true; btn.querySelector('.btn-label').textContent = 'Создаём заказ…';
    try {
      const r = await fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qty: +$('odQty').value || 1, name: $('odName').value.trim(), phone,
          email: $('odEmail').value.trim(), service: S.service, city_code: S.city.code, city_name: S.city.name,
          pvz_code: S.pvz.code, pvz_address: S.pvz.address, ship_quote: S.ship.token, website: $('odWeb').value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.error) throw new Error(d.error || d.detail || ('Ошибка ' + r.status));
      location.href = d.payment_url;
    } catch (e2) {
      err.textContent = e2.message;
      btn.disabled = false; btn.querySelector('.btn-label').textContent = 'Перейти к оплате';
    }
  });

  init();
})();

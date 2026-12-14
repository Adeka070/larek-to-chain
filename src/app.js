/* Интерфейс игры. Вся логика денег и остатков живёт в engine.js, здесь только отображение и действия игрока. */
(function () {
  'use strict';
  const E = window.Engine;
  const SAVE_KEY = 'larek-to-chain-save-v1';
  const $ = id => document.getElementById(id);
  const fmt = E.fmt;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let state;
  let ui = { tab: 'shop', store: 's1', opsPage: 0 };
  const PAGE = 50;
  const TYPE_NAMES = { sale: 'Продажа', purchase: 'Поставка', expense: 'Расход', withdraw: 'Забрал себе', invest: 'Вложение' };
  const SOURCE_NAMES = { manual: 'вручную', auto: 'авто', sim: 'симуляция' };

  // ---------- Сохранение ----------
  function save() {
    try { localStorage.setItem(SAVE_KEY, E.serialize(state)); }
    catch (e) { toast('Не удалось сохранить прогресс в браузере: ' + e.message + '. Скачайте сохранение через меню ⋯.', 'error'); }
  }
  function load() {
    let raw = null;
    try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { toast('Браузер не даёт сохранять прогресс: игра работает, но после перезагрузки начнётся заново.', 'error'); }
    if (!raw) return E.newGame(Date.now() % 1e9);
    try { return E.deserialize(raw); }
    catch (e) { toast('Сохранение не прочиталось (' + e.message + '). Начата новая игра.', 'error'); return E.newGame(Date.now() % 1e9); }
  }

  function toast(text, kind) {
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.textContent = text;
    const box = $('toasts');
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3500);
  }

  function act(result, okText) {
    if (!result.ok) { toast(result.error, 'error'); return false; }
    if (okText) toast(okText, 'good');
    save(); render();
    return true;
  }

  // ---------- Общие куски ----------
  function storeOptions(withAll, allLabel) {
    return (withAll ? '<option value="">' + (allLabel || 'Все точки') + '</option>' : '') +
      state.stores.map(s => '<option value="' + s.id + '">' + esc(s.name) + '</option>').join('');
  }
  function setOptions(sel, html) { const v = sel.value; sel.innerHTML = html; if ([...sel.options].some(o => o.value === v)) sel.value = v; }
  function itemsText(op) {
    return op.items.map(([pid, q, price]) => {
      const p = E.productById[pid];
      return p.emoji + ' ' + esc(p.name) + ' × ' + q + ' по ' + fmt(price);
    }).join('<br>');
  }
  function stockDelta(op) {
    if (op.type === 'purchase') return op.items.map(([pid, q]) => E.productById[pid].name + ' +' + q).join(', ');
    if (op.type === 'sale') return op.items.map(([pid, q]) => E.productById[pid].name + ' −' + q).join(', ');
    return 'остатки не меняются';
  }
  function storeName(id) { const s = E.storeById(state, id); return s ? s.name : '—'; }
  function lastDays(n) { return state.daily.slice(-n); }

  // ---------- Показатели ----------
  function renderKpis() {
    const { revenue } = E.totals(state);
    const to = state.day - 1, from = Math.max(1, to - 6);
    const rep7 = E.report(state, from, Math.max(from, to));
    const y = state.daily[state.daily.length - 1];
    const cards = [
      { cls: state.cash < 0 ? 'negative' : 'money', label: 'Деньги бизнеса', value: fmt(state.cash), note: state.cash < 0 ? 'касса в минусе, закупки закрыты' : 'в кассе всех точек' },
      { cls: 'owner', label: 'Забрано себе', value: fmt(state.ownerTaken), note: 'отдельно от кассы' },
      { label: 'Выручка за всё время', value: fmt(revenue), note: state.ops.length.toLocaleString('ru-RU') + ' операций' },
      { cls: rep7.profit < 0 ? 'negative' : '', label: 'Прибыль за 7 дней', value: fmt(rep7.profit), note: 'выручка − себестоимость − расходы' },
      { label: 'Покупателей вчера', value: y ? y.customers : '—', note: y ? 'продано ' + y.sold + ' шт.' : 'день ещё не прожит' },
      { cls: y && y.lost ? 'negative' : '', label: 'Упущено вчера', value: y ? y.lost + ' шт.' : '—', note: 'не было товара на полке' }
    ];
    $('kpis').innerHTML = cards.map(c => '<div class="kpi ' + (c.cls || '') + '"><div class="label">' + c.label + '</div><div class="value">' + c.value + '</div><div class="note">' + c.note + '</div></div>').join('');
    const st = E.STAGES[state.stage];
    $('stageIcon').textContent = st.icon;
    $('stageTitle').textContent = st.title + (state.stores.length > 1 ? ', ' + state.stores.length + ' точки' : '');
    $('dayNum').textContent = state.day;
  }

  // ---------- Магазин ----------
  function renderShop() {
    if (!E.storeById(state, ui.store)) ui.store = state.stores[0].id;
    const store = E.storeById(state, ui.store);
    $('storeSwitch').innerHTML = state.stores.map(s => '<button data-store="' + s.id + '" class="' + (s.id === ui.store ? 'active' : '') + '">' + E.STAGES[state.stage].icon + ' ' + esc(s.name) + '</button>').join('');
    $('building').textContent = E.STAGES[state.stage].icon;
    const conf = E.STAGES[state.stage];
    $('sceneHint').textContent = 'Полка до ' + conf.capacity + ' шт. на товар · ' + conf.customers[0] + '–' + conf.customers[1] + ' покупателей в день · аренда ' + fmt(conf.rent) + ' в день';
    const available = E.productsForStage(state.stage);
    $('shelves').innerHTML = E.PRODUCTS.map(p => {
      const locked = !available.includes(p);
      if (locked) return '<div class="item locked"><div class="item-head"><span class="item-emoji">' + p.emoji + '</span><div><div class="item-name">' + esc(p.name) + '</div><div class="item-prices">🔒 откроется на этапе «' + E.STAGES[p.stage].title + '»</div></div></div></div>';
      const have = store.stock[p.id] || 0;
      const f = E.getForecast(state, store.id, p.id);
      const days = f > 0 ? have / f : Infinity;
      const cls = have === 0 ? 'empty' : days < 1.5 ? 'low' : '';
      return '<div class="item ' + cls + '">' +
        '<div class="item-head"><span class="item-emoji">' + p.emoji + '</span><div><div class="item-name">' + esc(p.name) + '</div>' +
        '<div class="item-prices">закупка ' + fmt(p.buy) + ' · продажа ' + fmt(p.sell) + '</div></div></div>' +
        '<div class="bar"><i style="width:' + Math.min(100, have / conf.capacity * 100) + '%"></i></div>' +
        '<div class="item-meta"><span>остаток <b>' + have + '</b> / ' + conf.capacity + '</span><span>прогноз ' + f.toFixed(1) + ' в день</span></div>' +
        '<div class="item-actions">' +
        '<input type="number" min="1" value="' + Math.max(1, Math.min(conf.capacity - have, Math.ceil(f * 3))) + '" id="q-' + p.id + '" aria-label="Количество для закупки">' +
        '<button class="btn small" data-buy="' + p.id + '">Закупить</button>' +
        '<button class="btn small" data-sell="' + p.id + '" ' + (have ? '' : 'disabled') + ' title="Обслужить покупателя вручную: продать 1 шт.">Продать 1</button>' +
        '</div></div>';
    }).join('');
    renderNextStage();
    renderFeed($('feed'), state.events.slice(-60).reverse());
  }

  function progressRow(label, have, need) {
    const pct = Math.max(0, Math.min(100, need ? have / need * 100 : 100));
    return '<div class="progress"><div class="lbl"><span>' + label + '</span><span>' + fmt(have) + ' / ' + fmt(need) + '</span></div><div class="bar"><i style="width:' + pct + '%"></i></div></div>';
  }

  function renderNextStage() {
    const st = E.upgradeStatus(state);
    if (!st) { $('nextStage').innerHTML = '<p>Сеть максимального размера. Развивайте точки и забирайте прибыль.</p>'; return; }
    $('nextStage').innerHTML =
      '<div><b>' + (st.kind === 'stage' ? E.STAGES[st.target].icon + ' ' : '➕ ') + esc(st.title) + '</b></div>' +
      progressRow('Деньги в кассе', state.cash, st.needCash) +
      (st.needRevenue ? progressRow('Выручка за всё время', st.revenue, st.needRevenue) : '') +
      '<div class="next-gives">Стоимость ' + fmt(st.cost) + '. Даёт: ' + esc(st.gives) + '.</div>' +
      '<button class="btn primary" data-upgrade ' + (st.ready ? '' : 'disabled') + '>' + (st.ready ? 'Расшириться' : 'Условия ещё не выполнены') + '</button>';
  }

  function renderFeed(el, events) {
    if (!events.length) { el.innerHTML = '<li class="muted">Пока событий нет.</li>'; return; }
    el.innerHTML = events.map(e => '<li class="' + e.kind + '"><span class="d">день ' + e.day + '</span>' + esc(e.text) + '</li>').join('');
  }

  function animateDay(day) {
    const street = $('street');
    const n = Math.min(8, Math.max(1, Math.round(day.customers / 6)));
    const people = ['🧑', '👩', '👨‍🦳', '👧', '🧔', '👵', '🧑‍💼', '👦'];
    for (let i = 0; i < n; i++) {
      const w = document.createElement('div');
      w.className = 'walker';
      w.textContent = people[i % people.length];
      w.style.animationDelay = (i * 0.25) + 's';
      street.appendChild(w);
      setTimeout(() => w.remove(), 2600 + i * 250);
    }
    const coin = document.createElement('div');
    coin.className = 'coin';
    coin.style.left = 'calc(50% + 40px)'; coin.style.top = '30px';
    coin.textContent = '+' + fmt(day.revenue);
    street.appendChild(coin);
    setTimeout(() => coin.remove(), 1500);
    const b = $('building'); b.classList.add('bump'); setTimeout(() => b.classList.remove('bump'), 300);
  }

  // ---------- Товары ----------
  function renderGoods() {
    setOptions($('goodsStore'), storeOptions(true));
    const q = $('goodsSearch').value.trim().toLowerCase();
    const sf = $('goodsStore').value;
    const lowOnly = $('goodsLow').checked;
    const from = Math.max(1, state.day - 7);
    const sold7 = {};
    for (let i = state.ops.length - 1; i >= 0; i--) {
      const op = state.ops[i];
      if (op.day < from) break;
      if (op.type === 'sale') for (const [pid, qn] of op.items) sold7[op.storeId + ':' + pid] = (sold7[op.storeId + ':' + pid] || 0) + qn;
    }
    const rows = [];
    for (const s of state.stores) for (const p of E.productsForStage(state.stage)) {
      if (sf && s.id !== sf) continue;
      if (q && !p.name.toLowerCase().includes(q)) continue;
      const have = s.stock[p.id] || 0;
      const f = E.getForecast(state, s.id, p.id);
      const days = f > 0 ? have / f : Infinity;
      if (lowOnly && days >= 1.5) continue;
      rows.push('<tr><td>' + p.emoji + ' ' + esc(p.name) + '</td><td>' + esc(s.name) + '</td>' +
        '<td class="num ' + (have === 0 ? 'bad' : '') + '">' + have + '</td>' +
        '<td class="num">' + fmt(p.buy) + '</td><td class="num">' + fmt(p.sell) + '</td><td class="num">' + fmt(p.sell - p.buy) + '</td>' +
        '<td class="num">' + f.toFixed(1) + '</td><td class="num">' + (isFinite(days) ? days.toFixed(1) + ' дн.' : '—') + '</td>' +
        '<td class="num">' + (sold7[s.id + ':' + p.id] || 0) + '</td></tr>');
    }
    $('goodsTable').innerHTML = '<thead><tr><th>Товар</th><th>Точка</th><th class="num">Остаток</th><th class="num">Закупка</th><th class="num">Продажа</th><th class="num">Маржа</th><th class="num">Прогноз/день</th><th class="num">Хватит на</th><th class="num">Продано за 7 дн.</th></tr></thead><tbody>' +
      (rows.join('') || '<tr><td colspan="9" class="muted">Ничего не найдено. Измените поиск или фильтры.</td></tr>') + '</tbody>';
  }

  // ---------- Операции ----------
  function filteredOps() {
    const q = $('opsSearch').value.trim().toLowerCase();
    const t = $('opsType').value, s = $('opsStore').value, src = $('opsSource').value;
    const from = Number($('opsFrom').value) || 1, to = Number($('opsTo').value) || Infinity;
    const out = [];
    for (let i = state.ops.length - 1; i >= 0; i--) {
      const op = state.ops[i];
      if (op.day < from || op.day > to) continue;
      if (t && op.type !== t) continue;
      if (s && op.storeId !== s) continue;
      if (src && op.source !== src) continue;
      if (q) {
        const hay = ('#' + op.id + ' ' + (op.note || '') + ' ' + op.items.map(([pid]) => E.productById[pid].name).join(' ') + ' ' + TYPE_NAMES[op.type]).toLowerCase();
        if (!hay.includes(q)) continue;
      }
      out.push(op);
    }
    return out;
  }

  function renderOps() {
    setOptions($('opsStore'), storeOptions(true));
    const ops = filteredOps();
    let sum = 0, units = 0;
    const byType = {};
    for (const op of ops) { sum += op.amount; byType[op.type] = (byType[op.type] || 0) + op.amount; for (const it of op.items) units += it[1]; }
    $('opsSum').innerHTML = '<span>Найдено: <b>' + ops.length.toLocaleString('ru-RU') + '</b></span><span>Итог по деньгам: <b class="' + (sum >= 0 ? 'plus' : 'minus') + '">' + fmt(sum) + '</b></span><span>Штук в строках: <b>' + units.toLocaleString('ru-RU') + '</b></span>' +
      Object.entries(byType).map(([k, v]) => '<span>' + TYPE_NAMES[k] + ': <b>' + fmt(v) + '</b></span>').join('');
    const pages = Math.max(1, Math.ceil(ops.length / PAGE));
    ui.opsPage = Math.min(ui.opsPage, pages - 1);
    const slice = ops.slice(ui.opsPage * PAGE, ui.opsPage * PAGE + PAGE);
    $('opsTable').innerHTML = '<thead><tr><th>№</th><th>День</th><th>Тип</th><th>Точка</th><th>Товары</th><th>Остатки</th><th class="num">Сумма</th><th class="num">Касса до → после</th><th>Источник</th></tr></thead><tbody>' +
      (slice.map(op => '<tr><td>#' + op.id + '</td><td>' + op.day + '</td><td><span class="badge b-' + op.type + '">' + TYPE_NAMES[op.type] + '</span></td>' +
        '<td>' + esc(op.storeId ? storeName(op.storeId) : 'владелец') + '</td><td>' + (op.items.length ? itemsText(op) : esc(op.note || '—')) + '</td>' +
        '<td class="delta">' + esc(stockDelta(op)) + '</td>' +
        '<td class="num ' + (op.amount >= 0 ? 'plus' : 'minus') + '">' + (op.amount > 0 ? '+' : '') + fmt(op.amount) + '</td>' +
        '<td class="num">' + fmt(op.cashAfter - op.amount) + ' → ' + fmt(op.cashAfter) + '</td>' +
        '<td><span class="badge b-' + op.source + '">' + SOURCE_NAMES[op.source] + (op.ruleId ? ' · правило №' + op.ruleId : '') + '</span></td></tr>').join('') ||
        '<tr><td colspan="9" class="muted">Операций нет. Закупите товар или проживите день.</td></tr>') + '</tbody>';
    $('opsPager').innerHTML = pages > 1 ? '<button class="btn small" data-page="prev" ' + (ui.opsPage ? '' : 'disabled') + '>← Новее</button><span class="small muted">стр. ' + (ui.opsPage + 1) + ' из ' + pages + '</span><button class="btn small" data-page="next" ' + (ui.opsPage < pages - 1 ? '' : 'disabled') + '>Старее →</button>' : '';
  }

  // ---------- Отчёт и сверка ----------
  function periodRange() {
    const last = Math.max(1, state.day - 1);
    const v = $('repPeriod').value;
    $('repCustom').classList.toggle('hidden', v !== 'custom');
    if (v === 'all') return [1, state.day];
    if (v === 'custom') return [Number($('repFrom').value) || 1, Number($('repTo').value) || state.day];
    const n = Number(v);
    return [Math.max(1, last - n + 1), last];
  }

  function barChart(values, labels, color, title, line) {
    if (!values.length) return '<p class="muted small">Данных пока нет: проживите несколько дней.</p>';
    const W = 800, H = 180, pad = 24;
    const max = Math.max(1, ...values, ...(line || []));
    const bw = (W - pad * 2) / values.length;
    const bars = values.map((v, i) => {
      const h = (H - pad * 2) * (v / max);
      return '<rect x="' + (pad + i * bw + 1) + '" y="' + (H - pad - h) + '" width="' + Math.max(1, bw - 2) + '" height="' + h + '" fill="' + color + '" rx="2"><title>' + labels[i] + ': ' + v + '</title></rect>';
    }).join('');
    const path = line ? '<polyline fill="none" stroke="#2a2118" stroke-width="2.5" points="' + line.map((v, i) => (pad + i * bw + bw / 2) + ',' + (H - pad - (H - pad * 2) * (v / max))).join(' ') + '"/>' : '';
    return '<div class="small muted">' + title + ' · максимум ' + Math.round(max).toLocaleString('ru-RU') + '</div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(title) + '">' + bars + path + '</svg>' +
      '<div class="chart-axis"><span>' + labels[0] + '</span><span>' + labels[labels.length - 1] + '</span></div>';
  }

  function renderReport() {
    setOptions($('repStore'), storeOptions(true, 'Все точки и владелец'));
    const [from, to] = periodRange();
    const sid = $('repStore').value || null;
    const r = E.report(state, from, to, sid);
    const card = (label, v, cls) => '<div class="rc ' + (cls || '') + '"><div class="label">' + label + '</div><div class="value">' + v + '</div></div>';
    $('repCards').innerHTML =
      card('Период', 'дни ' + from + '–' + to) +
      card('Выручка', fmt(r.revenue)) + card('Себестоимость продаж', fmt(r.cogs)) + card('Валовая прибыль', fmt(r.gross)) +
      card('Расходы (аренда)', fmt(r.expenses)) + card('Прибыль за период', fmt(r.profit), 'total') +
      card('Чеков / штук', r.salesCount.toLocaleString('ru-RU') + ' / ' + r.units.toLocaleString('ru-RU')) +
      card('Закуплено товара', fmt(r.purchases)) + card('Вложения в расширение', fmt(r.invest), 'side') +
      (sid ? '' : card('Забрано себе за период', fmt(r.withdrawn), 'side'));
    const days = [];
    for (let d = from; d <= Math.min(to, state.day - 1); d++) days.push(d);
    const revByDay = {};
    for (const op of state.ops) if (op.type === 'sale' && op.day >= from && op.day <= to && (!sid || op.storeId === sid)) revByDay[op.day] = (revByDay[op.day] || 0) + op.amount;
    const shown = days.slice(-60);
    $('repChart').innerHTML = barChart(shown.map(d => revByDay[d] || 0), shown.map(d => 'день ' + d), '#2f8a4c', 'Выручка по дням, ₸' + (days.length > 60 ? ' (последние 60 дней периода)' : ''));
    renderRecon();
  }

  function renderRecon() {
    const rec = E.reconcile(state);
    const mark = ok => ok ? '<span class="ok">✓ сходится</span>' : '<span class="bad">✗ расхождение</span>';
    const bad = rec.stockRows.filter(r => !r.ok);
    $('recon').innerHTML =
      '<div class="recon-head"><span class="recon-status ' + (rec.ok ? 'ok' : 'bad') + '">' + (rec.ok ? '✓ Итоги сходятся с журналом' : '✗ Есть расхождения') + '</span>' +
      '<span class="muted small">проверено операций: ' + rec.opsCount.toLocaleString('ru-RU') + '</span><button class="btn small" id="btnRecheck">Пересчитать</button></div>' +
      '<div class="table-wrap"><table class="table"><thead><tr><th>Показатель</th><th class="num">По журналу операций</th><th class="num">В игре</th><th>Результат</th></tr></thead><tbody>' +
      '<tr><td>Деньги бизнеса = старт ' + fmt(rec.startCash) + ' + продажи − поставки − расходы − вложения − забрано себе</td><td class="num">' + fmt(rec.cashFromOps) + '</td><td class="num">' + fmt(rec.cash) + '</td><td>' + mark(rec.cashOk) + '</td></tr>' +
      '<tr><td>Забрано владельцем</td><td class="num">' + fmt(rec.ownerFromOps) + '</td><td class="num">' + fmt(rec.owner) + '</td><td>' + mark(rec.ownerOk) + '</td></tr>' +
      '<tr><td>Остатки: строк товар × точка</td><td class="num">' + rec.stockRows.length + '</td><td class="num">' + rec.stockRows.filter(r => r.ok).length + ' совпало</td><td>' + mark(rec.stockOk) + '</td></tr>' +
      '</tbody></table></div>' +
      '<details class="explain"><summary>Остатки по каждому товару и точке</summary><div class="table-wrap"><table class="table"><thead><tr><th>Точка</th><th>Товар</th><th class="num">Поставки − продажи</th><th class="num">На полке</th><th>Результат</th></tr></thead><tbody>' +
      rec.stockRows.map(r => '<tr><td>' + esc(r.store) + '</td><td>' + esc(r.name) + '</td><td class="num">' + r.fromOps + '</td><td class="num">' + r.actual + '</td><td>' + mark(r.ok) + '</td></tr>').join('') +
      '</tbody></table></div></details>' + (bad.length ? '<p class="bad">Расхождения: ' + bad.map(b => esc(b.store + ' / ' + b.name)).join(', ') + '</p>' : '');
  }

  // ---------- Автоматизация ----------
  function renderAuto() {
    setOptions($('ruleStore'), '<option value="*">Все точки</option>' + storeOptions(false));
    setOptions($('ruleProduct'), '<option value="*">Все товары</option>' + E.productsForStage(state.stage).map(p => '<option value="' + p.id + '">' + p.emoji + ' ' + esc(p.name) + '</option>').join(''));
    const forecast = $('ruleMode').value === 'forecast';
    $('ruleQtyWrap').classList.toggle('hidden', forecast);
    $('ruleCoverWrap').classList.toggle('hidden', !forecast);
    $('rulesTable').innerHTML = '<thead><tr><th>№</th><th>Вкл.</th><th>Точка</th><th>Товар</th><th>Условие</th><th>Действие</th><th class="num">Сработало</th><th></th></tr></thead><tbody>' +
      (state.rules.map(r => '<tr><td>' + r.id + '</td><td><input type="checkbox" data-toggle="' + r.id + '" ' + (r.enabled ? 'checked' : '') + ' aria-label="Включить правило"></td>' +
        '<td>' + esc(r.storeId === '*' ? 'все точки' : storeName(r.storeId)) + '</td>' +
        '<td>' + (r.productId === '*' ? 'все товары' : E.productById[r.productId].emoji + ' ' + esc(E.productById[r.productId].name)) + '</td>' +
        '<td>остаток ≤ ' + r.min + '</td><td>' + (r.mode === 'forecast' ? 'заказать запас на ' + r.coverDays + ' дн. по прогнозу' : 'заказать ' + r.qty + ' шт.') + '</td>' +
        '<td class="num">' + r.fired + ' раз</td><td><button class="btn small danger" data-del-rule="' + r.id + '">Удалить</button></td></tr>').join('') ||
        '<tr><td colspan="8" class="muted">Правил нет. Без них полки быстро опустеют, если проживать дни пачкой.</td></tr>') + '</tbody>';
    renderFeed($('autoFeed'), state.events.filter(e => e.kind === 'auto' || e.kind === 'auto-fail').slice(-80).reverse());
  }

  // ---------- Адаптация ----------
  function renderAdapt() {
    setOptions($('adaptStore'), storeOptions(false));
    const sid = $('adaptStore').value || state.stores[0].id;
    $('alphaInput').value = state.adaptation.alpha;
    const rows = E.productsForStage(state.stage).map(p => {
      const f = state.adaptation.forecast[sid + ':' + p.id];
      if (!f) return '';
      const ch = f.initial ? (f.value - f.initial) / f.initial * 100 : 0;
      return '<tr><td>' + p.emoji + ' ' + esc(p.name) + '</td><td class="num">' + f.initial.toFixed(1) + '</td><td class="num"><b>' + f.value.toFixed(1) + '</b></td>' +
        '<td class="num ' + (ch > 0 ? 'plus' : ch < 0 ? 'minus' : '') + '">' + (ch > 0 ? '+' : '') + ch.toFixed(0) + '%</td>' +
        '<td class="num">' + (f.lastDemand !== undefined ? f.lastDemand : '—') + '</td><td class="num">' + f.obs + '</td><td class="num">' + (f.updatedDay || '—') + '</td></tr>';
    }).join('');
    $('adaptTable').innerHTML = '<thead><tr><th>Товар</th><th class="num">Начальный прогноз, шт./день</th><th class="num">Текущий</th><th class="num">Изменение</th><th class="num">Спрос вчера</th><th class="num">Наблюдений</th><th class="num">Обновлён в день</th></tr></thead><tbody>' + rows + '</tbody>';
    setOptions($('adaptChartProduct'), E.productsForStage(state.stage).map(p => '<option value="' + p.id + '">' + p.emoji + ' ' + esc(p.name) + '</option>').join(''));
    const pid = $('adaptChartProduct').value;
    // Восстанавливаем траекторию прогноза по журналу адаптации (после сброса журнал начинается заново).
    const log = state.adaptation.log.slice(-60);
    const k = sid + ':' + pid;
    const f = state.adaptation.forecast[k];
    if (!f || !log.length) { $('adaptChart').innerHTML = '<p class="muted small">Проживите хотя бы день после старта или сброса, чтобы увидеть, как прогноз догоняет спрос.</p>'; return; }
    let val = f.initial;
    const startIdx = state.adaptation.log.length - log.length;
    for (let i = 0; i < startIdx; i++) { const d = state.adaptation.log[i].demand[k] || 0; val = val + state.adaptation.alpha * (d - val); }
    const demand = [], line = [], labels = [];
    for (const e of log) { const d = e.demand[k] || 0; demand.push(d); val = val + state.adaptation.alpha * (d - val); line.push(Math.round(val * 10) / 10); labels.push('день ' + e.day); }
    $('adaptChart').innerHTML = barChart(demand, labels, '#9cc3e8', 'Столбики: спрос дня (продано + упущено), линия: прогноз после обновления. α влияет на скорость, с которой линия догоняет столбики.', line);
  }

  // ---------- Развитие ----------
  function renderGrowth() {
    const cur = E.STAGE_ORDER.indexOf(state.stage);
    const { revenue } = E.totals(state);
    $('stages').innerHTML = E.STAGE_ORDER.map((sid, i) => {
      const st = E.STAGES[sid];
      const u = E.UPGRADES[sid];
      const prods = E.PRODUCTS.filter(p => p.stage === sid).map(p => p.emoji + ' ' + p.name).join(', ');
      const cls = i === cur ? 'current' : i < cur ? 'done' : '';
      const cond = u ? '<p><b>Чтобы перейти на этот этап:</b> ' + fmt(u.cash) + ' в кассе и выручка ' + fmt(u.revenue) + ' за всё время. Стоимость ' + fmt(u.cost) + '.</p>' +
        (i === cur + 1 ? progressRow('Деньги', state.cash, u.cash) + progressRow('Выручка', revenue, u.revenue) : '') : '<p><b>Старт игры.</b> Капитал ' + fmt(E.START_CASH) + '.</p>';
      return '<div class="stage-card ' + cls + '"><div class="big">' + st.icon + '</div><h3>' + st.title + (i === cur ? ' · вы здесь' : i < cur ? ' · пройдено' : '') + '</h3>' + cond +
        '<ul><li>Покупателей в день на точку: ' + st.customers[0] + '–' + st.customers[1] + '</li><li>Полка: до ' + st.capacity + ' шт. каждого товара</li><li>Аренда: ' + fmt(st.rent) + ' в день на точку</li>' +
        '<li>Точек: до ' + st.maxStores + (sid === 'chain' ? ', каждая следующая стоит ' + fmt(E.NEW_STORE_COST) : '') + '</li>' + (prods ? '<li>Новые товары: ' + esc(prods) + '</li>' : '') + '</ul>' +
        (u ? '<p class="muted small">' + esc(u.gives) + '</p>' : '') + '</div>';
    }).join('');
  }

  // ---------- Рендер ----------
  function render() {
    renderKpis();
    const map = { shop: renderShop, goods: renderGoods, ops: renderOps, report: renderReport, auto: renderAuto, adapt: renderAdapt, growth: renderGrowth };
    map[ui.tab]();
  }

  function runDays(n) {
    const before = { cash: state.cash, ops: state.ops.length };
    let days;
    try { days = E.simulateDays(state, n); }
    catch (e) { toast('Симуляция остановилась с ошибкой: ' + e.message, 'error'); return; }
    save(); render();
    const sold = days.reduce((s, d) => s + d.sold, 0), lost = days.reduce((s, d) => s + d.lost, 0), auto = days.reduce((s, d) => s + d.autoOrders, 0);
    if (n === 1 && ui.tab === 'shop') animateDay(days[0]);
    toast((n === 1 ? 'День ' + days[0].day : 'Прожито ' + n + ' дней') + ': продано ' + sold + ' шт., упущено ' + lost + ', автозаказов ' + auto +
      ', операций +' + (state.ops.length - before.ops) + ', касса ' + fmt(before.cash) + ' → ' + fmt(state.cash) + '.');
    if (lost > sold && !state.rules.length) toast('Покупатели уходят без товара. Закупите товар или настройте автозаказ во вкладке «Автоматизация».', 'error');
  }

  // ---------- События ----------
  document.addEventListener('click', e => {
    const t = e.target.closest('button, [data-tab]');
    if (!t) return;
    if (t.dataset.tab) {
      ui.tab = t.dataset.tab;
      document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b === t));
      document.querySelectorAll('.tab').forEach(s => s.classList.toggle('hidden', s.id !== 'tab-' + ui.tab));
      render();
      return;
    }
    if (t.dataset.store) { ui.store = t.dataset.store; render(); return; }
    if (t.dataset.buy) {
      const qty = $('q-' + t.dataset.buy).value;
      const p = E.productById[t.dataset.buy];
      act(E.purchase(state, ui.store, p.id, qty), 'Поставка: ' + p.name + ' +' + qty + ' шт.');
      return;
    }
    if (t.dataset.sell) { const p = E.productById[t.dataset.sell]; act(E.sale(state, ui.store, [[p.id, 1]]), 'Продано: ' + p.name + ' за ' + fmt(p.sell)); return; }
    if (t.hasAttribute('data-upgrade')) { const r = E.upgrade(state); if (act(r)) toast(r.op.note, 'good'); return; }
    if (t.dataset.delRule) { E.removeRule(state, Number(t.dataset.delRule)); save(); render(); return; }
    if (t.dataset.page) { ui.opsPage += t.dataset.page === 'next' ? 1 : -1; renderOps(); return; }
    if (t.id === 'btnRecheck') { renderRecon(); toast('Сверка пересчитана по ' + state.ops.length + ' операциям.'); return; }
  });

  document.addEventListener('change', e => {
    if (e.target.dataset && e.target.dataset.toggle) {
      const r = state.rules.find(x => x.id === Number(e.target.dataset.toggle));
      if (r) { r.enabled = e.target.checked; save(); render(); }
    }
  });

  $('btnDay').onclick = () => runDays(1);
  $('btnDay7').onclick = () => runDays(7);
  $('btnDay30').onclick = () => runDays(30);
  $('withdrawForm').onsubmit = e => { e.preventDefault(); const v = $('withdrawAmount').value; if (act(E.withdraw(state, v), 'Забрано себе ' + fmt(Number(v)))) $('withdrawAmount').value = ''; };
  $('ruleForm').onsubmit = e => {
    e.preventDefault();
    const r = E.addRule(state, { storeId: $('ruleStore').value, productId: $('ruleProduct').value, min: $('ruleMin').value, mode: $('ruleMode').value, qty: $('ruleQty').value, coverDays: $('ruleCover').value });
    act(r, r.ok ? 'Правило №' + r.rule.id + ' добавлено. Сработает завтра утром.' : '');
  };
  $('ruleMode').onchange = renderAuto;
  $('alphaForm').onsubmit = e => { e.preventDefault(); act(E.setAlpha(state, $('alphaInput').value), 'α = ' + $('alphaInput').value + '. Применится со следующего дня.'); };
  $('btnResetAdapt').onclick = () => { if (confirmInline('Сбросить выученный прогноз спроса к начальным значениям?')) { E.resetAdaptation(state); save(); render(); toast('Адаптация сброшена. Операции не изменились.', 'good'); } };
  ['goodsSearch', 'goodsStore', 'goodsLow'].forEach(id => $(id).addEventListener('input', renderGoods));
  ['opsSearch', 'opsType', 'opsStore', 'opsSource', 'opsFrom', 'opsTo'].forEach(id => $(id).addEventListener('input', () => { ui.opsPage = 0; renderOps(); }));
  ['repPeriod', 'repFrom', 'repTo', 'repStore'].forEach(id => $(id).addEventListener('input', renderReport));
  ['adaptStore', 'adaptChartProduct'].forEach(id => $(id).addEventListener('input', renderAdapt));

  // Подтверждение без window.confirm: второе нажатие в течение 4 секунд.
  let pending = null;
  function confirmInline(text) {
    if (pending && pending.text === text && Date.now() - pending.at < 4000) { pending = null; return true; }
    pending = { text, at: Date.now() };
    toast(text + ' Нажмите ещё раз, чтобы подтвердить.');
    return false;
  }

  $('btnNewGame').onclick = () => {
    if (!confirmInline('Начать заново? Текущий прогресс удалится.')) return;
    state = E.newGame(Date.now() % 1e9); ui.store = 's1'; save(); render(); toast('Новая игра.', 'good');
  };
  $('btnExport').onclick = () => {
    const blob = new Blob([E.serialize(state)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'larek-save-day-' + state.day + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('fileImport').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { state = E.deserialize(await f.text()); save(); render(); toast('Сохранение загружено: день ' + state.day + '.', 'good'); }
    catch (err) { toast('Файл не подошёл: ' + err.message, 'error'); }
    e.target.value = '';
  };

  state = load();
  window.__game = () => state; // для отладки в консоли
  render();
})();

/*
 * От ларька до торговой сети: игровой движок.
 * Чистая логика без DOM: состояние, операции, симуляция, автоматизация, адаптация, сверка.
 * Работает в браузере (window.Engine) и в Node (module.exports) для тестов.
 */
(function (root) {
  'use strict';

  const VERSION = 1;
  const START_CASH = 50000;

  // Каталог товаров. buy: закупочная цена у поставщика, sell: цена продажи,
  // weight: базовая доля в спросе, stage: с какого этапа товар доступен.
  const PRODUCTS = [
    { id: 'water', name: 'Вода 0,5 л', emoji: '💧', buy: 120, sell: 200, weight: 1.4, stage: 'kiosk' },
    { id: 'bread', name: 'Хлеб', emoji: '🍞', buy: 150, sell: 230, weight: 1.2, stage: 'kiosk' },
    { id: 'chips', name: 'Чипсы', emoji: '🥔', buy: 300, sell: 480, weight: 0.9, stage: 'kiosk' },
    { id: 'gum', name: 'Жвачка', emoji: '🍬', buy: 100, sell: 180, weight: 0.8, stage: 'kiosk' },
    { id: 'milk', name: 'Молоко 1 л', emoji: '🥛', buy: 380, sell: 520, weight: 1.1, stage: 'shop' },
    { id: 'coffee', name: 'Кофе 3в1', emoji: '☕', buy: 90, sell: 160, weight: 0.9, stage: 'shop' },
    { id: 'choco', name: 'Шоколад', emoji: '🍫', buy: 350, sell: 560, weight: 0.8, stage: 'shop' },
    { id: 'juice', name: 'Сок 1 л', emoji: '🧃', buy: 450, sell: 690, weight: 0.7, stage: 'shop' }
  ];

  const STAGE_ORDER = ['kiosk', 'shop', 'chain'];

  // Параметры этапов. customers: покупатели в день на одну точку, capacity: место на полке под товар,
  // rent: расходы точки в день (аренда, свет, налог на точку упрощённо).
  const STAGES = {
    kiosk: { title: 'Ларёк', icon: '🛖', customers: [15, 25], capacity: 60, rent: 800, maxStores: 1 },
    shop: { title: 'Магазин', icon: '🏪', customers: [40, 60], capacity: 150, rent: 4000, maxStores: 1 },
    chain: { title: 'Торговая сеть', icon: '🏬', customers: [40, 60], capacity: 150, rent: 4000, maxStores: 3 }
  };

  // Условия перехода между этапами. revenue: накопленная выручка за всё время.
  const UPGRADES = {
    shop: { from: 'kiosk', cash: 120000, revenue: 250000, cost: 80000,
      gives: 'Ещё 4 товара, полка на 150 шт., 40–60 покупателей в день, аренда 4 000 ₸ в день' },
    chain: { from: 'shop', cash: 400000, revenue: 1200000, cost: 300000,
      gives: 'Вторая точка, затем третья, у каждой свои остатки, правила и прогноз спроса' }
  };
  const NEW_STORE_COST = 300000;
  const STORE_NAMES = ['Центр, Торайгырова 1', 'Северный, Естая 85', 'Усольский, Камзина 41'];

  const DEFAULT_ALPHA = 0.3;
  const LOST_SWITCH_CHANCE = 0.5; // если товара нет, половина покупателей берёт другой товар

  // ---------- Случайные числа с зерном: одинаковое зерно даёт одинаковую игру ----------
  function rng(state) {
    let t = (state.seed += 0x6D2B79F5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function randInt(state, a, b) { return a + Math.floor(rng(state) * (b - a + 1)); }

  // ---------- Помощники ----------
  const productById = Object.fromEntries(PRODUCTS.map(p => [p.id, p]));
  function stageIndex(s) { return STAGE_ORDER.indexOf(s); }
  function productsForStage(stage) { return PRODUCTS.filter(p => stageIndex(p.stage) <= stageIndex(stage)); }
  function storeById(state, id) { return state.stores.find(s => s.id === id); }
  function stageConf(state) { return STAGES[state.stage]; }

  function makeStore(state, index, day) {
    // Скрытый «истинный» спрос каждой точки отличается от базового: его и должна выучить адаптация.
    const taste = {};
    PRODUCTS.forEach(p => { taste[p.id] = Math.round((0.6 + rng(state) * 1.0) * 100) / 100; });
    return { id: 's' + (index + 1), name: STORE_NAMES[index] || ('Точка ' + (index + 1)), opened: day, stock: {}, taste };
  }

  // Начальный прогноз спроса: средний поток покупателей × 2 товара на чек × доля товара в каталоге этапа.
  function initialForecast(stage, productId) {
    const conf = STAGES[stage];
    const list = productsForStage(stage);
    const total = list.reduce((s, p) => s + p.weight, 0);
    const p = productById[productId];
    if (!list.includes(p)) return 0;
    const avgCustomers = (conf.customers[0] + conf.customers[1]) / 2;
    return Math.round(avgCustomers * 2 * (p.weight / total) * 10) / 10;
  }

  function newGame(seed) {
    const state = {
      version: VERSION,
      seed: (seed >>> 0) || 20261214,
      day: 1,
      stage: 'kiosk',
      cash: START_CASH,
      ownerTaken: 0,
      stores: [],
      rules: [],
      ops: [],
      events: [],
      nextOpId: 1,
      nextRuleId: 1,
      adaptation: { alpha: DEFAULT_ALPHA, forecast: {}, log: [] },
      daily: [] // сводка по дням: продажи, упущенный спрос, выручка
    };
    state.stores.push(makeStore(state, 0, 1));
    resetAdaptation(state, true);
    logEvent(state, 'stage', 'Открыт ларёк. Стартовый капитал ' + fmt(START_CASH) + '. Закупите товар, иначе покупателям нечего продать.');
    return state;
  }

  function fmt(n) {
    const sign = n < 0 ? '−' : '';
    return sign + Math.abs(Math.round(n)).toLocaleString('ru-RU').replace(/,/g, ' ') + ' ₸';
  }

  function logEvent(state, kind, text, extra) {
    state.events.push(Object.assign({ day: state.day, kind, text }, extra || {}));
    if (state.events.length > 3000) state.events.splice(0, state.events.length - 3000);
  }

  // ---------- Операции: единственный способ изменить деньги и остатки ----------
  function pushOp(state, op) {
    op.id = state.nextOpId++;
    op.day = state.day;
    op.cashAfter = state.cash;
    state.ops.push(op);
    return op;
  }

  function stockOf(state, storeId, pid) { const s = storeById(state, storeId); return (s && s.stock[pid]) || 0; }

  /** Поставка: запас растёт, деньги уменьшаются. Возвращает {ok, op|error}. */
  function purchase(state, storeId, pid, qty, source) {
    qty = Math.floor(Number(qty));
    const store = storeById(state, storeId);
    const p = productById[pid];
    if (!store || !p) return { ok: false, error: 'Нет такой точки или товара.' };
    if (!productsForStage(state.stage).includes(p)) return { ok: false, error: p.name + ' откроется на этапе «' + STAGES[p.stage].title + '».' };
    if (!(qty > 0)) return { ok: false, error: 'Количество должно быть больше нуля.' };
    const cap = stageConf(state).capacity;
    const free = cap - stockOf(state, storeId, pid);
    if (qty > free) return { ok: false, error: 'На полке есть место только для ' + free + ' шт. (вместимость ' + cap + ').' };
    const amount = qty * p.buy;
    if (amount > state.cash) return { ok: false, error: 'Не хватает денег: поставка стоит ' + fmt(amount) + ', в кассе ' + fmt(state.cash) + '. Заказ не проведён, остатки и деньги не изменились.' };
    state.cash -= amount;
    store.stock[pid] = stockOf(state, storeId, pid) + qty;
    const op = pushOp(state, { type: 'purchase', storeId, items: [[pid, qty, p.buy]], amount: -amount, source: source || 'manual' });
    return { ok: true, op };
  }

  /** Продажа: запас уменьшается, деньги растут. Нельзя продать то, чего нет. items: [[pid, qty]] */
  function sale(state, storeId, items, source) {
    const store = storeById(state, storeId);
    if (!store) return { ok: false, error: 'Нет такой точки.' };
    const lines = [];
    for (const [pid, qtyRaw] of items) {
      const qty = Math.floor(Number(qtyRaw));
      const p = productById[pid];
      if (!p || !(qty > 0)) return { ok: false, error: 'Неверная строка чека.' };
      if (stockOf(state, storeId, pid) < qty) return { ok: false, error: 'Нельзя продать ' + qty + ' шт. «' + p.name + '»: на остатке ' + stockOf(state, storeId, pid) + ' шт.' };
      lines.push([pid, qty, p.sell]);
    }
    if (!lines.length) return { ok: false, error: 'Пустой чек.' };
    let amount = 0;
    for (const [pid, qty, price] of lines) { store.stock[pid] -= qty; amount += qty * price; }
    state.cash += amount;
    const op = pushOp(state, { type: 'sale', storeId, items: lines, amount, source: source || 'manual' });
    return { ok: true, op };
  }

  /** Деньги, которые владелец забирает себе. Учитываются отдельно и не являются расходом магазина. */
  function withdraw(state, amount) {
    amount = Math.floor(Number(amount));
    if (!(amount > 0)) return { ok: false, error: 'Сумма должна быть больше нуля.' };
    if (amount > state.cash) return { ok: false, error: 'В кассе только ' + fmt(state.cash) + '.' };
    state.cash -= amount;
    state.ownerTaken += amount;
    const op = pushOp(state, { type: 'withdraw', storeId: null, items: [], amount: -amount, source: 'manual' });
    return { ok: true, op };
  }

  // ---------- Развитие ----------
  function totals(state) {
    let revenue = 0;
    for (const op of state.ops) if (op.type === 'sale') revenue += op.amount;
    return { revenue };
  }

  function upgradeStatus(state) {
    const next = STAGE_ORDER[stageIndex(state.stage) + 1];
    const { revenue } = totals(state);
    if (next) {
      const u = UPGRADES[next];
      return { kind: 'stage', target: next, title: STAGES[next].title, cost: u.cost, gives: u.gives,
        needCash: u.cash, needRevenue: u.revenue, cash: state.cash, revenue,
        ready: state.cash >= u.cash && revenue >= u.revenue };
    }
    if (state.stores.length < STAGES.chain.maxStores) {
      return { kind: 'store', target: 'chain', title: 'Ещё одна точка', cost: NEW_STORE_COST,
        gives: 'Новая точка со своими остатками и вкусами покупателей',
        needCash: NEW_STORE_COST, needRevenue: 0, cash: state.cash, revenue, ready: state.cash >= NEW_STORE_COST };
    }
    return null;
  }

  function upgrade(state) {
    const st = upgradeStatus(state);
    if (!st) return { ok: false, error: 'Сеть уже максимального размера: ' + STAGES.chain.maxStores + ' точки.' };
    if (!st.ready) return { ok: false, error: 'Условия ещё не выполнены: нужно ' + fmt(st.needCash) + ' в кассе' + (st.needRevenue ? ' и выручка ' + fmt(st.needRevenue) + ' за всё время' : '') + '.' };
    state.cash -= st.cost;
    let text;
    if (st.kind === 'stage') {
      const prev = state.stage;
      state.stage = st.target;
      if (st.target === 'chain') state.stores.push(makeStore(state, state.stores.length, state.day));
      // Новые товары получают стартовый прогноз, выученный спрос по старым товарам сохраняется.
      seedForecasts(state);
      text = STAGES[prev].title + ' → ' + STAGES[st.target].title + '. Вложено ' + fmt(st.cost) + '. ' + st.gives + '.';
    } else {
      state.stores.push(makeStore(state, state.stores.length, state.day));
      seedForecasts(state);
      text = 'Открыта точка «' + state.stores[state.stores.length - 1].name + '». Вложено ' + fmt(st.cost) + '.';
    }
    const op = pushOp(state, { type: 'invest', storeId: state.stores[state.stores.length - 1].id, items: [], amount: -st.cost, source: 'manual', note: text });
    logEvent(state, 'stage', text);
    return { ok: true, op };
  }

  // ---------- Автоматизация ----------
  /** Правило: если остаток ≤ min, заказать qty шт. (mode fixed) или запас на coverDays дней по прогнозу (mode forecast). */
  function addRule(state, rule) {
    const r = Object.assign({ id: state.nextRuleId++, enabled: true, mode: 'fixed', min: 10, qty: 30, coverDays: 3, fired: 0 }, rule);
    if (!storeById(state, r.storeId) && r.storeId !== '*') return { ok: false, error: 'Нет такой точки.' };
    if (r.productId !== '*' && !productById[r.productId]) return { ok: false, error: 'Нет такого товара.' };
    r.min = Math.max(0, Math.floor(Number(r.min)));
    r.qty = Math.max(1, Math.floor(Number(r.qty)));
    r.coverDays = Math.max(1, Math.floor(Number(r.coverDays)));
    state.rules.push(r);
    return { ok: true, rule: r };
  }

  function removeRule(state, id) { state.rules = state.rules.filter(r => r.id !== id); }

  function runAutomation(state) {
    const results = [];
    const available = productsForStage(state.stage);
    for (const rule of state.rules) {
      if (!rule.enabled) continue;
      const stores = rule.storeId === '*' ? state.stores : [storeById(state, rule.storeId)].filter(Boolean);
      const prods = rule.productId === '*' ? available : available.filter(p => p.id === rule.productId);
      for (const store of stores) for (const p of prods) {
        const have = stockOf(state, store.id, p.id);
        if (have > rule.min) continue;
        const cap = stageConf(state).capacity;
        let want;
        if (rule.mode === 'forecast') {
          const f = getForecast(state, store.id, p.id);
          want = Math.ceil(f * rule.coverDays) - have;
          want = Math.max(want, rule.min + 1 - have);
        } else want = rule.qty;
        want = Math.min(want, cap - have);
        if (want <= 0) continue;
        const affordable = Math.floor(Math.max(0, state.cash) / p.buy);
        const qty = Math.min(want, affordable);
        const base = 'Правило №' + rule.id + ': «' + p.name + '» в точке «' + store.name + '» остаток ' + have + ' ≤ ' + rule.min + '.';
        if (qty <= 0) {
          const text = base + ' Нужно заказать ' + want + ' шт. на ' + fmt(want * p.buy) + ', но в кассе ' + fmt(state.cash) + '. Заказ пропущен, повторим завтра.';
          logEvent(state, 'auto-fail', text, { ruleId: rule.id });
          results.push({ ok: false, text });
          continue;
        }
        const res = purchase(state, store.id, p.id, qty, 'auto');
        if (res.ok) {
          res.op.ruleId = rule.id;
          rule.fired++;
          const part = qty < want ? ' Денег хватило только на ' + qty + ' из ' + want + ' шт.' : '';
          const text = base + ' Заказано ' + qty + ' шт. на ' + fmt(qty * p.buy) + '. Остаток стал ' + stockOf(state, store.id, p.id) + '.' + part;
          logEvent(state, 'auto', text, { ruleId: rule.id, opId: res.op.id });
          results.push({ ok: true, text, op: res.op });
        }
      }
    }
    return results;
  }

  // ---------- Адаптация: прогноз спроса по накопленным продажам ----------
  // Сигнал: фактический спрос за день = продано + упущено (покупатель хотел, но товара не было).
  // Правило: прогноз ← прогноз + α × (спрос дня − прогноз). Используется в правилах mode=forecast.
  function key(storeId, pid) { return storeId + ':' + pid; }

  function seedForecasts(state) {
    for (const store of state.stores) for (const p of productsForStage(state.stage)) {
      const k = key(store.id, p.id);
      if (!state.adaptation.forecast[k]) {
        const v = initialForecast(state.stage, p.id);
        state.adaptation.forecast[k] = { value: v, initial: v, obs: 0, updatedDay: null };
      }
    }
  }

  function resetAdaptation(state, silent) {
    state.adaptation.forecast = {};
    state.adaptation.log = [];
    seedForecasts(state);
    if (!silent) logEvent(state, 'adapt', 'Параметры адаптации сброшены к начальным. Проведённые операции не изменились.');
  }

  function getForecast(state, storeId, pid) {
    const f = state.adaptation.forecast[key(storeId, pid)];
    return f ? f.value : initialForecast(state.stage, pid);
  }

  function setAlpha(state, alpha) {
    const a = Number(alpha);
    if (!(a > 0 && a <= 1)) return { ok: false, error: 'α должна быть от 0,01 до 1.' };
    state.adaptation.alpha = Math.round(a * 100) / 100;
    return { ok: true };
  }

  function updateAdaptation(state, demandByKey) {
    const alpha = state.adaptation.alpha;
    for (const k of Object.keys(state.adaptation.forecast)) {
      const f = state.adaptation.forecast[k];
      const d = demandByKey[k] || 0;
      const before = f.value;
      f.value = Math.round((before + alpha * (d - before)) * 100) / 100;
      f.obs++;
      f.updatedDay = state.day;
      f.lastDemand = d;
    }
    state.adaptation.log.push({ day: state.day, demand: demandByKey });
    if (state.adaptation.log.length > 400) state.adaptation.log.shift();
  }

  // ---------- Симуляция дня ----------
  function simulateDay(state) {
    const conf = stageConf(state);
    const auto = runAutomation(state);
    const available = productsForStage(state.stage);
    const demand = {}; // продано + упущено, по ключу точка:товар
    const day = { day: state.day, sold: 0, lost: 0, revenue: 0, customers: 0, autoOrders: auto.filter(a => a.ok).length };

    for (const store of state.stores) {
      const n = randInt(state, conf.customers[0], conf.customers[1]);
      const weights = available.map(p => p.weight * store.taste[p.id]);
      const wsum = weights.reduce((a, b) => a + b, 0);
      for (let c = 0; c < n; c++) {
        day.customers++;
        const items = randInt(state, 1, 3);
        const basket = {};
        for (let i = 0; i < items; i++) {
          let r = rng(state) * wsum, idx = 0;
          while (r > weights[idx]) { r -= weights[idx]; idx++; }
          let p = available[Math.min(idx, available.length - 1)];
          const k = key(store.id, p.id);
          demand[k] = (demand[k] || 0) + 1;
          const have = (store.stock[p.id] || 0) - (basket[p.id] || 0);
          if (have <= 0) {
            day.lost++;
            if (rng(state) < LOST_SWITCH_CHANCE) {
              const alt = available.filter(q => (store.stock[q.id] || 0) - (basket[q.id] || 0) > 0);
              if (!alt.length) continue;
              p = alt[Math.floor(rng(state) * alt.length)];
            } else continue;
          }
          basket[p.id] = (basket[p.id] || 0) + 1;
        }
        const lines = Object.entries(basket);
        if (lines.length) {
          const res = sale(state, store.id, lines, 'sim');
          if (res.ok) { day.sold += lines.reduce((s, l) => s + l[1], 0); day.revenue += res.op.amount; }
        }
      }
      // Расходы точки за день обязательны. Если денег не хватает, касса уходит в минус:
      // закупки и вывод денег блокируются, пока продажи не вернут кассу в плюс.
      state.cash -= conf.rent;
      pushOp(state, { type: 'expense', storeId: store.id, items: [], amount: -conf.rent, source: 'sim', note: 'Аренда и коммунальные за день' });
      if (state.cash < 0) logEvent(state, 'warn', 'Касса ушла в минус после аренды точки «' + store.name + '»: ' + fmt(state.cash) + '. Закупки заблокированы, пока продажи не покроют долг.');
    }
    updateAdaptation(state, demand);
    state.daily.push(day);
    state.day++;
    return day;
  }

  function simulateDays(state, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(simulateDay(state));
    return out;
  }

  // ---------- Отчёты и сверка ----------
  /** Отчёт за период [from, to] по дням. Закупки не расход, а вложение в запасы: расходом становится себестоимость проданного. */
  function report(state, from, to, storeId) {
    const r = { revenue: 0, cogs: 0, expenses: 0, invest: 0, purchases: 0, withdrawn: 0, salesCount: 0, units: 0 };
    for (const op of state.ops) {
      if (op.day < from || op.day > to) continue;
      if (storeId && op.storeId !== storeId && op.type !== 'withdraw') continue;
      if (storeId && op.type === 'withdraw') continue;
      if (op.type === 'sale') {
        r.revenue += op.amount; r.salesCount++;
        for (const [pid, q] of op.items) { r.cogs += q * productById[pid].buy; r.units += q; }
      } else if (op.type === 'expense') r.expenses += -op.amount;
      else if (op.type === 'invest') r.invest += -op.amount;
      else if (op.type === 'purchase') r.purchases += -op.amount;
      else if (op.type === 'withdraw') r.withdrawn += -op.amount;
    }
    r.gross = r.revenue - r.cogs;
    r.profit = r.gross - r.expenses;
    return r;
  }

  /** Сверка: пересчитываем деньги и остатки только по журналу операций и сравниваем с текущим состоянием. */
  function reconcile(state) {
    let cash = START_CASH, owner = 0;
    const stock = {};
    for (const op of state.ops) {
      cash += op.amount;
      if (op.type === 'withdraw') owner += -op.amount;
      for (const [pid, q] of op.items) {
        const k = key(op.storeId, pid);
        if (op.type === 'purchase') stock[k] = (stock[k] || 0) + q;
        if (op.type === 'sale') stock[k] = (stock[k] || 0) - q;
      }
    }
    const stockRows = [];
    for (const store of state.stores) for (const p of PRODUCTS) {
      const actual = store.stock[p.id] || 0;
      const fromOps = stock[key(store.id, p.id)] || 0;
      if (actual || fromOps) stockRows.push({ storeId: store.id, store: store.name, pid: p.id, name: p.name, actual, fromOps, ok: actual === fromOps });
    }
    const cashOk = cash === state.cash;
    const ownerOk = owner === state.ownerTaken;
    return { startCash: START_CASH, cashFromOps: cash, cash: state.cash, cashOk, ownerFromOps: owner, owner: state.ownerTaken, ownerOk,
      stockRows, stockOk: stockRows.every(r => r.ok), ok: cashOk && ownerOk && stockRows.every(r => r.ok), opsCount: state.ops.length };
  }

  // ---------- Сохранение ----------
  // Операции хранятся компактными массивами: так 20+ тысяч операций помещаются в localStorage.
  const OP_FIELDS = ['id', 'day', 'type', 'storeId', 'items', 'amount', 'cashAfter', 'source', 'ruleId', 'note'];
  function packOp(op) {
    const a = OP_FIELDS.map(f => op[f] === undefined ? null : op[f]);
    while (a.length && a[a.length - 1] === null) a.pop();
    return a;
  }
  function unpackOp(a) {
    const op = {};
    OP_FIELDS.forEach((f, i) => { if (a[i] !== null && a[i] !== undefined) op[f] = a[i]; });
    if (!op.items) op.items = [];
    if (op.storeId === undefined) op.storeId = null;
    return op;
  }
  function serialize(state) {
    return JSON.stringify(Object.assign({}, state, { ops: undefined, packedOps: state.ops.map(packOp) }));
  }
  function deserialize(text) {
    const s = JSON.parse(text);
    if (!s || s.version !== VERSION || !Array.isArray(s.packedOps)) throw new Error('Сохранение повреждено или от другой версии.');
    s.ops = s.packedOps.map(unpackOp);
    delete s.packedOps;
    return s;
  }

  const Engine = {
    VERSION, START_CASH, PRODUCTS, STAGES, STAGE_ORDER, UPGRADES, NEW_STORE_COST, DEFAULT_ALPHA,
    productById, productsForStage, newGame, purchase, sale, withdraw, upgrade, upgradeStatus, totals,
    addRule, removeRule, runAutomation, simulateDay, simulateDays, getForecast, resetAdaptation, setAlpha,
    initialForecast, report, reconcile, serialize, deserialize, fmt, stockOf, storeById
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine; else root.Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);

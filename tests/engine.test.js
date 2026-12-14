// Запуск: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/engine.js');

test('поставка увеличивает запас и уменьшает деньги', () => {
  const s = E.newGame(1);
  const r = E.purchase(s, 's1', 'water', 10);
  assert.ok(r.ok);
  assert.strictEqual(E.stockOf(s, 's1', 'water'), 10);
  assert.strictEqual(s.cash, E.START_CASH - 10 * 120);
});

test('продажа уменьшает запас и увеличивает деньги', () => {
  const s = E.newGame(1);
  E.purchase(s, 's1', 'water', 10);
  const cash = s.cash;
  const r = E.sale(s, 's1', [['water', 3]]);
  assert.ok(r.ok);
  assert.strictEqual(E.stockOf(s, 's1', 'water'), 7);
  assert.strictEqual(s.cash, cash + 3 * 200);
});

test('нельзя продать товар, которого нет', () => {
  const s = E.newGame(1);
  const r = E.sale(s, 's1', [['water', 1]]);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(s.ops.length, 0);
});

test('нехватка денег: заказ не проводится и ничего не меняет', () => {
  const s = E.newGame(1);
  s.cash = 100;
  const r = E.purchase(s, 's1', 'chips', 5);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(s.cash, 100);
  assert.strictEqual(E.stockOf(s, 's1', 'chips'), 0);
});

test('вместимость полки ограничивает поставку', () => {
  const s = E.newGame(1);
  const r = E.purchase(s, 's1', 'water', 61);
  assert.strictEqual(r.ok, false);
});

test('товар следующего этапа нельзя закупить в ларьке', () => {
  const s = E.newGame(1);
  assert.strictEqual(E.purchase(s, 's1', 'milk', 1).ok, false);
});

test('деньги владельца учитываются отдельно от денег магазина', () => {
  const s = E.newGame(1);
  const r = E.withdraw(s, 5000);
  assert.ok(r.ok);
  assert.strictEqual(s.cash, E.START_CASH - 5000);
  assert.strictEqual(s.ownerTaken, 5000);
  const rep = E.report(s, 1, 1);
  assert.strictEqual(rep.expenses, 0, 'вывод денег не расход');
  assert.strictEqual(rep.withdrawn, 5000);
});

test('автозаказ срабатывает при низком остатке и пишет событие', () => {
  const s = E.newGame(2);
  E.addRule(s, { storeId: 's1', productId: 'water', min: 5, qty: 20 });
  const res = E.runAutomation(s);
  assert.strictEqual(res.length, 1);
  assert.ok(res[0].ok);
  assert.strictEqual(E.stockOf(s, 's1', 'water'), 20);
  assert.strictEqual(s.ops[0].source, 'auto');
  assert.strictEqual(s.rules[0].fired, 1);
});

test('автозаказ без денег пропускается и объясняет причину', () => {
  const s = E.newGame(2);
  s.cash = 50;
  E.addRule(s, { storeId: 's1', productId: 'water', min: 5, qty: 20 });
  const res = E.runAutomation(s);
  assert.strictEqual(res[0].ok, false);
  assert.match(res[0].text, /Заказ пропущен/);
  assert.strictEqual(s.ops.length, 0);
});

test('большой поток операций сходится со сверкой', () => {
  const s = E.newGame(7);
  E.addRule(s, { storeId: '*', productId: '*', min: 10, mode: 'forecast', coverDays: 3 });
  E.simulateDays(s, 60);
  E.withdraw(s, 10000);
  assert.ok(s.ops.length > 1000, 'операций ' + s.ops.length);
  const rec = E.reconcile(s);
  assert.ok(rec.ok, JSON.stringify({ cash: rec.cash, fromOps: rec.cashFromOps }));
});

test('остаток никогда не уходит в минус', () => {
  const s = E.newGame(3);
  E.addRule(s, { storeId: '*', productId: '*', min: 3, qty: 15 });
  E.simulateDays(s, 30);
  for (const st of s.stores) for (const v of Object.values(st.stock)) assert.ok(v >= 0);
});

test('адаптация меняет прогноз, но не трогает операции; сброс возвращает начальные значения', () => {
  const s = E.newGame(4);
  E.addRule(s, { storeId: '*', productId: '*', min: 10, qty: 40 });
  const f0 = E.getForecast(s, 's1', 'water');
  E.simulateDays(s, 10);
  const opsBefore = JSON.stringify(s.ops);
  const f1 = E.getForecast(s, 's1', 'water');
  assert.notStrictEqual(f0, f1);
  E.resetAdaptation(s);
  assert.strictEqual(E.getForecast(s, 's1', 'water'), f0);
  assert.strictEqual(JSON.stringify(s.ops), opsBefore);
});

test('переход ларёк → магазин только при выполнении условий', () => {
  const s = E.newGame(5);
  assert.strictEqual(E.upgrade(s).ok, false);
  E.addRule(s, { storeId: '*', productId: '*', min: 10, mode: 'forecast', coverDays: 3 });
  let guard = 0;
  while (!E.upgradeStatus(s).ready && guard++ < 200) E.simulateDay(s);
  assert.ok(E.upgradeStatus(s).ready, 'за 200 дней ларёк должен вырасти');
  const r = E.upgrade(s);
  assert.ok(r.ok);
  assert.strictEqual(s.stage, 'shop');
  assert.ok(E.purchase(s, 's1', 'milk', 5).ok);
  assert.ok(E.reconcile(s).ok);
});

test('сохранение и загрузка дают ту же игру', () => {
  const s = E.newGame(6);
  E.purchase(s, 's1', 'bread', 10);
  E.simulateDays(s, 3);
  const t = E.deserialize(E.serialize(s));
  assert.deepStrictEqual(t, s);
  E.simulateDay(t); E.simulateDay(s);
  assert.deepStrictEqual(t, s, 'после загрузки игра продолжается так же');
});

test('отчёт: прибыль = выручка − себестоимость − расходы, закупки и вложения не расход', () => {
  const s = E.newGame(8);
  E.addRule(s, { storeId: '*', productId: '*', min: 10, qty: 30 });
  E.simulateDays(s, 5);
  const r = E.report(s, 1, 5);
  assert.strictEqual(r.profit, r.revenue - r.cogs - r.expenses);
  assert.ok(r.purchases > 0);
});

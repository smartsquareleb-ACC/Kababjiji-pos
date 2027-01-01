// Money and bread maths. Run: node --test tests/*.test.cjs
const test = require("node:test");
const assert = require("node:assert");
const C = require("../public/js/calc.js");
const rate = 89500, lpb = 6;

test("prices in USD convert to LBP at the rate", () => {
  assert.strictEqual(C.priceL({ amount: 6, cur: "USD" }, rate), 537000);
  assert.strictEqual(C.priceL({ amount: 150000, cur: "LBP" }, rate), 150000);
});

test("change: customer pays $20 for 1,574,000 LBP", () => {
  const c = C.change(1574000, 20, 0, rate, "lbp");
  assert.strictEqual(c.change, 216000);
  assert.strictEqual(c.changeLBP, 216000);
  const m = C.change(587000, 20, 0, rate, "mix"); // 1,203,000 change = $13 + 39,500
  assert.deepStrictEqual([m.changeUSD, m.changeLBP], [13, 39500]);
  assert.strictEqual(C.change(587000, 5, 0, rate, "lbp").owed, 139500);
});

test("bread split into bundles and loose loaves", () => {
  assert.deepStrictEqual(C.splitBread(117, lpb), { bundles: 19, loose: 3 });
});

const day = { startBundles: 20, startLoose: 0, addedLoaves: 0, openUSD: 0, openLBP: 1000000 };
const sale = (lines, paidUSD, paidLBP, changeLBP) => ({ lines, totalL: lines.reduce((a, l) => a + l.priceL * l.qty, 0), paidUSD, paidLBP, changeUSD: 0, changeLBP, void: false });
const sw = q => ({ name: "Meat Shawarma", qty: q, priceL: 537000, bread: 1 });
const pepsi = q => ({ name: "Pepsi", qty: q, priceL: 150000, bread: 0 });

test("day summary, bread check and drawer check find a shortage", () => {
  const sales = [sale([sw(2), pepsi(1)], 20, 0, 566000), sale([sw(1)], 0, 537000, 0), { ...sale([sw(1)], 0, 537000, 0), void: true }];
  const s = C.summary(day, sales, lpb);
  assert.strictEqual(s.orders, 2);
  assert.strictEqual(s.breadSold, 3);
  assert.strictEqual(s.breadLeft, 117);
  assert.strictEqual(s.expUSD, 20);
  assert.strictEqual(s.expLBP, 1000000 - 566000 + 537000);
  // counted 19 bundles + 1 loose = 115 loaves, so 5 used for 3 sold: 2 missing
  const b = C.breadCheck({ ...day, breadCount: { bundles: 19, loose: 1 } }, s, lpb);
  assert.strictEqual(b.missing, 2);
  assert.strictEqual(b.missingL, 1074000);
  const c = C.cashCheck({ ...day, cashCount: { usd: 20, lbp: 500000 } }, s, rate, b);
  assert.strictEqual(c.diff, 500000 - 971000);
  assert.strictEqual(C.verdict(c.diff, 10000), "short");
  assert.strictEqual(c.byBread, 1000000 + 5 * 537000 + 150000);
});

test("a bread count higher than the day's stock is flagged, not turned into negative loaves", () => {
  const s = C.summary(day, [], lpb);
  const b = C.breadCheck({ ...day, breadCount: { bundles: 50, loose: 0 } }, s, lpb, 537000);
  assert.strictEqual(b.invalid, true);
  const c = C.cashCheck({ ...day, cashCount: { usd: 98, lbp: 0 } }, s, rate, b);
  assert.strictEqual(c.byBread, undefined);
});

test("leftover bread, moves and waste: kept bread is stock, moved and wasted bread is not", () => {
  const d = { carried: 10, startBundles: 5, startLoose: 0, addedLoaves: 6, breadMoves: [{ type: "move", loaves: 4 }, { type: "waste", loaves: 2 }] };
  assert.strictEqual(C.breadTotal(d, lpb), 10 + 30 + 6 - 6);
});

test("open checks hold bread: not missing, not expected in the drawer yet", () => {
  const checks = [{ lines: [sw(2)] }];
  const s = C.summary(day, [sale([sw(1)], 0, 537000, 0)], lpb, checks);
  assert.strictEqual(s.breadLeft, 120 - 1 - 2);
  assert.strictEqual(s.checksL, 1074000);
  const b = C.breadCheck({ ...day, breadCount: { bundles: 19, loose: 3 } }, s, lpb); // 117 left -> 3 used = 1 sold + 2 on checks
  assert.strictEqual(b.missing, 0);
  const c = C.cashCheck({ ...day, cashCount: { usd: 0, lbp: 1537000 } }, s, rate, b);
  assert.strictEqual(c.diffBread, 0);
});

test("debts: bread used and counted as a sale, but no money expected until it is paid", () => {
  const debtSale = { ...sale([sw(2)], 0, 0, 0), debt: true };
  const s = C.summary(day, [sale([sw(1)], 0, 537000, 0), debtSale], lpb);
  assert.strictEqual(s.orders, 2);
  assert.strictEqual(s.debtL, 1074000);
  assert.strictEqual(s.expLBP, 1000000 + 537000);
  const b = C.breadCheck({ ...day, breadCount: { bundles: 19, loose: 3 } }, s, lpb);
  assert.strictEqual(b.missing, 0);
  const c = C.cashCheck({ ...day, cashCount: { usd: 0, lbp: 1537000 } }, s, rate, b);
  assert.strictEqual(c.diff, 0);
  assert.strictEqual(c.diffBread, 0);
  // Paid on another day: drawer money, not a sale, no bread.
  const pay = { lines: [], totalL: 1074000, paidUSD: 0, paidLBP: 1074000, changeUSD: 0, changeLBP: 0, debtPay: "d1" };
  const s2 = C.summary(day, [pay], lpb);
  assert.strictEqual(s2.orders, 0);
  assert.strictEqual(s2.totalL, 0);
  assert.strictEqual(s2.expLBP, 1000000 + 1074000);
  assert.strictEqual(s2.breadSold, 0);
});

test("drinks: start + delivered - sold vs counted", () => {
  const pep = q => ({ id: "pepsi", name: "Pepsi", qty: q, priceL: 150000, bread: 0 });
  const sales = [sale([pep(3)], 0, 450000, 0), { ...sale([pep(2)], 0, 0, 0), debt: true }, { ...sale([pep(5)], 0, 750000, 0), void: true }];
  const r = C.drinkCheck({ pepsi: 24, water: 12 }, { pepsi: 6 }, sales, { pepsi: 23, water: 12 }, ["pepsi", "water"]);
  assert.strictEqual(r.pepsi.sold, 5);
  assert.strictEqual(r.pepsi.expected, 25);
  assert.strictEqual(r.pepsi.missing, 2);
  assert.strictEqual(r.water.missing, 0);
});

test("soft drinks: Pepsi, 7Up, Diet, Mirinda become one Soft Drink", () => {
  const menu = [
    { id: "meat", name: "Meat Shawarma", bread: 1, color: "meat" },
    { id: "pepsi", name: "Pepsi", ar: "بيبسي", amount: 150000, cur: "LBP", bread: 0, color: "drink" },
    { id: "7up", name: "7Up", amount: 150000, cur: "LBP", bread: 0, color: "drink" },
    { id: "x1", name: "Diet", amount: 150000, cur: "LBP", bread: 0, color: "side", count: true },
    { id: "mirinda", name: "Mirinda", amount: 150000, cur: "LBP", bread: 0, color: "drink" },
    { id: "almaza", name: "Almaza", amount: 150000, cur: "LBP", bread: 0, color: "drink" },
    { id: "water", name: "Water", amount: 50000, cur: "LBP", bread: 0, color: "drink" }
  ];
  const m = C.mergeSoft(menu);
  assert.deepStrictEqual(m.map(i => i.id), ["meat", "soft", "almaza", "water"]);
  assert.deepStrictEqual(m[1].aliases, ["pepsi", "7up", "x1", "mirinda"]);
  assert.strictEqual(m[1].amount, 150000);
  assert.strictEqual(C.mergeSoft(m), null);
  const al = C.aliasMap(m);
  // A day opened with per-brand counts still checks out against the one Soft Drink count.
  const line = (id, q) => ({ id, name: id, qty: q, priceL: 150000, bread: 0 });
  const sales = [sale([line("pepsi", 2), line("soft", 3)], 0, 750000, 0), sale([line("x1", 1)], 0, 150000, 0)];
  const r = C.drinkCheck({ pepsi: 10, "7up": 5, x1: 3, water: 4 }, { soft: 6 }, sales, { soft: 17, water: 4 }, ["soft", "water"], al);
  assert.strictEqual(r.soft.start, 18);
  assert.strictEqual(r.soft.sold, 6);
  assert.strictEqual(r.soft.expected, 18);
  assert.strictEqual(r.soft.missing, 1);
  assert.strictEqual(r.water.missing, 0);
});

test("typed amounts: decimal comma and thousands comma", () => {
  const cases = { "5,50": 5.5, "5,5": 5.5, "0,75": 0.75, "5.50": 5.5, "150,000": 150000, "1,574,000": 1574000, "1,500": 1500, "150 000": 150000,
    "1,574.50": 1574.5, "1.574,50": 1574.5, "1,574,000.50": 1574000.5, "537,0000": 5370000, "89500": 89500, "5,": 5, "": 0, "abc": 0, "-5,50": -5.5 };
  for (const [t, n] of Object.entries(cases)) assert.strictEqual(C.num(t), n, t);
  assert.strictEqual(C.num(null), 0);
  assert.strictEqual(C.num((1574000).toLocaleString("en-US")), 1574000);
});

test("a mid-day count is not short because of what happened after it", () => {
  const at = (t, x) => ({ ...x, t });
  const morning = at(100, sale([sw(2)], 0, 1074000, 0)), later = [at(300, sale([sw(3), pepsi(1)], 0, 1761000, 0))];
  const snap = C.countSnap(day, lpb, []);
  const counted = { ...day, breadCount: { bundles: 19, loose: 4, t: 200, ...snap }, cashCount: { usd: 0, lbp: 2074000, t: 210 } };
  const check = (d, sales, checks) => {
    const b = C.breadCheck(d, C.summaryAt(d, sales, lpb, checks, d.breadCount), lpb, 537000);
    return { b, c: C.cashCheck(d, C.summaryAt(d, sales, lpb, checks, d.cashCount), rate, b) };
  };
  // More sales, a delivery and moved bread after the count change nothing.
  const d2 = { ...counted, addedLoaves: 12, breadMoves: [{ type: "move", loaves: 6, t: 250 }] };
  for (const [d, sales] of [[counted, [morning]], [counted, [morning, ...later]], [d2, [morning, ...later]]]) {
    const { b, c } = check(d, sales, []);
    assert.strictEqual(b.missing, 0); assert.strictEqual(c.diff, 0); assert.strictEqual(c.diffBread, 0);
  }
  // Money really missing at the count is still found afterwards.
  const s = check({ ...counted, cashCount: { usd: 0, lbp: 1537000, t: 210 } }, [morning, ...later], []);
  assert.strictEqual(s.c.diff, -537000);
  // Bread counted first, cash counted after more sales.
  const e = check({ ...counted, cashCount: { usd: 0, lbp: 3835000, t: 400 } }, [morning, ...later], []);
  assert.strictEqual(e.c.diff, 0); assert.strictEqual(e.c.diffBread, 0);
});

test("a mid-day count with a check that is paid later stays correct", () => {
  const chk = { id: "k1", t: 50, lines: [sw(2)] };
  const d = { ...day, breadCount: { bundles: 19, loose: 4, t: 200, ...C.countSnap(day, lpb, [chk]) } };
  const miss = (sales, checks) => C.breadCheck(d, C.summaryAt(d, sales, lpb, checks, d.breadCount), lpb, 537000).missing;
  assert.strictEqual(miss([], [chk]), 0);
  assert.strictEqual(miss([{ ...sale([sw(2)], 0, 1074000, 0), t: 300, checkId: "k1" }], []), 0);
  // Paid before the count on a device that synced after it: counted once.
  assert.strictEqual(miss([{ ...sale([sw(2)], 0, 1074000, 0), t: 150, checkId: "k1" }], []), 0);
});

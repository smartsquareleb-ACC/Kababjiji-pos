// Money and bread maths for Kabab Jiji. Pure functions: used by the app and by the tests in node.
// All money is kept in whole LBP. A sale stores the dollar rate it was made at.
(function (root) {
  const C = {};

  // Reads a typed amount. A comma is a thousands separator in "150,000" and "1,574,000", but a decimal comma
  // when one or two digits follow it ("5,50"). With both signs, the last one is the decimal: "1,574.50", "1.574,50".
  C.num = v => {
    let s = String(v ?? "").replace(/\s/g, "");
    const c = s.lastIndexOf(","), d = s.lastIndexOf(".");
    if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    else if (/^[^,]*,\d{1,2}$/.test(s)) s = s.replace(",", ".");
    else s = s.replace(/,/g, "");
    const n = parseFloat(s); return isFinite(n) ? n : 0;
  };

  C.priceL = (item, rate) => item.cur === "USD" ? Math.round(item.amount * rate) : Math.round(item.amount);

  // 125 loaves at 6 a bundle -> 20 bundles + 5 loose
  C.splitBread = (n, lpb) => {
    const sign = n < 0 ? -1 : 1, a = Math.abs(n);
    return { bundles: sign * Math.floor(a / lpb), loose: sign * (a % lpb) };
  };

  // What the customer gave, and the change to give back.
  // mode: "lbp" all change in lira, "mix" whole dollars + the rest in lira, "usd" all in dollars.
  C.change = (totalL, paidUSD, paidLBP, rate, mode) => {
    const paid = Math.round(paidLBP || 0) + Math.round((paidUSD || 0) * rate);
    const ch = paid - totalL;
    let usd = 0, lbp = ch;
    if (ch > 0 && mode === "mix") { usd = Math.floor(ch / rate); lbp = ch - Math.round(usd * rate); }
    if (ch > 0 && mode === "usd") { usd = Math.round(ch / rate * 100) / 100; lbp = 0; }
    return { paid, change: ch, owed: ch < 0 ? -ch : 0, changeUSD: ch > 0 ? usd : 0, changeLBP: ch > 0 ? lbp : 0 };
  };

  // Bread in the shop today: kept from yesterday + new bread at the start + deliveries, minus bread moved to the
  // main shop or thrown away. Moved and wasted loaves never count as sandwiches, so they stay out of the cash check.
  C.breadOut = day => (day && day.breadMoves || []).reduce((a, m) => a + (m.loaves || 0), 0);
  C.breadTotal = (day, lpb) => day ? (day.carried || 0) + (day.startBundles || 0) * lpb + (day.startLoose || 0) + (day.addedLoaves || 0) - C.breadOut(day) : 0;

  // Everything the owner needs about one day, from the day document and its sales.
  C.summary = (day, sales, lpb, checks) => {
    const live = (sales || []).filter(s => !s.void);
    let totalL = 0, breadSold = 0, inUSD = 0, inLBP = 0, breadQ = 0, breadM = 0, otherL = 0, debtL = 0, debtPaidL = 0, debts = 0, orders = 0;
    const byItem = {};
    for (const s of live) {
      inUSD += (s.paidUSD || 0) - (s.changeUSD || 0);
      inLBP += (s.paidLBP || 0) - (s.changeLBP || 0);
      // An old debt paid today: money comes into the drawer, but it is not a new sale and uses no bread.
      if (s.debtPay) { debtPaidL += s.totalL; continue; }
      orders++; totalL += s.totalL;
      // Sold on debt today: bread is used and it is a sale, but no money is in the drawer.
      if (s.debt) { debtL += s.totalL; debts++; }
      for (const l of s.lines) {
        const m = l.priceL * l.qty;
        const k = byItem[l.name] || (byItem[l.name] = { qty: 0, totalL: 0 });
        k.qty += l.qty; k.totalL += m;
        if (l.bread > 0) { breadSold += l.bread * l.qty; breadQ += l.bread * l.qty; breadM += m; } else otherL += m;
      }
    }
    // Sandwiches on open checks (eaten, not paid yet) use bread but no money is in the drawer yet.
    let checkBread = 0, checksL = 0;
    for (const c of checks || []) for (const l of c.lines) { checkBread += (l.bread || 0) * l.qty; checksL += l.priceL * l.qty; }
    const breadTotal = C.breadTotal(day, lpb);
    return {
      orders, totalL, debts, debtL, debtPaidL, breadTotal, breadSold, breadLeft: breadTotal - breadSold - checkBread,
      openChecks: (checks || []).length, checkBread, checksL,
      inUSD, inLBP, byItem, otherL,
      // money one loaf should bring in: the average price of bread items sold today
      loafL: breadQ ? breadM / breadQ : null,
      expUSD: (day ? day.openUSD || 0 : 0) + inUSD,
      expLBP: (day ? day.openLBP || 0 : 0) + inLBP
    };
  };

  // What to keep with a bread count, so it can still be judged later in the day: the bread the shop had had
  // so far, and the loaves on each open check.
  C.countSnap = (day, lpb, checks) => ({ total: C.breadTotal(day, lpb),
    checks: Object.fromEntries((checks || []).map(c => [c.id, c.lines.reduce((a, l) => a + (l.bread || 0) * l.qty, 0)])) });

  // The day as it stood when something was counted. A count is compared with this, never with later sales,
  // deliveries or moved bread, which would look like missing money or loaves.
  C.summaryAt = (day, sales, lpb, checks, count) => {
    const t = count.t || Infinity, before = (sales || []).filter(s => s.t <= t);
    const sum = C.summary(day, before, lpb);
    const settled = new Set(before.map(s => s.checkId).filter(Boolean)), snap = count.checks || {};
    let onChecks = 0;
    for (const [id, n] of Object.entries(snap)) if (!settled.has(id)) onChecks += n;
    // Checks opened before the count on a device that only synced afterwards.
    for (const c of checks || []) if (!(c.id in snap) && (c.t || 0) <= t) for (const l of c.lines) onChecks += (l.bread || 0) * l.qty;
    const total = count.total != null ? count.total
      : C.breadTotal({ ...day, breadMoves: (day.breadMoves || []).filter(m => !m.t || m.t <= t) }, lpb);
    return { ...sum, breadTotal: total, checkBread: onChecks, breadLeft: total - sum.breadSold - onChecks };
  };

  // Bread count: loaves physically left vs what the sales say should be left.
  C.breadCheck = (day, sum, lpb, fallbackLoafL) => {
    if (!day || !day.breadCount) return null;
    const counted = day.breadCount.bundles * lpb + day.breadCount.loose;
    const used = sum.breadTotal - counted, missing = used - sum.breadSold - (sum.checkBread || 0);
    // More bread counted than there was today: the count (or the starting stock) was typed wrong.
    if (used < 0) return { counted, used, sold: sum.breadSold, invalid: true };
    const loafL = sum.loafL || fallbackLoafL || 0;
    // Money is expected only for paid sandwiches; loaves on open checks are not missing.
    return { counted, used, sold: sum.breadSold, onChecks: sum.checkBread || 0, missing, missingL: Math.round(missing * loafL), loafL, paidUsed: used - (sum.checkBread || 0) };
  };

  // Drawer count vs expected. diff < 0 means money is missing. Values in LBP at the rate given.
  C.cashCheck = (day, sum, rate, bread) => {
    if (!day || !day.cashCount) return null;
    const counted = Math.round(day.cashCount.lbp) + Math.round(day.cashCount.usd * rate);
    const expected = Math.round(sum.expLBP) + Math.round(sum.expUSD * rate);
    const out = { counted, expected, diff: counted - expected, usd: day.cashCount.usd, lbp: day.cashCount.lbp };
    if (bread && !bread.invalid) {
      const float = Math.round(day.openLBP || 0) + Math.round((day.openUSD || 0) * rate);
      // Paid sandwiches when the cash was counted, plus the loaves the bread count found missing.
      // (The bread may have been counted at another time than the cash.)
      const loafL = sum.loafL || bread.loafL;
      out.paidUsed = sum.breadSold + bread.missing; out.loafL = loafL;
      out.byBread = float + Math.round(out.paidUsed * loafL) + sum.otherL - (sum.debtL || 0) + (sum.debtPaidL || 0);
      out.diffBread = counted - out.byBread;
    }
    return out;
  };

  // Drinks (counted in pieces): count at the start + delivered - sold should be what is counted at the close.
  // ids: the menu items that are counted. Debt sales are sold too; debt payments sell nothing.
  // alias: old item id -> the item it is now counted as (Pepsi, 7Up, Diet, Mirinda -> one "Soft Drink").
  C.regroup = (o, alias) => { if (!o) return o; const r = {}; for (const [k, v] of Object.entries(o)) { const id = (alias && alias[k]) || k; r[id] = (r[id] || 0) + v; } return r; };
  C.drinkCheck = (start, added, sales, counted, ids, alias) => {
    const sold = {}, A = id => (alias && alias[id]) || id;
    start = C.regroup(start, alias); added = C.regroup(added, alias); counted = C.regroup(counted, alias);
    for (const s of sales || []) if (!s.void && !s.debtPay) for (const l of s.lines) sold[A(l.id)] = (sold[A(l.id)] || 0) + l.qty;
    const out = {};
    for (const id of ids) {
      const st = (start || {})[id] || 0, ad = (added || {})[id] || 0, so = sold[id] || 0, exp = st + ad - so;
      const c = counted && counted[id] != null ? counted[id] : null;
      out[id] = { start: st, added: ad, sold: so, expected: exp, counted: c, missing: c == null ? null : exp - c };
    }
    return out;
  };

  // Soft drinks are one item: these names on the menu are folded into it.
  C.SOFT_RE = /pepsi|7\s*-?\s*up|seven\s*up|diet|mirinda|miranda|soft\s*drink|بيبسي|سفن|دايت|ميرندا|ميريندا/i;
  // Returns the menu with Pepsi, 7Up, Diet, Mirinda... replaced by one "Soft Drink" (or null if nothing to change).
  C.mergeSoft = menu => {
    const isSoft = i => i.id !== "soft" && (i.color === "drink" || i.count) && !i.bread && C.SOFT_RE.test(i.name + " " + (i.ar || ""));
    const olds = menu.filter(isSoft); if (!olds.length) return null;
    const cur = menu.find(i => i.id === "soft"), first = olds[0];
    const soft = { ...(cur || { id: "soft", name: "Soft Drink", ar: "سوفت درينك", amount: first.amount, cur: first.cur, bread: 0, color: "drink", count: true }) };
    soft.aliases = [...new Set([...(soft.aliases || []), ...olds.map(i => i.id)])];
    const out = []; let put = !!cur;
    for (const i of menu) { if (i.id === "soft") out.push(soft); else if (isSoft(i)) { if (!put) { out.push(soft); put = true; } } else out.push(i); }
    return out;
  };
  // old id -> new id, from the aliases kept on menu items.
  C.aliasMap = menu => { const a = { pepsi: "soft", "7up": "soft", mirinda: "soft", diet: "soft" }; for (const i of menu || []) for (const x of i.aliases || []) a[x] = i.id; for (const i of menu || []) delete a[i.id]; return a; };

  C.verdict = (diff, tol) => Math.abs(diff) <= tol ? "ok" : diff < 0 ? "short" : "over";

  if (typeof module !== "undefined" && module.exports) module.exports = C; else root.Calc = C;
})(this);

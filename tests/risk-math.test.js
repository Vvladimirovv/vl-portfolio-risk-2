const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../risk-math.js");

const close = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} to be within ${eps} of ${expected}`);
const day = (n) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
const isWeekend = (n) => [0, 6].includes(new Date(Date.UTC(2026, 0, 1 + n)).getUTCDay());

test("dailyReturns: simple returns, skips a non-positive previous close", () => {
  const r = R.dailyReturns([100, 110, 99]);
  close(r[0], 0.1);
  close(r[1], -0.1);
  assert.deepEqual(R.dailyReturns([0, 5, 10]), [1]); // 0 -> 5 skipped, 5 -> 10 = +100%
});

test("stdev: sample deviation, 0 for fewer than 2 values", () => {
  close(R.stdev([1, 2, 3, 4]), 1.2909944487358056);
  assert.equal(R.stdev([5]), 0);
});

test("annualizedVolatility: crypto (365) vs equities (252)", () => {
  const returns = [0.01, -0.02, 0.015, 0.005];
  close(R.annualizedVolatility(returns, 365) / R.annualizedVolatility(returns), Math.sqrt(365 / 252));
});

test("alignedCorrelation: +1 / -1 for mirrored return series", () => {
  const rets = Array.from({ length: 40 }, (_, k) => 0.01 * Math.sin(k * 1.7) + 0.004 * Math.cos(k * 0.9));
  const build = (sign) => {
    let p = 100;
    return [{ date: day(0), close: p }].concat(rets.map((r, k) => ({ date: day(k + 1), close: (p *= 1 + sign * r) })));
  };
  close(R.alignedCorrelation(build(1), build(1)), 1, 1e-9);
  close(R.alignedCorrelation(build(1), build(-1)), -1, 1e-9);
});

test("alignedCorrelation: crypto (7 days) vs stock (5 days) is matched by DATE, not by index", () => {
  // The stock only has weekday closes. The crypto series has the same closes on
  // those weekdays plus wild weekend prices in between.
  const stock = [];
  const crypto = [];
  let p = 100;
  for (let n = 0; n < 90; n++) {
    if (isWeekend(n)) {
      crypto.push({ date: day(n), close: p * (n % 2 ? 1.06 : 0.94) });
    } else {
      p *= 1 + 0.01 * Math.sin(n * 1.3) + 0.004 * Math.cos(n * 0.7);
      stock.push({ date: day(n), close: p });
      crypto.push({ date: day(n), close: p });
    }
  }
  close(R.alignedCorrelation(crypto, stock), 1, 1e-9);
  // The old index-based pairing gives a clearly different (wrong) answer for the same data:
  const naive = R.pearsonCorrelation(
    R.dailyReturns(crypto.map((r) => r.close)),
    R.dailyReturns(stock.map((r) => r.close))
  );
  assert.ok(Math.abs(naive - 1) > 0.05, `naive correlation was ${naive}, expected it to be clearly wrong`);
});

test("alignedCorrelation: null when the overlap is too short", () => {
  const a = Array.from({ length: 10 }, (_, k) => ({ date: day(k), close: 100 + k }));
  assert.equal(R.alignedCorrelation(a, a), null);
  assert.equal(R.alignedCorrelation(undefined, a), null);
});

test("downsideDeviation: sqrt(mean(min(r,0)^2)) over all returns", () => {
  const r = [0.02, -0.01, -0.03, 0.01];
  close(R.downsideDeviation(r, 0), Math.sqrt((0.01 ** 2 + 0.03 ** 2) / 4));
  // not the same thing as the stdev of the negative returns (the old, wrong formula)
  assert.ok(Math.abs(R.downsideDeviation(r, 0) - R.stdev([-0.01, -0.03])) > 0.001);
});

test("maxDrawdown: worst peak-to-trough", () => {
  close(R.maxDrawdown([100, 120, 90, 130, 65]), -0.5);
  assert.equal(R.maxDrawdown([1, 2, 3]), 0);
});

test("navSeriesByDay: keeps the last snapshot of each UTC day, drops bad rows", () => {
  const out = R.navSeriesByDay([
    { timestamp: "2026-03-02T20:00:00Z", nav: 1100 },
    { timestamp: "2026-03-02T08:00:00Z", nav: 1000 },
    { timestamp: "2026-03-01T12:00:00Z", nav: 900 },
    { timestamp: "garbage", nav: 5 },
    { timestamp: "2026-03-03T12:00:00Z", nav: 0 },
  ]);
  assert.deepEqual(out, [{ date: "2026-03-01", nav: 900 }, { date: "2026-03-02", nav: 1100 }]);
});

function navSeries(count, gapDays) {
  let nav = 1000;
  const out = [{ date: day(0), nav }];
  for (let i = 1; i < count; i++) {
    nav *= i % 2 ? 1.02 : 0.99;
    out.push({ date: day(i * gapDays), nav });
  }
  return out;
}

test("performanceRatios: refuses fewer than 30 daily points", () => {
  const res = R.performanceRatios(navSeries(10, 1));
  assert.equal(res.ok, false);
  assert.equal(res.have, 10);
  assert.equal(res.need, 30);
});

test("performanceRatios: matches an independent calculation", () => {
  const daily = navSeries(31, 1);
  const rets = daily.slice(1).map((d, i) => d.nav / daily[i].nav - 1);
  const m = rets.reduce((s, v) => s + v, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((s, v) => s + (v - m) ** 2, 0) / (rets.length - 1));
  const dd = Math.sqrt(rets.reduce((s, v) => s + Math.min(v, 0) ** 2, 0) / rets.length);
  const res = R.performanceRatios(daily);
  assert.equal(res.ok, true);
  close(res.sharpe, (m / sd) * Math.sqrt(365));
  close(res.sortino, (m / dd) * Math.sqrt(365));
});

test("performanceRatios: annualises with the real gap between snapshots", () => {
  const dailyRes = R.performanceRatios(navSeries(31, 1));
  const everyOtherDay = R.performanceRatios(navSeries(31, 2));
  close(everyOtherDay.sharpe, dailyRes.sharpe / Math.SQRT2, 1e-9);
});

test("portfolioVar: single position, hedge, and uncorrelated", () => {
  const z = 1.645;
  const one = [{ value: 1000, sigma: 0.02 }];
  close(R.portfolioVar(one, () => 1, z), 1000 * 0.02 * z);
  const hedged = [{ value: 1000, sigma: 0.02 }, { value: -1000, sigma: 0.02 }];
  close(R.portfolioVar(hedged, () => 1, z), 0, 1e-9);
  const pair = [{ value: 1000, sigma: 0.02 }, { value: 1000, sigma: 0.02 }];
  close(R.portfolioVar(pair, () => 0, z), z * 1000 * 0.02 * Math.SQRT2);
  close(R.portfolioVar(pair, () => 1, z), 2 * 1000 * 0.02 * z);
});

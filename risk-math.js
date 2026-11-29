/* Pure risk maths for the dashboard. No DOM, no network, so it can be unit-tested
 * with `node --test`. Loaded in the browser as window.RiskMath and in Node via require(). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RiskMath = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MIN_CORR_OBSERVATIONS = 20; // fewer overlapping returns than this = no correlation
  const MIN_PERFORMANCE_DAYS = 30;  // fewer daily NAV points than this = no Sharpe/Sortino

  function mean(values) {
    return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
  }

  function dailyReturns(closes) {
    const returns = [];
    for (let i = 1; i < closes.length; i++) {
      if (closes[i - 1] > 0) returns.push(closes[i] / closes[i - 1] - 1);
    }
    return returns;
  }

  // Sample standard deviation (n - 1).
  function stdev(values) {
    if (values.length < 2) return 0;
    const m = mean(values);
    return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1));
  }

  // 252 trading days for equities/FX, 365 for crypto (it trades every day).
  function annualizedVolatility(returns, periodsPerYear = 252) {
    return stdev(returns) * Math.sqrt(periodsPerYear);
  }

  function pearsonCorrelation(a, b) {
    const n = Math.min(a.length, b.length);
    if (n < 2) return 0;
    const aSlice = a.slice(-n);
    const bSlice = b.slice(-n);
    const meanA = mean(aSlice);
    const meanB = mean(bSlice);
    let cov = 0, varA = 0, varB = 0;
    for (let i = 0; i < n; i++) {
      const da = aSlice[i] - meanA;
      const db = bSlice[i] - meanB;
      cov += da * db;
      varA += da * da;
      varB += db * db;
    }
    if (varA === 0 || varB === 0) return 0;
    return cov / Math.sqrt(varA * varB);
  }

  // Returns of two price histories ([{date, close}]) measured only between dates
  // that BOTH series have. Matching by array index instead would pair a crypto
  // Sunday with a stock Monday as soon as one series has weekend prices.
  function alignedReturns(historyA, historyB) {
    const closeB = new Map();
    for (const row of historyB) closeB.set(row.date, row.close);
    const common = historyA
      .filter((row) => closeB.has(row.date))
      .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
    const a = [];
    const b = [];
    for (let i = 1; i < common.length; i++) {
      const prevA = common[i - 1].close;
      const prevB = closeB.get(common[i - 1].date);
      if (prevA > 0 && prevB > 0) {
        a.push(common[i].close / prevA - 1);
        b.push(closeB.get(common[i].date) / prevB - 1);
      }
    }
    return { a, b };
  }

  // null when the two histories overlap too little to say anything.
  function alignedCorrelation(historyA, historyB, minObservations = MIN_CORR_OBSERVATIONS) {
    const { a, b } = alignedReturns(historyA || [], historyB || []);
    if (a.length < minObservations) return null;
    return pearsonCorrelation(a, b);
  }

  // Downside deviation against a target: sqrt(mean(min(r - target, 0)^2)) over ALL returns.
  function downsideDeviation(returns, target = 0) {
    if (!returns.length) return 0;
    return Math.sqrt(mean(returns.map((r) => Math.min(r - target, 0) ** 2)));
  }

  function maxDrawdown(series) {
    let peak = series[0];
    let worst = 0;
    for (const value of series) {
      peak = Math.max(peak, value);
      if (peak > 0) worst = Math.min(worst, (value - peak) / peak);
    }
    return worst;
  }

  // One NAV per UTC calendar day (the last snapshot of that day), oldest first.
  function navSeriesByDay(snapshots) {
    const byDay = new Map();
    for (const snapshot of snapshots) {
      const t = new Date(snapshot.timestamp);
      const nav = Number(snapshot.nav);
      if (!Number.isFinite(t.getTime()) || !Number.isFinite(nav) || nav <= 0) continue;
      const day = t.toISOString().slice(0, 10);
      const prev = byDay.get(day);
      if (!prev || t > prev.t) byDay.set(day, { t, nav });
    }
    return [...byDay.entries()]
      .sort((x, y) => (x[0] < y[0] ? -1 : 1))
      .map(([date, v]) => ({ date, nav: v.nav }));
  }

  function daysBetween(dateA, dateB) {
    return (Date.parse(dateB) - Date.parse(dateA)) / 86400000;
  }

  // Sharpe/Sortino on daily NAV points, risk-free rate 0, annualised with the real
  // average gap between observations. NAV includes deposits/withdrawals (not flow-adjusted).
  function performanceRatios(daily, minDays = MIN_PERFORMANCE_DAYS) {
    if (daily.length < minDays) return { ok: false, have: daily.length, need: minDays };
    const returns = [];
    const gaps = [];
    for (let i = 1; i < daily.length; i++) {
      returns.push(daily[i].nav / daily[i - 1].nav - 1);
      gaps.push(daysBetween(daily[i - 1].date, daily[i].date));
    }
    const periodsPerYear = 365 / mean(gaps);
    const scale = Math.sqrt(periodsPerYear);
    const vol = stdev(returns);
    const downside = downsideDeviation(returns, 0);
    return {
      ok: true,
      observations: returns.length,
      periodsPerYear,
      sharpe: vol ? (mean(returns) / vol) * scale : 0,
      sortino: downside ? (mean(returns) / downside) * scale : 0,
      maxDrawdown: maxDrawdown(daily.map((d) => d.nav)),
    };
  }

  // Parametric (variance-covariance) VaR. items: [{value, sigma}] with value signed
  // (short = negative) and sigma the 1-day return volatility; corrFn(i, j) for i < j.
  function portfolioVar(items, corrFn, z) {
    let variance = 0;
    for (let i = 0; i < items.length; i++) {
      variance += items[i].value ** 2 * items[i].sigma ** 2;
      for (let j = i + 1; j < items.length; j++) {
        variance += 2 * items[i].value * items[j].value * items[i].sigma * items[j].sigma * corrFn(i, j);
      }
    }
    return Math.sqrt(Math.max(0, variance)) * z;
  }

  return {
    dailyReturns, stdev, annualizedVolatility, pearsonCorrelation, alignedReturns,
    alignedCorrelation, downsideDeviation, maxDrawdown, navSeriesByDay,
    performanceRatios, portfolioVar,
  };
});

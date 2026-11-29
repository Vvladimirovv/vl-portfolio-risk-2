const assetClasses = ["Cash", "Crypto", "Equity", "ETF", "Forex", "Other"];

const icons = {
  dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>',
  positions: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 6v12"/></svg>',
  journal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M6 4h12a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M12 5v14M5 12h14"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg>',
  sync: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M21 12a9 9 0 0 1-15.5 6.2"/><path d="M3 12A9 9 0 0 1 18.5 5.8"/><path d="M18 2v4h4M6 22v-4H2"/></svg>',
  scenario: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M3 17 9 7l4 7 3-4 5 7"/><path d="M4 20h16"/></svg>',
  controls: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3"/><path d="M2 14h4M10 8h4M18 16h4"/></svg>',
  snapshot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 7h3l2-3h6l2 3h3v13H4Z"/><circle cx="12" cy="13" r="3"/></svg>',
  analytics: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 4v16h16"/><circle cx="8" cy="14" r="1.5"/><circle cx="13" cy="9" r="1.5"/><circle cx="18" cy="12" r="1.5"/><path d="M8 14 13 9l5 3"/></svg>'
};

const BASE_CURRENCY = "EUR";

const defaultRiskRules = {
  maxRiskPerTradePct: 0.5,
  maxGrossExposurePct: 200,
  maxPositionConcentrationPct: 30,
  maxThemeConcentrationPct: 45
};

const supportedCurrencies = ["EUR", "USD", "GBP", "CHF", "JPY"];
const HISTORY_DAYS = 90;
const zScore95 = 1.645;
const zScore99 = 2.326;
// Risk maths lives in risk-math.js (unit-tested: `npm test`).
const { dailyReturns, stdev, annualizedVolatility, alignedCorrelation, portfolioVar, navSeriesByDay, performanceRatios } = RiskMath;

let state = null;
let marketApiKey = localStorage.getItem("vl-market-api-key") || "";
let authMode = "signin";
let appEntered = false;
let eventsBound = false;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function normalizeState(nextState) {
  nextState.closedTrades ||= [];
  nextState.auditLog ||= [];
  nextState.snapshots ||= [];
  nextState.reportingCurrency = BASE_CURRENCY;
  nextState.fxRates ||= {};
  nextState.fxRates[`${nextState.reportingCurrency}/${nextState.reportingCurrency}`] ||= {
    rate: 1,
    source: "Identity",
    timestamp: new Date().toISOString()
  };
  nextState.riskRules = { ...defaultRiskRules, ...(nextState.riskRules || {}) };
  nextState.positions ||= [];
  nextState.portfolios = (nextState.portfolios || []).filter((portfolio) => portfolio.type !== "Trading");
  nextState.portfolios.forEach((portfolio) => {
    portfolio.capitalCurrency = BASE_CURRENCY;
    portfolio.cash = Number(portfolio.cash || 0);
    portfolio.capital = Number(portfolio.capital || 0);
  });
  nextState.positions.forEach((position) => {
    position.marketSymbol ||= position.ticker;
    position.quoteCurrency ||= valuationCurrency(position);
  });
  (nextState.closedTrades || []).forEach((trade) => {
    trade.marketSymbol ||= trade.ticker;
    trade.quoteCurrency ||= valuationCurrency(trade);
  });
  return nextState;
}

function reportPersistError(context, error) {
  console.error(`${context} failed to sync`, error);
  alert(`"${context}" was not saved to your account (${error.message || "sync error"}). Check your connection and try again.`);
}

function setSyncStatus(message, tone = "") {
  const status = document.querySelector("#price-sync-status");
  status.textContent = message;
  status.className = tone;
}

function setFxStatus(message, tone = "") {
  const status = document.querySelector("#fx-sync-status");
  status.textContent = message;
  status.className = tone;
}

function setAnalyticsStatus(message, tone = "") {
  const el = document.querySelector("#analytics-status");
  el.textContent = message;
  el.className = `market-strip ${tone}`;
}

async function audit(action, details = "") {
  state.auditLog ||= [];
  state.auditLog.unshift({
    id: crypto.randomUUID(),
    action,
    details,
    timestamp: new Date().toISOString(),
    user: "You"
  });
  state.auditLog = state.auditLog.slice(0, 100);
  try {
    await db.insertAuditEntry(action, details);
  } catch (error) {
    console.error("Audit log write failed", error);
  }
}

function money(value, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(value || 0);
}

function reportingMoney(value) {
  return money(value, BASE_CURRENCY);
}

function moneyDetailed(value, currency = "USD") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value || 0);
}

function formatPrice(value, position = {}) {
  const price = Number(value || 0);
  const quoteCurrency = quoteCurrencyFor(position);
  if (position.assetClass === "Forex") {
    return new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 5,
      maximumFractionDigits: 5
    }).format(price);
  }
  if (position.assetClass === "Crypto") {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: quoteCurrency,
      minimumFractionDigits: price >= 1 ? 2 : 6,
      maximumFractionDigits: price >= 1 ? 2 : 8
    }).format(price);
  }
  return moneyDetailed(price, quoteCurrency);
}

function valuationCurrency(position = {}) {
  return quoteCurrencyFor(position);
}

function quoteCurrencyFor(position = {}) {
  if (position.quoteCurrency) return position.quoteCurrency;
  const normalizedSymbol = marketSymbolFor(position).replace("-", "/");
  if (normalizedSymbol.includes("/")) return normalizedSymbol.split("/")[1] || "USD";
  if (position.assetClass === "Equity" || position.assetClass === "ETF") return "USD";
  if (position.assetClass !== "Forex") return position.currency || "USD";
  if (normalizedSymbol.length === 6) return normalizedSymbol.slice(3);
  return "USD";
}

function fxKey(from, to = state.reportingCurrency) {
  return `${from}/${to}`;
}

function fxRate(fromCurrency, toCurrency = state.reportingCurrency) {
  const from = (fromCurrency || toCurrency || "EUR").toUpperCase();
  const to = (toCurrency || state.reportingCurrency || "EUR").toUpperCase();
  if (from === to) return { rate: 1, missing: false, source: "Identity" };
  const cached = state.fxRates?.[fxKey(from, to)];
  if (!cached || !Number.isFinite(Number(cached.rate))) {
    const inverse = state.fxRates?.[fxKey(to, from)];
    if (inverse && Number.isFinite(Number(inverse.rate)) && Number(inverse.rate) !== 0) {
      return {
        ...inverse,
        rate: 1 / Number(inverse.rate),
        inverse: true,
        missing: false
      };
    }
    return { rate: null, missing: true, source: "Missing" };
  }
  return { ...cached, rate: Number(cached.rate), missing: false };
}

function convertAmount(value, fromCurrency, toCurrency = state.reportingCurrency) {
  const rate = fxRate(fromCurrency, toCurrency);
  if (rate.missing) return { value: 0, missing: true, rate: null };
  return { value: Number(value || 0) * rate.rate, missing: false, rate: rate.rate };
}

function convertedOrZero(value, fromCurrency) {
  return convertAmount(value, fromCurrency).value;
}

function missingFxForCurrency(currency) {
  return fxRate(currency).missing;
}

function currenciesNeeded() {
  return [...new Set([
    ...state.portfolios.map((portfolio) => portfolio.capitalCurrency || "USD"),
    ...state.positions.map((position) => quoteCurrencyFor(position)),
    ...(state.closedTrades || []).map((trade) => quoteCurrencyFor(trade))
  ].filter(Boolean).map((currency) => currency.toUpperCase()))];
}

async function fetchFxRate(fromCurrency, toCurrency = state.reportingCurrency) {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) {
    return { rate: 1, source: "Identity", timestamp: new Date().toISOString(), date: new Date().toISOString().slice(0, 10) };
  }
  const response = await fetch(`https://api.frankfurter.app/latest?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  if (!response.ok) throw new Error(`FX HTTP ${response.status}`);
  const data = await response.json();
  const rate = Number(data?.rates?.[to]);
  if (!Number.isFinite(rate)) throw new Error(`Missing FX ${from}/${to}`);
  return { rate, source: "Frankfurter ECB", timestamp: new Date().toISOString(), date: data.date };
}

async function syncFxRates() {
  const currencies = currenciesNeeded();
  const results = await Promise.allSettled(currencies.map(async (currency) => {
    const quote = await fetchFxRate(currency, state.reportingCurrency);
    state.fxRates[fxKey(currency, state.reportingCurrency)] = quote;
    return currency;
  }));
  const updated = results.filter((result) => result.status === "fulfilled").length;
  const failed = results.length - updated;
  await audit("FX sync", `Updated ${updated} FX rate(s), ${failed} failed for ${state.reportingCurrency} reporting.`);
  setFxStatus(
    failed ? `FX: ${updated} updated, ${failed} missing. Converted totals exclude missing FX.` : `FX: ${updated} rate(s) synced to ${state.reportingCurrency}.`,
    failed ? "warning-text" : "good-text"
  );
}

function pct(value) {
  return `${((value || 0) * 100).toFixed(2)}%`;
}

function signedClass(value) {
  return value >= 0 ? "positive" : "negative";
}

function portfolioFor(position) {
  return state.portfolios.find((portfolio) => portfolio.id === position.portfolioId);
}

function portfolioNameFor(position) {
  return portfolioFor(position)?.type || position.portfolioType || "-";
}

function nativePositionValue(position) {
  return Number(position.currentPrice) * Number(position.quantity);
}

function positionValue(position) {
  return convertedOrZero(nativePositionValue(position), quoteCurrencyFor(position));
}

function entryValue(position) {
  return Number(position.entryPrice) * Number(position.quantity);
}

function nativeUnrealizedPnl(position) {
  return (Number(position.currentPrice) - Number(position.entryPrice)) * Number(position.quantity);
}

function unrealizedPnl(position) {
  return convertedOrZero(nativeUnrealizedPnl(position), quoteCurrencyFor(position));
}

function totalCapital(portfolioId = "all") {
  return state.portfolios
    .filter((portfolio) => portfolioId === "all" || portfolio.id === portfolioId)
    .reduce((sum, portfolio) => sum + Number(portfolio.capital || 0), 0);
}

function totalCash(portfolioId = "all") {
  return state.portfolios
    .filter((portfolio) => portfolioId === "all" || portfolio.id === portfolioId)
    .reduce((sum, portfolio) => sum + Number(portfolio.cash || 0), 0);
}

function positionsFor(portfolioId = "all") {
  return state.positions.filter((position) => portfolioId === "all" || position.portfolioId === portfolioId);
}

function portfolioMetrics(portfolioId = "all") {
  const positions = positionsFor(portfolioId);
  const totalExposure = positions.reduce((sum, p) => sum + positionValue(p), 0);
  const capital = totalCapital(portfolioId);
  const cash = totalCash(portfolioId);
  const pnl = positions.reduce((sum, position) => {
    const realized = convertedOrZero(Number(position.realizedPnl || 0), quoteCurrencyFor(position));
    return sum + unrealizedPnl(position) + realized;
  }, 0);
  const missingFx = [
    ...positions.filter((position) => missingFxForCurrency(quoteCurrencyFor(position))).map((position) => quoteCurrencyFor(position)),
    ...state.portfolios
      .filter((portfolio) => portfolioId === "all" || portfolio.id === portfolioId)
      .filter((portfolio) => missingFxForCurrency(portfolio.capitalCurrency))
      .map((portfolio) => portfolio.capitalCurrency)
  ];
  return {
    capital,
    cash,
    nav: capital + pnl,
    totalExposure,
    grossExposure: totalExposure,
    pnl,
    missingFx: [...new Set(missingFx)]
  };
}

// lastPriceSync is "<source> <ISO timestamp>", e.g. "Twelve Data 2026-11-29T18:39:24.000Z".
// Older rows were saved with a locale-formatted date that cannot be parsed reliably
// (a Bulgarian browser writes "29.11.2026 г., 20:19:16 ч."); those return time = null
// and are shown as stale until the next price sync rewrites them.
function parsePriceSync(value) {
  const text = String(value || "").trim();
  const lastSpace = text.lastIndexOf(" ");
  const isoPart = lastSpace >= 0 ? text.slice(lastSpace + 1) : "";
  const time = new Date(isoPart);
  if (/^\d{4}-\d{2}-\d{2}T/.test(isoPart) && Number.isFinite(time.getTime())) {
    return { source: text.slice(0, lastSpace), time };
  }
  return { source: text, time: null };
}

function formatPriceSync(value) {
  const { source, time } = parsePriceSync(value);
  return time ? `${source} ${time.toLocaleString()}` : source;
}

function dataQuality(position) {
  if (!position.lastPriceSync) {
    return position.currentPrice ? { status: "manual", tone: "warning", label: "Manual" } : { status: "missing", tone: "danger", label: "Missing" };
  }
  const { time } = parsePriceSync(position.lastPriceSync);
  const ageHours = time ? (Date.now() - time.getTime()) / 36e5 : Infinity;
  const threshold = position.assetClass === "Crypto" ? 2 : position.assetClass === "Forex" ? 24 : 36;
  if (ageHours > threshold) return { status: "stale", tone: "warning", label: "Stale" };
  return { status: "live", tone: "good", label: "Fresh" };
}

function instruments() {
  const bySymbol = new Map();
  [...state.positions, ...(state.closedTrades || [])].forEach((position) => {
    const symbol = marketSymbolFor(position);
    if (!bySymbol.has(symbol)) {
      bySymbol.set(symbol, {
        id: `INS-${String(bySymbol.size + 1).padStart(3, "0")}`,
        ticker: position.ticker,
        marketSymbol: symbol,
        assetClass: position.assetClass,
        priceCurrency: valuationCurrency(position),
        reportingCurrency: state.reportingCurrency,
        quality: dataQuality(position)
      });
    }
  });
  return [...bySymbol.values()];
}

function groupExposure(positions, keyGetter) {
  const map = new Map();
  positions.forEach((position) => {
    const key = keyGetter(position);
    map.set(key, (map.get(key) || 0) + positionValue(position));
  });
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

function renderIcons() {
  document.querySelectorAll("[data-icon]").forEach((node) => {
    node.innerHTML = icons[node.dataset.icon] || "";
  });
}

function renderSelects() {
  const portfolioOptions = state.portfolios.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("");
  document.querySelector("#portfolio-select").innerHTML = portfolioOptions;
  document.querySelector("#capital-portfolio").innerHTML = portfolioOptions;
  document.querySelector("#dashboard-portfolio-filter").innerHTML = `<option value="all">All portfolios</option>${portfolioOptions}`;
  document.querySelector("#asset-class-select").innerHTML = assetClasses.map((item) => `<option>${item}</option>`).join("");
  const reportingSelect = document.querySelector("#reporting-currency");
  reportingSelect.value = BASE_CURRENCY;
}

function renderDashboard() {
  const portfolioId = document.querySelector("#dashboard-portfolio-filter").value || "all";
  const metrics = portfolioMetrics(portfolioId);
  const metricData = [
    ["Capital", reportingMoney(metrics.capital), `capital base in ${BASE_CURRENCY}`],
    ["Cash", reportingMoney(metrics.cash), "available cash"],
    ["Invested", reportingMoney(metrics.totalExposure), "current market value"],
    ["Unrealized P/L", reportingMoney(metrics.pnl), pct(metrics.pnl / Math.max(1, metrics.capital))]
  ];
  document.querySelector("#metrics-grid").innerHTML = metricData.map(([label, value, sub]) => `
    <article class="metric">
      <span class="eyebrow">${label}</span>
      <strong>${value}</strong>
      <small>${sub}</small>
    </article>
  `).join("");
  if (metrics.missingFx.length) {
    document.querySelector("#metrics-grid").insertAdjacentHTML("beforeend", `
      <article class="metric warning-metric">
        <span class="eyebrow">FX warning</span>
        <strong>${metrics.missingFx.join(", ")}</strong>
        <small>Excluded from converted totals until FX sync succeeds.</small>
      </article>
    `);
  }

  const positions = positionsFor(portfolioId);
  renderBars("#asset-exposure-bars", "Asset exposure", groupExposure(positions, (p) => p.assetClass), metrics.totalExposure);
  renderThemeAlerts(positions);
  renderLargestPositions(positions, metrics.capital);
  renderPortfolioCards();
  renderDataHealth();
}

function renderBars(selector, title, rows, total) {
  const html = [`<p class="eyebrow">${title}</p>`].concat(rows.map(([label, value]) => `
    <div class="bar-row">
      <div class="bar-label"><span>${escapeHtml(label)}</span><strong>${reportingMoney(value)}</strong></div>
      <div class="bar-track"><div class="bar-fill" style="--width:${Math.min(100, total ? (value / total) * 100 : 0)}%"></div></div>
    </div>
  `)).join("");
  document.querySelector(selector).innerHTML = html || "<p>No exposure yet.</p>";
}

function renderThemeAlerts(positions) {
  const tagCounts = new Map();
  positions.forEach((position) => (position.tags || []).forEach((tag) => {
    tagCounts.set(tag, (tagCounts.get(tag) || 0) + positionValue(position));
  }));
  const total = positions.reduce((sum, position) => sum + positionValue(position), 0);
  const alerts = [...tagCounts.entries()]
    .map(([tag, value]) => ({ tag, value, share: total ? value / total : 0 }))
    .filter((item) => item.share >= 0.25)
    .sort((a, b) => b.share - a.share);

  document.querySelector("#theme-alerts").innerHTML = alerts.length ? alerts.map((item) => `
    <div class="alert ${item.share > 0.45 ? "danger" : "warning"}">
      <strong>${escapeHtml(item.tag)}</strong>
      <p>Portfolio has high exposure to this macro theme: ${pct(item.share)} of current exposure.</p>
    </div>
  `).join("") : `<div class="alert"><strong>No hidden concentration detected</strong><p>Macro tags are diversified across the selected portfolio.</p></div>`;
}

function renderLargestPositions(positions, capital) {
  const rows = [...positions].sort((a, b) => positionValue(b) - positionValue(a)).slice(0, 7);
  document.querySelector("#largest-positions").innerHTML = rows.map((position) => `
    <tr>
      <td><strong>${escapeHtml(position.ticker)}</strong><div class="tag-row">${(position.tags || []).slice(0, 3).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</div></td>
      <td>${reportingMoney(positionValue(position))}</td>
      <td>${pct(positionValue(position) / Math.max(1, capital))}</td>
    </tr>
  `).join("");
}

function renderPortfolioCards() {
  document.querySelector("#portfolio-cards").innerHTML = state.portfolios.map((portfolio) => {
    const metrics = portfolioMetrics(portfolio.id);
    return `
      <article class="portfolio-card">
        <strong>${escapeHtml(portfolio.name)}</strong>
        <span>${portfolio.type} | Capital ${reportingMoney(portfolio.capital)} | Cash ${reportingMoney(portfolio.cash)}</span>
        <div class="tag-row">
          <span class="tag">Gross ${pct(metrics.grossExposure / Math.max(1, metrics.capital))}</span>
          <span class="tag">P/L ${reportingMoney(metrics.pnl)}</span>
        </div>
      </article>
    `;
  }).join("");
}

function renderPositions() {
  const query = document.querySelector("#position-search").value.toLowerCase();
  const filtered = state.positions.filter((position) => {
    const searchable = `${position.ticker} ${position.assetClass} ${(position.tags || []).join(" ")}`.toLowerCase();
    return searchable.includes(query);
  });
  document.querySelector("#positions-table").innerHTML = filtered.map((position) => {
    const nativePnl = nativeUnrealizedPnl(position);
    const pnl = unrealizedPnl(position);
    const ret = nativePnl / Math.max(1, entryValue(position));
    const quality = dataQuality(position);
    const convertedPrice = convertAmount(Number(position.currentPrice), quoteCurrencyFor(position));
    const convertedEntryPrice = convertAmount(Number(position.entryPrice), quoteCurrencyFor(position));
    const nativeValue = nativePositionValue(position);
    const missingFx = missingFxForCurrency(quoteCurrencyFor(position));
    return `
      <tr>
        <td><strong>${escapeHtml(position.ticker)}</strong><div class="tag-row"><span class="tag ${quality.tone}">${quality.label}</span>${(position.tags || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</div></td>
        <td>${escapeHtml(position.assetClass)}</td>
        <td>${formatPrice(position.entryPrice, position)}${convertedEntryPrice.missing ? `<br><span class="cell-note warning-text">Missing ${quoteCurrencyFor(position)}/${state.reportingCurrency}</span>` : `<br><span class="cell-note">${reportingMoney(convertedEntryPrice.value)} converted price</span>`}</td>
        <td>${formatPrice(position.currentPrice, position)}${convertedPrice.missing ? `<br><span class="cell-note warning-text">Missing ${quoteCurrencyFor(position)}/${state.reportingCurrency}</span>` : `<br><span class="cell-note">${reportingMoney(convertedPrice.value)} converted price</span>`}${position.lastPriceSync ? `<br><span class="cell-note">${escapeHtml(formatPriceSync(position.lastPriceSync))}</span>` : ""}</td>
        <td>${Number(position.quantity).toLocaleString("en-US")}</td>
        <td>${missingFx ? `<span class="risk-breach">FX missing</span><br><span class="cell-note">${money(nativeValue, quoteCurrencyFor(position))} native</span>` : `${reportingMoney(positionValue(position))}<br><span class="cell-note">${money(nativeValue, quoteCurrencyFor(position))} native</span>`}</td>
        <td class="${signedClass(pnl)}">${missingFx ? `<span class="risk-breach">FX missing</span><br><span class="cell-note">${money(nativePnl, quoteCurrencyFor(position))} native</span>` : `${reportingMoney(pnl)}<br><span class="cell-note">${money(nativePnl, quoteCurrencyFor(position))} native</span>`}</td>
        <td class="${signedClass(pnl)}">${pct(ret)}</td>
        <td class="row-actions">
          <button class="icon-button add-lot" data-id="${position.id}" title="Add to position"><span data-icon="plus"></span></button>
          <button class="icon-button close-position" data-id="${position.id}" title="Close position"><span data-icon="close"></span></button>
        </td>
      </tr>
    `;
  }).join("");
  renderIcons();
}

function applyScenarioPreset() {
  const form = document.querySelector("#scenario-form");
  const preset = form.elements.preset.value;
  const values = {
    custom: [0, 0, 0, 0, 0],
    riskoff: [-3, -18, -12, 2, -10],
    "usd-squeeze": [-2, -10, -6, -4, -4],
    "crypto-drawdown": [0, -30, -4, 0, -8],
    "rates-shock": [-1, -8, -10, 1, -5]
  }[preset] || [0, 0, 0, 0, 0];
  [form.elements.allShock, form.elements.cryptoShock, form.elements.equityShock, form.elements.forexShock, form.elements.riskOnShock]
    .forEach((input, index) => { input.value = values[index]; });
}

function scenarioShockFor(position, data) {
  let shock = Number(data.allShock || 0);
  if (position.assetClass === "Crypto") shock += Number(data.cryptoShock || 0);
  if (["Equity", "ETF"].includes(position.assetClass)) shock += Number(data.equityShock || 0);
  if (position.assetClass === "Forex") shock += Number(data.forexShock || 0);
  if ((position.tags || []).some((tag) => tag.toLowerCase().includes("risk-on"))) shock += Number(data.riskOnShock || 0);
  return shock / 100;
}

function renderScenario() {
  const form = document.querySelector("#scenario-form");
  const data = Object.fromEntries(new FormData(form).entries());
  const rows = state.positions.map((position) => {
    const shock = scenarioShockFor(position, data);
    const impact = positionValue(position) * shock;
    return { position, shock, impact };
  }).sort((a, b) => a.impact - b.impact);
  const totalImpact = rows.reduce((sum, row) => sum + row.impact, 0);
  document.querySelector("#scenario-output").innerHTML = `
    <section class="panel">
      <div class="panel-header"><div><p class="eyebrow">Estimated impact</p><h2>${reportingMoney(totalImpact)}</h2></div></div>
      <div class="table-wrap compact-table">
        <table>
          <thead><tr><th>Position</th><th>Shock</th><th>Current value</th><th>P/L impact</th></tr></thead>
          <tbody>
            ${rows.map(({ position, shock, impact }) => `
              <tr>
                <td><strong>${escapeHtml(position.ticker)}</strong><div class="tag-row">${(position.tags || []).slice(0, 3).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</div></td>
                <td>${pct(shock)}</td>
                <td>${reportingMoney(positionValue(position))}</td>
                <td class="${signedClass(impact)}">${reportingMoney(impact)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderDataHealth() {
  const counts = state.positions.reduce((acc, position) => {
    const quality = dataQuality(position);
    acc[quality.status] = (acc[quality.status] || 0) + 1;
    return acc;
  }, {});
  const missingFx = currenciesNeeded().filter((currency) => missingFxForCurrency(currency));
  document.querySelector("#data-health-list").innerHTML = `
    <div class="alert ${counts.missing ? "danger" : counts.stale || counts.manual ? "warning" : ""}">
      <strong>${counts.live || 0} fresh / ${counts.manual || 0} manual / ${counts.stale || 0} stale / ${counts.missing || 0} missing</strong>
      <p>Prices carry source/timestamp status. Manual or stale prices are marked before risk reports.</p>
    </div>
    <div class="alert ${missingFx.length ? "danger" : ""}">
      <strong>FX ${state.reportingCurrency}: ${missingFx.length ? `missing ${missingFx.join(", ")}` : "ready"}</strong>
      <p>Converted totals use cached FX rates. Mixed native currencies are not summed without conversion.</p>
    </div>
  `;
}

function renderControls() {
  document.querySelector("#instrument-master-table").innerHTML = instruments().map((instrument) => `
    <tr>
      <td>${instrument.id}</td>
      <td><strong>${escapeHtml(instrument.ticker)}</strong></td>
      <td>${escapeHtml(instrument.assetClass)}</td>
      <td>${instrument.priceCurrency} -> ${state.reportingCurrency}</td>
      <td>${escapeHtml(instrument.marketSymbol)}</td>
      <td><span class="tag ${instrument.quality.tone}">${instrument.quality.label}</span></td>
    </tr>
  `).join("");

  const form = document.querySelector("#risk-rules-form");
  Object.entries(state.riskRules).forEach(([key, value]) => {
    if (form.elements[key]) form.elements[key].value = value;
  });

  document.querySelector("#capital-summary").innerHTML = state.portfolios.map((portfolio) => {
    const metrics = portfolioMetrics(portfolio.id);
    return `
      <article class="portfolio-card">
        <strong>${escapeHtml(portfolio.name)}</strong>
        <span>Capital ${reportingMoney(portfolio.capital)} | Cash ${reportingMoney(portfolio.cash)} | NAV ${reportingMoney(metrics.nav)}</span>
      </article>
    `;
  }).join("");

  document.querySelector("#snapshot-list").innerHTML = (state.snapshots || []).slice(0, 8).map((snapshot) => `
    <article class="journal-card">
      <strong>${new Date(snapshot.timestamp).toLocaleString()}</strong>
      <span>NAV ${money(snapshot.nav, snapshot.reportingCurrency || state.reportingCurrency)} | Exposure ${money(snapshot.grossExposure, snapshot.reportingCurrency || state.reportingCurrency)} | P/L ${money(snapshot.pnl, snapshot.reportingCurrency || state.reportingCurrency)}</span>
      <p>FX used: ${Object.entries(snapshot.fxRates || {}).map(([pair, fx]) => `${pair} ${Number(fx.rate).toFixed(5)}`).join(" | ") || "n/a"}</p>
    </article>
  `).join("") || `<article class="journal-card"><strong>No snapshots yet</strong><span>Use Snapshot to record current NAV and risk state.</span></article>`;

  document.querySelector("#audit-log-list").innerHTML = (state.auditLog || []).slice(0, 12).map((entry) => `
    <article class="journal-card">
      <strong>${escapeHtml(entry.action)}</strong>
      <span>${new Date(entry.timestamp).toLocaleString()} | ${escapeHtml(entry.user)}</span>
      <p>${escapeHtml(entry.details) || "No details"}</p>
    </article>
  `).join("") || `<article class="journal-card"><strong>No audit entries yet</strong><span>Important actions will appear here.</span></article>`;
}

// ---- Risk Analytics (volatility, VaR, correlation, Sharpe/Sortino, drawdown) ----

async function renderAnalytics() {
  if (!state) return;
  const symbols = [...new Set(state.positions.map((p) => marketSymbolFor(p)))];
  const historyBySymbol = await db.fetchPriceHistory(symbols);
  const returnsBySymbol = new Map();
  symbols.forEach((symbol) => {
    const closes = (historyBySymbol.get(symbol) || []).map((row) => row.close);
    returnsBySymbol.set(symbol, dailyReturns(closes));
  });

  const rows = state.positions.map((position) => {
    const symbol = marketSymbolFor(position);
    const returns = returnsBySymbol.get(symbol) || [];
    const vol = annualizedVolatility(returns, position.assetClass === "Crypto" ? 365 : 252);
    const dailyVol = stdev(returns);
    const value = positionValue(position);
    return {
      position,
      symbol,
      returns,
      history: historyBySymbol.get(symbol) || [],
      vol,
      var95: value * dailyVol * zScore95,
      var99: value * dailyVol * zScore99,
      historyPoints: returns.length
    };
  });

  document.querySelector("#volatility-table").innerHTML = rows.map(({ position, vol, var95, var99, historyPoints }) => `
    <tr>
      <td><strong>${escapeHtml(position.ticker)}</strong></td>
      <td>${historyPoints >= 5 ? pct(vol) : "n/a"}</td>
      <td>${historyPoints >= 5 ? reportingMoney(var95) : "n/a"}</td>
      <td>${historyPoints >= 5 ? reportingMoney(var99) : "n/a"}</td>
      <td>${historyPoints} day(s)</td>
    </tr>
  `).join("") || "<tr><td>No positions.</td></tr>";

  renderCorrelationMatrix(rows);
  renderPortfolioVar(rows);
  renderCurrencyExposure();
  renderPerformanceRatios();

  const withHistory = rows.filter((r) => r.historyPoints >= 5).length;
  setAnalyticsStatus(
    rows.length && withHistory ? `Historical data available for ${withHistory}/${rows.length} position(s).` : "No historical data yet - click Sync history.",
    rows.length && withHistory ? "good-text" : "warning-text"
  );
}

function renderCorrelationMatrix(rows) {
  const usable = rows.filter((r) => r.historyPoints >= 5);
  if (usable.length < 2) {
    document.querySelector("#correlation-matrix").innerHTML = "<p>Need at least two positions with synced history.</p>";
    return;
  }
  const header = `<tr><th></th>${usable.map((r) => `<th>${escapeHtml(r.position.ticker)}</th>`).join("")}</tr>`;
  const body = usable.map((rowItem) => `
    <tr>
      <th>${escapeHtml(rowItem.position.ticker)}</th>
      ${usable.map((colItem) => {
        const corr = rowItem === colItem ? 1 : alignedCorrelation(rowItem.history, colItem.history);
        const tone = corr !== null && Math.abs(corr) > 0.7 && rowItem !== colItem ? "risk-breach" : "";
        return `<td class="${tone}">${corr === null ? "n/a" : corr.toFixed(2)}</td>`;
      }).join("")}
    </tr>
  `).join("");
  document.querySelector("#correlation-matrix").innerHTML = `<table>${header}${body}</table>`;
}

function renderPortfolioVar(rows) {
  const usable = rows.filter((r) => r.historyPoints >= 5);
  const totalValue = rows.reduce((sum, r) => sum + positionValue(r.position), 0);
  let varEstimate;
  let method;
  if (usable.length >= 2) {
    let assumedFull = 0;
    const items = usable.map((r) => ({
      value: positionValue(r.position) * (r.position.direction === "Short" ? -1 : 1),
      sigma: stdev(r.returns)
    }));
    varEstimate = portfolioVar(items, (i, j) => {
      const corr = alignedCorrelation(usable[i].history, usable[j].history);
      if (corr === null) {
        assumedFull += 1;
        return 1; // not enough overlapping history: assume the worst case
      }
      return corr;
    }, zScore95);
    method = "Covariance-based, correlations on date-aligned returns" +
      (assumedFull ? ` (${assumedFull} pair(s) with too little overlap assumed correlation 1)` : "");
  } else {
    varEstimate = usable.reduce((sum, r) => sum + r.var95, 0);
    method = "Uncorrelated sum (approximation - sync more history)";
  }
  const coveredValue = usable.reduce((sum, r) => sum + positionValue(r.position), 0);
  const coverage = totalValue ? coveredValue / totalValue : 0;
  const hasVar = usable.length > 0;
  const coverageClass = coverage < 0.9 ? "warning-text" : "";
  document.querySelector("#portfolio-var").innerHTML = `
    <article class="metric">
      <span class="eyebrow">1D VaR 95%</span>
      <strong>${hasVar ? reportingMoney(varEstimate) : "n/a"}</strong>
      <small>${hasVar ? method : "No position has synced history yet."}</small>
    </article>
    <article class="metric">
      <span class="eyebrow">VaR as % of covered exposure</span>
      <strong>${hasVar ? pct(coveredValue ? varEstimate / coveredValue : 0) : "n/a"}</strong>
      <small>of the positions that have history</small>
    </article>
    <article class="metric">
      <span class="eyebrow">History coverage</span>
      <strong class="${coverageClass}">${pct(coverage)}</strong>
      <small>${usable.length} of ${rows.length} positions${coverage < 0.9 ? " - VaR understates total risk" : ""}</small>
    </article>
  `;
}

function renderCurrencyExposure() {
  const total = state.positions.reduce((sum, p) => sum + positionValue(p), 0);
  renderBars("#currency-exposure-bars", "Currency exposure", groupExposure(state.positions, (p) => quoteCurrencyFor(p)), total);
}

function renderPerformanceRatios() {
  const container = document.querySelector("#performance-ratios");
  const stats = performanceRatios(navSeriesByDay(state.snapshots || []));
  if (!stats.ok) {
    container.innerHTML = `<article class="metric"><span class="eyebrow">Status</span><strong>Insufficient history</strong><small>${stats.have} of ${stats.need} daily NAV points. Take a snapshot at least once a day (the last one of each day counts).</small></article>`;
    return;
  }
  container.innerHTML = `
    <article class="metric"><span class="eyebrow">Sharpe (ann.)</span><strong>${stats.sharpe.toFixed(2)}</strong><small>${stats.observations} NAV returns, risk-free 0%, capital flows not adjusted</small></article>
    <article class="metric"><span class="eyebrow">Sortino (ann.)</span><strong>${stats.sortino.toFixed(2)}</strong><small>downside deviation vs 0% target</small></article>
    <article class="metric"><span class="eyebrow">Max drawdown</span><strong class="negative">${pct(stats.maxDrawdown)}</strong><small>peak-to-trough NAV</small></article>
  `;
}

function coingeckoId(symbol) {
  const normalized = symbol.replace("/USD", "").replace("-USD", "").toLowerCase();
  const map = {
    btc: "bitcoin",
    bitcoin: "bitcoin",
    eth: "ethereum",
    ethereum: "ethereum",
    sol: "solana",
    bnb: "binancecoin",
    xrp: "ripple",
    ada: "cardano",
    doge: "dogecoin"
  };
  return map[normalized] || normalized;
}

async function fetchCoinGeckoHistory(position) {
  const id = coingeckoId(marketSymbolFor(position));
  const vs = quoteCurrencyFor(position).toLowerCase();
  const response = await fetch(`https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/market_chart?vs_currency=${encodeURIComponent(vs)}&days=${HISTORY_DAYS}&interval=daily`);
  if (!response.ok) throw new Error(`CoinGecko history HTTP ${response.status}`);
  const data = await response.json();
  const prices = data?.prices || [];
  return prices.map(([ts, close]) => ({ date: new Date(ts).toISOString().slice(0, 10), close }));
}

async function fetchTwelveDataHistory(position) {
  if (!marketApiKey) throw new Error("Missing Twelve Data API key");
  const symbol = marketSymbolFor(position);
  const response = await fetch(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=1day&outputsize=${HISTORY_DAYS}&apikey=${encodeURIComponent(marketApiKey)}`);
  if (!response.ok) throw new Error(`Twelve Data history HTTP ${response.status}`);
  const data = await response.json();
  const values = data?.values;
  if (!Array.isArray(values)) throw new Error(data?.message || `No Twelve Data history for ${symbol}`);
  return values.map((row) => ({ date: row.datetime.slice(0, 10), close: Number(row.close) })).reverse();
}

async function fetchPositionHistory(position) {
  if (position.assetClass === "Crypto") return fetchCoinGeckoHistory(position);
  return fetchTwelveDataHistory(position);
}

async function syncHistory() {
  const button = document.querySelector("#sync-history");
  button.disabled = true;
  setAnalyticsStatus("Syncing historical prices...");
  const seenSymbols = new Set();
  const targets = state.positions.filter((position) => {
    const symbol = marketSymbolFor(position);
    if (seenSymbols.has(symbol)) return false;
    seenSymbols.add(symbol);
    return true;
  });
  const results = await Promise.allSettled(targets.map(async (position) => {
    const history = await fetchPositionHistory(position);
    const symbol = marketSymbolFor(position);
    await db.upsertPriceHistory(symbol, history, position.assetClass === "Crypto" ? "CoinGecko" : "Twelve Data");
    return symbol;
  }));
  const updated = results.filter((r) => r.status === "fulfilled").length;
  const failed = results.length - updated;
  const failures = results
    .map((r, i) => (r.status === "rejected" ? `${targets[i].ticker}: ${r.reason?.message || r.reason}` : null))
    .filter(Boolean);
  failures.forEach((failure) => console.error("Price history sync failed -", failure));
  await audit("Sync price history", `Updated ${updated} instrument(s), ${failed} failed.${failures.length ? " " + failures.join("; ") : ""}`);
  setAnalyticsStatus(
    failed ? `History synced for ${updated} instrument(s), ${failed} failed (${failures.join("; ")}).` : `History synced for ${updated} instrument(s).`,
    failed ? "warning-text" : "good-text"
  );
  button.disabled = false;
  await renderAnalytics();
}

async function applyCapitalMovement(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  const portfolio = state.portfolios.find((item) => item.id === data.portfolioId);
  if (!portfolio) return;
  const amount = Number(data.amount || 0);
  if (!Number.isFinite(amount) || amount < 0) return;

  if (data.action === "deposit") {
    portfolio.capital += amount;
    portfolio.cash += amount;
  }
  if (data.action === "withdrawal") {
    portfolio.capital -= amount;
    portfolio.cash -= amount;
  }
  if (data.action === "set-capital") {
    portfolio.capital = amount;
  }
  if (data.action === "set-cash") {
    portfolio.cash = amount;
  }
  portfolio.capital = Math.max(0, Number(portfolio.capital || 0));
  portfolio.cash = Number(portfolio.cash || 0);
  portfolio.capitalCurrency = BASE_CURRENCY;
  try {
    await db.upsertPortfolio(portfolio);
  } catch (error) {
    reportPersistError("Capital movement", error);
  }
  await audit("Capital movement", `${portfolio.name}: ${data.action} ${reportingMoney(amount)}. ${data.note || ""}`);
  event.currentTarget.reset();
  renderAll();
}

function openAddLotModal(positionId) {
  const position = state.positions.find((item) => item.id === positionId);
  if (!position) return;
  const form = document.querySelector("#add-lot-form");
  form.reset();
  form.elements.positionId.value = position.id;
  form.elements.ticker.value = position.ticker;
  form.elements.price.value = position.currentPrice;
  form.elements.quoteCurrency.value = quoteCurrencyFor(position);
  document.querySelector("#add-lot-modal").showModal();
}

async function addLot(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form).entries());
  const position = state.positions.find((item) => item.id === data.positionId);
  if (!position) return;
  const portfolio = portfolioFor(position);
  const fillPrice = Number(data.price || 0);
  const quoteCurrency = data.quoteCurrency || quoteCurrencyFor(position);
  if (!Number.isFinite(fillPrice) || fillPrice <= 0) return;

  let addedQuantity = Number(data.quantity || 0);
  let investedNative = addedQuantity * fillPrice;
  if (data.mode === "amount") {
    const amountEur = Number(data.amount || 0);
    const rate = fxRate(BASE_CURRENCY, quoteCurrency);
    if (rate.missing || !rate.rate) {
      setFxStatus(`FX missing: cannot convert EUR to ${quoteCurrency} for add lot.`, "warning-text");
      return;
    }
    investedNative = amountEur * rate.rate;
    addedQuantity = investedNative / fillPrice;
  }
  if (!Number.isFinite(addedQuantity) || addedQuantity <= 0) return;

  const oldQuantity = Number(position.quantity || 0);
  const oldCost = Number(position.entryPrice || 0) * oldQuantity;
  const newCost = investedNative;
  const newQuantity = oldQuantity + addedQuantity;
  position.entryPrice = (oldCost + newCost) / newQuantity;
  position.currentPrice = fillPrice;
  position.quantity = newQuantity;
  position.quoteCurrency = quoteCurrency;
  position.lastAdded = new Date().toISOString();

  const cashCost = convertAmount(investedNative, quoteCurrency, BASE_CURRENCY);
  if (!cashCost.missing && portfolio) {
    portfolio.cash -= cashCost.value;
  }
  try {
    await db.upsertPosition(position);
    if (portfolio) await db.upsertPortfolio(portfolio);
  } catch (error) {
    reportPersistError("Add to position", error);
  }
  await audit("Add to position", `${position.ticker}: added ${addedQuantity.toLocaleString("en-US")} at ${formatPrice(fillPrice, position)}. Avg entry now ${formatPrice(position.entryPrice, position)}.`);
  document.querySelector("#add-lot-modal").close();
  renderAll();
}

function marketSymbolFor(position) {
  return (position.marketSymbol || position.ticker || "").trim().toUpperCase();
}

async function fetchCoinGeckoPrice(position) {
  const id = coingeckoId(marketSymbolFor(position));
  const vs = quoteCurrencyFor(position).toLowerCase();
  const response = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=${encodeURIComponent(vs)}`);
  if (!response.ok) throw new Error(`CoinGecko HTTP ${response.status}`);
  const data = await response.json();
  const price = Number(data?.[id]?.[vs]);
  if (!Number.isFinite(price)) throw new Error(`No CoinGecko price for ${id}`);
  return { price, source: "CoinGecko" };
}

async function fetchTwelveDataPrice(position) {
  if (!marketApiKey) throw new Error("Missing Twelve Data API key");
  const symbol = marketSymbolFor(position);
  const response = await fetch(`https://api.twelvedata.com/price?symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(marketApiKey)}`);
  if (!response.ok) throw new Error(`Twelve Data HTTP ${response.status}`);
  const data = await response.json();
  const price = Number(data?.price);
  if (!Number.isFinite(price)) throw new Error(data?.message || `No Twelve Data price for ${symbol}`);
  return { price, source: "Twelve Data" };
}

async function fetchMarketPrice(position) {
  if (position.assetClass === "Crypto") return fetchCoinGeckoPrice(position);
  if (marketApiKey) return fetchTwelveDataPrice(position);
  throw new Error("Add a Twelve Data API key for stocks, ETFs, forex and other non-crypto instruments.");
}

async function syncPrices() {
  const button = document.querySelector("#sync-prices");
  button.disabled = true;
  setSyncStatus("Syncing market prices...");
  await syncFxRates();
  const results = await Promise.allSettled(state.positions.map(async (position) => {
    const quote = await fetchMarketPrice(position);
    position.currentPrice = quote.price;
    position.quoteCurrency = quoteCurrencyFor(position);
    position.lastPriceSync = `${quote.source} ${new Date().toISOString()}`;
    await db.upsertPosition(position);
    return position.ticker;
  }));
  await syncFxRates();
  const updated = results.filter((result) => result.status === "fulfilled").length;
  const failed = results.length - updated;
  await audit("Market data sync", `Updated ${updated} position(s), ${failed} failed.`);
  renderAll();
  setSyncStatus(
    failed
      ? `Updated ${updated} position(s). ${failed} failed. Add/check Twelve Data key and market symbols.`
      : `Updated ${updated} position(s) with live market prices.`,
    failed ? "warning-text" : "good-text"
  );
  button.disabled = false;
}

function renderJournal() {
  const thesisPositions = state.positions.filter((position) => portfolioFor(position)?.type === "Investment");
  document.querySelector("#thesis-list").innerHTML = thesisPositions.map((position) => `
    <article class="journal-card">
      <strong>${escapeHtml(position.ticker)} | ${escapeHtml(position.conviction)} conviction</strong>
      <span>Holding period: ${escapeHtml(position.holdingPeriod) || "Not set"}</span>
      <p>${escapeHtml(position.thesis) || "No thesis recorded."}</p>
      <div class="tag-row">
        <span class="tag">Catalysts: ${escapeHtml(position.catalysts) || "n/a"}</span>
        <span class="tag">Risks: ${escapeHtml(position.risks) || "n/a"}</span>
      </div>
    </article>
  `).join("");

  const openCards = state.positions.map((position) => `
    <article class="journal-card">
      <strong>${escapeHtml(position.ticker)} | ${portfolioNameFor(position)} | Open</strong>
      <span>${position.dateOpened} | ${position.direction} | ${reportingMoney(unrealizedPnl(position))} open P/L</span>
      <p>Native open P/L: ${money(nativeUnrealizedPnl(position), quoteCurrencyFor(position))}</p>
      <p>${escapeHtml(position.journal) || "No journal entry recorded."}</p>
    </article>
  `);
  const closedCards = (state.closedTrades || []).map((trade) => `
    <article class="journal-card closed-trade">
      <strong>${escapeHtml(trade.ticker)} | ${portfolioNameFor(trade)} | Closed</strong>
      <span>${trade.dateOpened} -> ${trade.dateClosed} | ${trade.direction} | Exit ${formatPrice(trade.exitPrice, trade)} | Realized ${money(trade.realizedPnl, trade.realizedPnlCurrency || state.reportingCurrency)}</span>
      <p>Native realized: ${money(trade.nativeRealizedPnl ?? trade.realizedPnl, quoteCurrencyFor(trade))} | FX: ${trade.fxRateUsed?.rate ? Number(trade.fxRateUsed.rate).toFixed(5) : "n/a"}</p>
      <p>${escapeHtml(trade.journal) || "No journal entry recorded."}</p>
    </article>
  `);
  document.querySelector("#trade-journal-list").innerHTML = [...openCards, ...closedCards].join("");
}

function renderAll() {
  renderSelects();
  renderDashboard();
  renderPositions();
  renderScenario();
  renderJournal();
  renderControls();
  renderAnalytics().catch((error) => console.error("Analytics render failed", error));
}

async function takeSnapshot() {
  const metrics = portfolioMetrics("all");
  const fxSnapshot = {};
  currenciesNeeded().forEach((currency) => {
    const key = fxKey(currency, state.reportingCurrency);
    if (state.fxRates[key]) fxSnapshot[key] = state.fxRates[key];
  });
  const snapshot = {
    timestamp: new Date().toISOString(),
    nav: metrics.capital + metrics.pnl,
    capital: metrics.capital,
    grossExposure: metrics.grossExposure,
    pnl: metrics.pnl,
    reportingCurrency: state.reportingCurrency,
    fxRates: fxSnapshot,
    missingFx: metrics.missingFx,
    positions: state.positions.length,
    dataHealth: state.positions.map((position) => ({ ticker: position.ticker, quality: dataQuality(position).status }))
  };
  state.snapshots ||= [];
  state.snapshots.unshift({ id: crypto.randomUUID(), ...snapshot });
  state.snapshots = state.snapshots.slice(0, 60);
  try {
    await db.insertSnapshot(snapshot);
  } catch (error) {
    reportPersistError("Snapshot", error);
  }
  await audit("Daily snapshot", `NAV ${reportingMoney(snapshot.nav)} with ${state.positions.length} open position(s).`);
  renderAll();
}

async function addPosition(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const data = Object.fromEntries(new FormData(form).entries());
  const position = {
    id: crypto.randomUUID(),
    portfolioId: data.portfolioId,
    ticker: data.ticker.toUpperCase(),
    marketSymbol: (data.marketSymbol || data.ticker).toUpperCase(),
    assetClass: data.assetClass,
    direction: "Long",
    entryPrice: Number(data.entryPrice),
    currentPrice: Number(data.entryPrice),
    quantity: Number(data.quantity),
    currency: data.currency,
    quoteCurrency: data.quoteCurrency || quoteCurrencyFor({ assetClass: data.assetClass, marketSymbol: data.marketSymbol || data.ticker, currency: data.currency }),
    dateOpened: data.dateOpened,
    stopLoss: 0,
    targetPrice: 0,
    leverage: 1,
    realizedPnl: Number(data.realizedPnl || 0),
    tags: data.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
    thesis: data.thesis,
    conviction: data.conviction,
    holdingPeriod: data.holdingPeriod,
    catalysts: data.catalysts,
    risks: data.risks,
    journal: data.journal
  };
  state.positions.push(position);
  try {
    await db.upsertPosition(position);
  } catch (error) {
    reportPersistError("Add position", error);
  }
  await audit("Create position", `${position.ticker} added to ${portfolioNameFor({ portfolioId: data.portfolioId })}.`);
  form.reset();
  document.querySelector("#position-modal").close();
  renderAll();
}

async function closePosition(positionId) {
  const position = state.positions.find((item) => item.id === positionId);
  if (!position) return;
  const portfolio = portfolioFor(position);
  const realizedPnl = unrealizedPnl(position) + convertedOrZero(Number(position.realizedPnl || 0), quoteCurrencyFor(position));
  const closedTrade = {
    ...position,
    status: "Closed",
    portfolioType: portfolio?.type,
    dateClosed: new Date().toISOString().slice(0, 10),
    exitPrice: Number(position.currentPrice),
    realizedPnl,
    nativeRealizedPnl: nativeUnrealizedPnl(position) + Number(position.realizedPnl || 0),
    realizedPnlCurrency: state.reportingCurrency,
    fxRateUsed: fxRate(quoteCurrencyFor(position), state.reportingCurrency)
  };
  state.closedTrades.unshift(closedTrade);
  state.positions = state.positions.filter((item) => item.id !== positionId);
  if (portfolio) {
    portfolio.cash += realizedPnl;
    portfolio.capital += realizedPnl;
    portfolio.capitalCurrency = BASE_CURRENCY;
  }
  try {
    await db.insertClosedTrade(closedTrade);
    await db.deletePosition(positionId);
    if (portfolio) await db.upsertPortfolio(portfolio);
  } catch (error) {
    reportPersistError("Close position", error);
  }
  await audit("Close position", `${position.ticker} closed at ${formatPrice(position.currentPrice, position)} with realized P/L ${reportingMoney(closedTrade.realizedPnl)}.`);
  renderAll();
}

function bindAuthEvents() {
  const form = document.querySelector("#auth-form");
  const toggle = document.querySelector("#auth-toggle");
  const title = document.querySelector("#auth-title");
  const submit = document.querySelector("#auth-submit");
  const errorEl = document.querySelector("#auth-error");

  toggle.addEventListener("click", () => {
    authMode = authMode === "signin" ? "signup" : "signin";
    title.textContent = authMode === "signin" ? "Log in" : "Create account";
    submit.textContent = authMode === "signin" ? "Log in" : "Sign up";
    toggle.textContent = authMode === "signin" ? "Need an account? Sign up" : "Have an account? Log in";
    errorEl.textContent = "";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorEl.textContent = "";
    submit.disabled = true;
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      if (authMode === "signin") {
        await db.signIn(data.email, data.password);
      } else {
        await db.signUp(data.email, data.password);
        errorEl.textContent = "Account created. If email confirmation is required, check your inbox, then log in.";
        authMode = "signin";
        title.textContent = "Log in";
        submit.textContent = "Log in";
        toggle.textContent = "Need an account? Sign up";
      }
    } catch (error) {
      errorEl.textContent = error.message || "Authentication failed.";
    }
    submit.disabled = false;
  });
}

function showAuthScreen() {
  document.querySelector("#auth-screen").classList.remove("is-hidden");
  document.querySelector(".app-shell").classList.add("is-hidden");
}

function hideAuthScreen() {
  document.querySelector("#auth-screen").classList.add("is-hidden");
  document.querySelector(".app-shell").classList.remove("is-hidden");
}

function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;

  const apiKeyInput = document.querySelector("#market-api-key");
  const reportingInput = document.querySelector("#reporting-currency");
  apiKeyInput.value = marketApiKey;
  apiKeyInput.addEventListener("input", () => {
    marketApiKey = apiKeyInput.value.trim();
    localStorage.setItem("vl-market-api-key", marketApiKey);
    setSyncStatus(marketApiKey
      ? "Twelve Data key saved locally. Crypto still uses CoinGecko; non-crypto uses Twelve Data."
      : "Live sync: CoinGecko for crypto. Add Twelve Data key for stocks, ETFs and other non-crypto instruments.");
  });

  reportingInput.value = state.reportingCurrency;

  document.querySelector("#sync-prices").addEventListener("click", syncPrices);
  document.querySelector("#sync-history").addEventListener("click", syncHistory);
  document.querySelector("#take-snapshot").addEventListener("click", takeSnapshot);
  document.querySelector("#logout-button").addEventListener("click", () => db.signOut());
  document.querySelector("#capital-form").addEventListener("submit", applyCapitalMovement);
  document.querySelector("#add-lot-form").addEventListener("submit", addLot);
  document.querySelector("#close-lot-modal").addEventListener("click", () => {
    document.querySelector("#add-lot-modal").close();
  });
  document.querySelector("#cancel-lot-modal").addEventListener("click", () => {
    document.querySelector("#add-lot-modal").close();
  });

  document.querySelector("#risk-rules-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    state.riskRules = {
      ...state.riskRules,
      maxGrossExposurePct: Number(data.maxGrossExposurePct),
      maxPositionConcentrationPct: Number(data.maxPositionConcentrationPct),
      maxThemeConcentrationPct: Number(data.maxThemeConcentrationPct)
    };
    try {
      await db.upsertRiskRules(state.riskRules);
    } catch (error) {
      reportPersistError("Risk rules", error);
    }
    await audit("Update risk rules", `Gross exposure ${state.riskRules.maxGrossExposurePct}%, position ${state.riskRules.maxPositionConcentrationPct}%, theme ${state.riskRules.maxThemeConcentrationPct}%.`);
    renderAll();
  });

  document.querySelector("#scenario-preset").addEventListener("change", () => {
    applyScenarioPreset();
    renderScenario();
  });

  document.querySelector("#scenario-form").addEventListener("input", renderScenario);

  document.querySelectorAll(".nav-item").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      document.querySelectorAll(".view").forEach((view) => view.classList.remove("active-view"));
      document.querySelector(`#${button.dataset.view}-view`).classList.add("active-view");
      const titles = {
        dashboard: "Portfolio Risk Dashboard",
        positions: "Position Tracking",
        journal: "Thesis & Trade Journal",
        scenarios: "Scenario & Stress Testing",
        analytics: "Risk Analytics",
        controls: "Controls, Data & Audit"
      };
      document.querySelector("#view-title").textContent = titles[button.dataset.view];
    });
  });

  document.querySelector("#open-position-modal").addEventListener("click", () => {
    const form = document.querySelector("#position-form");
    form.reset();
    form.elements.dateOpened.value = new Date().toISOString().slice(0, 10);
    form.elements.quoteCurrency.value = "USD";
    form.elements.realizedPnl.value = 0;
    document.querySelector("#position-modal").showModal();
  });

  document.querySelector("#close-position-modal").addEventListener("click", () => {
    document.querySelector("#position-modal").close();
  });

  document.querySelector("#cancel-position-modal").addEventListener("click", () => {
    document.querySelector("#position-modal").close();
  });

  document.querySelector("#position-form").addEventListener("submit", addPosition);
  document.querySelector("#dashboard-portfolio-filter").addEventListener("change", renderDashboard);
  document.querySelector("#position-search").addEventListener("input", renderPositions);

  document.querySelector("#positions-table").addEventListener("click", (event) => {
    const addButton = event.target.closest(".add-lot");
    if (addButton) {
      openAddLotModal(addButton.dataset.id);
      return;
    }
    const button = event.target.closest(".close-position");
    if (!button) return;
    closePosition(button.dataset.id);
  });
}

async function enterApp() {
  if (appEntered) return;
  appEntered = true;
  try {
    await db.ensureBootstrapped();
    const data = await db.fetchAllData();
    state = normalizeState(data);
  } catch (error) {
    appEntered = false;
    alert(`Could not load your data: ${error.message || error}`);
    return;
  }
  document.querySelector("#account-email").textContent = await db.currentUserEmail();
  hideAuthScreen();
  renderSelects();
  bindEvents();
  renderAll();
  syncFxRates()
    .then(renderAll)
    .catch((error) => {
      setFxStatus(`FX sync failed: ${error.message}`, "warning-text");
    });
}

async function boot() {
  renderIcons();
  bindAuthEvents();
  db.onAuthChange(async (session) => {
    if (session && !appEntered) {
      await enterApp();
    }
    if (!session && appEntered) {
      appEntered = false;
      state = null;
      showAuthScreen();
    }
  });
  const session = await db.getSession();
  if (session) {
    await enterApp();
  } else {
    showAuthScreen();
  }
}

boot();

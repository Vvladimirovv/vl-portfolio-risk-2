const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ---- mappers: DB (snake_case) <-> app state (camelCase) ----

function fromDbPortfolio(row) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    capital: Number(row.capital || 0),
    cash: Number(row.cash || 0),
    capitalCurrency: row.capital_currency || "EUR"
  };
}
function toDbPortfolio(portfolio) {
  return {
    id: portfolio.id,
    name: portfolio.name,
    type: portfolio.type,
    capital: portfolio.capital,
    cash: portfolio.cash,
    capital_currency: portfolio.capitalCurrency || "EUR"
  };
}

function fromDbPosition(row) {
  return {
    id: row.id,
    portfolioId: row.portfolio_id,
    ticker: row.ticker,
    marketSymbol: row.market_symbol || row.ticker,
    assetClass: row.asset_class,
    direction: row.direction,
    entryPrice: Number(row.entry_price || 0),
    currentPrice: Number(row.current_price || 0),
    quantity: Number(row.quantity || 0),
    currency: row.currency,
    quoteCurrency: row.quote_currency,
    dateOpened: row.date_opened,
    stopLoss: Number(row.stop_loss || 0),
    targetPrice: Number(row.target_price || 0),
    leverage: Number(row.leverage || 1),
    realizedPnl: Number(row.realized_pnl || 0),
    tags: row.tags || [],
    thesis: row.thesis || "",
    conviction: row.conviction || "Medium",
    holdingPeriod: row.holding_period || "",
    catalysts: row.catalysts || "",
    risks: row.risks || "",
    journal: row.journal || "",
    lastPriceSync: row.last_price_sync || null,
    lastAdded: row.last_added || null
  };
}
function toDbPosition(position) {
  return {
    id: position.id,
    portfolio_id: position.portfolioId,
    ticker: position.ticker,
    market_symbol: position.marketSymbol,
    asset_class: position.assetClass,
    direction: position.direction,
    entry_price: position.entryPrice,
    current_price: position.currentPrice,
    quantity: position.quantity,
    currency: position.currency,
    quote_currency: position.quoteCurrency,
    date_opened: position.dateOpened,
    stop_loss: position.stopLoss,
    target_price: position.targetPrice,
    leverage: position.leverage,
    realized_pnl: position.realizedPnl,
    tags: position.tags || [],
    thesis: position.thesis || "",
    conviction: position.conviction || "Medium",
    holding_period: position.holdingPeriod || "",
    catalysts: position.catalysts || "",
    risks: position.risks || "",
    journal: position.journal || "",
    last_price_sync: position.lastPriceSync || null,
    last_added: position.lastAdded || null
  };
}

function fromDbClosedTrade(row) {
  return {
    ...fromDbPosition(row),
    status: row.status,
    portfolioType: row.portfolio_type,
    dateClosed: row.date_closed,
    exitPrice: Number(row.exit_price || 0),
    realizedPnl: Number(row.realized_pnl || 0),
    nativeRealizedPnl: Number(row.native_realized_pnl || 0),
    realizedPnlCurrency: row.realized_pnl_currency,
    fxRateUsed: row.fx_rate_used || null
  };
}
function toDbClosedTrade(trade) {
  const base = toDbPosition(trade);
  delete base.id;
  return {
    ...base,
    portfolio_id: trade.portfolioId,
    status: trade.status,
    portfolio_type: trade.portfolioType,
    date_closed: trade.dateClosed,
    exit_price: trade.exitPrice,
    realized_pnl: trade.realizedPnl,
    native_realized_pnl: trade.nativeRealizedPnl,
    realized_pnl_currency: trade.realizedPnlCurrency,
    fx_rate_used: trade.fxRateUsed || null
  };
}

function fromDbRiskRules(row) {
  return {
    maxRiskPerTradePct: Number(row.max_risk_per_trade_pct),
    maxGrossExposurePct: Number(row.max_gross_exposure_pct),
    maxPositionConcentrationPct: Number(row.max_position_concentration_pct),
    maxThemeConcentrationPct: Number(row.max_theme_concentration_pct)
  };
}
function toDbRiskRules(rules) {
  return {
    max_risk_per_trade_pct: rules.maxRiskPerTradePct,
    max_gross_exposure_pct: rules.maxGrossExposurePct,
    max_position_concentration_pct: rules.maxPositionConcentrationPct,
    max_theme_concentration_pct: rules.maxThemeConcentrationPct
  };
}

function fromDbSnapshot(row) {
  return {
    id: row.id,
    timestamp: row.timestamp,
    nav: Number(row.nav || 0),
    capital: Number(row.capital || 0),
    grossExposure: Number(row.gross_exposure || 0),
    pnl: Number(row.pnl || 0),
    reportingCurrency: row.reporting_currency,
    fxRates: row.fx_rates || {},
    missingFx: row.missing_fx || [],
    positions: row.positions_count || 0,
    dataHealth: row.data_health || []
  };
}
function toDbSnapshot(snapshot) {
  return {
    nav: snapshot.nav,
    capital: snapshot.capital,
    gross_exposure: snapshot.grossExposure,
    pnl: snapshot.pnl,
    reporting_currency: snapshot.reportingCurrency,
    fx_rates: snapshot.fxRates || {},
    missing_fx: snapshot.missingFx || [],
    positions_count: snapshot.positions,
    data_health: snapshot.dataHealth || []
  };
}

function fromDbAudit(row) {
  return {
    id: row.id,
    action: row.action,
    details: row.details || "",
    timestamp: row.timestamp,
    user: row.user_email || "Unknown user"
  };
}

// ---- db object used by app.js ----

const db = {
  async getSession() {
    const { data } = await sb.auth.getSession();
    return data.session;
  },
  onAuthChange(callback) {
    sb.auth.onAuthStateChange((_event, session) => callback(session));
  },
  async signUp(email, password) {
    const { data, error } = await sb.auth.signUp({ email, password });
    if (error) throw error;
    return data;
  },
  async signIn(email, password) {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  },
  async signOut() {
    await sb.auth.signOut();
  },
  async currentUserEmail() {
    const { data } = await sb.auth.getUser();
    return data?.user?.email || "Unknown user";
  },

  async ensureBootstrapped() {
    const { data: existing, error } = await sb.from("portfolios").select("id").limit(1);
    if (error) throw error;
    if (existing && existing.length) return;
    const { error: portfolioError } = await sb.from("portfolios").insert([
      { name: "Investment Portfolio", type: "Investment", capital: 0, cash: 0, capital_currency: "EUR" }
    ]);
    if (portfolioError) throw portfolioError;
    const { error: rulesError } = await sb.from("risk_rules").upsert([{
      max_risk_per_trade_pct: 0.5,
      max_gross_exposure_pct: 200,
      max_position_concentration_pct: 30,
      max_theme_concentration_pct: 45
    }]);
    if (rulesError) throw rulesError;
  },

  async fetchAllData() {
    const [portfoliosRes, positionsRes, closedTradesRes, riskRulesRes, snapshotsRes, auditLogRes] = await Promise.all([
      sb.from("portfolios").select("*").order("created_at", { ascending: true }),
      sb.from("positions").select("*").order("created_at", { ascending: true }),
      sb.from("closed_trades").select("*").order("date_closed", { ascending: false }),
      sb.from("risk_rules").select("*").limit(1),
      sb.from("snapshots").select("*").order("timestamp", { ascending: false }).limit(60),
      sb.from("audit_log").select("*").order("timestamp", { ascending: false }).limit(100)
    ]);
    [portfoliosRes, positionsRes, closedTradesRes, riskRulesRes, snapshotsRes, auditLogRes].forEach((res) => {
      if (res.error) throw res.error;
    });
    return {
      portfolios: (portfoliosRes.data || []).map(fromDbPortfolio),
      positions: (positionsRes.data || []).map(fromDbPosition),
      closedTrades: (closedTradesRes.data || []).map(fromDbClosedTrade),
      riskRules: riskRulesRes.data && riskRulesRes.data[0] ? fromDbRiskRules(riskRulesRes.data[0]) : null,
      snapshots: (snapshotsRes.data || []).map(fromDbSnapshot),
      auditLog: (auditLogRes.data || []).map(fromDbAudit)
    };
  },

  async upsertPortfolio(portfolio) {
    const { error } = await sb.from("portfolios").upsert(toDbPortfolio(portfolio));
    if (error) throw error;
  },
  async upsertPosition(position) {
    const { error } = await sb.from("positions").upsert(toDbPosition(position));
    if (error) throw error;
  },
  async deletePosition(id) {
    const { error } = await sb.from("positions").delete().eq("id", id);
    if (error) throw error;
  },
  async insertClosedTrade(trade) {
    const { error } = await sb.from("closed_trades").insert(toDbClosedTrade(trade));
    if (error) throw error;
  },
  async upsertRiskRules(rules) {
    const { error } = await sb.from("risk_rules").upsert(toDbRiskRules(rules));
    if (error) throw error;
  },
  async insertSnapshot(snapshot) {
    const { error } = await sb.from("snapshots").insert(toDbSnapshot(snapshot));
    if (error) throw error;
  },
  async insertAuditEntry(action, details) {
    const email = await db.currentUserEmail();
    const { error } = await sb.from("audit_log").insert({ action, details, user_email: email });
    if (error) throw error;
  },

  async upsertPriceHistory(symbol, rows, source) {
    if (!rows.length) return;
    // One row per date, last one wins. CoinGecko's daily chart ends with today's
    // midnight price AND the live price for today; sending both makes Postgres reject
    // the whole upsert ("ON CONFLICT DO UPDATE command cannot affect row a second time").
    const byDate = new Map();
    for (const row of rows) byDate.set(row.date, row.close);
    const payload = [...byDate].map(([date, close]) => ({ symbol, date, close, source }));
    const { error } = await sb.from("price_history").upsert(payload, { onConflict: "symbol,date" });
    if (error) throw error;
  },
  async fetchPriceHistory(symbols) {
    const map = new Map();
    if (!symbols.length) return map;
    const { data, error } = await sb.from("price_history").select("*").in("symbol", symbols).order("date", { ascending: true });
    if (error) throw error;
    (data || []).forEach((row) => {
      if (!map.has(row.symbol)) map.set(row.symbol, []);
      map.get(row.symbol).push({ date: row.date, close: Number(row.close) });
    });
    return map;
  }
};

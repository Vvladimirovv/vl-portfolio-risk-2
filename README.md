# VL Finance — Portfolio Risk System

A personal investment risk dashboard: track long-term positions, see where your capital and concentration risk really sit, stress-test the portfolio, and measure volatility, VaR and correlation from real price history.

Plain HTML/CSS/JavaScript with no build step, backed by [Supabase](https://supabase.com) for login and cross-device sync.

![Portfolio Risk Dashboard](docs/screenshots/dashboard.png)

> All screenshots use fictional demo data.

---

## Features

### Portfolio dashboard
Capital, cash, invested value and unrealized P/L in one reporting currency (EUR), with automatic FX conversion. Asset-class exposure, largest positions by allocation, and **macro theme concentration**: every position carries tags such as `Risk-on`, `Liquidity` or `AI infrastructure`, and the dashboard warns when several positions are really the same bet.

### Position tracking
Entry price, live price, size, value and return for every holding, each shown in its native currency and in EUR. Prices sync from CoinGecko (crypto) and Twelve Data (stocks, ETFs, FX), and every price is labelled **Fresh / Manual / Stale** so you know what you are looking at. You can average into an existing position by amount or quantity.

![Position tracking](docs/screenshots/positions.png)

Adding a position only asks for what you actually know: ticker, entry price, size and date, plus the investment thesis. The current price comes from the market data sync.

![Add position](docs/screenshots/add-position.png)

### Risk analytics
- **Annualised volatility** per position (365 days for crypto, 252 for everything else)
- **1-day parametric VaR** at 95% and 99%, per position and for the whole portfolio (variance-covariance)
- **Correlation matrix** on date-aligned daily returns, so a crypto Sunday is never paired with a stock Monday; pairs above 0.7 are highlighted
- **Currency exposure**
- **Sharpe, Sortino and max drawdown** from your daily NAV snapshots

![Risk analytics](docs/screenshots/analytics.png)

### Scenario and stress testing
Apply shocks by asset class and macro theme, or pick a preset (risk-off, USD squeeze, crypto drawdown, rates shock), and see the estimated P/L impact per position.

![Scenario and stress testing](docs/screenshots/scenarios.png)

### Thesis and trade journal
Every long-term holding keeps its thesis, conviction, holding period, catalysts and invalidation risks next to the numbers. Closed positions stay in the journal with realized P/L and the FX rate that was used.

![Thesis and trade journal](docs/screenshots/journal.png)

### Controls, snapshots and audit log
Record deposits and withdrawals, set concentration limits, browse the instrument master, and keep a history of NAV snapshots. Every action is written to an **append-only audit log** that cannot be edited or deleted, even from the browser console.

![Controls, data and audit](docs/screenshots/controls.png)

---

## How it works

```mermaid
flowchart LR
    UI["Browser app<br/>index.html · app.js · risk-math.js"] -->|"supabase-js (db.js)"| SB[("Supabase<br/>Postgres + Auth<br/>Row Level Security")]
    UI -->|crypto prices + history| CG[CoinGecko]
    UI -->|stocks, ETFs, FX prices + history| TD[Twelve Data]
    UI -->|ECB exchange rates| FR[Frankfurter]
```

- **No backend code.** The browser talks to Supabase directly. Every table has Row Level Security: per-user data can only be read and written by its owner (market prices in `price_history` are shared, see Security notes).
- **Login with email and password**, so the same portfolio is available on every device.
- **Risk maths live in `risk-math.js`**: pure functions with no DOM or network access, covered by unit tests.

---

## Getting started

### 1. Create a Supabase project
Create a free project at [supabase.com](https://supabase.com), open **SQL Editor → New query**, paste the contents of [`supabase/schema.sql`](supabase/schema.sql) and run it.

Optional, for personal use: under **Authentication → Providers → Email**, turn off *Confirm email* so you can log in straight after signing up.

### 2. Add your project keys
Copy the example config and fill in the values from **Project Settings → API**:

```bash
cp config.example.js config.js
```

```js
const SUPABASE_URL = "https://your-project-ref.supabase.co";
const SUPABASE_ANON_KEY = "your-anon-public-key";
```

Use the **anon public** key only, never the `service_role` key. `config.js` is listed in `.gitignore`.

### 3. Run it locally
The app has to be served over HTTP; opening `index.html` directly as a file will not work.

On Windows, no installs needed:

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

On macOS or Linux, any static server works, for example:

```bash
npx serve -l 8791
# or
python3 -m http.server 8791
```

Then open <http://localhost:8791/index.html>, sign up, and add your first position.

### 4. Live prices (optional)
Crypto prices work out of the box through CoinGecko. For stocks, ETFs and FX, get a free [Twelve Data](https://twelvedata.com) API key and paste it into the **Market data key** field. Then use **Sync prices** for current prices and **Sync history** on the Risk Analytics page for 90 days of price history.

---

## Tests

The risk maths are covered by unit tests that use Node's built-in test runner (Node 20 or newer, no dependencies):

```bash
npm test
```

13 tests. They check returns, volatility, date-aligned correlation, downside deviation, drawdown, Sharpe/Sortino annualisation and portfolio VaR against independent calculations.

---

## Project structure

```
├── index.html            App layout: login screen, views, dialogs
├── styles.css            Styling
├── app.js                UI rendering, state, market data sync
├── risk-math.js          Pure risk maths (volatility, VaR, correlation, ratios)
├── db.js                 Supabase auth and data access
├── config.example.js     Template for your Supabase keys (copy to config.js)
├── LICENSE               MIT
├── serve.ps1             Zero-install local web server for Windows
├── supabase/
│   └── schema.sql        Tables and Row Level Security policies
├── tests/
│   └── risk-math.test.js Unit tests for risk-math.js
└── docs/screenshots/     Images used in this README
```

---

## Security notes

- **Row Level Security on every table.** The anon key is designed to be public; access is enforced by the database policies in `schema.sql`. Portfolios, positions, trades, snapshots, rules and the audit log are readable and writable only by their owner. The one exception is `price_history`: shared market data that any signed-in user can read and write. For your own instance, turn off public sign-ups after creating your user (**Authentication → Sign In / Providers → Allow new users to sign up**).
- **Append-only history.** The audit log, NAV snapshots and closed trades have insert policies but no update or delete policies, so they cannot be rewritten after the fact. Audit timestamps are set by the database, not by the browser.
- **Escaped output.** All user-entered text (tickers, tags, theses, journal notes) is HTML-escaped before rendering.
- **The Twelve Data key stays in your browser** (localStorage) and is not stored in Supabase.

---

## Methodology and limitations

- VaR is **parametric** (normal distribution, 1-day horizon). It does not capture fat tails or regime changes.
- Correlations need at least 20 overlapping daily returns. When two positions overlap too little, portfolio VaR assumes a correlation of 1 (the conservative case) and says so.
- Sharpe and Sortino need at least 30 daily NAV points (take one snapshot a day; the last snapshot of each day counts). The risk-free rate is 0% and deposits/withdrawals are not adjusted for.
- Market data comes from free API tiers, which are rate-limited and not audit-grade.
- Only the risk maths are unit-tested. The UI and the Supabase policies have no automated tests.
- The screenshots use seeded demo data: prices and the NAV history were inserted, not synced live, so the "Fresh" labels and snapshot dates in them are illustrative.

---

## License

MIT, see [LICENSE](LICENSE).

---

## Disclaimer

This is a personal tool for tracking and analysing your own portfolio. It is not investment advice, and its numbers should not be the only basis for financial decisions.

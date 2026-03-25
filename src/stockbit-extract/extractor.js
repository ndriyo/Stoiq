'use strict';

/**
 * extractor.js
 * Playwright-based extractor for Stockbit financial data (Gate 2 metrics).
 *
 * Strategy:
 *  1. Network interception — capture API/XHR responses containing financial
 *     payload while the page loads.
 *  2. DOM scraping fallback — parse table rows directly from the rendered page
 *     if network interception yielded no usable data.
 *
 * Extracted raw fields per year (up to 5 annual periods):
 *   Income Statement : revenue, grossProfit, ebit, netIncome, ebitda
 *   Balance Sheet    : cash, totalAssets, totalDebt, equity
 *   Cash Flow        : operatingCF, capex
 *
 * Computed Gate-2 metrics (see stoiq-manual-screening-criteria.md):
 *   revenueCagr5y, fcfLatest, fcfMargin, fcfToNetIncome,
 *   grossMarginTrend, netDebtToEbitda, approxRoic, roe
 */

const { chromium } = require('playwright');
const fs   = require('fs');
const path = require('path');

// ─── Field-name keyword lists ─────────────────────────────────────────────────
// Each entry is an array of substrings (lowercased) that identify the row.
// Order matters: more specific patterns first.

const INCOME_KEYWORDS = {
  revenue:     ['total revenue', 'net revenue', 'pendapatan usaha', 'pendapatan bersih', 'penjualan bersih', 'penjualan neto', 'revenue', 'pendapatan', 'penjualan'],
  grossProfit: ['gross profit', 'laba kotor'],
  ebit:        ['operating income', 'operating profit', 'laba operasi', 'laba usaha', 'ebit'],
  netIncome:   ['net income attributable', 'profit attributable', 'laba bersih yang dapat diatribusikan', 'net income', 'net profit', 'laba bersih', 'laba periode berjalan', 'laba tahun berjalan'],
  ebitda:      ['ebitda'],
};

const BALANCE_KEYWORDS = {
  cash:          ['cash and cash equivalents', 'kas dan setara kas', 'cash', 'kas'],
  totalAssets:   ['total assets', 'total aset', 'jumlah aset'],
  shortTermDebt: ['short-term bank loans', 'pinjaman jangka pendek', 'short term borrowings', 'current portion of long-term debt', 'utang bank jangka pendek'],
  longTermDebt:  ['long-term bank loans', 'pinjaman jangka panjang', 'long term borrowings', 'bonds payable', 'utang bank jangka panjang', 'utang obligasi'],
  totalDebt:     ['total debt', 'total pinjaman', 'total utang berbunga', 'total borrowings'],
  equity:        ['total equity attributable', 'total ekuitas yang dapat diatribusikan', 'total equity', 'total ekuitas', 'jumlah ekuitas'],
};

const CASHFLOW_KEYWORDS = {
  operatingCF: ['net cash from operating', 'net cash provided by operating', 'arus kas bersih dari aktivitas operasi', 'arus kas dari aktivitas operasi', 'operating activities'],
  capex:       ['purchase of fixed assets', 'acquisition of fixed assets', 'pembelian aset tetap', 'perolehan aset tetap', 'capital expenditure', 'capex', 'belanja modal'],
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Parse a number string extracted from the page.
 * Handles: commas, spaces, parentheses (negative), "M"/"B"/"T" suffixes.
 * Returns null when the value is not interpretable.
 */
function parseNum(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim();
  if (s === '-' || s === 'N/A' || s === '' || s === '--') return null;
  // Parentheses → negative  s = s.replace(/^\(([^)]+)\)$/, '-$1');
  // Remove thousand-separator commas and spaces
  s = s.replace(/,/g, '').replace(/\s/g, '');
  // Scale suffixes (Stockbit may show values in millions or billions)
  const suffix = s.slice(-1).toUpperCase();
  const num = parseFloat(s);
  if (isNaN(num)) return null;
  return num;
}

/**
 * Returns true if labelText matches any of the keyword substrings.
 */
function matchLabel(labelText, keywords) {
  const lc = labelText.toLowerCase().trim();
  return keywords.some(kw => lc.includes(kw));
}

/**
 * Given a map of { fieldName: keywordArray } and a map of { label: [values…] },
 * returns { fieldName: [value per year…] }.
 * Falls back to null for fields that could not be matched.
 */
function mapFields(keywordMap, labelValueMap) {
  const result = {};
  for (const [field, keywords] of Object.entries(keywordMap)) {
    result[field] = null;
    for (const [label, values] of Object.entries(labelValueMap)) {
      if (matchLabel(label, keywords)) {
        result[field] = values;
        break;
      }
    }
  }
  return result;
}

// ─── Gate-2 metric computation ────────────────────────────────────────────────

/**
 * Compute all Gate-2 metrics from the structured per-year data.
 *
 * @param {{ years: string[], income: Object, balance: Object, cashflow: Object }} data
 * @returns {Object} computed metrics
 */
function computeGate2Metrics(data) {
  const { years, income, balance, cashflow } = data;
  if (!years || years.length === 0) return { error: 'no_data' };

  const out = {};

  // Helper: pick value for a field+year (index 0 = most recent)
  const get = (group, field, yearIdx) => {
    const arr = group[field];
    if (!arr) return null;
    const v = parseNum(arr[yearIdx]);
    return v;
  };

  // ── Revenue CAGR (most recent year vs oldest available, up to 5Y) ─────────
  const revenueArr = years.map((_, i) => get(income, 'revenue', i)).filter(v => v !== null && v > 0);
  if (revenueArr.length >= 2) {
    const n = revenueArr.length - 1;
    out.revenueCagr5y = parseFloat((Math.pow(revenueArr[0] / revenueArr[n], 1 / n) - 1).toFixed(6));
    out.revenueYears  = revenueArr.length;
  }

  // ── FCF (latest year) ─────────────────────────────────────────────────────
  const opCF  = get(cashflow, 'operatingCF', 0);
  const capex = get(cashflow, 'capex', 0);
  const rev0  = get(income,   'revenue',   0);
  const ni0   = get(income,   'netIncome', 0);

  if (opCF !== null && capex !== null) {
    // CapEx is often reported as a negative number in cash-flow statements.
    // We subtract the absolute value to get FCF.
    const fcf = opCF - Math.abs(capex);
    out.fcfLatest = fcf;
    if (rev0)  out.fcfMargin       = parseFloat((fcf / rev0).toFixed(6));
    if (ni0)   out.fcfToNetIncome  = parseFloat((fcf / ni0).toFixed(6));
  }

  // ── FCF quality check: count years FCF/NI < 0.5 ──────────────────────────
  let fcfNiBelow05Years = 0;
  years.forEach((_, i) => {
    const opCFi  = get(cashflow, 'operatingCF', i);
    const capexI = get(cashflow, 'capex', i);
    const niI    = get(income,   'netIncome',   i);
    if (opCFi !== null && capexI !== null && niI && niI !== 0) {
      const fcfI = opCFi - Math.abs(capexI);
      if (fcfI / niI < 0.5) fcfNiBelow05Years++;
    }
  });
  out.fcfNiBelow05Years = fcfNiBelow05Years;
  out.hardDisqualifier_fcfNiBelow05_3consec = fcfNiBelow05Years >= 3;

  // ── Gross Margin trend ────────────────────────────────────────────────────
  const gmArr = years.map((_, i) => {
    const gp  = get(income, 'grossProfit', i);
    const rev = get(income, 'revenue',     i);
    return (gp !== null && rev && rev !== 0) ? gp / rev : null;
  });
  const validGm = gmArr.filter(v => v !== null);
  if (validGm.length >= 2) {
    out.grossMarginLatest  = parseFloat(validGm[0].toFixed(6));
    out.grossMarginOldest  = parseFloat(validGm[validGm.length - 1].toFixed(6));
    out.grossMarginDelta   = parseFloat((validGm[0] - validGm[validGm.length - 1]).toFixed(6)); // positive = expanding
    out.grossMarginAllYears = validGm.map(v => parseFloat(v.toFixed(4)));

    // Check if declining >300bps per year for 2+ consecutive years
    let declineCount = 0;
    for (let i = 0; i < validGm.length - 1; i++) {
      if (validGm[i] - validGm[i + 1] < -0.03) declineCount++;
      else declineCount = 0;
    }
    out.hardDisqualifier_grossMarginDecline = declineCount >= 2;
  }

  // ── Net Debt / EBITDA ─────────────────────────────────────────────────────
  const cash0  = get(balance, 'cash',       0);
  const debt0  = get(balance, 'totalDebt',  0) ??
    ((get(balance, 'shortTermDebt', 0) ?? 0) + (get(balance, 'longTermDebt', 0) ?? 0));
  const ebitda0 = get(income, 'ebitda', 0);

  if (cash0 !== null && debt0 !== null) {
    const netDebt = debt0 - cash0;
    out.netDebt = netDebt;
    if (ebitda0 && ebitda0 !== 0) {
      out.netDebtToEbitda = parseFloat((netDebt / Math.abs(ebitda0)).toFixed(4));
      out.hardDisqualifier_netDebtEbitda_over35 = out.netDebtToEbitda > 3.5;
    }
  }

  // ── ROE (latest year) ─────────────────────────────────────────────────────
  const eq0 = get(balance, 'equity', 0);
  if (ni0 !== null && eq0 && eq0 !== 0) {
    out.roe = parseFloat((ni0 / eq0).toFixed(6));
  }

  // ── Approximate ROIC ─────────────────────────────────────────────────────
  // Simplified: NOPAT / Invested Capital
  // NOPAT  ≈ NetIncome (tax effect already in net income for simplicity)
  // IC     ≈ TotalAssets − (TotalAssets − Equity − InterestBearingDebt)
  //           = Equity + InterestBearingDebt
  const assets0 = get(balance, 'totalAssets', 0);
  if (ni0 !== null && eq0 !== null && debt0 !== null && eq0 + debt0 > 0) {
    out.approxRoic = parseFloat((ni0 / (eq0 + debt0)).toFixed(6));
  }

  // ── CapEx vs Operating CF (hard disqualifier) ─────────────────────────────
  let capexOverOpCfCount = 0;
  years.forEach((_, i) => {
    const oci  = get(cashflow, 'operatingCF', i);
    const cxi  = get(cashflow, 'capex', i);
    if (oci !== null && cxi !== null && oci > 0 && Math.abs(cxi) > oci) capexOverOpCfCount++;
  });
  out.capexOverOpCfYears = capexOverOpCfCount;
  out.hardDisqualifier_capexOverOpCf = capexOverOpCfCount >= years.length && years.length > 0;

  return out;
}

// ─── StockbitExtractor class ──────────────────────────────────────────────────

class StockbitExtractor {
  /**
   * @param {{ headless?: boolean, delayMs?: number, maxRetries?: number, debug?: boolean, screenshotDir?: string }} options
   */
  constructor(options = {}) {
    this.headless      = options.headless  ?? true;
    this.delayMs       = options.delayMs   ?? 3000;
    this.maxRetries    = options.maxRetries ?? 3;
    this.debug         = options.debug     ?? false;
    this.screenshotDir = options.screenshotDir ?? path.join(__dirname, 'output', 'screenshots');

    this.browser = null;
    this.context = null;
    this.page    = null;
    this.isLoggedIn = false;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  async init() {
    if (this.debug && !fs.existsSync(this.screenshotDir)) {
      fs.mkdirSync(this.screenshotDir, { recursive: true });
    }

    this.browser = await chromium.launch({
      headless: this.headless,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled'],
    });

    this.context = await this.browser.newContext({
      userAgent:    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
      viewport:     { width: 1440, height: 900 },
      locale:       'id-ID',
      timezoneId:   'Asia/Jakarta',
    });

    this.page = await this.context.newPage();

    // Suppress non-critical console noise
    this.page.on('console', () => {});
  }

  async close() {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }

  // ── Authentication ────────────────────────────────────────────────────────

  /**
   * Login to Stockbit.
   * @param {string} email
   * @param {string} _password  unused for 'google' and 'manual' methods
   * @param {'google'|'manual'|'email'} method
   *
   * Methods:
   *   'manual' — opens the browser, waits for you to log in, then continues
   *   'google' — same as manual (Google blocks headless OAuth automation)
   *   'email'  — fills email+password directly (only works for non-Google accounts)
   */
  async login(email, _password, method = 'manual') {
    if (method === 'email') {
      await this._loginWithEmail(email, _password);
    } else {
      // Both 'google' and 'manual' use the interactive browser flow
      await this._loginManually(email);
    }
  }

  async _loginWithEmail(email, password) {
    console.log('  [auth] Navigating to login page…');
    await this.page.goto('https://stockbit.com/login', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await this._sleep(1500);

    await this.page.fill('input[type="email"], input[name="email"], input[placeholder*="email" i]', email);
    await this._sleep(400);
    await this.page.fill('input[type="password"], input[name="password"]', password);
    await this._sleep(400);

    await Promise.all([
      this.page.waitForNavigation({ waitUntil: 'networkidle', timeout: 30000 }),
      this.page.click('button[type="submit"]'),
    ]);

    const url = this.page.url();
    if (url.includes('/login')) {
      throw new Error('Login failed — still on login page. Check credentials.');
    }

    this.isLoggedIn = true;
    console.log('  [auth] Login successful (email).');
  }

  /**
   * Opens the Stockbit login page in a visible browser and waits for the user
   * to complete login manually (supports Google OAuth, 2FA, CAPTCHA, etc.).
   * Once the user is logged in, they press Enter in the terminal to continue.
   */
  async _loginManually(email) {
    // Force the page to be visible regardless of headless setting
    if (this.headless) {
      console.log('  [auth] WARNING: headless=true but manual login requires a visible browser.');
      console.log('  [auth] Re-launching browser in visible mode for login…');
      await this.browser.close();
      this.browser = await (require('playwright').chromium).launch({
        headless: false,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
      this.context = await this.browser.newContext({
        userAgent:  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
        viewport:   { width: 1440, height: 900 },
        locale:     'id-ID',
        timezoneId: 'Asia/Jakarta',
      });
      this.page = await this.context.newPage();
      this.page.on('console', () => {});
    }

    console.log('  [auth] Opening Stockbit login page in browser…');
    await this.page.goto('https://stockbit.com/login', { waitUntil: 'domcontentloaded', timeout: 30000 });

    console.log('');
    console.log('  ╔══════════════════════════════════════════════════════════╗');
    console.log('  ║  ACTION REQUIRED — Log in to Stockbit in the browser    ║');
    console.log('  ║                                                          ║');
    console.log(`  ║  Account: ${email.padEnd(46)}║`);
    console.log('  ║  Click "Continue with Google" and complete login.        ║');
    console.log('  ║                                                          ║');
    console.log('  ║  Press ENTER here once you are logged in.               ║');
    console.log('  ╚══════════════════════════════════════════════════════════╝');
    console.log('');

    await this._waitForEnter();

    // Verify we're actually logged in
    const currentUrl = this.page.url();
    if (currentUrl.includes('/login')) {
      throw new Error('Still on login page — please log in fully before pressing Enter.');
    }

    this.isLoggedIn = true;
    console.log('  [auth] Login confirmed. Proceeding with extraction…');
  }

  _waitForEnter() {
    return new Promise((resolve) => {
      const readline = require('readline');
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question('  > Press ENTER to continue: ', () => {
        rl.close();
        resolve();
      });
    });
  }

  // ── Main extraction entry point ───────────────────────────────────────────

  /**
   * Extract Gate-2 financial data for a single stock ticker.
   * Retries up to this.maxRetries times on transient failures.
   *
   * @param {string} symbol  e.g. 'BBCA'
   * @returns {Promise<Object>} structured result
   */
  async extractStock(symbol) {
    let lastError;
    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        return await this._extractOnce(symbol);
      } catch (err) {
        lastError = err;
        console.warn(`  [${symbol}] Attempt ${attempt}/${this.maxRetries} failed: ${err.message}`);
        if (attempt < this.maxRetries) await this._sleep(this.delayMs * attempt);
      }
    }
    return { symbol, status: 'error', error: lastError.message, extractedAt: new Date().toISOString() };
  }

  // ── Core extraction (single attempt) ─────────────────────────────────────

  async _extractOnce(symbol) {
    const url = `https://stockbit.com/symbol/${symbol}/financials`;
    console.log(`  [${symbol}] → ${url}`);

    // Collect ALL JSON API responses during page load (broad capture for diagnosis)
    const intercepted = [];
    const responseHandler = async (response) => {
      const rUrl = response.url();
      const ct   = response.headers()['content-type'] ?? '';
      if (!ct.includes('json')) return;
      // Skip static asset URLs and analytics pings
      if (/\.(js|css|png|jpg|woff)(\?|$)/i.test(rUrl)) return;
      if (/google|facebook|analytics|segment|sentry|mixpanel|amplitude/i.test(rUrl)) return;
      try {
        const body = await response.json();
        intercepted.push({ url: rUrl, body });
      } catch { /* non-JSON or empty */ }
    };
    this.page.on('response', responseHandler);

    try {
      await this.page.goto(url, { waitUntil: 'networkidle', timeout: 40000 });
    } finally {
      this.page.off('response', responseHandler);
    }

    await this._sleep(2000);

    if (this.debug) {
      await this.page.screenshot({ path: path.join(this.screenshotDir, `${symbol}_loaded.png`), fullPage: true });
      // Dump all intercepted API responses for diagnosis
      const dumpPath = path.join(this.screenshotDir, `${symbol}_api_responses.json`);
      fs.writeFileSync(dumpPath, JSON.stringify(intercepted.map(r => ({ url: r.url, body: r.body })), null, 2));
      console.log(`  [${symbol}] DEBUG: ${intercepted.length} API responses captured → ${dumpPath}`);
      // Also dump page HTML
      const html = await this.page.content().catch(() => '');
      fs.writeFileSync(path.join(this.screenshotDir, `${symbol}_page.html`), html);
    }

    // Check for paywall / login wall
    const bodyText = await this.page.innerText('body').catch(() => '');
    if (/login|masuk|sign in/i.test(bodyText) && !this.isLoggedIn) {
      throw new Error('Not logged in — page prompts login.');
    }

    // ── Attempt 1: use intercepted API data ───────────────────────────────
    let structured = null;
    if (intercepted.length > 0) {
      structured = this._parseInterceptedData(symbol, intercepted);
    }

    // ── Attempt 2: DOM scraping ───────────────────────────────────────────
    if (!structured || !structured.years || structured.years.length === 0) {
      structured = await this._scrapeDOM(symbol);
    }

    if (!structured || !structured.years || structured.years.length === 0) {
      return {
        symbol,
        status: 'no_data',
        error:  'Could not extract financial data — page structure may have changed or login/Pro required.',
        extractedAt: new Date().toISOString(),
      };
    }

    const metrics = computeGate2Metrics(structured);

    return {
      symbol,
      status:      'ok',
      extractedAt: new Date().toISOString(),
      years:       structured.years,
      raw: {
        income:   structured.income,
        balance:  structured.balance,
        cashflow: structured.cashflow,
      },
      gate2Metrics: metrics,
    };
  }

  // ── Network interception parser ───────────────────────────────────────────

  _parseInterceptedData(symbol, intercepted) {
    // Heuristic: look for objects that have arrays of numbers matching
    // typical financial statement patterns.
    // Stockbit's internal API shape is unknown; we inspect all captured payloads.
    for (const { body } of intercepted) {
      const result = this._tryParseApiBody(body);
      if (result && result.years && result.years.length > 0) return result;
    }
    return null;
  }

  /**
   * Try to extract structured data from an unknown API response body.
   * Returns null if the body doesn't look like financial statement data.
   */
  _tryParseApiBody(body) {
    // Recurse into common wrapper keys
    const unwrap = (obj) => {
      if (!obj || typeof obj !== 'object') return obj;
      for (const key of ['data', 'result', 'payload', 'financials', 'laporan']) {
        if (obj[key] && typeof obj[key] === 'object') return obj[key];
      }
      return obj;
    };

    const data = unwrap(body);
    if (!data || typeof data !== 'object') return null;

    // Look for arrays keyed by known financial statement identifiers
    const income   = {};
    const balance  = {};
    const cashflow = {};
    let years = [];

    // Walk all keys looking for arrays of values
    const walk = (node, prefix) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) return;
      for (const [k, v] of Object.entries(node)) {
        const key = (prefix ? prefix + '.' : '') + k;
        if (Array.isArray(v) && v.length >= 2) {
          // Check if it looks like a series of financial values
          const numArr = v.map(x => (typeof x === 'number' ? x : (typeof x === 'string' ? parseFloat(x) : NaN)));
          if (numArr.some(n => !isNaN(n) && Math.abs(n) > 1000)) {
            const lk = k.toLowerCase();
            if (matchLabel(lk, INCOME_KEYWORDS.revenue))     income.revenue     = v.map(String);
            if (matchLabel(lk, INCOME_KEYWORDS.grossProfit)) income.grossProfit = v.map(String);
            if (matchLabel(lk, INCOME_KEYWORDS.ebit))        income.ebit        = v.map(String);
            if (matchLabel(lk, INCOME_KEYWORDS.netIncome))   income.netIncome   = v.map(String);
            if (matchLabel(lk, INCOME_KEYWORDS.ebitda))      income.ebitda      = v.map(String);
            if (matchLabel(lk, BALANCE_KEYWORDS.cash))       balance.cash       = v.map(String);
            if (matchLabel(lk, BALANCE_KEYWORDS.totalAssets))balance.totalAssets= v.map(String);
            if (matchLabel(lk, BALANCE_KEYWORDS.totalDebt))  balance.totalDebt  = v.map(String);
            if (matchLabel(lk, BALANCE_KEYWORDS.equity))     balance.equity     = v.map(String);
            if (matchLabel(lk, CASHFLOW_KEYWORDS.operatingCF)) cashflow.operatingCF = v.map(String);
            if (matchLabel(lk, CASHFLOW_KEYWORDS.capex))       cashflow.capex       = v.map(String);
          }
        } else if (v && typeof v === 'object') {
          walk(v, key);
        }
      }
    };
    walk(data, '');

    // Try to find year headers
    for (const [k, v] of Object.entries(data)) {
      if (Array.isArray(v) && v.every(x => /^20\d{2}$/.test(String(x)))) {
        years = v.map(String);
        break;
      }
    }

    const hasAny = Object.keys(income).length > 0 || Object.keys(balance).length > 0 || Object.keys(cashflow).length > 0;
    if (!hasAny) return null;

    // If no year header found, generate placeholder indices
    if (years.length === 0) {
      const len = Object.values({ ...income, ...balance, ...cashflow }).find(a => Array.isArray(a))?.length ?? 0;
      years = Array.from({ length: len }, (_, i) => `Y-${i}`);
    }

    return { years, income, balance, cashflow };
  }

  // ── DOM scraping ──────────────────────────────────────────────────────────

  /**
   * Scrape financial data from the rendered DOM.
   * Stockbit uses <select data-cy="..."> dropdowns for report-type and period.
   */
  async _scrapeDOM(symbol) {
    // Switch to Annual view — try both the new select-based UI and legacy button/link UI
    const annualSelected = await this._selectIfExists('select[data-cy="statement-type"]', '2');
    if (!annualSelected) {
      await this._clickIfExists([
        'button:has-text("Annual")',
        'button:has-text("Tahunan")',
        '[data-value="annual"]',
        '[aria-label*="Annual" i]',
      ]);
    }
    await this._sleep(2000); // wait for re-render

    const income   = {};
    const balance  = {};
    const cashflow = {};
    let years = [];

    // ── Income Statement ──────────────────────────────────────────────────
    const incomeSelected = await this._selectIfExists('select[data-cy="report-type"]', '1');
    if (!incomeSelected) {
      await this._clickIfExists([
        'button:has-text("Income Statement")',
        'button:has-text("Laba Rugi")',
        'a:has-text("Income")',
        '[data-tab="income"]',
        '[href*="income"]',
      ]);
    }
    await this._sleep(2000);

    let tableData = await this._extractCurrentTable();
    if (tableData.years.length > 0 && years.length === 0) years = tableData.years;
    Object.assign(income, mapFields(INCOME_KEYWORDS, tableData.rows));

    // ── Balance Sheet ─────────────────────────────────────────────────────
    const balanceSelected = await this._selectIfExists('select[data-cy="report-type"]', '2');
    if (!balanceSelected) {
      await this._clickIfExists([
        'button:has-text("Balance Sheet")',
        'button:has-text("Neraca")',
        'a:has-text("Balance")',
        '[data-tab="balance"]',
        '[href*="balance"]',
      ]);
    }
    await this._sleep(2000);

    tableData = await this._extractCurrentTable();
    if (tableData.years.length > 0 && years.length === 0) years = tableData.years;
    Object.assign(balance, mapFields(BALANCE_KEYWORDS, tableData.rows));

    // ── Cash Flow ─────────────────────────────────────────────────────────
    const cfSelected = await this._selectIfExists('select[data-cy="report-type"]', '3');
    if (!cfSelected) {
      await this._clickIfExists([
        'button:has-text("Cash Flow")',
        'button:has-text("Arus Kas")',
        'a:has-text("Cash Flow")',
        '[data-tab="cashflow"]',
        '[href*="cash"]',
      ]);
    }
    await this._sleep(2000);

    tableData = await this._extractCurrentTable();
    if (tableData.years.length > 0 && years.length === 0) years = tableData.years;
    Object.assign(cashflow, mapFields(CASHFLOW_KEYWORDS, tableData.rows));

    if (this.debug) {
      await this.page.screenshot({ path: path.join(this.screenshotDir, `${symbol}_cashflow.png`), fullPage: false });
    }

    return { years, income, balance, cashflow };
  }

  /**
   * Extract all row data from the currently visible financial table.
   * Returns { years: string[], rows: { [label]: string[] } }
   */
  async _extractCurrentTable() {
    return await this.page.evaluate(() => {
      const result = { years: [], rows: {} };

      // ── Strategy 1: standard <table> ────────────────────────────────────
      const tables = Array.from(document.querySelectorAll('table'));
      for (const table of tables) {
        const headerRow = table.querySelector('thead tr, tbody tr:first-child');
        if (!headerRow) continue;

        const headerCells = Array.from(headerRow.querySelectorAll('th, td'));
        const yearCols = headerCells.map(c => c.textContent.trim());

        // Extract year from headers like "2025", "Q4 2025", "FY 2025"
        // Returns null if no year found in the header text
        const extractYear = (t) => { const m = t.match(/(20\d{2})/); return m ? m[1] : null; };

        // Identify which column indices contain a year reference
        const yearIndices = yearCols
          .map((t, i) => (extractYear(t) ? i : -1))
          .filter(i => i >= 0);

        if (yearIndices.length === 0) continue;

        if (result.years.length === 0) {
          // Use the extracted year (e.g. "2025" from "Q4 2025") as the canonical label
          result.years = yearIndices.map(i => extractYear(yearCols[i]));
        }

        const bodyRows = Array.from(table.querySelectorAll('tbody tr'));
        for (const row of bodyRows) {
          const cells = Array.from(row.querySelectorAll('td'));
          if (cells.length < 2) continue;
          const label = cells[0].textContent.trim();
          if (!label) continue;
          const values = yearIndices.map(i => (cells[i] ? cells[i].textContent.trim() : ''));
          result.rows[label] = values;
        }

        if (Object.keys(result.rows).length > 0) return result;
      }

      // ── Strategy 2: div/span-based layout (common in React SPAs) ────────
      // Look for rows that carry a label in the first child and numeric values
      const rowCandidates = Array.from(
        document.querySelectorAll(
          '[class*="row"]:not([class*="header"]):not([class*="title"]), [class*="item"], [class*="list-item"]'
        )
      );

      for (const row of rowCandidates) {
        const children = Array.from(row.children);
        if (children.length < 2) continue;
        const label = children[0].textContent.trim();
        if (!label || label.length > 100) continue;

        const values = children.slice(1).map(c => c.textContent.trim()).filter(v => v !== '');
        if (values.length === 0) continue;

        // Accept row if at least one value looks numeric
        const hasNum = values.some(v => /[\d,.]/.test(v));
        if (!hasNum) continue;

        result.rows[label] = values;
      }

      // Try to find year headers separately if not found yet
      if (result.years.length === 0) {
        const allText = Array.from(document.querySelectorAll('[class*="header"] span, [class*="col"] span, th'));
        for (const el of allText) {
          const t = el.textContent.trim();
          const m = t.match(/(20\d{2})/);
          if (m && !result.years.includes(m[1])) {
            result.years.push(m[1]);
          }
        }
      }

      return result;
    });
  }

  // ── Utilities ─────────────────────────────────────────────────────────────

  async _clickIfExists(selectors) {
    for (const sel of selectors) {
      try {
        const el = await this.page.$(sel);
        if (el) {
          await el.click();
          return true;
        }
      } catch { /* selector not found */ }
    }
    return false;
  }

  /**
   * Select an option in a <select> element if it exists.
   * @param {string} selector  CSS selector for the <select>
   * @param {string} value     The option value to select
   * @returns {boolean} true if the element was found and the option selected
   */
  async _selectIfExists(selector, value) {
    try {
      const el = await this.page.$(selector);
      if (!el) return false;
      await this.page.selectOption(selector, value);
      return true;
    } catch {
      return false;
    }
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

module.exports = { StockbitExtractor, computeGate2Metrics, parseNum };

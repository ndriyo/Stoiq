'use strict';

/**
 * index.js — Stoiq Gate-2 data extraction orchestrator
 *
 * Usage:
 *   node index.js              # run with .env settings
 *   node index.js --debug      # headless=false, saves screenshots
 *   node index.js --symbol BBCA  # single-stock test
 *
 * Output:
 *   output/results.json          — per-stock raw + computed data
 *   output/gate2_summary.csv     — flat CSV ready for spreadsheet
 *   output/checkpoint.json       — progress checkpoint (for resume)
 *   output/errors.json           — stocks that failed after all retries
 */

require('dotenv').config();

const fs   = require('fs');
const path = require('path');

const { StockbitExtractor } = require('./extractor');
const { GATE0_STOCKS }       = require('./stocks');

// ─── Config ───────────────────────────────────────────────────────────────────

const DEBUG      = process.argv.includes('--debug');
const SINGLE     = process.argv.includes('--symbol')
  ? process.argv[process.argv.indexOf('--symbol') + 1]?.toUpperCase()
  : null;

const HEADLESS   = process.env.HEADLESS !== 'false';
const DELAY_MS   = parseInt(process.env.DELAY_MS   ?? '3000', 10);
const MAX_RETRIES= parseInt(process.env.MAX_RETRIES ?? '3',    10);
const BATCH_SIZE = parseInt(process.env.BATCH_SIZE  ?? '10',   10);
const START_FROM = parseInt(process.env.START_FROM  ?? '0',    10);

const EMAIL        = process.env.STOCKBIT_EMAIL    ?? '';
const PASSWORD     = process.env.STOCKBIT_PASSWORD ?? '';
const LOGIN_METHOD = (process.env.LOGIN_METHOD ?? 'google').toLowerCase().trim();

const OUTPUT_DIR      = path.join(__dirname, 'output');
const CHECKPOINT_FILE = path.join(OUTPUT_DIR, 'checkpoint.json');
const RESULTS_FILE    = path.join(OUTPUT_DIR, 'results.json');
const CSV_FILE        = path.join(OUTPUT_DIR, 'gate2_summary.csv');
const ERRORS_FILE     = path.join(OUTPUT_DIR, 'errors.json');

// ─── Output directory ─────────────────────────────────────────────────────────

if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

// ─── Checkpoint helpers ───────────────────────────────────────────────────────

function loadCheckpoint() {
  if (!fs.existsSync(CHECKPOINT_FILE)) return { completedSymbols: [], startIdx: START_FROM };
  try {
    return JSON.parse(fs.readFileSync(CHECKPOINT_FILE, 'utf8'));
  } catch {
    return { completedSymbols: [], startIdx: START_FROM };
  }
}

function saveCheckpoint(completedSymbols) {
  fs.writeFileSync(CHECKPOINT_FILE, JSON.stringify({ completedSymbols, savedAt: new Date().toISOString() }, null, 2));
}

function loadExistingResults() {
  if (!fs.existsSync(RESULTS_FILE)) return {};
  try {
    const arr = JSON.parse(fs.readFileSync(RESULTS_FILE, 'utf8'));
    return Array.isArray(arr)
      ? Object.fromEntries(arr.map(r => [r.symbol, r]))
      : arr;
  } catch {
    return {};
  }
}

function saveResults(resultsMap) {
  const arr = Object.values(resultsMap).sort((a, b) => a.symbol.localeCompare(b.symbol));
  fs.writeFileSync(RESULTS_FILE, JSON.stringify(arr, null, 2));
}

// ─── CSV generation ───────────────────────────────────────────────────────────

/**
 * Flatten one stock result into a CSV row.
 * The CSV is designed for easy import into a spreadsheet to compute
 * Gate-2 scoring. Values are IDR millions (or whatever unit Stockbit uses).
 */
function resultToRow(result) {
  const m = result.gate2Metrics ?? {};
  const rawIncome   = result.raw?.income   ?? {};
  const rawBalance  = result.raw?.balance  ?? {};
  const rawCashflow = result.raw?.cashflow ?? {};

  const years = result.years ?? [];
  const y = (group, field, idx) => {
    const arr = group[field];
    if (!arr || idx >= arr.length) return '';
    return arr[idx] ?? '';
  };

  // Build a flat row with up to 5 years of the key inputs
  const row = {
    symbol:      result.symbol,
    status:      result.status,
    extractedAt: result.extractedAt,
    error:       result.error ?? '',
    years_count: years.length,
    year_0: years[0] ?? '',
    year_1: years[1] ?? '',
    year_2: years[2] ?? '',
    year_3: years[3] ?? '',
    year_4: years[4] ?? '',

    // ── Income Statement (latest 5 years, index 0 = most recent) ──────────
    revenue_0:     y(rawIncome, 'revenue',     0),
    revenue_1:     y(rawIncome, 'revenue',     1),
    revenue_2:     y(rawIncome, 'revenue',     2),
    revenue_3:     y(rawIncome, 'revenue',     3),
    revenue_4:     y(rawIncome, 'revenue',     4),

    grossProfit_0: y(rawIncome, 'grossProfit', 0),
    grossProfit_1: y(rawIncome, 'grossProfit', 1),
    grossProfit_2: y(rawIncome, 'grossProfit', 2),
    grossProfit_3: y(rawIncome, 'grossProfit', 3),
    grossProfit_4: y(rawIncome, 'grossProfit', 4),

    ebit_0:        y(rawIncome, 'ebit',        0),
    ebit_1:        y(rawIncome, 'ebit',        1),
    ebit_2:        y(rawIncome, 'ebit',        2),
    ebit_3:        y(rawIncome, 'ebit',        3),
    ebit_4:        y(rawIncome, 'ebit',        4),

    netIncome_0:   y(rawIncome, 'netIncome',   0),
    netIncome_1:   y(rawIncome, 'netIncome',   1),
    netIncome_2:   y(rawIncome, 'netIncome',   2),
    netIncome_3:   y(rawIncome, 'netIncome',   3),
    netIncome_4:   y(rawIncome, 'netIncome',   4),

    ebitda_0:      y(rawIncome, 'ebitda',      0),
    ebitda_1:      y(rawIncome, 'ebitda',      1),
    ebitda_2:      y(rawIncome, 'ebitda',      2),
    ebitda_3:      y(rawIncome, 'ebitda',      3),
    ebitda_4:      y(rawIncome, 'ebitda',      4),

    // ── Balance Sheet ──────────────────────────────────────────────────────
    cash_0:        y(rawBalance, 'cash',        0),
    totalAssets_0: y(rawBalance, 'totalAssets', 0),
    totalDebt_0:   y(rawBalance, 'totalDebt',   0),
    equity_0:      y(rawBalance, 'equity',      0),

    // ── Cash Flow ──────────────────────────────────────────────────────────
    operatingCF_0: y(rawCashflow, 'operatingCF', 0),
    operatingCF_1: y(rawCashflow, 'operatingCF', 1),
    operatingCF_2: y(rawCashflow, 'operatingCF', 2),
    operatingCF_3: y(rawCashflow, 'operatingCF', 3),
    operatingCF_4: y(rawCashflow, 'operatingCF', 4),

    capex_0:       y(rawCashflow, 'capex', 0),
    capex_1:       y(rawCashflow, 'capex', 1),
    capex_2:       y(rawCashflow, 'capex', 2),
    capex_3:       y(rawCashflow, 'capex', 3),
    capex_4:       y(rawCashflow, 'capex', 4),

    // ── Computed Gate-2 metrics ────────────────────────────────────────────
    revenueCagr5y:             m.revenueCagr5y   ?? '',
    fcfLatest:                 m.fcfLatest        ?? '',
    fcfMargin:                 m.fcfMargin        ?? '',
    fcfToNetIncome:            m.fcfToNetIncome   ?? '',
    grossMarginLatest:         m.grossMarginLatest ?? '',
    grossMarginOldest:         m.grossMarginOldest ?? '',
    grossMarginDelta:          m.grossMarginDelta  ?? '',
    netDebt:                   m.netDebt           ?? '',
    netDebtToEbitda:           m.netDebtToEbitda   ?? '',
    approxRoic:                m.approxRoic        ?? '',
    roe:                       m.roe               ?? '',

    // ── Hard disqualifiers ─────────────────────────────────────────────────
    hd_fcfNiBelow05_3consec:   m.hardDisqualifier_fcfNiBelow05_3consec   ? 'YES' : '',
    hd_grossMarginDecline:     m.hardDisqualifier_grossMarginDecline      ? 'YES' : '',
    hd_netDebtEbitda_over35:   m.hardDisqualifier_netDebtEbitda_over35   ? 'YES' : '',
    hd_capexOverOpCf:          m.hardDisqualifier_capexOverOpCf           ? 'YES' : '',
  };

  return row;
}

function generateCSV(resultsMap) {
  const rows = Object.values(resultsMap).map(resultToRow);
  if (rows.length === 0) return;

  const headers = Object.keys(rows[0]);
  const lines   = [headers.join(',')];

  for (const row of rows) {
    const cells = headers.map(h => {
      const val = String(row[h] ?? '').replace(/"/g, '""');
      return val.includes(',') || val.includes('"') || val.includes('\n') ? `"${val}"` : val;
    });
    lines.push(cells.join(','));
  }

  fs.writeFileSync(CSV_FILE, lines.join('\n'), 'utf8');
}

// ─── Progress logger ──────────────────────────────────────────────────────────

function log(msg) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log(`[${ts}] ${msg}`);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  // Validate credentials
  if (!EMAIL) {
    console.error('ERROR: STOCKBIT_EMAIL must be set in .env');
    process.exit(1);
  }
  if (LOGIN_METHOD === 'email' && !PASSWORD) {
    console.error('ERROR: STOCKBIT_PASSWORD must be set in .env when LOGIN_METHOD=email');
    process.exit(1);
  }

  // Determine work list
  let workList = SINGLE
    ? GATE0_STOCKS.filter(s => s.symbol === SINGLE)
    : GATE0_STOCKS;

  if (workList.length === 0) {
    console.error(`ERROR: symbol "${SINGLE}" not found in Gate-0 confirmed list.`);
    process.exit(1);
  }

  // Load existing progress
  const checkpoint    = loadCheckpoint();
  const completedSet  = new Set(checkpoint.completedSymbols ?? []);
  const resultsMap    = loadExistingResults();

  // Select stocks that still need processing
  const pending = workList.filter(s => !completedSet.has(s.symbol));

  log(`Gate-2 extraction starting`);
  log(`  Total  : ${workList.length} stocks`);
  log(`  Done   : ${completedSet.size} (from checkpoint)`);
  log(`  Pending: ${pending.length}`);
  log(`  Mode   : ${DEBUG ? 'DEBUG (visible browser)' : 'headless'}`);
  log(`  Delay  : ${DELAY_MS}ms between stocks`);

  if (pending.length === 0) {
    log('Nothing to do — all stocks already extracted. Delete output/checkpoint.json to re-run.');
    generateCSV(resultsMap);
    log(`CSV written → ${CSV_FILE}`);
    return;
  }

  // ── Initialise extractor ─────────────────────────────────────────────────
  const extractor = new StockbitExtractor({
    headless:      DEBUG ? false : HEADLESS,
    delayMs:       DELAY_MS,
    maxRetries:    MAX_RETRIES,
    debug:         DEBUG,
    screenshotDir: path.join(OUTPUT_DIR, 'screenshots'),
  });

  await extractor.init();

  // ── Login ─────────────────────────────────────────────────────────────────
  log(`  Login method: ${LOGIN_METHOD}`);
  try {
    await extractor.login(EMAIL, PASSWORD, LOGIN_METHOD);
  } catch (err) {
    console.error(`Login failed: ${err.message}`);
    await extractor.close();
    process.exit(1);
  }

  // ── Extraction loop ───────────────────────────────────────────────────────
  const errors = [];
  let batchCount = 0;

  for (let i = 0; i < pending.length; i++) {
    const { symbol, marketCap } = pending[i];
    const overall = `[${completedSet.size + i + 1}/${workList.length}]`;
    log(`${overall} Extracting ${symbol} (MCap: ${marketCap.toLocaleString('id-ID')} B IDR)`);

    const result = await extractor.extractStock(symbol);
    resultsMap[symbol] = result;

    if (result.status === 'error' || result.status === 'no_data') {
      errors.push({ symbol, status: result.status, error: result.error });
      log(`  ${symbol} → ${result.status}: ${result.error}`);
    } else {
      const m = result.gate2Metrics ?? {};
      log(`  ${symbol} → ok | years=${result.years?.length ?? 0} | ROIC≈${m.approxRoic != null ? (m.approxRoic * 100).toFixed(1) + '%' : 'n/a'} | FCFm=${m.fcfMargin != null ? (m.fcfMargin * 100).toFixed(1) + '%' : 'n/a'} | ND/EBITDA=${m.netDebtToEbitda ?? 'n/a'}`);
    }

    completedSet.add(symbol);
    batchCount++;

    // Save progress every BATCH_SIZE stocks
    if (batchCount >= BATCH_SIZE || i === pending.length - 1) {
      saveCheckpoint(Array.from(completedSet));
      saveResults(resultsMap);
      fs.writeFileSync(ERRORS_FILE, JSON.stringify(errors, null, 2));
      log(`  Progress saved (${completedSet.size}/${workList.length} complete)`);
      batchCount = 0;
    }

    // Polite delay between requests (skip after last item)
    if (i < pending.length - 1) {
      const jitter = Math.floor(Math.random() * 1000); // 0–1000ms random jitter
      await new Promise(r => setTimeout(r, DELAY_MS + jitter));
    }
  }

  await extractor.close();

  // ── Final output ─────────────────────────────────────────────────────────
  generateCSV(resultsMap);

  const okCount    = Object.values(resultsMap).filter(r => r.status === 'ok').length;
  const errCount   = errors.length;
  const noDataCount= Object.values(resultsMap).filter(r => r.status === 'no_data').length;

  log('');
  log('─── Extraction complete ───────────────────────────────────');
  log(`  OK       : ${okCount}`);
  log(`  No data  : ${noDataCount}`);
  log(`  Errors   : ${errCount}`);
  log(`  JSON     → ${RESULTS_FILE}`);
  log(`  CSV      → ${CSV_FILE}`);
  if (errors.length > 0) log(`  Error log→ ${ERRORS_FILE}`);
  log('──────────────────────────────────────────────────────────');

  if (errCount > 0) {
    log('');
    log('Failed stocks (re-run after fixing issues):');
    errors.forEach(e => log(`  ${e.symbol}: ${e.error}`));
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});

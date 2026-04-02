'use strict';

/**
 * T-bill Profit Report
 *
 * Usage:
 *   npm run report              — current year
 *   npm run report -- --year 2025
 *   npm run report -- --settle  <id> --price 991.50 --rate 5.12
 *   npm run report -- --mature  <id> [--proceeds 1000] [--date 2025-12-01]
 */

const { logPurchase, settleAuction, markMatured, yearlySummary, loadLedger } = require('./tracker');

// ─── CLI arg parser ───────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      args[key] = (!next || next.startsWith('--')) ? true : (i++, next);
    }
  }
  return args;
}

// ─── Formatting helpers ───────────────────────────────────────────────────────

const COL_WIDTH = 14;
const COL_WIDE  = 38;

function pad(str, w)  { return String(str).padStart(w); }
function padL(str, w) { return String(str).padEnd(w); }
function fmt$(n)      { return n == null ? '—' : `$${Number(n).toFixed(2)}`; }
function fmtPct(n)    { return n == null ? '—' : `${Number(n).toFixed(4)}%`; }

function bar(char, len) { return char.repeat(len); }
const HR = bar('─', 80);
const DH = bar('═', 80);

function printHeader(year) {
  console.log(DH);
  console.log(`  T-Bill Profit Report  ·  Year ${year}`);
  console.log(DH);
}

function printSummaryBox(s) {
  console.log('');
  console.log('  ANNUAL SUMMARY');
  console.log('  ' + bar('─', 40));
  console.log(`  Matured positions     : ${s.maturedCount}`);
  console.log(`  Total invested        : ${fmt$(s.totalInvested)}`);
  console.log(`  Total proceeds        : ${fmt$(s.totalProceeds)}`);
  console.log(`  Total interest earned : ${fmt$(s.totalInterest)}`);
  console.log(`  Effective yield       : ${fmtPct(s.effectiveYield)}`);
  console.log('');
  console.log(`  Open positions        : ${s.openPositions}  (face value: ${fmt$(s.openFaceValue)})`);
  console.log('');
}

function statusIcon(status) {
  return { pending: '⏳', active: '✅', matured: '💰' }[status] ?? '?';
}

function printTable(records) {
  if (records.length === 0) {
    console.log('  No records found.\n');
    return;
  }

  console.log('  ALL POSITIONS');
  console.log(HR);

  // Header
  console.log(
    '  ' +
    padL('Date',        10) + '  ' +
    pad('Term', 6)          + '  ' +
    pad('Face Val', COL_WIDTH) + '  ' +
    pad('Price Paid',   COL_WIDTH) + '  ' +
    pad('Rate',    8)       + '  ' +
    pad('Interest', COL_WIDTH) + '  ' +
    padL('Status', 10)
  );
  console.log('  ' + bar('─', 78));

  for (const r of records) {
    console.log(
      '  ' +
      padL(r.purchaseDate,           10) + '  ' +
      pad(`${r.term}wk`,              6) + '  ' +
      pad(fmt$(r.faceValue),         COL_WIDTH) + '  ' +
      pad(fmt$(r.purchasePrice),     COL_WIDTH) + '  ' +
      pad(r.auctionRate != null ? fmtPct(r.auctionRate) : '—', 8) + '  ' +
      pad(fmt$(r.interestEarned),    COL_WIDTH) + '  ' +
      `${statusIcon(r.status)} ${r.status}`
    );
  }
  console.log(HR);
  console.log('');
}

function printHelp() {
  console.log(`
  T-Bill Profit Report — usage:

    npm run report                              Show current-year summary
    npm run report -- --year 2025              Show summary for a specific year
    npm run report -- --all                    Show all records (all years)

  After your auction settles (1-2 business days after purchase), record the
  actual price and rate:

    npm run report -- --settle <id> --price 991.50 --rate 5.12

  When a T-bill matures (proceeds land in your bank), mark it as matured:

    npm run report -- --mature <id>
    npm run report -- --mature <id> --proceeds 1000 --date 2026-07-01

  Note: <id> is the UUID shown in the "ALL POSITIONS" table.
`);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

function main() {
  const args = parseArgs(process.argv.slice(2));

  // ── --settle <id> --price N --rate N ────────────────────────────────────
  if (args.settle) {
    const id = args.settle;
    if (!args.price || !args.rate) {
      console.error('Usage: npm run report -- --settle <id> --price <price> --rate <rate>');
      process.exit(1);
    }
    settleAuction(id, {
      purchasePrice : parseFloat(args.price),
      auctionRate   : parseFloat(args.rate),
    });
    console.log('Record updated. Run `npm run report` to see the updated table.');
    return;
  }

  // ── --mature <id> [--proceeds N] [--date YYYY-MM-DD] ───────────────────
  if (args.mature) {
    const id = args.mature;
    markMatured(id, {
      maturityProceeds  : args.proceeds ? parseFloat(args.proceeds) : undefined,
      actualMaturityDate: args.date ?? undefined,
    });
    console.log('Record updated. Run `npm run report` to see the updated table.');
    return;
  }

  // ── --help ───────────────────────────────────────────────────────────────
  if (args.help) {
    printHelp();
    return;
  }

  // ── Report ───────────────────────────────────────────────────────────────
  const year = args.year ? parseInt(args.year, 10) : new Date().getFullYear();
  const summary = yearlySummary(year);

  printHeader(year);
  printSummaryBox(summary);

  // Show all records when --all flag is passed, otherwise only this year's
  const toShow = args.all
    ? summary.records
    : summary.records.filter((r) => {
        const d = r.actualMaturityDate ?? r.estimatedMaturityDate ?? r.purchaseDate;
        return d && (d.startsWith(String(year)) || r.status !== 'matured');
      });

  printTable(toShow);

  if (summary.records.length === 0) {
    console.log('  No purchases recorded yet. Run `npm run buy-tbills` to get started.');
    console.log('');
  }
}

main();

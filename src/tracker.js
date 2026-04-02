'use strict';

/**
 * T-bill profit tracker
 *
 * Persists a JSON ledger at data/tbill-ledger.json.
 *
 * Lifecycle of a record:
 *   1. "pending"  — purchase submitted, waiting for auction to settle
 *   2. "active"   — auction settled; purchase price and rate are known
 *   3. "matured"  — T-bill has paid out; interest earned is final
 *
 * How T-bill profit works:
 *   T-bills are issued at a discount to face value.  You specify how much
 *   face value you want (e.g. $1 000).  After the auction the government
 *   tells you the price you actually paid (e.g. $991.50).  At maturity you
 *   receive the full face value ($1 000).  The $8.50 difference is your
 *   interest / profit.
 */

const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');

const LEDGER_DIR  = path.join(__dirname, '..', 'data');
const LEDGER_FILE = path.join(LEDGER_DIR, 'tbill-ledger.json');

// ─── Persistence ─────────────────────────────────────────────────────────────

function loadLedger() {
  if (!fs.existsSync(LEDGER_DIR))  fs.mkdirSync(LEDGER_DIR, { recursive: true });
  if (!fs.existsSync(LEDGER_FILE)) return { purchases: [] };
  return JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf8'));
}

function saveLedger(ledger) {
  fs.writeFileSync(LEDGER_FILE, JSON.stringify(ledger, null, 2), 'utf8');
}

// ─── Date helpers ─────────────────────────────────────────────────────────────

function today() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

/**
 * Approximate maturity date — T-bill terms are stated in weeks;
 * actual maturity is set at auction but this gives a good estimate.
 */
function estimateMaturityDate(purchaseDate, termWeeks) {
  const d = new Date(purchaseDate);
  d.setDate(d.getDate() + termWeeks * 7);
  return d.toISOString().slice(0, 10);
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Log a new purchase (called immediately after submitting the order).
 * Returns the new record.
 */
function logPurchase({ term, faceValue }) {
  const ledger = loadLedger();
  const purchaseDate = today();

  const record = {
    id             : crypto.randomUUID(),
    purchaseDate,
    term,                                          // weeks
    faceValue,                                     // dollars
    purchasePrice  : null,                         // filled in after auction settles
    auctionRate    : null,                         // annualised discount rate (%)
    estimatedMaturityDate : estimateMaturityDate(purchaseDate, term),
    actualMaturityDate    : null,
    status         : 'pending',
    maturityProceeds      : null,
    interestEarned        : null,
  };

  ledger.purchases.push(record);
  saveLedger(ledger);
  console.log(`[tracker] Purchase logged — id: ${record.id}`);
  return record;
}

/**
 * Update a pending/active record after the auction settles.
 *
 * @param {string} id - record UUID
 * @param {object} opts
 * @param {number} opts.purchasePrice  - actual price paid (e.g. 991.50)
 * @param {number} opts.auctionRate    - annualised discount rate in % (e.g. 5.12)
 */
function settleAuction(id, { purchasePrice, auctionRate }) {
  const ledger = loadLedger();
  const rec = ledger.purchases.find((r) => r.id === id);
  if (!rec) throw new Error(`Record not found: ${id}`);

  rec.purchasePrice = purchasePrice;
  rec.auctionRate   = auctionRate;
  rec.status        = 'active';
  saveLedger(ledger);
  console.log(`[tracker] Auction settled for ${id}: price=$${purchasePrice}, rate=${auctionRate}%`);
  return rec;
}

/**
 * Mark a T-bill as matured and record the final interest earned.
 *
 * @param {string} id
 * @param {object} opts
 * @param {number} opts.maturityProceeds - amount actually received at maturity
 * @param {string} [opts.actualMaturityDate] - defaults to today
 */
function markMatured(id, { maturityProceeds, actualMaturityDate }) {
  const ledger = loadLedger();
  const rec = ledger.purchases.find((r) => r.id === id);
  if (!rec) throw new Error(`Record not found: ${id}`);

  const proceeds = maturityProceeds ?? rec.faceValue;
  const cost     = rec.purchasePrice ?? rec.faceValue; // fallback if auction never settled

  rec.maturityProceeds    = proceeds;
  rec.actualMaturityDate  = actualMaturityDate ?? today();
  rec.interestEarned      = parseFloat((proceeds - cost).toFixed(2));
  rec.status              = 'matured';
  saveLedger(ledger);
  console.log(`[tracker] T-bill ${id} matured — interest earned: $${rec.interestEarned}`);
  return rec;
}

// ─── Reporting ────────────────────────────────────────────────────────────────

/**
 * Returns a summary object for a given calendar year (defaults to current year).
 */
function yearlySummary(year) {
  const y      = year ?? new Date().getFullYear();
  const ledger = loadLedger();

  const maturedThisYear = ledger.purchases.filter((r) => {
    const d = r.actualMaturityDate ?? r.estimatedMaturityDate;
    return r.status === 'matured' && d && d.startsWith(String(y));
  });

  const totalInvested  = maturedThisYear.reduce((s, r) => s + (r.purchasePrice  ?? r.faceValue), 0);
  const totalProceeds  = maturedThisYear.reduce((s, r) => s + (r.maturityProceeds ?? r.faceValue), 0);
  const totalInterest  = maturedThisYear.reduce((s, r) => s + (r.interestEarned ?? 0), 0);

  // Active / pending positions (not yet matured)
  const openPositions  = ledger.purchases.filter((r) => r.status !== 'matured');
  const openFaceValue  = openPositions.reduce((s, r) => s + r.faceValue, 0);

  return {
    year,
    maturedCount : maturedThisYear.length,
    totalInvested: parseFloat(totalInvested.toFixed(2)),
    totalProceeds: parseFloat(totalProceeds.toFixed(2)),
    totalInterest: parseFloat(totalInterest.toFixed(2)),
    effectiveYield: totalInvested > 0
      ? parseFloat(((totalInterest / totalInvested) * 100).toFixed(4))
      : 0,
    openPositions : openPositions.length,
    openFaceValue : parseFloat(openFaceValue.toFixed(2)),
    records       : ledger.purchases,
  };
}

module.exports = { logPurchase, settleAuction, markMatured, yearlySummary, loadLedger, LEDGER_FILE };

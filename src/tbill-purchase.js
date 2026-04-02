'use strict';

const { chromium } = require('playwright');
require('dotenv').config();
const { logPurchase } = require('./tracker');

// ─── TreasuryDirect URLs ───────────────────────────────────────────────────
const LOGIN_URL    = 'https://www.treasurydirect.gov/RS/UN-Display.do';
const BUYDIRECT_URL = 'https://www.treasurydirect.gov/RS/BDR-Display.do';

// Valid T-bill terms in weeks
const VALID_TERMS = [4, 8, 13, 17, 26, 52];

// ─── Selectors ─────────────────────────────────────────────────────────────
// TreasuryDirect uses a classic server-rendered HTML form interface.
// If any selector stops working, open the site in a browser, inspect the
// element, and update the selector below.
const SEL = {
  // Login page
  accountNumber : 'input[name="username"]',
  password      : 'input[name="password"]',
  loginBtn      : 'input[type="submit"][value*="Log In"], button[type="submit"]',

  // Post-login navigation
  buyDirectLink : 'a[href*="BDR-Display"], a:has-text("BuyDirect")',

  // BuyDirect — security type selection (Bills radio button)
  billsRadio    : 'input[type="radio"][value*="Bills"], input[type="radio"][value*="bills"]',
  submitTypeBtn : 'input[type="submit"][value*="Submit"], input[type="submit"][value*="Continue"]',

  // Bills purchase form
  termSelect    : 'select[name*="term"], select[name*="Term"]',
  amountInput   : 'input[name*="amount"], input[name*="Amount"], input[name*="purchaseAmount"]',
  bankSelect    : 'select[name*="bank"], select[name*="Bank"], select[name*="source"], select[name*="Source"]',
  reinvestInput : 'input[name*="reinvest"], input[name*="Reinvest"], input[name*="numberOfRollovers"]',

  // Confirmation / review
  submitOrderBtn  : 'input[type="submit"][value*="Submit"], button:has-text("Submit")',
  confirmOrderBtn : 'input[type="submit"][value*="Confirm"], input[type="submit"][value*="Yes"], button:has-text("Confirm")',
};

// ─── Helpers ────────────────────────────────────────────────────────────────

function validateConfig({ accountNumber, password, term, amount, reinvest }) {
  if (!accountNumber || !password) {
    throw new Error(
      'TD_ACCOUNT_NUMBER and TD_PASSWORD must be set in .env'
    );
  }
  if (!VALID_TERMS.includes(term)) {
    throw new Error(
      `TBILL_TERM must be one of ${VALID_TERMS.join(', ')} (weeks). Got: ${term}`
    );
  }
  if (isNaN(amount) || amount < 100 || amount % 100 !== 0) {
    throw new Error(
      'TBILL_AMOUNT must be a number ≥ 100 and a multiple of 100. Got: ' + amount
    );
  }
  if (isNaN(reinvest) || reinvest < 0) {
    throw new Error('TBILL_REINVEST must be a non-negative integer. Got: ' + reinvest);
  }
}

async function login(page, accountNumber, password) {
  console.log('Navigating to TreasuryDirect login page...');
  await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

  // TreasuryDirect may show a browser / JavaScript warning page — dismiss it
  const warningBtn = page.locator('input[type="submit"], a:has-text("OK"), a:has-text("Continue")').first();
  if (await warningBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    await warningBtn.click();
    await page.waitForTimeout(1500);
  }

  await page.waitForSelector(SEL.accountNumber, { timeout: 20000 });
  await page.fill(SEL.accountNumber, accountNumber);
  await page.fill(SEL.password, password);
  await page.click(SEL.loginBtn);

  console.log('Credentials submitted.');
  console.log(
    '>>> If a one-time password (OTP) or image-based security check appears,\n' +
    '    complete it in the browser window. Waiting up to 2 minutes... <<<'
  );

  // Wait until we leave the login page
  await page.waitForURL(
    (url) => !url.href.includes('UN-Display') && !url.href.includes('UN-Gate'),
    { timeout: 120000 }
  );
  await page.waitForTimeout(2000);
  console.log('Login successful! Current page:', page.url());
}

async function navigateToBuyDirect(page) {
  console.log('\nNavigating to BuyDirect...');

  // Try direct URL first; fall back to clicking the nav link
  try {
    await page.goto(BUYDIRECT_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  } catch {
    const link = page.locator(SEL.buyDirectLink).first();
    await link.waitFor({ timeout: 15000 });
    await link.click();
    await page.waitForLoadState('domcontentloaded');
  }

  await page.waitForTimeout(2000);
  console.log('BuyDirect page loaded:', page.url());
}

async function selectBills(page) {
  console.log('Selecting "Bills" as the security type...');

  const radio = page.locator(SEL.billsRadio).first();
  if (await radio.isVisible({ timeout: 10000 }).catch(() => false)) {
    await radio.check();
    await page.waitForTimeout(500);
  }

  // Click Submit / Continue to proceed to the Bills purchase form
  const btn = page.locator(SEL.submitTypeBtn).first();
  if (await btn.isVisible({ timeout: 5000 }).catch(() => false)) {
    await btn.click();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(2000);
  }

  console.log('Bills selected. Current page:', page.url());
}

async function fillPurchaseForm(page, { term, amount, bankName, reinvest }) {
  console.log(`\nFilling purchase form — term: ${term}-week, amount: $${amount}, reinvest: ${reinvest}x`);

  // ── Term ────────────────────────────────────────────────────────────────
  const termSel = page.locator(SEL.termSelect).first();
  await termSel.waitFor({ timeout: 15000 });

  // The option text typically looks like "4-Week", "13-Week", etc.
  const termLabel = `${term}-Week`;
  const termOptions = await termSel.locator('option').allTextContents();
  const matchedOption = termOptions.find((t) =>
    t.toLowerCase().includes(`${term}-week`) ||
    t.toLowerCase().includes(`${term} week`) ||
    t.toLowerCase().includes(String(term))
  );

  if (!matchedOption) {
    throw new Error(
      `Could not find a term option matching "${termLabel}" in: [${termOptions.join(', ')}]`
    );
  }
  await termSel.selectOption({ label: matchedOption });
  console.log(`  Term selected: "${matchedOption}"`);

  // ── Amount ───────────────────────────────────────────────────────────────
  const amountInput = page.locator(SEL.amountInput).first();
  await amountInput.waitFor({ timeout: 10000 });
  await amountInput.fill(String(amount));
  console.log(`  Amount entered: $${amount}`);

  // ── Bank (source of funds) ───────────────────────────────────────────────
  const bankSel = page.locator(SEL.bankSelect).first();
  if (await bankSel.isVisible({ timeout: 5000 }).catch(() => false)) {
    const bankOptions = await bankSel.locator('option').allTextContents();

    let chosenBank;
    if (bankName) {
      chosenBank = bankOptions.find((b) =>
        b.toLowerCase().includes(bankName.toLowerCase())
      );
      if (!chosenBank) {
        console.warn(
          `  Warning: bank "${bankName}" not found. Available: [${bankOptions.join(', ')}]. Using first option.`
        );
      }
    }
    // Default to first non-empty option
    chosenBank = chosenBank || bankOptions.find((b) => b.trim() !== '' && b !== '--Select--');
    if (chosenBank) {
      await bankSel.selectOption({ label: chosenBank });
      console.log(`  Bank selected: "${chosenBank}"`);
    }
  } else {
    console.log('  Bank selector not visible — skipping (may auto-select if only one account).');
  }

  // ── Reinvestment ─────────────────────────────────────────────────────────
  const reinvestInput = page.locator(SEL.reinvestInput).first();
  if (await reinvestInput.isVisible({ timeout: 3000 }).catch(() => false)) {
    await reinvestInput.fill(String(reinvest));
    console.log(`  Reinvestment count: ${reinvest}`);
  } else if (reinvest > 0) {
    console.warn('  Warning: reinvestment field not found — skipping reinvestment setting.');
  }
}

async function submitAndConfirm(page, dryRun) {
  if (dryRun) {
    console.log('\n[DRY RUN] Skipping final submit & confirm steps.');
    console.log('[DRY RUN] Set TBILL_DRY_RUN=false in .env to execute real purchases.');
    return;
  }

  // ── Submit order ─────────────────────────────────────────────────────────
  console.log('\nSubmitting order...');
  const submitBtn = page.locator(SEL.submitOrderBtn).first();
  await submitBtn.waitFor({ timeout: 10000 });
  await submitBtn.click();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(2000);

  // ── Review / confirmation page ───────────────────────────────────────────
  console.log('Review page loaded:', page.url());
  console.log('Confirming order...');
  const confirmBtn = page.locator(SEL.confirmOrderBtn).first();
  await confirmBtn.waitFor({ timeout: 10000 });
  await confirmBtn.click();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(2000);

  console.log('Order confirmed! Final page:', page.url());
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const config = {
    accountNumber : process.env.TD_ACCOUNT_NUMBER,
    password      : process.env.TD_PASSWORD,
    term          : parseInt(process.env.TBILL_TERM   || '13', 10),
    amount        : parseInt(process.env.TBILL_AMOUNT || '1000', 10),
    reinvest      : parseInt(process.env.TBILL_REINVEST || '0', 10),
    bankName      : process.env.TBILL_BANK || '',          // partial match on bank name
    dryRun        : process.env.TBILL_DRY_RUN !== 'false', // defaults to DRY RUN for safety
  };

  try {
    validateConfig(config);
  } catch (err) {
    console.error('Configuration error:', err.message);
    console.error('Copy .env.example to .env and fill in the required values.');
    process.exit(1);
  }

  console.log('==============================================');
  console.log('  TreasuryDirect — Auto T-Bill Purchaser');
  console.log('==============================================');
  console.log(`  Term       : ${config.term}-week`);
  console.log(`  Amount     : $${config.amount}`);
  console.log(`  Reinvest   : ${config.reinvest}x`);
  console.log(`  Bank       : ${config.bankName || '(first available)'}`);
  console.log(`  Mode       : ${config.dryRun ? 'DRY RUN (no real purchase)' : 'LIVE'}`);
  console.log('==============================================\n');

  const browser = await chromium.launch({
    headless: false, // Visible so you can handle OTP / security image checks
    slowMo: 80,
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });

  const page = await context.newPage();

  try {
    await login(page, config.accountNumber, config.password);
    await navigateToBuyDirect(page);
    await selectBills(page);
    await fillPurchaseForm(page, config);
    await submitAndConfirm(page, config.dryRun);

    console.log('\n==============================================');
    if (config.dryRun) {
      console.log('  Dry run complete. No purchase was made.');
    } else {
      console.log('  T-bill purchase order submitted successfully!');
      // Log the purchase so it shows up in profit reports.
      // The auction settles 1-2 business days later — run:
      //   npm run report -- --settle <id> --price <price> --rate <rate>
      const record = logPurchase({ term: config.term, faceValue: config.amount });
      console.log(`  Recorded in ledger — id: ${record.id}`);
      console.log('  Run `npm run report` to view your profit tracker.');
    }
    console.log('==============================================');

    await page.waitForTimeout(5000);
  } catch (err) {
    console.error('\nFatal error:', err.message);
    console.error('Keeping browser open for 30 s so you can inspect the state...');
    await page.waitForTimeout(30000);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

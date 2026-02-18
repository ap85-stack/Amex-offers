'use strict';

const { chromium } = require('playwright');
require('dotenv').config();

const LOGIN_URL = 'https://www.americanexpress.com/en-us/account/login';
const OFFERS_URL = 'https://global.americanexpress.com/offers/eligible';

// Selectors — Amex uses both stable IDs and data-testid attributes
const SELECTORS = {
  userId: '#eliloUserID',
  password: '#eliloPassword',
  loginBtn: '#loginSubmit',
  offerCard: '[class*="offer-card"], [data-testid*="offer"], [class*="OfferCard"]',
  addToCardBtn: [
    'button:has-text("Add to Card")',
    'button:has-text("Save to Card")',
    '[data-testid="offer-cta-button"]:has-text("Add")',
    '[data-testid="offer-cta-button"]:has-text("Save")',
    'button[class*="offer"]:has-text("Add")',
  ].join(', '),
  nextPage: [
    '[aria-label="Next page"]',
    '[aria-label="Next"]',
    'button:has-text("Next")',
    '[data-testid="pagination-next"]',
  ].join(', '),
};

async function login(page, userId, password) {
  console.log('Navigating to Amex login page...');
  await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

  // Wait for and fill the login form
  await page.waitForSelector(SELECTORS.userId, { timeout: 20000 });
  await page.fill(SELECTORS.userId, userId);
  await page.fill(SELECTORS.password, password);
  await page.click(SELECTORS.loginBtn);

  console.log('Credentials submitted.');
  console.log('>>> If a one-time passcode (OTP) or security check appears, complete it in the browser window. <<<');
  console.log('Waiting up to 2 minutes for login to complete...');

  // Wait for the URL to change away from the login page (covers OTP flow too)
  await page.waitForURL(
    (url) => !url.href.includes('/login') && url.href.includes('americanexpress.com'),
    { timeout: 120000 }
  );

  // Extra buffer for dashboard/SPA to fully render
  await page.waitForTimeout(3000);
  console.log('Login successful! Current page:', page.url());
}

async function scrollToLoadAll(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      let scrolled = 0;
      const step = 400;
      const timer = setInterval(() => {
        window.scrollBy(0, step);
        scrolled += step;
        if (scrolled >= document.body.scrollHeight) {
          clearInterval(timer);
          window.scrollTo(0, 0);
          resolve();
        }
      }, 150);
    });
  });
  await page.waitForTimeout(1500);
}

async function trySelectGoldCard(page) {
  try {
    // Amex may show a card picker; try to find and select the Gold card
    const cardPicker = page.locator('[data-testid="card-selector-dropdown"], [aria-label*="Select card"]').first();
    if (await cardPicker.isVisible({ timeout: 3000 })) {
      await cardPicker.click();
      await page.waitForTimeout(1000);
      const goldOption = page.locator('[aria-label*="Gold"], [class*="gold"], text="Gold Card"').first();
      if (await goldOption.isVisible({ timeout: 3000 })) {
        await goldOption.click();
        await page.waitForTimeout(2000);
        console.log('Gold card selected.');
        return;
      }
    }
    console.log('Card picker not found — proceeding with currently selected card.');
  } catch {
    console.log('Card selection skipped — proceeding with default card.');
  }
}

async function activateOffersOnCurrentPage(page) {
  await scrollToLoadAll(page);

  // Collect all "Add to Card" style buttons that are currently visible and enabled
  const buttons = await page.locator(SELECTORS.addToCardBtn).all();

  let activated = 0;
  for (const btn of buttons) {
    try {
      if (!(await btn.isVisible()) || !(await btn.isEnabled())) continue;

      const label = (await btn.textContent()).trim();
      await btn.scrollIntoViewIfNeeded();
      await btn.click();
      activated++;
      console.log(`  [${activated}] Activated: "${label}"`);

      // Brief pause to avoid rate-limiting / let the UI update
      await page.waitForTimeout(1200);
    } catch {
      // Button may have disappeared after activation — safe to skip
    }
  }

  return activated;
}

async function activateAllOffers(page) {
  console.log('\nNavigating to offers page...');
  await page.goto(OFFERS_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(3000);

  await trySelectGoldCard(page);

  let total = 0;
  let pageNum = 1;

  while (true) {
    console.log(`\n--- Processing page ${pageNum} ---`);

    // Wait for at least one offer card to appear
    try {
      await page.waitForSelector(SELECTORS.offerCard, { timeout: 15000 });
    } catch {
      console.log('No offer cards detected — done.');
      break;
    }

    const pageCount = await activateOffersOnCurrentPage(page);
    console.log(`  Page ${pageNum}: ${pageCount} offer(s) activated.`);
    total += pageCount;

    // Try to navigate to the next page
    const nextBtn = page.locator(SELECTORS.nextPage).first();
    const hasNext = await nextBtn.isVisible({ timeout: 3000 }).catch(() => false);
    const nextEnabled = hasNext && (await nextBtn.isEnabled().catch(() => false));

    if (!nextEnabled) break;

    await nextBtn.click();
    await page.waitForTimeout(2500);
    pageNum++;
  }

  return total;
}

async function main() {
  const userId = process.env.AMEX_USER_ID;
  const password = process.env.AMEX_PASSWORD;

  if (!userId || !password) {
    console.error('Error: AMEX_USER_ID and AMEX_PASSWORD are not set.');
    console.error('Copy .env.example to .env and fill in your Amex credentials.');
    process.exit(1);
  }

  console.log('==============================================');
  console.log('  Amex Gold Card — Offer Auto-Activator');
  console.log('==============================================\n');

  const browser = await chromium.launch({
    headless: false, // Visible so you can handle OTP / security checks manually
    slowMo: 80,
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });

  const page = await context.newPage();

  try {
    await login(page, userId, password);

    const total = await activateAllOffers(page);

    console.log('\n==============================================');
    console.log(`  All done! ${total} offer(s) activated.`);
    console.log('==============================================');

    // Keep browser open briefly so results are visible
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

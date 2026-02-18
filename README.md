# Amex Gold Card — Offer Auto-Activator

Automatically activates all available offers on your American Express Gold card using browser automation (Playwright).

## How it works

The script launches a visible Chrome browser, logs in to your Amex account, navigates to the Offers page, and clicks **Add to Card** on every available offer. If a one-time passcode (OTP) or security check appears during login, you complete it manually in the browser — the script will wait up to 2 minutes.

## Prerequisites

- [Node.js](https://nodejs.org/) 18 or later

## Setup

```bash
# 1. Install dependencies
npm install

# 2. Install the Playwright Chromium browser
npm run setup

# 3. Create your credentials file
cp .env.example .env
```

Open `.env` and replace the placeholder values with your Amex User ID and password:

```
AMEX_USER_ID=yourUserID
AMEX_PASSWORD=yourPassword
```

**Your `.env` file is listed in `.gitignore` and will never be committed.**

## Usage

```bash
npm start
```

A browser window opens automatically. If Amex asks for an OTP or a security check, complete it there. The script resumes once login succeeds and will print progress as each offer is activated.

## Notes

- The script uses `headless: false` so you can always see what is happening and intervene if needed.
- A short delay (~1.2 s) is added between offer activations to avoid triggering rate limits.
- If Amex updates their website HTML/selectors, the button selectors in `src/index.js` may need adjustment.

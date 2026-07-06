# Make.com credit consumption scraper (UI-based)

Logs into [Make.com](https://www.make.com) **through the website UI** (Playwright browser
automation, no API token), opens an organization's **Credit consumption** page, sets the
period to the **last 30 days**, captures the data the page loads, and writes an analysis.

## What it does

1. Signs in at `make.com/en/login` with your email + password (filled into the real login form).
2. Switches to the target organization (default: `appwork`).
3. Clicks through to the organization's **Credit consumption** page.
4. Selects the **Last 30 days** period.
5. Captures:
   - the JSON payloads the page itself fetches to render the charts (`captured_responses.json`)
   - any on-page tables (`tables.json`) and the visible page text (`page_text.txt`)
   - full-page screenshots of every step (`*.png`)
6. Analyzes the daily series and writes `analysis.md`: total credits, daily average,
   peak day, second-half vs first-half trend, and the full day-by-day table.

## Setup

```bash
npm install            # installs playwright
npx playwright install chromium   # skip if a chromium is already provisioned
```

## Run

```bash
MAKE_EMAIL='you@example.com' MAKE_PASSWORD='your-password' node make_credit_consumption.js
```

Never hardcode the password — pass it via environment variables.

| Env var | Default | Meaning |
|---|---|---|
| `MAKE_EMAIL` / `MAKE_PASSWORD` | — (required) | Make.com login credentials |
| `MAKE_ORG` | `appwork` | Organization name to open |
| `OUT_DIR` | `./out` | Where results and screenshots are written |
| `HEADLESS` | `true` | Set `false` to watch the browser |

## Offline self-test

Verifies the browser launches and the scrape/analysis pipeline works without
touching make.com (uses `fixtures/sample_consumption.json`):

```bash
npm run selftest
```

## Notes & troubleshooting

- **Selectors**: Make.com's UI changes over time. Every step saves a screenshot to
  `out/`, and on failure a `99_failure.png` is written — check those first, then adjust
  the candidate selectors in the relevant step function.
- **Captcha / 2FA**: if login is challenged, run with `HEADLESS=false` and complete the
  challenge manually; the script continues once the dashboard loads.
- **Sandboxed/CI environments**: outbound access to `www.make.com` and the zone hosts
  (`eu1.make.com`, `eu2.make.com`, `us1.make.com`, …) must be allowed by the network
  policy, or the login step fails with `ERR_TUNNEL_CONNECTION_FAILED`.
- If no daily series shows up in `analysis.md`, open `captured_responses.json` — the
  payload field names may differ; widen the regexes in `extractSeries()`.

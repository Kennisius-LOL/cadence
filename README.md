# CADENCE

A local-first mobile radar for tracking recurring subscriptions, bills, licenses, maintenance cycles, and free-trial cutoffs—built with zero runtime dependencies.

## Features

- **Morning Radar & Telemetry**: Monthly burn, 12-month annualized run rate, remaining charges this month, monthly budget cap tracking, and a live Danger Zone alert queue.
- **Danger Zone & Free-Trial Tracking**: Automatically flags overdue items, items within their lead-time window, and active free trials, with configurable local alert hour/mute and Android/Capacitor notifications.
- **Anchor-Day Recurrence Engine**: Supports `days`, `weeks`, `months`, and `years` intervals with anchor-day snapping (`1–31` or `last`) to prevent month-end/February drift.
- **Multi-Currency Offline FX & Live Refresh**: Integer minor-unit math with customizable static FX rates, zero-decimal currency support (`IDR`, `JPY`, `KRW`, `VND`), and one-tap online FX rate refresh.
- **1-Click Roll-Forward, Actual-Paid Override & Scoped Undo**: Advance cycles with optional actual-paid override, an audit log, and safe token-scoped undo for roll-forwards, pauses, and deletions.
- **Notes, Links, Payment Methods & 12-Month Cashflow**: Attach billing/cancel URLs, notes, and payment sources to cycles; view per-method breakdowns and a 12-month cashflow forecast on Profile.
- **Schedule Sorting, Filters & Backup Nudge**: Sort by due date, cost, or name; filter by category, billing type, and status; get a 30-day stale-backup nudge.
- **Portable Exports, CSV Import & PWA Offline Support**:
  - `.ICS` calendar alerts (all active cycles or single item) with `VALARM` lead-time triggers
  - `.CSV` ledger export and CSV commitment import
  - `.JSON` vault snapshot backup & validated restore
  - Installable PWA (`manifest.json` + `sw.js` offline cache) and GitHub Releases APK update check (`js/native.js`)

## Project Structure

```text
cadence/
├── index.html          # Mobile-first shell, tabs, detail view, and bottom sheets
├── manifest.json       # PWA web app manifest
├── sw.js               # Offline-first service worker cache
├── css/
│   ├── tokens.css      # Design tokens and color system
│   └── layout.css      # Responsive mobile layout, cards, dock, and sheets
├── js/
│   ├── app.js          # Event coordinator and UI state
│   ├── burn.js         # FX conversion, monthly-equivalent math, cashflow, and telemetry
│   ├── native.js       # Capacitor local notifications and GitHub Releases update check
│   ├── recurrence.js   # ISO date math and anchor-day roll-forward engine
│   ├── store.js        # LocalStorage vault, schema validation, and scoped undo
│   ├── export.js       # ICS, CSV export/import, and JSON snapshot builders
│   └── ui/
│       ├── views.js    # View renderers (Radar, Schedule, Log, Profile, Detail)
│       └── sheets.js   # Cycle, Settings/FX, and Export/Import sheet controllers
└── tests/
    └── verify.mjs      # Zero-dependency Node.js assertion suite
```

## Running Locally

Serve the repository over any static HTTP server (ES modules require HTTP rather than `file://`):

```bash
python3 -m http.server 8080
# or
npx serve .
```

Then open `http://localhost:8080` in your browser.

## Running Tests

Requires Node.js 18+:

```bash
node tests/verify.mjs
```

## License

MIT

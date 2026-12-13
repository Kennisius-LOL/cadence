# CADENCE

A local-first mobile radar for tracking recurring subscriptions, bills, licenses, maintenance cycles, and free-trial cutoffs—built with zero runtime dependencies.

## Features

- **Morning Radar & Telemetry**: Monthly burn, 12-month annualized run rate, remaining charges this month, and a live Danger Zone alert queue.
- **Danger Zone & Free-Trial Tracking**: Automatically flags overdue items, items within their lead-time window, and active free trials.
- **Anchor-Day Recurrence Engine**: Supports `days`, `weeks`, `months`, and `years` intervals with anchor-day snapping (`1–31` or `last`) to prevent month-end/February drift.
- **Multi-Currency Offline FX**: Integer minor-unit math with customizable static FX rates and zero-decimal currency support (`IDR`, `JPY`, `KRW`, `VND`).
- **1-Click Roll-Forward & Scoped Undo**: Advance cycles with an audit log and safe, token-scoped undo for roll-forwards, pauses, and deletions.
- **Portable Exports & Vault Backup**:
  - `.ICS` calendar alerts (all active cycles or single item) with `VALARM` lead-time triggers
  - `.CSV` ledger (commitments + cycle logs)
  - `.JSON` vault snapshot backup & validated restore

## Project Structure

```text
cadence/
├── index.html          # Mobile-first shell, tabs, detail view, and bottom sheets
├── css/
│   ├── tokens.css      # Design tokens and color system
│   └── layout.css      # Responsive mobile layout, cards, dock, and sheets
├── js/
│   ├── app.js          # Event coordinator and UI state
│   ├── burn.js         # FX conversion, monthly-equivalent math, and telemetry
│   ├── recurrence.js   # ISO date math and anchor-day roll-forward engine
│   ├── store.js        # LocalStorage vault, schema validation, and scoped undo
│   ├── export.js       # ICS, CSV, and JSON snapshot builders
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

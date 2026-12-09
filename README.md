# EVENTMATE 360

**Plan it. Challenge it. Fix it.** A local-first event operations dashboard for college organizers. Build a run-of-show, prepare a budget and checklist, challenge weak spots, simulate changes, and print the working plan.

## What it does

- Creates and edits events with validated type, date, budget, attendance, duration, venue, and requirements.
- Runs three distinct specialists against the same event: MASTERmind (schedule, owners, dependencies), WORKHORSE (budget, checklist, resource estimates), and DEVIL'S ADVOCATE (conflicts, budget, capacity, special-requirement and event-day risks).
- Calculates readiness from actual checklist completion, schedule, budget fit, and the severity of open rule checks. It is not a generated or random score.
- Rebalances a proposed what-if scenario, shows original versus revised resources, budget, and risk checks, and applies it only on request.
- Offers contextual Auto-Fix actions, editable checklist items, multiple saved event plans, delete/reset confirmations, and a printable report.
- Persists data in this browser's `localStorage`; no account or server-side event storage is used.
- Uses a transparent deterministic rules engine by default. On Netlify, an optional server-only Gemini reviewer adds specialist commentary when `GEMINI_API_KEY` is configured. The rule-based checks remain the source for arithmetic, risk flags, and readiness.

## Structure

```text
public/
  eventmate/
    index.html               Netlify site entry point and application interface
    style.css                Responsive dark operations dashboard
    app.js                   Vanilla JavaScript, rules, simulator, and local persistence
netlify/
  functions/agents.mjs        Validated server-side optional Gemini review
netlify.toml                 Netlify publish, Functions, and response headers
prompts/
  master-prompt.md            Shared three-specialist review brief
README.md
```

The Next.js starter in `app/` is only a v0 preview wrapper around the static application. Netlify publishes `public/eventmate/` at the site root and does not build Next.js.

## Run locally

The core static application needs only a browser and Python 3:

```bash
python3 -m http.server 8000 --directory public/eventmate
```

Open `http://localhost:8000`. The static server does not run the optional Netlify Function; all event planning still works in clearly labeled rule-based mode.

To run the Netlify Function locally, install Netlify CLI and start the Netlify development server from the project root:

```bash
npm install --global netlify-cli
netlify dev
```

Open the local URL printed by Netlify CLI. Keep the CLI-provided development proxy enabled so `/.netlify/functions/agents` is routed correctly.

## Netlify deployment

1. Push this project to a Git provider or deploy the repository with Netlify.
2. In Netlify, set the publish directory to `public/eventmate` and Functions directory to `netlify/functions` (already defined in `netlify.toml`). No framework build is required.
3. Deploy. The static app is available at the site root.
4. Optional: in **Site configuration → Environment variables**, add `GEMINI_API_KEY` for the Function runtime and redeploy. Do not put this key in `public/`, browser code, source control, or a `NEXT_PUBLIC_*` variable.

When the key is absent or the function cannot be reached, selecting **Run all agents** runs the complete rule-based review and reports that no Gemini response was used. Never use a private key in a static-hosting browser app.

## Privacy and limitations

Event details are stored in the current browser profile only. Clearing site data removes them; browser storage is not a backup or shared database. If Gemini is enabled, event details are sent to the configured Netlify Function and then to Google's Gemini API for the review. The Function does not log or persist event data. Review venue capacity, vendor prices, emergency procedures, legal requirements, and food/allergen arrangements with accountable people; estimates are planning aids, not confirmations or safety approval.

## Screenshots

Captured from the working local preview:

### Event overview

![EVENTMATE 360 desktop dashboard](public/eventmate/screenshots/dashboard.png)

### What-if comparison

![EVENTMATE 360 original and revised scenario](public/eventmate/screenshots/simulator.png)

### Mobile layout

![EVENTMATE 360 mobile dashboard](public/eventmate/screenshots/mobile.png)

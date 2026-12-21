# Where is my Data? — Status

Short, always-current summary. Updated in the same commit as every change (see CLAUDE.md §16).
Detailed feature-by-feature evidence lives in `docs/IMPLEMENTATION_STATUS.md`; decisions in `docs/DECISIONS.md`.

**Last updated:** 2026-12-20 · **Current phase:** 8 of 9 done · **Next:** Phase 9, integration, validation and demo prep

## What works now

| Area | State | How it was checked |
| --- | --- | --- |
| Backend foundation (auth, one personal space per account, row-level isolation, tamper-evident audit log) | Done | integration tests |
| Single-user: enterprise mode, workspace switcher, members removed (D51) | Done | integration test: no creation, legacy rows hidden |
| Seed app connected to your account, reporting live (hook on) | Done | event from a real seed request arrived in your space |
| Consent management, retention | **Removed** at the owner's request (D50); competition consent criteria no longer met | restorable from git |
| Delete a person from the seed app (all 10 storage places, re-checked, signed receipt) | Done (D54) | integration tests on scratch copies, including the running Python seed app; not run on your real seed data |
| DPDPA map: now a section at the bottom of Overview (separate page removed; /dpdpa redirects) | Done | browser check |
| Customer user panel at /portal (D55): a seed shop customer signs in with a simulated email code, sees their details, orders, tickets and every storage place | Done | integration tests; signed in as a real seed customer in the browser (view only) |
| Customer deletion requests: asked in the panel, approved or rejected by you in Seed Data, approval deletes from the seed app, customer told in their inbox | Done | integration tests on scratch copies; not approved on your real seed data |
| Simulated breach emails: after you confirm an incident, one notice per affected customer in their panel inbox, never sent outside the app | Done | integration tests; not sent from your real incidents |
| Websites and Trackers page redesign | Done | browser check |
| Data discovery and storage lineage for the seed app (read-only) | Done | integration tests |
| Data Lineage → Seed customers: pick any of the 500 customers and see a graph of where their data is stored, how it was copied between places, and which staff read or exported it (D56) | Done | integration tests; build passes; not yet viewed in the browser on your account |
| Breach detection rules, incidents, affected people, notice drafts | Done | tests + live seed telemetry |
| Dashboard (all 12 sections) | Done | clicked through against the live backend |
| World map shows India per the Government of India's official boundaries: all of Jammu & Kashmir and Ladakh (incl. PoK, Gilgit-Baltistan, Aksai Chin, Shaksgam), Arunachal Pradesh, Andaman & Nicobar and Lakshadweep (D63) | Done | points checked inside India by script; South Asia rendered and checked by eye |
| Batch 3 (D62): per-app privacy score, world map of destination countries, idle-time watcher and first-time tracker notifications in the desktop app; third-party cookie list, tracking before cookie consent, opt-out links and safety history per website; retention scan, unused-data report and staff activity baseline on Seed Data; Alerts page (notification centre, checked every minute) with settings; signed PDF evidence reports for incidents and customers | Done | 6 new integration tests, 2 extension tests, 1 desktop test; dashboard builds; screens not yet viewed in the browser (pane is signed out) |
| Batch 2 (D61): tracking reach ('Who follows you around' on Websites); fingerprinting detector in the extension (canvas, WebGL, audio, fonts; technique and script site only); leak blast-radius simulator and sensitive-data finder on Seed Data; 'Download my data' in the customer panel | Done | 5 new integration tests + 1 extension test; detector checked in a real browser on a test page (all 4 techniques caught) |
| AI batch 1 (D60): AI Assistant page with 'Ask your data' (fixed read-only lookups, cited sources, no customer names sent to the LLM), weekly digest, fix-first list (rule-ranked, optional AI tips); incident explainer; policy TL;DR, red flags and says-vs-does; optional AI wording for simulated breach notices | Done | 7 new integration tests with a stubbed Groq; live run against Groq: cited answer in 1.7 s, prompt-injection question refused, digest written |
| New visual design for website and desktop app (D59): ink palette, brand blue, Inter font, grouped sidebar, new sign-in and Overview home, desktop header/status/program cards, app icon | Done | checked in the browser (Overview, Websites, AI); desktop page rendered with stub data; packaged exe opens with the new icon |
| Browser extension (MV3): connections, trackers, pause, linking, policy link finder | Done | real headless Chrome on a local fake site |
| Personal breach check: password (k-anonymity) | Done | real Pwned Passwords API |
| Personal breach check: email | Done: free XposedOrNot by default, Have I Been Pwned when `HIBP_API_KEY` is set (D64). Consent tick-box before each check names the service | integration tests with stand-ins for both; XposedOrNot response format checked live with the synthetic address test@example.com (your email was not sent) |
| Desktop app (Electron) + Windows connection agent | Done | real run on the dev PC, revocation checked |
| Desktop Windows installer: `npm run dist -w @wimd/desktop` → `apps/desktop/dist/Where is my Data Setup 0.1.0.exe` (unsigned, per-user install, D58) | Done | built; packaged app started and opened its window; installer itself not run by me |
| ML engine: policy reader, observed vs declared, anomaly ranking | Done | engine tests, live mozilla.org policy, real engine in backend tests |
| Policy reader uses Groq (openai/gpt-oss-120b, strict JSON schema) when `LLM_API_KEY` is set, keyword rules as fallback (D57) | Done | 40-sentence set: recall 0.85 vs 0.76 rules, precision 1.0 both; live mozilla.org policy found 8 of 9 topics vs 6 with rules (about 21 s); injection sentences got no labels |
| Live dashboard updates (Socket.IO, topic-only messages) | Done | integration tests (3) |
| Seed Data page: everything the seed app stores, read-only, paged | Done | integration test |
| Extension safety score (0–100, every deduction explained), toolbar badge, warning on sites under 50 | Done | unit tests; popup rendered with real canva.com connections (84/100) |
| Form check: kinds of personal data you submit (email, phone, name, address…), never values | Done | unit + integration tests; real Chrome run of the content script not yet done |
| Data Lineage: data-flow graph per website (you → site → companies, with what you entered) | Done | checked in the browser with synthetic data |
| Incidents page: email and password leak checks | Done | browser check (email check off without key) |
| AI Intelligence redesign with charts | Done | browser check |

## Test results (last run)

- Backend integration 99/99 · unit 28/28 · extension 10/10 · desktop 7/7 · dashboard builds (this change); ML engine 12/12 · shared 9/9 · schemas 5/5 (earlier run, unchanged)
- Policy reader eval (40 hand-written sentences, sanity check, not a benchmark): rules precision 1.0 / recall 0.76; Groq LLM precision 1.0 / recall 0.85

## Open questions for the owner

- All 25 planned features built (D60-D62). Reload the extension (version 0.4.0) and reinstall the desktop app to get the new parts.


- Legacy enterprise rows are hidden, not deleted; delete them?

## Known limits

- Tracker list is small and hand-curated; unlisted domains are "unclassified", not safe.
- Extension sees destinations only, not what was sent; HTTPS contents are never visible.
- Desktop agent: Windows only, no traffic volume, samples every 5 s (short connections can be missed). Installer is unsigned, so Windows SmartScreen warns.
- Anomaly ranking has no labelled data, so no accuracy figure; needs at least 8 actor-days.
- Safety score is a heuristic (safety-v1), not a security audit. Form check sees kinds, not whether a tracker actually received them (shown as inferred).
- After updating the extension, it must be reloaded in chrome://extensions.
- No automated UI tests.
- XposedOrNot's free API allows 25 email checks an hour and 100 a day per IP, is for personal low-volume use, and its breach list is smaller than HIBP's. The email is sent to it only after the consent tick.
- Country is from offline GeoIP and is approximate; a server's country is not where data finally ends up (CDNs, cloud regions).
- Cookie-banner check uses timing and an "Accept" button near the word cookie; it can miss banners. Shown as inferred.
- Alerts are fixed rules and can be noisy; staff identities are as reported by the shop (unverified).
- Retention scan only reports; nothing is deleted automatically.
- Groq free tier allows 8,000 tokens a minute, so a long policy takes 20 s to 2 min; past 120 sentences or the time budget, the rest is read by the keyword rules (the report says so). Policy text is sent to Groq; nothing personal is.
- The ML engine window started by start.bat must be restarted to pick up the LLM.
- User panel sign-in is simulated (code shown on screen), and the start screen tells anyone whether an email is a customer; fine for synthetic data, not for real users.

## How to run

`start.bat` (Docker, ML engine on 8100, seed app on 8000 with live reporting, migrations, ML engine, backend, dashboard on http://localhost:5300). Extension: load `apps/extension/src` unpacked. Desktop: `npm start -w @wimd/desktop`, or build the installer with `npm run dist -w @wimd/desktop`.

## Change log

| Date | Change |
| --- | --- |
| 2026-12-20 | Free email breach check through XposedOrNot; HIBP still used when a key is set (D64) |
| 2026-12-20 | World map now draws India with the Government of India's official boundaries (Natural Earth India point of view, D63) |
| 2026-12-20 | Batch 3: last 13 features: app privacy score, world map, idle watcher, tracker alerts, cookies, consent timing, opt-outs, safety history, retention scan, unused-data report, staff baseline, alerts centre, signed PDF reports (D62, migrations 0015-0017) |
| 2026-12-20 | Batch 2: tracking reach, fingerprinting detector, leak simulator, sensitive-data finder, download my data (D61) |
| 2026-12-20 | AI batch 1: assistant, digest, fix-first, incident explainer, policy insights, AI notice wording (D60) |
| 2026-12-20 | Proposal for 25 new features and a more useful AI (not built) |
| 2026-12-20 | New visual design for the website and desktop app; app icon (D59) |
| 2026-12-20 | Windows installer for the desktop app (D58) |
| 2026-12-20 | Policy reader uses Groq LLM with rules fallback (D57) |
| 2026-12-20 | Per-customer data trace in Data Lineage (D56) |
| 2026-12-20 | Customer user panel with deletion requests and simulated breach emails (D55, migration 0012); DPDPA map moved into Overview |
| 2026-12-20 | Delete a person from the seed app (D54, migration 0011); DPDPA page; Websites page redesign; spacing between cards on every page |
| 2026-12-20 | Extension safety score, warning and form check; per-website data-flow graph; leak checks on Incidents; AI page with charts (D52, D53) |
| 2026-12-20 | Live updates over Socket.IO; Seed Data page |
| 2026-12-20 | Single-user: enterprise mode removed; seed app moved to your account and reporting live; start.bat starts it |
| 2026-12-20 | Removed consent, erasure and retention (code, tables via migration 0008, tests, pages); seed hook now telemetry only |
| 2026-12-20 | ML engine: clearer "not running" message, health check on the AI page, `npm run dev:ml`; engine reads its token from `.env` |
| 2026-12-20 | Added this STATUS.md and the rule to keep it updated |
| 2026-12-20 | Phase 8: ML engine, policy reports, anomaly ranking, AI pages |
| 2026-12-20 | Phase 7: desktop app and Windows agent, Security Monitoring |
| 2026-12-20 | Phase 6: browser extension, devices, websites, breach checks |
| 2026-12-20 | `start.bat`; HIBP check planned (D37) |
| 2026-12-20 | Phase 5: dashboard |
| 2026-12-19 and earlier | Phases 0–4: inspection, foundation, consent, discovery/erasure, breach detection |

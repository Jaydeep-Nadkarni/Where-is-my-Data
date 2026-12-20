# Proposal: a more useful AI and 25 new features

Status: **proposal, waiting for the owner's approval.** Nothing below is built yet.

The goal is to go beyond showing connections (what Wireshark-style tools do) and to *explain, predict and act*: tell you what matters, why, and what to do about it.

Labels:
- **Real**: computed from data we actually collect.
- **Inferred**: a reasoned guess from real data, shown as a guess.
- **AI**: written by the Groq LLM from stored evidence. It is advisory and always cites its source records.
- **Simulated**: a what-if or a pretend message; nothing real is sent or changed.

## A. AI that is actually useful (7)

| # | Feature | What you get | Label |
|---|---|---|---|
| 1 | **Ask your data** | A chat box: "Which sites sent my email to trackers?" or "Who read user_402's data this week?" The AI may only call a fixed set of read-only queries. Answers cite the records, and the AI never sees the raw database. | Real data, AI wording |
| 2 | **Incident explainer** | For each incident: a plain-language summary of what happened, how bad it is and the next steps. It is a draft, and a person still decides. | AI |
| 3 | **Says vs does** | Compares what a privacy policy claims ("we don't sell data") with the trackers actually seen on the site, and lists the contradictions with excerpts. | Inferred + AI |
| 4 | **Policy TL;DR and red flags** | A 5-line summary per site plus red flags (sharing, long retention, no deletion route), each with the exact sentence. | AI, unverified |
| 5 | **Personalised breach notices** | Writes each affected customer's notice from their own evidence (which fields and when). | AI text, Simulated email |
| 6 | **Weekly privacy digest** | An in-app weekly report: new trackers, risky sites, incidents and what changed. | Real + AI wording |
| 7 | **Fix-first list** | Ranks what to fix first using safety scores, incidents and forms. A deterministic score decides the order; the AI explains why. | Real + AI |

## B. Browser intelligence (6)

| # | Feature | What you get | Label |
|---|---|---|---|
| 8 | **Fingerprinting detector** | The extension spots sites that use canvas, WebGL or audio fingerprinting APIs. It records the API used, never any data. | Real |
| 9 | **Cookie inventory** | Third-party cookies per site, from Chrome's cookie API. Names and domains only, never values. | Real |
| 10 | **Tracking reach map** | For each company: on how many of your sites it saw you, as a graph. "Google saw you on 14 of 20 sites." | Real |
| 11 | **Consent-banner check** | Flags sites that load trackers before you click Accept, based on request timing compared with your first click. | Inferred |
| 12 | **Opt-out helper** | For each tracker company found, a link to its official opt-out or deletion page, from a curated list. | Real links, manual action |
| 13 | **Safety history** | Each site's safety score over time, plus an alert when a site gets worse. | Real |

## C. Desktop intelligence (4)

| # | Feature | What you get | Label |
|---|---|---|---|
| 14 | **Per-app privacy score** | Like the site score, but for programs on your PC, based on the trackers they contact. | Real |
| 15 | **New-destination alerts** | A desktop notification when an app contacts a tracker or country it has never contacted before. | Real |
| 16 | **Where in the world** | A world map of destination countries from an offline GeoIP database. Approximate. | Real, approximate |
| 17 | **Idle-time watcher** | Apps that keep connecting while you are away or at night. | Real |

## D. Seed-shop governance and security (6)

| # | Feature | What you get | Label |
|---|---|---|---|
| 18 | **Retention scanner** | Customer records past a retention period you set (for example, inactive for 2 years), flagged for review. | Real |
| 19 | **Sensitive data finder** | Scans tickets and logs for PAN, Aadhaar-like numbers, card numbers, emails and phones left in free text. | Real (pattern match) |
| 20 | **Live staff behaviour baseline** | A per-staff normal pattern, with a live alert when someone suddenly reads far more than usual. | Real + ML |
| 21 | **Data minimisation report** | Fields the shop stores but that are never read in its telemetry, as candidates to stop collecting. | Inferred |
| 22 | **Blast-radius simulator** | "If the backup file leaked, who and what is exposed?" Pick a storage place and see the people and fields at risk. | Simulated scenario, real data |
| 23 | **Download my data** | In the user panel, customers download everything the shop holds about them (DPDPA right to access). | Real |

## E. Reporting (2)

| # | Feature | What you get | Label |
|---|---|---|---|
| 24 | **Signed evidence report** | A PDF for an incident or a person, with evidence, timeline and a signature you can verify. | Real |
| 25 | **Notification centre** | One inbox for alerts from all of the above, with on/off rules. | Real alerts, Simulated email |

## Suggested order

1. AI first: features 1–7 (most visible).
2. Then 10, 22, 19, 23 and 8 (strong for the demo).
3. Then the rest.

Each batch is tested and committed separately, and STATUS.md is updated each time.

## Limits that stay

- No packet contents and no visibility into HTTPS traffic.
- AI output is never used to decide deletions, incidents or who was affected.
- No accuracy claims without a labelled test set.
- Groq's free tier limits speed.

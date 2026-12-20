// GENERATED from packages/shared/src/safety.js by scripts/sync-shared.js. Do not edit here.
// Website safety score: a transparent heuristic over what this browser actually observed on a site.
// Starts at 100; every deduction is listed with its reason, so the number is never unexplained.
// It is NOT a security audit and cannot see what a site stores on its servers or sends in encrypted traffic.
// Shared, dependency-free: used by the browser extension (popup, warnings) and the backend (dashboard).

export const SAFETY_VERSION = 'safety-v1';
export const WARN_BELOW = 50;     // below this the extension shows a warning
export const CAUTION_BELOW = 80;

// Data kinds the form check can recognise. Values are never read into storage, only the kind.
export const DATA_KINDS = ['email', 'phone', 'name', 'address', 'postal_code', 'date_of_birth', 'card_number', 'government_id', 'password'];
export const SENSITIVE_KINDS = new Set(['card_number', 'government_id', 'password', 'date_of_birth']);

const capped = (n, each, cap) => Math.min(n * each, cap);

// input: {
//   insecure: boolean           page loaded over plain http
//   thirdParties: number        distinct third-party registrable domains contacted
//   trackers: [{ category, entity }]   known trackers present (curated registry)
//   formKinds: string[]         data kinds you typed into forms on this site (from the form check)
//   formInsecure: boolean       a form with personal data was sent from an http page
// }
export function scoreSite({ insecure = false, thirdParties = 0, trackers = [], formKinds = [], formInsecure = false } = {}) {
  const deductions = [];
  const add = (points, reason, evidence) => { if (points > 0) deductions.push({ points, reason, evidence }); };
  const entities = (cats) => [...new Set(trackers.filter((t) => cats.includes(t.category)).map((t) => t.entity))];

  add(insecure ? 30 : 0, 'The page was loaded without HTTPS, so anyone on the network could read or change it.', 'observed');
  const replay = entities(['session_replay']);
  add(replay.length ? 20 : 0, `Session-replay tools (${replay.join(', ')}) can record clicks and what you type on the page.`, 'observed connection; recording behaviour inferred from the tool type');
  const ads = entities(['advertising', 'social', 'customer_data']);
  add(capped(ads.length, 8, 32), `${ads.length} advertising, social or data-broker compan${ads.length === 1 ? 'y' : 'ies'} (${ads.join(', ')}) received requests from this page.`, 'observed connection');
  const analytics = entities(['analytics', 'tag_manager']);
  add(capped(analytics.length, 4, 12), `${analytics.length} analytics or tag-manager compan${analytics.length === 1 ? 'y' : 'ies'} (${analytics.join(', ')}) measure your visit.`, 'observed connection');
  add(capped(Math.max(0, thirdParties - 10), 1, 15), `The page contacted ${thirdParties} other companies' domains (more than 10).`, 'observed connection');
  const kinds = [...new Set(formKinds)].filter((k) => DATA_KINDS.includes(k));
  add(formInsecure ? 20 : 0, 'You submitted personal details from a page without HTTPS.', 'observed on your device');
  const sensitive = kinds.filter((k) => SENSITIVE_KINDS.has(k));
  add(kinds.length && (replay.length || ads.length) ? (sensitive.length ? 15 : 10) : 0,
    `You entered ${kinds.join(', ')} on a page that also loads ${[...replay, ...ads].join(', ')}. Those companies may be able to see it.`,
    'inferred: your entry was observed on your device; whether it reached these companies is not visible');

  const score = Math.max(0, 100 - deductions.reduce((a, d) => a + d.points, 0));
  const level = score < WARN_BELOW ? 'risky' : score < CAUTION_BELOW ? 'caution' : 'good';
  return { version: SAFETY_VERSION, score, level, warn: score < WARN_BELOW, deductions };
}

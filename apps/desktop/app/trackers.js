// GENERATED copy of packages/shared/src/trackers.js (renderer has no bundler). Checked by apps/desktop tests.
// Curated tracker registry (small, hand-maintained, NOT exhaustive). A domain missing from it is "unclassified",
// never "safe". Matching is by registrable domain or any parent domain listed here.
// Categories: advertising, analytics, social, tag_manager, session_replay, customer_data.
export const REGISTRY_VERSION = '2026-12-20.1';

export const TRACKERS = {
  'doubleclick.net': ['advertising', 'Google'],
  'googlesyndication.com': ['advertising', 'Google'],
  'googleadservices.com': ['advertising', 'Google'],
  'adservice.google.com': ['advertising', 'Google'],
  'google-analytics.com': ['analytics', 'Google'],
  'analytics.google.com': ['analytics', 'Google'],
  'googletagmanager.com': ['tag_manager', 'Google'],
  'googletagservices.com': ['advertising', 'Google'],
  'facebook.net': ['social', 'Meta'],
  'connect.facebook.net': ['social', 'Meta'],
  'facebook.com': ['social', 'Meta'],
  'instagram.com': ['social', 'Meta'],
  'ads-twitter.com': ['advertising', 'X'],
  'analytics.twitter.com': ['analytics', 'X'],
  'linkedin.com': ['social', 'LinkedIn'],
  'licdn.com': ['social', 'LinkedIn'],
  'ads.linkedin.com': ['advertising', 'LinkedIn'],
  'bing.com': ['advertising', 'Microsoft'],
  'clarity.ms': ['session_replay', 'Microsoft'],
  'hotjar.com': ['session_replay', 'Hotjar'],
  'hotjar.io': ['session_replay', 'Hotjar'],
  'fullstory.com': ['session_replay', 'FullStory'],
  'mouseflow.com': ['session_replay', 'Mouseflow'],
  'mixpanel.com': ['analytics', 'Mixpanel'],
  'amplitude.com': ['analytics', 'Amplitude'],
  'segment.com': ['customer_data', 'Twilio Segment'],
  'segment.io': ['customer_data', 'Twilio Segment'],
  'heapanalytics.com': ['analytics', 'Heap'],
  'newrelic.com': ['analytics', 'New Relic'],
  'nr-data.net': ['analytics', 'New Relic'],
  'criteo.com': ['advertising', 'Criteo'],
  'criteo.net': ['advertising', 'Criteo'],
  'taboola.com': ['advertising', 'Taboola'],
  'outbrain.com': ['advertising', 'Outbrain'],
  'adnxs.com': ['advertising', 'Microsoft Xandr'],
  'rubiconproject.com': ['advertising', 'Magnite'],
  'pubmatic.com': ['advertising', 'PubMatic'],
  'openx.net': ['advertising', 'OpenX'],
  'scorecardresearch.com': ['analytics', 'Comscore'],
  'quantserve.com': ['advertising', 'Quantcast'],
  'tiktok.com': ['social', 'TikTok'],
  'analytics.tiktok.com': ['analytics', 'TikTok'],
  'snapchat.com': ['social', 'Snap'],
  'sc-static.net': ['advertising', 'Snap'],
  'pinterest.com': ['social', 'Pinterest'],
  'yandex.ru': ['analytics', 'Yandex'],
  'mc.yandex.ru': ['analytics', 'Yandex'],
  'moengage.com': ['customer_data', 'MoEngage'],
  'clevertap.com': ['customer_data', 'CleverTap'],
  'wzrkt.com': ['customer_data', 'CleverTap'],
  'appsflyer.com': ['analytics', 'AppsFlyer'],
  'branch.io': ['analytics', 'Branch'],
};

// Returns { category, entity, matched } or null. Walks up the host's labels so sub.tracker.com matches tracker.com.
export function classifyHost(host) {
  if (typeof host !== 'string') return null;
  const parts = host.toLowerCase().split('.');
  for (let i = 0; i < parts.length - 1; i += 1) {
    const d = parts.slice(i).join('.');
    if (TRACKERS[d]) return { category: TRACKERS[d][0], entity: TRACKERS[d][1], matched: d };
  }
  return null;
}

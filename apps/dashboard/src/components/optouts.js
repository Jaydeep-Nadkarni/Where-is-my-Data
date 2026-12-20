// D62 feature 12: where to opt out of, or control, each tracking company's use of your data. Curated list
// (2026-12-20). Companies move these pages; the dashboard says so next to the links. Links open the company's own
// site; nothing is sent from here.
export const OPT_OUT = {
  Google: ['https://myadcenter.google.com/', 'My Ad Center (ad personalisation)'],
  Meta: ['https://accountscenter.facebook.com/ad_preferences', 'Ad preferences'],
  Microsoft: ['https://account.microsoft.com/privacy/ad-settings', 'Ad settings'],
  'Microsoft Xandr': ['https://about.ads.microsoft.com/en/policies/legal-privacy-and-security/privacy-and-data-protection-policies', 'Microsoft Advertising privacy'],
  LinkedIn: ['https://www.linkedin.com/mypreferences/d/categories/ads', 'Advertising data settings'],
  X: ['https://x.com/settings/privacy_and_safety', 'Privacy and safety settings'],
  TikTok: ['https://www.tiktok.com/legal/page/global/privacy-policy/en', 'Privacy policy (choices section)'],
  Pinterest: ['https://www.pinterest.com/settings/privacy', 'Privacy and data settings'],
  Snap: ['https://values.snap.com/privacy/privacy-policy', 'Privacy policy (choices section)'],
  Criteo: ['https://www.criteo.com/privacy/disable-criteo-services-on-internet-browsers/', 'Disable Criteo services'],
  Hotjar: ['https://www.hotjar.com/policies/do-not-track/', 'Hotjar opt-out'],
  Quantcast: ['https://www.quantcast.com/opt-out/', 'Quantcast opt-out'],
};
export const GENERAL_OPT_OUT = [
  ['https://optout.aboutads.info/', 'Digital Advertising Alliance (US) opt-out for many ad companies'],
  ['https://www.youronlinechoices.com/', 'Your Online Choices (EU) opt-out for many ad companies'],
];

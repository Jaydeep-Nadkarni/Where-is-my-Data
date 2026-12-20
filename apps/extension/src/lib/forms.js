// GENERATED from packages/shared/src/forms.js by scripts/sync-shared.js. Do not edit here.
// Recognises which KIND of personal data a form field holds, from the field's own attributes
// (type, autocomplete, name, id, label, placeholder). It never looks at or returns the value itself.
// Shared, dependency-free; the extension also loads a classic-script copy as a content script.

const RULES = [
  ['password', (f) => f.type === 'password' || /current-password|new-password/.test(f.autocomplete)],
  ['card_number', (f) => /cc-number|cc-csc|cc-exp/.test(f.autocomplete) || /card.?(num|no)|cardnumber|\bcvv\b|\bcvc\b|credit.?card|debit.?card/.test(f.text)],
  ['government_id', (f) => /aadha?ar|\bpan\b|pan.?(card|no|number)|passport|voter.?id|\bssn\b|national.?id/.test(f.text)],
  ['email', (f) => f.type === 'email' || f.autocomplete === 'email' || /e-?mail/.test(f.text)],
  ['phone', (f) => f.type === 'tel' || /^tel/.test(f.autocomplete) || /phone|mobile|\bcontact.?n(o|umber)|whatsapp/.test(f.text)],
  ['date_of_birth', (f) => /^bday/.test(f.autocomplete) || /birth|\bdob\b/.test(f.text)],
  ['postal_code', (f) => f.autocomplete === 'postal-code' || /pin.?code|postal|post.?code|zip/.test(f.text)],
  ['address', (f) => /^address|street-address/.test(f.autocomplete) || /address|street|\bcity\b|locality|landmark/.test(f.text)],
  ['name', (f) => /^(name|given-name|family-name|additional-name)$/.test(f.autocomplete) || /(^|[^a-z])(full.?name|first.?name|last.?name|surname|your.?name|^name$)/.test(f.text)],
];
const SKIP_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'file', 'checkbox', 'radio', 'range', 'color', 'search']);

// field: { type, autocomplete, name, id, label, placeholder } (strings; any may be empty)
export function classifyField(field) {
  const type = String(field.type ?? '').toLowerCase();
  if (SKIP_TYPES.has(type)) return null;
  const f = {
    type,
    autocomplete: String(field.autocomplete ?? '').toLowerCase().replace(/^section-\S+\s+/, '').replace(/^(shipping|billing)\s+/, ''),
    text: [field.name, field.id, field.label, field.placeholder].map((s) => String(s ?? '').toLowerCase().replace(/[_\-[\]]+/g, ' ')).join(' | '),
  };
  for (const [kind, test] of RULES) if (test(f)) return kind;
  return null;
}

// Kinds present in a form, considering only fields the person actually filled in (filled: boolean).
export function kindsInForm(fields) {
  const out = new Set();
  for (const field of fields) {
    if (!field.filled) continue;
    const k = classifyField(field);
    if (k) out.add(k);
  }
  return [...out].sort();
}

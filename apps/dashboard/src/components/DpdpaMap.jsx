// DPDPA section of the Overview page: how this app lines up with India's Digital Personal Data Protection Act, 2023 and the DPDP Rules, 2025.
// A feature map with honest statuses, not a compliance claim. Facts about the law are only those checked against
// the government's published explainer (PIB, November 2025); anything not verified is marked so.
import { Link } from 'react-router-dom';
import { CheckCircle2, CircleDashed, CircleMinus, Info, Scale } from 'lucide-react';
import { Badge, Card } from './ui.jsx';

const STATUS = {
  done: { label: 'In the app', tone: 'green', Icon: CheckCircle2 },
  partial: { label: 'Partly', tone: 'amber', Icon: CircleDashed },
  missing: { label: 'Not built', tone: 'zinc', Icon: CircleMinus },
};

// section: DPDP Act 2023 section. what: the duty in plain words. how: what this app does, with a link to see it.
const GROUPS = [
  {
    title: 'Your rights as a Data Principal',
    hint: 'What the law lets you ask of any company that holds your data, and how this app helps you use it.',
    rows: [
      { section: 'Sec 11', what: 'Know what personal data a company holds about you, and who it was shared with.', status: 'done',
        how: 'Customers of the seed shop sign in to their own user panel and see their details, orders, tickets and every place the shop keeps their data.', to: '/portal', link: 'User panel' },
      { section: 'Sec 12', what: 'Have your data corrected or erased.', status: 'partial',
        how: 'Erasure: a customer asks from the user panel, the shop owner approves it in Seed Data, and every storage location is cleaned, re-checked and recorded with a signed receipt. The customer is told in their inbox. Correction is not built.', to: '/seed', link: 'Seed Data' },
      { section: 'Sec 13', what: 'A way to complain (grievance redressal) before going to the Data Protection Board.', status: 'missing',
        how: 'No grievance form or tracker yet.' },
      { section: 'Rules', what: 'Companies must answer your requests within 90 days.', status: 'partial',
        how: 'Each request shows its 90-day due date to both the customer and the shop owner. There is no reminder or escalation yet.', to: '/seed', link: 'Seed Data' },
    ],
  },
  {
    title: 'Notice and consent',
    hint: 'Consent must be free, specific, informed and unambiguous, and withdrawing it must be as easy as giving it.',
    rows: [
      { section: 'Sec 5', what: 'Tell people, in clear language, what data is collected and why.', status: 'done',
        how: 'The extension, desktop app and every check explain what is recorded and what is never recorded before anything is sent.', to: '/devices', link: 'Devices' },
      { section: 'Sec 6', what: 'Ask for consent for each purpose, and let people withdraw it.', status: 'partial',
        how: 'This app asks before each external check (your email is sent to Have I Been Pwned only after you tick consent). Consent management for the seed app was removed at your request.', to: '/incidents', link: 'Incidents' },
      { section: 'Sec 9', what: 'Verifiable parental consent before processing a child\'s data.', status: 'missing',
        how: 'Not handled; the app has no age check.' },
    ],
  },
  {
    title: 'How this app treats your own data',
    hint: 'The duties of a Data Fiduciary, applied to Where is my Data? itself.',
    rows: [
      { section: 'Sec 8(3), 8(7)', what: 'Collect only what is needed, and erase it when the purpose is over.', status: 'partial',
        how: 'The extension keeps hostnames only, never page contents or URL paths, and form checks keep data kinds, never what you typed. There is no automatic retention period yet.', to: '/websites', link: 'Websites' },
      { section: 'Sec 8(5)', what: 'Reasonable security safeguards to prevent a breach.', status: 'done',
        how: 'Each account\'s data is isolated in the database, passwords and tokens are stored only as hashes, and every sensitive action goes into a tamper-evident audit log.', to: '/settings', link: 'Settings' },
      { section: 'Sec 8(6)', what: 'After a breach, tell the affected people without delay: what happened, the likely impact, what is being done, and who to contact.', status: 'partial',
        how: 'Suspicious access in the seed app opens an incident with the exact people and fields affected. Once a person confirms it, one click sends each affected customer a notice with those four parts to their user-panel inbox. The emails are simulated: shown in the app, never sent.', to: '/incidents', link: 'Incidents' },
      { section: 'Sec 8(6)', what: 'Report the breach to the Data Protection Board.', status: 'partial',
        how: 'A structured regulator report draft is generated. The exact Board deadline is in the Rules; we have not verified it against the official text, so the app does not state one.', to: '/incidents', link: 'Incidents' },
      { section: 'Sec 8(9)', what: 'Publish a contact person (or Data Protection Officer) for questions about your data.', status: 'missing',
        how: 'No contact page yet.' },
      { section: 'Sec 10', what: 'Significant Data Fiduciaries: data protection officer, audits and impact assessments.', status: 'missing',
        how: 'Not applicable to a personal tool; not built.' },
    ],
  },
];

export default function DpdpaMap() {
  const all = GROUPS.flatMap((g) => g.rows);
  const count = (s) => all.filter((r) => r.status === s).length;
  return (
    <section className="space-y-4" aria-labelledby="dpdpa-h">
      <div>
        <h2 id="dpdpa-h" className="flex items-center gap-2 text-lg font-semibold text-zinc-50"><Scale size={18} className="text-zinc-500" />How we follow the DPDPA</h2>
        <p className="text-sm text-zinc-400">How this app lines up with India's Digital Personal Data Protection Act, 2023 and the DPDP Rules, 2025.</p>
      </div>
      <div className="flex items-start gap-3 rounded-lg border border-sky-900/60 bg-sky-950/30 p-4 text-sm text-sky-100">
        <Info size={18} className="mt-0.5 shrink-0 text-sky-300" />
        <div>
          This is a map of what the app does against the law, written by the developers. It is <b>not legal advice and not a claim of compliance</b>.
          The Rules were notified in November 2025 and most duties phase in over 18 months.
          <span className="block text-xs text-sky-300/80">Source checked: the Government of India's explainer on the DPDP Rules, 2025 (PIB, November 2025).</span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {Object.entries(STATUS).filter(([k]) => count(k) > 0).map(([k, s]) => (
          <div key={k} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="flex items-center justify-between text-xs uppercase tracking-wide text-zinc-500">{s.label}<s.Icon size={16} /></div>
            <div className="mt-2 text-2xl font-semibold tabular-nums text-zinc-50">{count(k)}</div>
            <div className="mt-1 text-xs text-zinc-500">of {all.length} duties</div>
          </div>
        ))}
      </div>

      {GROUPS.map((g) => (
        <Card key={g.title} title={<span className="flex items-center gap-2"><Scale size={15} className="text-zinc-500" />{g.title}</span>}>
          <p className="-mt-1 mb-3 text-xs text-zinc-500">{g.hint}</p>
          <ul className="divide-y divide-zinc-800">
            {g.rows.map((r) => {
              const s = STATUS[r.status];
              return (
                <li key={r.section + r.what} className="grid gap-2 py-3 md:grid-cols-[6rem_1fr_1.3fr_7rem] md:gap-4">
                  <span className="text-xs font-medium text-zinc-500">{r.section}</span>
                  <span className="text-sm text-zinc-200">{r.what}</span>
                  <span className="text-sm text-zinc-400">{r.how}{r.to && <> <Link to={r.to} className="whitespace-nowrap text-sky-400 hover:underline">{r.link} →</Link></>}</span>
                  <span><Badge tone={s.tone}><s.Icon size={12} />{s.label}</Badge></span>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
    </section>
  );
}

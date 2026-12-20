import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Database, Siren, Activity, Users } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import DpdpaMap from '../components/DpdpaMap.jsx';
import { Card, ErrorBox, Loading, Page, Stat, Empty, Badge, statusTone } from '../components/ui.jsx';

const sum = (o = {}) => Object.values(o).reduce((a, b) => a + b, 0);

export default function Overview() {
  const { tenant, base } = useSession();
  const { data: o, error, loading } = useAsync(() => api.get(`${base}/overview`), [base], ['events', 'incidents', 'websites', 'network', 'devices']);
  if (loading) return <Loading />;
  if (error) return <Page title="Overview"><ErrorBox error={error} /></Page>;
  const openIncidents = sum(o.incidents.open_by_severity);
  return (
    <Page title="Overview" subtitle={`Live counts from your database (${new Date(o.generated_at).toLocaleTimeString()})`}>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Stat label="Storage locations" value={o.assets.total} hint={o.integration.registered ? 'seed app registered' : 'no integration registered'} icon={Database} />
        <Stat label="Data subjects" value={o.subjects.known} hint="people seen in seed app events" icon={Users} />
        <Stat label="Open incidents" value={openIncidents} hint={`${o.incidents.open_by_severity.high ?? 0} high severity`} icon={Siren} tone={openIncidents ? 'red' : 'zinc'} />
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card title="Telemetry events, last 14 days" className="lg:col-span-2" right={<Activity size={16} className="text-zinc-500" />}>
          {o.events.by_day.length ? (
            <div className="h-56">
              <ResponsiveContainer>
                <BarChart data={o.events.by_day}>
                  <CartesianGrid stroke="#27272a" vertical={false} />
                  <XAxis dataKey="day" stroke="#71717a" fontSize={12} />
                  <YAxis stroke="#71717a" fontSize={12} allowDecimals={false} />
                  <Tooltip contentStyle={{ background: '#18181b', border: '1px solid #3f3f46' }} />
                  <Bar dataKey="n" name="events" fill="#a1a1aa" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty>No events received yet. Enable the seed hook to send telemetry.</Empty>}
        </Card>
        <Card title="Status breakdown">
          <dl className="space-y-3 text-sm">
            {[['Incidents', o.incidents.by_status]].map(([label, m]) => (
              <div key={label}>
                <dt className="mb-1 text-xs text-zinc-500">{label}</dt>
                <dd className="flex flex-wrap gap-1">{Object.keys(m).length ? Object.entries(m).map(([k, n]) => <Badge key={k} tone={statusTone(k)}>{k} · {n}</Badge>) : <span className="text-zinc-600">none</span>}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
      <div id="dpdpa" className="pt-4"><DpdpaMap /></div>
    </Page>
  );
}

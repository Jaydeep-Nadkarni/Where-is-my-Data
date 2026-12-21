// World map of destination countries (D62, feature 16). Country shapes: Natural Earth 1:10m Admin-0 countries,
// India point of view (ne_10m_admin_0_countries_ind, public domain), which follows the Government of India's
// official boundaries (all of Jammu & Kashmir and Ladakh including Aksai Chin, and Arunachal Pradesh shown as India).
// Simplified for the dashboard by scripts/build-india-map.mjs. Loaded on demand to keep the main
// bundle small. Countries come from offline GeoIP on the backend and are approximate.
import { useEffect, useMemo, useState } from 'react';
import { feature } from 'topojson-client';
import { geoArea, geoEqualEarth, geoPath } from 'd3-geo';

const NAMES = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = (code) => { try { return NAMES.of(code); } catch { return code; } };
export const MAP_SOURCE = "India is drawn with the Government of India's official boundaries (Natural Earth, India point of view). Other borders are Natural Earth's.";

const W = 900; const H = 440;
// Simplification can leave a ring wound the wrong way, which d3 would draw as "the whole globe except this
// shape". Any polygon covering more than a hemisphere is reversed.
function fixWinding(f) {
  const g = f.geometry; if (!g) return f;
  const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((p) => (geoArea({ type: 'Polygon', coordinates: p }) > 2 * Math.PI ? p.map((r) => [...r].reverse()) : p));
  return { ...f, geometry: g.type === 'Polygon' ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys } };
}
let cache = null;
const loadShapes = () => (cache ??= import('../assets/geo/countries-india-view.json').then((m) => {
  const t = m.default; const fc = feature(t, t.objects.countries);
  // Antarctica takes a fifth of the height and carries no traffic.
  fc.features = fc.features.filter((f) => f.properties.iso2 !== 'AQ').map(fixWinding);
  return fc;
}));

export function WorldMap({ countries }) {
  const [hover, setHover] = useState(null);
  const [fc, setFc] = useState(null);
  useEffect(() => { let live = true; loadShapes().then((x) => live && setFc(x)); return () => { live = false; }; }, []);
  const path = useMemo(() => (fc ? geoPath(geoEqualEarth().fitSize([W, H], fc)) : null), [fc]);
  const byCode = useMemo(() => new Map(countries.map((c) => [c.country, c])), [countries]);
  const max = Math.max(1, ...countries.map((c) => c.connections));
  const fill = (c) => { if (!c) return '#1f2539'; const t = Math.sqrt(c.connections / max); return `rgba(91,134,255,${0.25 + 0.75 * t})`; };
  return (
    <div className="relative">
      {!fc ? <div className="grid h-64 place-items-center text-xs text-zinc-500">Loading map…</div> : (
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Map of countries your programs connected to">
          {fc.features.map((f, i) => {
            const c = byCode.get(f.properties.iso2);
            return <path key={`${f.properties.iso2}-${i}`} d={path(f)} fill={fill(c)} stroke={c?.tracker_entities.length ? '#fbbf24' : '#0a0d18'} strokeWidth={c?.tracker_entities.length ? 1.2 : 0.4}
              onMouseEnter={() => setHover({ ...(c ?? {}), name: c ? countryName(c.country) : f.properties.name })} onMouseLeave={() => setHover(null)} />;
          })}
        </svg>)}
      {hover && <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-zinc-700 bg-zinc-900/95 px-3 py-2 text-xs shadow-xl">
        <div className="font-medium text-zinc-100">{hover.name}</div>
        {hover.connections ? <div className="text-zinc-400">{hover.connections} connections · {hover.programs} program{hover.programs > 1 ? 's' : ''}{hover.tracker_entities.length ? ` · trackers: ${hover.tracker_entities.join(', ')}` : ''}</div> : <div className="text-zinc-500">no connections</div>}
      </div>}
      <p className="mt-1 text-[10px] text-zinc-600">{MAP_SOURCE}</p>
    </div>
  );
}

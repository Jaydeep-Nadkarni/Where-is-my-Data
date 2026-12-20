// World map of destination countries (D62, feature 16). Country shapes from world-atlas (Natural Earth, 110m),
// drawn with d3-geo; countries come from offline GeoIP on the backend and are approximate.
import { useMemo, useState } from 'react';
import { feature } from 'topojson-client';
import { geoEqualEarth, geoPath } from 'd3-geo';
import world from 'world-atlas/countries-110m.json';

const NAMES = new Intl.DisplayNames(['en'], { type: 'region' });
// Natural Earth names that differ from the browser's English region names.
const ALIAS = { US: 'United States of America', CZ: 'Czechia', BA: 'Bosnia and Herz.', CD: 'Dem. Rep. Congo', CF: 'Central African Rep.', DO: 'Dominican Rep.', SS: 'S. Sudan', KR: 'South Korea', KP: 'North Korea', CI: "Côte d'Ivoire", MK: 'Macedonia', HK: 'Hong Kong', MM: 'Myanmar', GQ: 'Eq. Guinea', SB: 'Solomon Is.', FK: 'Falkland Is.', TL: 'Timor-Leste', SZ: 'eSwatini', PS: 'Palestine', EH: 'W. Sahara', TW: 'Taiwan', RU: 'Russia', IR: 'Iran', SY: 'Syria', LA: 'Laos', VN: 'Vietnam', BO: 'Bolivia', VE: 'Venezuela', TZ: 'Tanzania', MD: 'Moldova' };
export const countryName = (code) => { try { return NAMES.of(code); } catch { return code; } };

const W = 900; const H = 440;
export function WorldMap({ countries }) {
  const [hover, setHover] = useState(null);
  const { shapes, path } = useMemo(() => {
    const fc = feature(world, world.objects.countries);
    const projection = geoEqualEarth().fitSize([W, H], fc);
    return { shapes: fc.features, path: geoPath(projection) };
  }, []);
  const byName = useMemo(() => {
    const m = new Map();
    for (const c of countries) { m.set(ALIAS[c.country] ?? countryName(c.country), c); m.set(countryName(c.country), c); }
    return m;
  }, [countries]);
  const max = Math.max(1, ...countries.map((c) => c.connections));
  const fill = (c) => { if (!c) return '#1f2539'; const t = Math.sqrt(c.connections / max); return `rgba(91,134,255,${0.25 + 0.75 * t})`; };
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Map of countries your programs connected to">
        {shapes.map((f) => {
          const c = byName.get(f.properties.name);
          return <path key={f.id ?? f.properties.name} d={path(f)} fill={fill(c)} stroke={c?.tracker_entities.length ? '#fbbf24' : '#0a0d18'} strokeWidth={c?.tracker_entities.length ? 1.2 : 0.5}
            onMouseEnter={() => setHover(c ? { ...c, name: f.properties.name } : { name: f.properties.name })} onMouseLeave={() => setHover(null)} />;
        })}
      </svg>
      {hover && <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-zinc-700 bg-zinc-900/95 px-3 py-2 text-xs shadow-xl">
        <div className="font-medium text-zinc-100">{hover.name}</div>
        {hover.connections ? <div className="text-zinc-400">{hover.connections} connections · {hover.programs} program{hover.programs > 1 ? 's' : ''}{hover.tracker_entities.length ? ` · trackers: ${hover.tracker_entities.join(', ')}` : ''}</div> : <div className="text-zinc-500">no connections</div>}
      </div>}
    </div>
  );
}

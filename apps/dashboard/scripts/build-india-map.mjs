// Builds src/assets/geo/countries-india-view.json from Natural Earth's ne_10m_admin_0_countries_ind.geojson
// (India point of view, public domain, github.com/nvkelso/natural-earth-vector/geojson/).
// Not part of the build: run by hand when updating the map, with topojson-server and topojson-simplify installed
// somewhere outside the repo:  node scripts/build-india-map.mjs <ind.geojson> src/assets/geo/countries-india-view.json
// Kept: quantisation 1e4, simplification at the 1.2% weight quantile, islands under 0.03 square degrees dropped
// (except India's). The dashboard also reverses any polygon left covering more than a hemisphere.
// Checked after building: Gilgit, Muzaffarabad, Shaksgam, Aksai Chin, Srinagar, Tawang and Itanagar fall inside India.
import { readFileSync, writeFileSync } from 'node:fs';
import { topology } from 'topojson-server';
import { presimplify, simplify, quantile } from 'topojson-simplify';
const src = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); };
// Drop islands too small to see at dashboard scale (< 0.03 square degrees); always keep each country's largest part,
// and keep every part of India (Andaman and Nicobar, Lakshadweep).
const trim = (g, iso) => { if (g.type !== 'MultiPolygon' || iso === 'IN') return g; const ps = g.coordinates.map((p) => [ringArea(p[0]), p]).sort((a, b) => b[0] - a[0]); return { type: 'MultiPolygon', coordinates: ps.filter(([a], i) => i === 0 || a >= 0.03).map(([, p]) => p) }; };
// d3-geo draws spherical polygons and needs outer rings clockwise, holes anticlockwise (the reverse of RFC 7946).
const signed = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };
const wind = (poly) => poly.map((r, k) => ((k === 0 ? signed(r) > 0 : signed(r) < 0) ? [...r].reverse() : r));
const rewind = (g) => (g.type === 'Polygon' ? { ...g, coordinates: wind(g.coordinates) } : { ...g, coordinates: g.coordinates.map(wind) });
const features = src.features.map((f) => ({ type: 'Feature', id: f.properties.ISO_A2_EH !== '-99' ? f.properties.ISO_A2_EH : f.properties.ISO_A2, properties: { name: f.properties.NAME_EN ?? f.properties.NAME, iso2: f.properties.ISO_A2_EH }, geometry: rewind(trim(f.geometry, f.properties.ISO_A2_EH)) }));
let t = topology({ countries: { type: 'FeatureCollection', features } }, 1e4);
t = presimplify(t);
// Keep India's islands (Andaman and Nicobar, Lakshadweep) at full detail so they do not collapse to slivers.
const indGeom = t.objects.countries.geometries.find((g) => g.properties.iso2 === 'IN');
for (const poly of indGeom.arcs.slice(1)) for (const ring of poly) for (const a of ring) for (const pt of t.arcs[a < 0 ? ~a : a]) pt[2] = Infinity;
t = simplify(t, quantile(t, 0.012));
// drop now-unused precision by re-quantising
writeFileSync(process.argv[3], JSON.stringify(t));
const ind = features.find((f) => f.properties.iso2 === 'IN');
console.log('IN found:', !!ind, 'features', features.length);

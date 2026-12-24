import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { santaSeason } from '@/components/map/santa/santaCalendar';
import {
  buildSantaTrip,
  christmasMidnight,
  loadSantaTrip,
  santaAt,
  santaTrail,
  SANTA_CITIES,
  TOTAL_PRESENTS,
} from '@/components/map/santa/santaRoute';

const MIN = 60_000;
const YEARS = [2026, 2027, 2028, 2030, 2035];
const trip = (year: number) => buildSantaTrip(santaSeason(Date.UTC(year, 11, 24, 12))!);

describe('Santa season', () => {
  it('opens on Christmas Eve and closes once he is home, every year', () => {
    for (const year of YEARS) {
      expect(santaSeason(Date.UTC(year, 11, 24) - 1)).toBeNull();
      expect(santaSeason(Date.UTC(year, 11, 24))?.year).toBe(year);
      expect(santaSeason(Date.UTC(year, 11, 25, 11, 59))?.year).toBe(year);
      expect(santaSeason(Date.UTC(year, 11, 25, 12))).toBeNull();
      expect(santaSeason(Date.UTC(year, 6, 1))).toBeNull();
    }
  });
});

describe('Santa files', () => {
  const folder = join(process.cwd(), 'src/components/map/santa');
  const imports = (file: string) =>
    [...readFileSync(join(folder, file), 'utf8').matchAll(/^import (?!type).*?from '(\.\/[^']+)'/gms)].map((m) => m[1]);

  it('keep the city list out of what loads all year', () => {
    // The map imports SantaSeason in every season; anything it imports outright ships with it.
    expect(imports('SantaSeason.tsx')).toEqual(['./santaCalendar']);
    expect(imports('santaCalendar.ts')).toEqual([]);
    expect(readdirSync(folder)).toContain('santaRoute.ts');
  });

  it('say the same things in every language', () => {
    const santa = (locale: string) =>
      JSON.parse(readFileSync(join(process.cwd(), `src/i18n/translations/${locale}.json`), 'utf8')).santa as Record<string, string>;
    const keys = Object.keys(santa('en')).sort();
    for (const phase of ['waiting', 'flying', 'delivering', 'returning', 'home']) expect(keys).toContain(phase);
    for (const locale of ['es', 'fr', 'zh-CN', 'fa']) {
      expect(Object.keys(santa(locale)).sort(), locale).toEqual(keys);
      for (const [key, text] of Object.entries(santa(locale))) expect(text.trim(), `${locale} ${key}`).not.toBe('');
    }
  });
});

describe('Santa trip', () => {
  it('is the same trip when planned a few cities at a time', async () => {
    const season = santaSeason(Date.UTC(2026, 11, 24, 12))!;
    expect(await loadSantaTrip(season)).toEqual(buildSantaTrip(season));
  });

  it('ends at home, never still delivering', () => {
    const t = trip(2026);
    for (const late of [0, 59_000, 60 * MIN]) {
      const s = santaAt(t, t.home + late);
      expect(s.phase).toBe('home');
      expect(s.delivered).toBe(TOTAL_PRESENTS);
    }
  });

  it('makes every stop once, in the hour after midnight there', () => {
    for (const year of YEARS) {
      const { stops, takeoff, home } = trip(year);
      expect(stops).toHaveLength(SANTA_CITIES.length + 2);
      for (const stop of stops.slice(1, -1)) {
        const city = SANTA_CITIES.find((c) => c[0] === stop.city && c[1] === stop.country)!;
        const late = (stop.arrive - christmasMidnight(year, city[4], city[3])) / MIN;
        expect(late, stop.city).toBeGreaterThanOrEqual(0);
        expect(late, stop.city).toBeLessThan(60);
      }
      expect(stops[1].arrive).toBeGreaterThan(takeoff);
      expect(stops[stops.length - 2].depart).toBeLessThan(home);
      for (let i = 1; i < stops.length; i += 1) {
        expect(stops[i].arrive).toBeGreaterThan(stops[i - 1].depart);
        expect(Math.abs(stops[i].lng - stops[i - 1].lng)).toBeLessThanOrEqual(180);
        expect(stops[i].delivered).toBeGreaterThanOrEqual(stops[i - 1].delivered);
      }
    }
  });

  it('visits every inhabited country and territory', () => {
    const inhabited =
      'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ ' +
      'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM ' +
      'FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM ' +
      'JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO ' +
      'MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT ' +
      'PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL ' +
      'TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW';
    const visited = new Set(SANTA_CITIES.map((c) => c[1]));
    expect(inhabited.split(' ').filter((code) => !visited.has(code))).toEqual([]);
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    for (const code of visited) expect(names.of(code), code).not.toBe(code);
    const t = trip(2026);
    expect(t.stops[t.stops.length - 1].places).toBe(visited.size);
  });

  it('names the next country, not another stop in the same one', () => {
    const t = trip(2026);
    for (let now = t.takeoff; now < t.home; now += 5 * MIN) {
      const s = santaAt(t, now);
      expect(s.nextCountry?.country).not.toBe(s.last.country);
    }
  });

  it('knows the time zones, daylight saving included', () => {
    expect(christmasMidnight(2026, 'America/Denver', -105)).toBe(Date.UTC(2026, 11, 25, 7));
    expect(christmasMidnight(2026, 'Asia/Kolkata', 77)).toBe(Date.UTC(2026, 11, 24, 18, 30));
    expect(christmasMidnight(2026, 'Pacific/Kiritimati', -157)).toBe(Date.UTC(2026, 11, 24, 10));
    expect(christmasMidnight(2026, 'Australia/Sydney', 151)).toBe(Date.UTC(2026, 11, 24, 13));
    expect(christmasMidnight(2026, 'Not/AZone', -105)).toBe(Date.UTC(2026, 11, 25, 7));
  });

  it('moves smoothly from the workshop round the world and back', () => {
    const t = trip(2026);
    expect(santaAt(t, t.opens).phase).toBe('waiting');
    let before = santaAt(t, t.takeoff);
    let presents = 0;
    for (let now = t.takeoff; now < t.home; now += 1000) {
      const s = santaAt(t, now);
      expect(Number.isFinite(s.lat + s.lng + s.heading)).toBe(true);
      const step = Math.hypot(s.lat - before.lat, (((s.lng - before.lng + 540) % 360) - 180) * Math.cos((s.lat * Math.PI) / 180));
      // Half a degree a second is a few pixels on a world view: quick, never a jump.
      expect(step, new Date(now).toISOString()).toBeLessThan(0.5);
      expect(s.delivered).toBeGreaterThanOrEqual(presents);
      presents = s.delivered;
      before = s;
    }
    expect(presents).toBe(TOTAL_PRESENTS);
    expect(santaAt(t, t.home - MIN).phase).toBe('returning');
  });

  it('draws a trail that ends at the sleigh and never cuts across the map', () => {
    const t = trip(2026);
    for (const now of [t.opens, t.takeoff + 5 * MIN, t.takeoff + 600 * MIN, t.home - 10 * MIN]) {
      const lines = santaTrail(t, now).features.filter((f) => f.geometry.type === 'LineString');
      if (now === t.opens) expect(lines).toHaveLength(0);
      for (const f of lines) {
        const c = (f.geometry as GeoJSON.LineString).coordinates;
        for (let i = 1; i < c.length; i += 1) expect(Math.abs(c[i][0] - c[i - 1][0])).toBeLessThan(60);
      }
    }
    const now = t.takeoff + 607 * MIN;
    const line = santaTrail(t, now).features.filter((f) => f.geometry.type === 'LineString').pop()!;
    const end = (line.geometry as GeoJSON.LineString).coordinates.pop()!;
    const s = santaAt(t, now);
    expect(end[1]).toBeCloseTo(s.lat, 3);
  });
});

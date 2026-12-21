/**
 * historical-context.js — Curated Historical World Events Overlay for Person Timelines & Time Machine.
 * Automatically switches to Third Age Middle-earth lore milestones for the Shire demo vault!
 */

export const WORLD_HISTORY_EVENTS = [
  { year: 1776, title: 'U.S. Declaration of Independence', region: 'USA' },
  { year: 1803, title: 'Louisiana Purchase doubles the United States', region: 'USA' },
  { year: 1845, title: 'Great Famine begins in Ireland (An Gorta Mór)', region: 'Ireland' },
  { year: 1861, title: 'American Civil War begins (1861–1865)', region: 'USA' },
  { year: 1869, title: 'First Transcontinental Railroad completed', region: 'USA' },
  { year: 1871, title: 'Great Chicago Fire & rebuilding of Chicago', region: 'USA' },
  { year: 1876, title: 'First telephone call by Alexander Graham Bell', region: 'World' },
  { year: 1886, title: 'Statue of Liberty dedicated in New York Harbor', region: 'USA' },
  { year: 1893, title: 'World’s Columbian Exposition opens in Chicago', region: 'USA' },
  { year: 1903, title: 'Wright Brothers achieve first powered flight', region: 'World' },
  { year: 1912, title: 'RMS Titanic sinks in the North Atlantic', region: 'World' },
  { year: 1914, title: 'World War I begins in Europe (1914–1918)', region: 'World' },
  { year: 1918, title: '1918 Influenza Pandemic & WWI Armistice', region: 'World' },
  { year: 1920, title: '19th Amendment guarantees U.S. women’s right to vote', region: 'USA' },
  { year: 1927, title: 'Charles Lindbergh flies solo nonstop across the Atlantic', region: 'World' },
  { year: 1929, title: 'Wall Street Crash & start of the Great Depression', region: 'World' },
  { year: 1939, title: 'World War II begins in Europe (1939–1945)', region: 'World' },
  { year: 1941, title: 'Attack on Pearl Harbor; U.S. enters World War II', region: 'USA' },
  { year: 1945, title: 'World War II ends; United Nations founded', region: 'World' },
  { year: 1953, title: 'DNA double helix structure discovered', region: 'Science' },
  { year: 1963, title: 'March on Washington & Civil Rights Movement milestone', region: 'USA' },
  { year: 1969, title: 'Apollo 11 lands the first humans on the Moon', region: 'Space' },
  { year: 1977, title: 'Voyager probes launch & first personal computers arrive', region: 'Tech' },
  { year: 1989, title: 'Fall of the Berlin Wall & invention of the World Wide Web', region: 'World' },
  { year: 2001, title: 'September 11 attacks reshape modern travel & history', region: 'USA' },
  { year: 2007, title: 'First iPhone introduces the modern smartphone era', region: 'Tech' },
  { year: 2020, title: 'Global COVID-19 Pandemic transforms work and daily life', region: 'World' },
];

export const SHIRE_HISTORY_EVENTS = [
  { year: 2890, title: 'Birth of Bilbo Baggins in the Shire (T.A. 2890)', region: 'The Shire' },
  { year: 2941, title: 'Quest of Erebor & Battle of Five Armies; Bilbo finds the One Ring', region: 'Middle-earth' },
  { year: 3001, title: 'Bilbo’s 111th Long-Expected Party at Bag End', region: 'The Shire' },
  { year: 3018, title: 'Fellowship of the Ring departs Rivendell', region: 'Middle-earth' },
  { year: 3019, title: 'War of the Ring ends; Scouring of the Shire & Coronation of King Elessar', region: 'Middle-earth' },
  { year: 3021, title: 'Ring-bearers sail West from the Grey Havens; Fourth Age begins', region: 'Middle-earth' },
];

export function isFictionalShireTree(tree) {
  if (!tree) return false;
  const name = String(tree.meta?.treeName || tree.manifest?.vaultId || '').toLowerCase();
  if (name.includes('shire') || name.includes('baggins') || name.includes('hobbit')) return true;
  for (const p of tree.individuals.values()) {
    const yr = p.birth?.date?.year;
    if (yr && yr > 2500) return true;
    break;
  }
  return false;
}

export function getHistoricalContextForSpan(startYear, endYear, { isShire = false } = {}) {
  if (!Number.isFinite(startYear)) return [];
  const hi = Number.isFinite(endYear) ? endYear : Math.min(new Date().getFullYear(), startYear + 95);
  const catalog = isShire ? SHIRE_HISTORY_EVENTS : WORLD_HISTORY_EVENTS;
  const shift = (isShire && startYear < 2000) ? 1600 : 0;
  return catalog
    .filter(ev => ev.year >= startYear + shift && ev.year <= hi + shift)
    .map(ev => (shift ? { ...ev, year: ev.year - shift, displayYear: `S.R. ${ev.year - shift}` } : ev));
}

export function getHistoricalContextForYear(year, { isShire = false } = {}) {
  if (!Number.isFinite(year)) return null;
  const catalog = isShire ? SHIRE_HISTORY_EVENTS : WORLD_HISTORY_EVENTS;
  const shift = (isShire && year < 2000) ? 1600 : 0;
  const target = year + shift;
  let nearest = null;
  let bestDist = 4;
  for (const ev of catalog) {
    const d = Math.abs(ev.year - target);
    if (d <= bestDist) {
      bestDist = d;
      nearest = ev;
    }
  }
  return (nearest && shift) ? { ...nearest, year: nearest.year - shift, displayYear: `S.R. ${nearest.year - shift}` } : nearest;
}

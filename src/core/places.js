/**
 * places.js — Place normalization, country/US-state inference, and crisp inline
 * vector SVG flags so exported SVG/PNG/PDF posters never depend on OS emoji fonts.
 */

const US_STATES = {
  alabama: 'Alabama', al: 'Alabama',
  alaska: 'Alaska', ak: 'Alaska',
  arizona: 'Arizona', az: 'Arizona',
  arkansas: 'Arkansas', ar: 'Arkansas',
  california: 'California', ca: 'California',
  colorado: 'Colorado', co: 'Colorado',
  connecticut: 'Connecticut', ct: 'Connecticut',
  delaware: 'Delaware', de: 'Delaware',
  florida: 'Florida', fl: 'Florida',
  georgia: 'Georgia', ga: 'Georgia',
  hawaii: 'Hawaii', hi: 'Hawaii',
  idaho: 'Idaho', id: 'Idaho',
  illinois: 'Illinois', il: 'Illinois',
  indiana: 'Indiana', in: 'Indiana',
  iowa: 'Iowa', ia: 'Iowa',
  kansas: 'Kansas', ks: 'Kansas',
  kentucky: 'Kentucky', ky: 'Kentucky',
  louisiana: 'Louisiana', la: 'Louisiana',
  maine: 'Maine', me: 'Maine',
  maryland: 'Maryland', md: 'Maryland',
  massachusetts: 'Massachusetts', ma: 'Massachusetts',
  michigan: 'Michigan', mi: 'Michigan',
  minnesota: 'Minnesota', mn: 'Minnesota',
  mississippi: 'Mississippi', ms: 'Mississippi',
  missouri: 'Missouri', mo: 'Missouri',
  montana: 'Montana', mt: 'Montana',
  nebraska: 'Nebraska', ne: 'Nebraska',
  nevada: 'Nevada', nv: 'Nevada',
  'new hampshire': 'New Hampshire', nh: 'New Hampshire',
  'new jersey': 'New Jersey', nj: 'New Jersey',
  'new mexico': 'New Mexico', nm: 'New Mexico',
  'new york': 'New York', ny: 'New York',
  'north carolina': 'North Carolina', nc: 'North Carolina',
  'north dakota': 'North Dakota', nd: 'North Dakota',
  ohio: 'Ohio', oh: 'Ohio',
  oklahoma: 'Oklahoma', ok: 'Oklahoma',
  oregon: 'Oregon', or: 'Oregon',
  pennsylvania: 'Pennsylvania', pa: 'Pennsylvania',
  'rhode island': 'Rhode Island', ri: 'Rhode Island',
  'south carolina': 'South Carolina', sc: 'South Carolina',
  'south dakota': 'South Dakota', sd: 'South Dakota',
  tennessee: 'Tennessee', tn: 'Tennessee',
  texas: 'Texas', tx: 'Texas',
  utah: 'Utah', ut: 'Utah',
  vermont: 'Vermont', vt: 'Vermont',
  virginia: 'Virginia', va: 'Virginia',
  washington: 'Washington', wa: 'Washington',
  'west virginia': 'West Virginia', wv: 'West Virginia',
  wisconsin: 'Wisconsin', wi: 'Wisconsin',
  wyoming: 'Wyoming', wy: 'Wyoming',
  'district of columbia': 'District of Columbia', dc: 'District of Columbia',
};

const US_CITIES_FALLBACK = new Set([
  'chicago', 'elkhart', 'south bend', 'indianapolis', 'detroit', 'milwaukee',
  'philadelphia', 'pittsburgh', 'boston', 'brooklyn', 'manhattan', 'cleveland',
  'cincinnati', 'st louis', 'st. louis', 'denver', 'phoenix', 'orlando', 'tampa',
]);

const COUNTRY_RULES = [
  { code: 'SHIRE', name: 'The Shire', patterns: ['the shire', 'hobbiton', 'tuckborough', 'buckland', 'brandy hall', 'bywater', 'michel delving', 'westfarthing', 'eastfarthing', 'bag end', 'greenholm', 'scary', 'undertowers'] },
  { code: 'GONDOR', name: 'Gondor & Arnor', patterns: ['gondor', 'minas tirith', 'arnor', 'rivendell', 'rohan', 'edoras', 'middle-earth', 'bree', 'lothlorien'] },
  { code: 'IE', name: 'Ireland', patterns: ['ireland', 'eire', 'éire', 'co. cork', 'county cork', 'co. kerry', 'county kerry', 'co. mayo', 'co. galway', 'co. clare', 'dublin', 'limerick', 'tipperary', 'kilkenny', 'waterford', 'donegal', 'sligo', 'belfast', 'antrim', 'armagh', 'tyrone', 'cavan', 'monaghan', 'meath', 'wexford', 'wicklow', 'kildare', 'offaly', 'roscommon', 'leitrim', 'longford', 'carlow', 'laois', 'louth'] },
  { code: 'DE', name: 'Germany', patterns: ['germany', 'deutschland', 'prussia', 'preußen', 'preussen', 'bavaria', 'bayern', 'württemberg', 'wurttemberg', 'baden', 'hesse', 'hessen', 'saxony', 'sachsen', 'hannover', 'hanover', 'westphalia', 'westfalen', 'rhineland', 'rheinland', 'pomerania', 'silesia', 'alsace', 'palatinate', 'pfalz', 'mecklenburg', 'holstein', 'oldenburg', 'thuringia', 'brandenburg'] },
  { code: 'SCT', name: 'Scotland', patterns: ['scotland', 'edinburgh', 'glasgow', 'aberdeen', 'ayrshire', 'lanarkshire', 'fife', 'perthshire', 'inverness', 'midlothian'] },
  { code: 'ENG', name: 'England', patterns: ['england', 'london', 'yorkshire', 'lancashire', 'kent', 'devon', 'cornwall', 'sussex', 'essex', 'surrey', 'cheshire', 'somerset', 'dorset', 'norfolk', 'suffolk', 'warwickshire', 'staffordshire', 'derbyshire', 'lincolnshire', 'nottinghamshire', 'gloucestershire', 'hampshire', 'midlands', 'liverpool', 'manchester', 'birmingham', 'bristol'] },
  { code: 'WLS', name: 'Wales', patterns: ['wales', 'cardiff', 'glamorgan', 'carmarthen', 'pembrokeshire', 'monmouthshire'] },
  { code: 'GB', name: 'United Kingdom', patterns: ['united kingdom', 'great britain', 'britain', 'u.k.'] },
  { code: 'CA', name: 'Canada', patterns: ['canada', 'ontario', 'quebec', 'québec', 'nova scotia', 'new brunswick', 'manitoba', 'saskatchewan', 'alberta', 'british columbia', 'newfoundland', 'prince edward island'] },
  { code: 'FR', name: 'France', patterns: ['france', 'paris', 'normandy', 'brittany', 'lorraine', 'burgundy', 'provence'] },
  { code: 'IT', name: 'Italy', patterns: ['italy', 'italia', 'sicily', 'sicilia', 'calabria', 'napoli', 'naples', 'rome', 'roma', 'milano', 'milan', 'venice', 'tuscany', 'campania', 'abruzzo'] },
  { code: 'PL', name: 'Poland', patterns: ['poland', 'polska', 'warsaw', 'krakow', 'kraków', 'galicia', 'posen', 'poznan', 'gdansk'] },
  { code: 'NL', name: 'Netherlands', patterns: ['netherlands', 'holland', 'amsterdam', 'rotterdam', 'utrecht', 'friesland', 'gelderland'] },
  { code: 'SE', name: 'Sweden', patterns: ['sweden', 'sverige', 'stockholm', 'gothenburg', 'småland', 'skåne'] },
  { code: 'NO', name: 'Norway', patterns: ['norway', 'norge', 'oslo', 'bergen', 'trondheim'] },
  { code: 'CH', name: 'Switzerland', patterns: ['switzerland', 'schweiz', 'suisse', 'zurich', 'zürich', 'bern', 'basel', 'geneva'] },
  { code: 'AT', name: 'Austria', patterns: ['austria', 'österreich', 'osterreich', 'vienna', 'wien', 'bohemia', 'austro-hungary'] },
  { code: 'MX', name: 'Mexico', patterns: ['mexico', 'méxico', 'jalisco', 'chihuahua', 'sonora', 'guanajuato'] },
];

export function detectPlaceOrigin(placeStr) {
  if (!placeStr || typeof placeStr !== 'string') {
    return { countryCode: null, countryName: null, state: null, cleanPlace: '' };
  }
  const cleanPlace = placeStr.replace(/\s+/g, ' ').trim();
  const lower = cleanPlace.toLowerCase();

  // Check explicit non-US / fantasy countries first (so e.g. "Ireland" or "The Shire" wins cleanly)
  for (const rule of COUNTRY_RULES) {
    for (const pat of rule.patterns) {
      if (pat.length <= 3) continue;
      const idx = lower.indexOf(pat);
      if (idx !== -1) {
        // Guard against "New England" matching England!
        if (pat === 'england' && lower.includes('new england')) continue;
        // Guard against "New South Wales"
        if (pat === 'wales' && lower.includes('south wales')) continue;
        // Guard against "Westmoreland" / "Cumberland" etc. — require word boundary
        const before = idx === 0 ? ' ' : lower[idx - 1];
        const after = idx + pat.length >= lower.length ? ' ' : lower[idx + pat.length];
        if (/[a-z]/.test(before) || /[a-z]/.test(after)) continue;
        return { countryCode: rule.code, countryName: rule.name, state: null, cleanPlace };
      }
    }
  }

  // Split comma-separated tokens to detect USA & US State cleanly
  const tokens = cleanPlace.split(',').map(t => t.trim()).filter(Boolean);
  let detectedState = null;
  let isUSA = /\b(usa|u\.s\.a\.|united states|united states of america)\b/i.test(cleanPlace);

  for (let i = tokens.length - 1; i >= 0; i--) {
    const rawTok = tokens[i]
      .replace(/\b(usa|u\.s\.a\.|united states of america|united states)\b/gi, '')
      .replace(/^issued in:\s*/i, '')
      .replace(/\d{5}(-\d{4})?/g, '')
      .trim()
      .toLowerCase();
    if (!rawTok) continue;
    if (US_STATES[rawTok]) {
      detectedState = US_STATES[rawTok];
      isUSA = true;
      break;
    }
    if (US_CITIES_FALLBACK.has(rawTok)) {
      isUSA = true;
    }
  }

  // Also check "Illinois USA" or "Rhode Island USA" in the last token
  if (!detectedState && tokens.length > 0) {
    const tail = tokens[tokens.length - 1].toLowerCase();
    for (const [key, fullState] of Object.entries(US_STATES)) {
      if (key.length > 2 && new RegExp(`\\b${key}\\b`, 'i').test(tail)) {
        detectedState = fullState;
        isUSA = true;
        break;
      }
    }
  }

  if (isUSA || detectedState) {
    return { countryCode: 'US', countryName: 'United States', state: detectedState, cleanPlace };
  }

  return { countryCode: null, countryName: null, state: null, cleanPlace };
}

/**
 * Shortens verbose Ancestry places for compact tree cards (e.g., "Chicago, Cook County, Illinois, USA" -> "Chicago, IL")
 */
export function compactPlace(placeStr, maxLen = 30) {
  if (!placeStr) return '';
  let s = placeStr
    .replace(/,?\s*United States of America/gi, '')
    .replace(/,?\s*United States/gi, '')
    .replace(/,?\s*\bUSA\b/gi, '')
    .replace(/\s+County\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/,\s*,/g, ',')
    .replace(/^[,\s]+|[,\s]+$/g, '');

  const parts = s.split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length >= 3) {
    s = `${parts[0]}, ${parts[parts.length - 1]}`;
  }
  if (s.length > maxLen) {
    return s.slice(0, maxLen - 1).trimEnd() + '…';
  }
  return s;
}

/**
 * Renders crisp inline SVG mini flags (width=w, height=h) at (x, y) inside any SVG.
 * Uses pure geometric vector shapes so SVG/PNG/PDF exports look museum-sharp everywhere.
 */
export function renderSvgFlag(code, x, y, w = 22, h = 14) {
  if (!code) return '';
  const r = 1.8;
  const clipId = `fc_${code}_${Math.round(x)}_${Math.round(y)}`;
  let shapes = '';

  switch (code) {
    case 'IE':
      shapes = `
        <rect x="${x}" y="${y}" width="${(w / 3).toFixed(2)}" height="${h}" fill="#169B62"/>
        <rect x="${(x + w / 3).toFixed(2)}" y="${y}" width="${(w / 3).toFixed(2)}" height="${h}" fill="#FFFFFF"/>
        <rect x="${(x + (2 * w) / 3).toFixed(2)}" y="${y}" width="${(w / 3 + 0.2).toFixed(2)}" height="${h}" fill="#FF883E"/>
      `;
      break;
    case 'DE':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${(h / 3).toFixed(2)}" fill="#161616"/>
        <rect x="${x}" y="${(y + h / 3).toFixed(2)}" width="${w}" height="${(h / 3).toFixed(2)}" fill="#DD0000"/>
        <rect x="${x}" y="${(y + (2 * h) / 3).toFixed(2)}" width="${w}" height="${(h / 3 + 0.2).toFixed(2)}" fill="#FFCE00"/>
      `;
      break;
    case 'US': {
      const stripeH = h / 7;
      let stripes = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#FFFFFF"/>`;
      for (let i = 0; i < 7; i += 2) {
        stripes += `<rect x="${x}" y="${(y + i * stripeH).toFixed(2)}" width="${w}" height="${(stripeH + 0.1).toFixed(2)}" fill="#B22234"/>`;
      }
      const cw = w * 0.44;
      const ch = h * 0.56;
      stripes += `<rect x="${x}" y="${y}" width="${cw.toFixed(2)}" height="${ch.toFixed(2)}" fill="#3C3B6E"/>`;
      // Tiny clean star dots
      for (let sr = 0; sr < 3; sr++) {
        for (let sc = 0; sc < 4; sc++) {
          stripes += `<circle cx="${(x + (sc + 0.6) * (cw / 4.2)).toFixed(2)}" cy="${(y + (sr + 0.6) * (ch / 3.2)).toFixed(2)}" r="0.55" fill="#FFFFFF"/>`;
        }
      }
      shapes = stripes;
      break;
    }
    case 'ENG':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#FFFFFF"/>
        <rect x="${(x + w * 0.42).toFixed(2)}" y="${y}" width="${(w * 0.16).toFixed(2)}" height="${h}" fill="#CE1124"/>
        <rect x="${x}" y="${(y + h * 0.40).toFixed(2)}" width="${w}" height="${(h * 0.20).toFixed(2)}" fill="#CE1124"/>
      `;
      break;
    case 'SCT':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#005EB8"/>
        <line x1="${x}" y1="${y}" x2="${x + w}" y2="${y + h}" stroke="#FFFFFF" stroke-width="2.2"/>
        <line x1="${x + w}" y1="${y}" x2="${x}" y2="${y + h}" stroke="#FFFFFF" stroke-width="2.2"/>
      `;
      break;
    case 'WLS':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${(h / 2).toFixed(2)}" fill="#FFFFFF"/>
        <rect x="${x}" y="${(y + h / 2).toFixed(2)}" width="${w}" height="${(h / 2).toFixed(2)}" fill="#00AB39"/>
        <circle cx="${(x + w / 2).toFixed(2)}" cy="${(y + h / 2).toFixed(2)}" r="${(h * 0.25).toFixed(2)}" fill="#D30731"/>
      `;
      break;
    case 'GB':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#012169"/>
        <line x1="${x}" y1="${y}" x2="${x + w}" y2="${y + h}" stroke="#FFFFFF" stroke-width="2.4"/>
        <line x1="${x + w}" y1="${y}" x2="${x}" y2="${y + h}" stroke="#FFFFFF" stroke-width="2.4"/>
        <line x1="${x}" y1="${y}" x2="${x + w}" y2="${y + h}" stroke="#C8102E" stroke-width="1"/>
        <line x1="${x + w}" y1="${y}" x2="${x}" y2="${y + h}" stroke="#C8102E" stroke-width="1"/>
        <rect x="${(x + w * 0.39).toFixed(2)}" y="${y}" width="${(w * 0.22).toFixed(2)}" height="${h}" fill="#FFFFFF"/>
        <rect x="${x}" y="${(y + h * 0.36).toFixed(2)}" width="${w}" height="${(h * 0.28).toFixed(2)}" fill="#FFFFFF"/>
        <rect x="${(x + w * 0.43).toFixed(2)}" y="${y}" width="${(w * 0.14).toFixed(2)}" height="${h}" fill="#C8102E"/>
        <rect x="${x}" y="${(y + h * 0.42).toFixed(2)}" width="${w}" height="${(h * 0.16).toFixed(2)}" fill="#C8102E"/>
      `;
      break;
    case 'CA':
      shapes = `
        <rect x="${x}" y="${y}" width="${(w * 0.27).toFixed(2)}" height="${h}" fill="#D80621"/>
        <rect x="${(x + w * 0.27).toFixed(2)}" y="${y}" width="${(w * 0.46).toFixed(2)}" height="${h}" fill="#FFFFFF"/>
        <rect x="${(x + w * 0.73).toFixed(2)}" y="${y}" width="${(w * 0.27).toFixed(2)}" height="${h}" fill="#D80621"/>
        <polygon points="${x + w * 0.5},${y + h * 0.2} ${x + w * 0.58},${y + h * 0.55} ${x + w * 0.5},${y + h * 0.8} ${x + w * 0.42},${y + h * 0.55}" fill="#D80621"/>
      `;
      break;
    case 'FR':
      shapes = `
        <rect x="${x}" y="${y}" width="${(w / 3).toFixed(2)}" height="${h}" fill="#002395"/>
        <rect x="${(x + w / 3).toFixed(2)}" y="${y}" width="${(w / 3).toFixed(2)}" height="${h}" fill="#FFFFFF"/>
        <rect x="${(x + (2 * w) / 3).toFixed(2)}" y="${y}" width="${(w / 3 + 0.2).toFixed(2)}" height="${h}" fill="#ED2939"/>
      `;
      break;
    case 'IT':
      shapes = `
        <rect x="${x}" y="${y}" width="${(w / 3).toFixed(2)}" height="${h}" fill="#009246"/>
        <rect x="${(x + w / 3).toFixed(2)}" y="${y}" width="${(w / 3).toFixed(2)}" height="${h}" fill="#FFFFFF"/>
        <rect x="${(x + (2 * w) / 3).toFixed(2)}" y="${y}" width="${(w / 3 + 0.2).toFixed(2)}" height="${h}" fill="#CE2B37"/>
      `;
      break;
    case 'PL':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${(h / 2).toFixed(2)}" fill="#FFFFFF"/>
        <rect x="${x}" y="${(y + h / 2).toFixed(2)}" width="${w}" height="${(h / 2).toFixed(2)}" fill="#DC143C"/>
      `;
      break;
    case 'NL':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${(h / 3).toFixed(2)}" fill="#AE1C28"/>
        <rect x="${x}" y="${(y + h / 3).toFixed(2)}" width="${w}" height="${(h / 3).toFixed(2)}" fill="#FFFFFF"/>
        <rect x="${x}" y="${(y + (2 * h) / 3).toFixed(2)}" width="${w}" height="${(h / 3 + 0.2).toFixed(2)}" fill="#21468B"/>
      `;
      break;
    case 'SE':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#006AA7"/>
        <rect x="${(x + w * 0.30).toFixed(2)}" y="${y}" width="${(w * 0.16).toFixed(2)}" height="${h}" fill="#FECC02"/>
        <rect x="${x}" y="${(y + h * 0.40).toFixed(2)}" width="${w}" height="${(h * 0.20).toFixed(2)}" fill="#FECC02"/>
      `;
      break;
    case 'NO':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#BA0C2F"/>
        <rect x="${(x + w * 0.28).toFixed(2)}" y="${y}" width="${(w * 0.20).toFixed(2)}" height="${h}" fill="#FFFFFF"/>
        <rect x="${x}" y="${(y + h * 0.36).toFixed(2)}" width="${w}" height="${(h * 0.28).toFixed(2)}" fill="#FFFFFF"/>
        <rect x="${(x + w * 0.33).toFixed(2)}" y="${y}" width="${(w * 0.10).toFixed(2)}" height="${h}" fill="#00205B"/>
        <rect x="${x}" y="${(y + h * 0.43).toFixed(2)}" width="${w}" height="${(h * 0.14).toFixed(2)}" fill="#00205B"/>
      `;
      break;
    case 'CH':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#D52B1E"/>
        <rect x="${(x + w * 0.42).toFixed(2)}" y="${(y + h * 0.20).toFixed(2)}" width="${(w * 0.16).toFixed(2)}" height="${(h * 0.60).toFixed(2)}" fill="#FFFFFF"/>
        <rect x="${(x + w * 0.28).toFixed(2)}" y="${(y + h * 0.40).toFixed(2)}" width="${(w * 0.44).toFixed(2)}" height="${(h * 0.20).toFixed(2)}" fill="#FFFFFF"/>
      `;
      break;
    case 'AT':
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${(h / 3).toFixed(2)}" fill="#ED2939"/>
        <rect x="${x}" y="${(y + h / 3).toFixed(2)}" width="${w}" height="${(h / 3).toFixed(2)}" fill="#FFFFFF"/>
        <rect x="${x}" y="${(y + (2 * h) / 3).toFixed(2)}" width="${w}" height="${(h / 3 + 0.2).toFixed(2)}" fill="#ED2939"/>
      `;
      break;
    case 'MX':
      shapes = `
        <rect x="${x}" y="${y}" width="${(w / 3).toFixed(2)}" height="${h}" fill="#006847"/>
        <rect x="${(x + w / 3).toFixed(2)}" y="${y}" width="${(w / 3).toFixed(2)}" height="${h}" fill="#FFFFFF"/>
        <rect x="${(x + (2 * w) / 3).toFixed(2)}" y="${y}" width="${(w / 3 + 0.2).toFixed(2)}" height="${h}" fill="#CE1126"/>
        <circle cx="${(x + w / 2).toFixed(2)}" cy="${(y + h / 2).toFixed(2)}" r="1.5" fill="#7A5230"/>
      `;
      break;
    case 'SHIRE':
      // Tolkien Shire Green & Gold Round Door Banner!
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#2E6B42"/>
        <circle cx="${(x + w / 2).toFixed(2)}" cy="${(y + h / 2).toFixed(2)}" r="${(h * 0.34).toFixed(2)}" fill="#E0B64D"/>
        <circle cx="${(x + w / 2).toFixed(2)}" cy="${(y + h / 2).toFixed(2)}" r="${(h * 0.14).toFixed(2)}" fill="#2E6B42"/>
      `;
      break;
    case 'GONDOR':
      // Deep Gondor Slate & Silver Star Banner
      shapes = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#1E2B3A"/>
        <polygon points="${x + w * 0.5},${y + h * 0.16} ${x + w * 0.56},${y + h * 0.42} ${x + w * 0.72},${y + h * 0.5} ${x + w * 0.56},${y + h * 0.58} ${x + w * 0.5},${y + h * 0.84} ${x + w * 0.44},${y + h * 0.58} ${x + w * 0.28},${y + h * 0.5} ${x + w * 0.44},${y + h * 0.42}" fill="#E6ECF2"/>
      `;
      break;
    default:
      return '';
  }

  return `<g class="svg-flag" data-country="${code}">
    <defs><clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ry="${r}"/></clipPath></defs>
    <g clip-path="url(#${clipId})">${shapes}</g>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ry="${r}" fill="none" stroke="rgba(0,0,0,0.22)" stroke-width="0.6"/>
  </g>`;
}

export function renderInlineFlagHtml(code, width = 20, height = 13) {
  if (!code) return '';
  return `<svg class="inline-flag" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-label="${code}">${renderSvgFlag(code, 0, 0, width, height)}</svg>`;
}

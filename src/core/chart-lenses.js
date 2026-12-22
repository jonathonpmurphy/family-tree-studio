/**
 * chart-lenses.js — Smart Color-Coding Lenses & Heritage Rim Palette for Family Tree Studio.
 *
 * Pure, WCAG-conscious color engines for:
 *  - 'branch'   : Default 4-quadrant family lineage palette
 *  - 'heritage' : Birth country / region heritage mapping (real-world & Middle-earth aware)
 *  - 'gaps'     : Genealogy completeness & research gaps (Complete / Needs Photo or Dates / Brick Wall)
 *  - 'stories'  : Stories, Voice Oral Histories & Media richness heat map
 */

export const VALID_COLOR_LENSES = ['branch', 'heritage', 'gaps', 'stories'];

const HERITAGE_BUCKETS = [
  {
    key: 'ireland',
    label: 'Ireland',
    rx: /\b(ireland|irish|dublin|cork|galway|kerry|clare|limerick|mayo|donegal|tipperary|belfast|ulster|munster|connacht|leinster|co\.\s*[a-z]+)\b/i,
    light: '#CFE6D6',
    dark: '#1D4732',
    accent: '#1E6B45',
  },
  {
    key: 'germany',
    label: 'Germany & Central Europe',
    rx: /\b(germany|german|prussia|bavaria|baden|wurttemberg|hanover|saxony|hesse|austria|switzerland|poland|bohemia|czech|hungary|alsace)\b/i,
    light: '#F3DFB8',
    dark: '#4E3918',
    accent: '#9E6A16',
  },
  {
    key: 'britain',
    label: 'UK & Britain',
    rx: /\b(england|english|scotland|scottish|wales|welsh|united kingdom|great britain|london|yorkshire|lancashire|cornwall|devon|kent|edinburgh|glasgow)\b/i,
    light: '#D2DFEE',
    dark: '#223A54',
    accent: '#2B5B8A',
  },
  {
    key: 'usa',
    label: 'United States',
    rx: /\b(usa|u\.s\.a\.|united states|illinois|colorado|indiana|michigan|ohio|new york|pennsylvania|virginia|california|florida|texas|iowa|wisconsin|minnesota|massachusetts|maryland|new jersey|arizona|oregon|washington|chicago|denver|boston|philadelphia|,\s*(?:IL|CO|IN|MI|OH|NY|PA|VA|CA|FL|TX|IA|WI|MN|MA|MD|NJ|AZ|OR|WA|KY|TN|MO|KS|NE|NC|SC|GA|CT|NH|VT|ME))\b/i,
    light: '#F0D5C8',
    dark: '#522C20',
    accent: '#A94B2B',
  },
  {
    key: 'southern_europe',
    label: 'Italy & Southern Europe',
    rx: /\b(italy|italian|sicily|naples|rome|milan|spain|spanish|portugal|greece|france|french)\b/i,
    light: '#DDE5C5',
    dark: '#354420',
    accent: '#5B7627',
  },
  {
    key: 'nordic_other',
    label: 'Canada, Nordic & Other',
    rx: /\b(canada|ontario|quebec|nova scotia|sweden|norway|denmark|finland|netherlands|dutch|belgium|mexico|australia|new zealand|russia|ukraine)\b/i,
    light: '#DFD4EC',
    dark: '#3C2A52',
    accent: '#684592',
  },
  // Middle-earth / Shire Demo regions
  {
    key: 'shire_west',
    label: 'Hobbiton & Westfarthing',
    rx: /\b(hobbiton|bag end|bywater|michel delving|tuckborough|westfarthing|greenholm|overhill)\b/i,
    light: '#CFE6D6',
    dark: '#1D4732',
    accent: '#1E6B45',
  },
  {
    key: 'shire_east',
    label: 'Buckland & Eastfarthing',
    rx: /\b(buckland|brandy hall|stock|budgeford|woodhall|eastfarthing|crickhollow|marish)\b/i,
    light: '#D2DFEE',
    dark: '#223A54',
    accent: '#2B5B8A',
  },
  {
    key: 'shire_other',
    label: 'The Shire & Wider Middle-earth',
    rx: /\b(shire|bree|rivendell|gondor|rohan|southfarthing|northfarthing|longbottom|hardbottle|scary|whitwell)\b/i,
    light: '#F3DFB8',
    dark: '#4E3918',
    accent: '#9E6A16',
  },
];

const UNKNOWN_HERITAGE = {
  key: 'unknown',
  label: 'Origin Unknown',
  light: '#E9E3D7',
  dark: '#2B2B2E',
  accent: '#7D7465',
};

/**
 * Classifies a person's primary birth/origin place into a Heritage color bucket.
 */
export function getHeritageOrigin(person) {
  if (!person) return UNKNOWN_HERITAGE;
  const place = String(
    person.birth?.place ||
    person.events?.find(e => e.tag === 'BIRT' && e.place)?.place ||
    person.events?.find(e => e.place)?.place ||
    ''
  ).trim();
  if (!place) return UNKNOWN_HERITAGE;
  for (const b of HERITAGE_BUCKETS) {
    if (b.rx.test(place)) return b;
  }
  return {
    key: 'other_known',
    label: 'Other Region',
    light: '#DFD4EC',
    dark: '#3C2A52',
    accent: '#684592',
  };
}

/**
 * Evaluates genealogy completeness for the Research Gaps lens.
 * Returns { tier: 'complete' | 'partial' | 'sparse', missing: string[], score: number }
 */
export function evaluateResearchCompleteness(person, { maskLiving = false } = {}) {
  if (!person) return { tier: 'sparse', missing: ['record'], score: 0 };
  const missing = [];
  const hasPhoto = Boolean(person.photoDataUrl || person.portraitDataUrl);
  const hasBirthYear = Boolean(person.birthYear || person.birth?.date);
  const hasBirthPlace = Boolean(person.birth?.place);
  const hasEndOrLiving = Boolean(person.isLiving || person.deathYear || person.death?.date || person.burial?.place);

  if (!hasPhoto) missing.push('portrait');
  if (!hasBirthYear && !maskLiving) missing.push('birth date');
  if (!hasBirthPlace && !maskLiving) missing.push('birth place');
  if (!hasEndOrLiving && !maskLiving) missing.push('death/burial');

  const score = (hasPhoto ? 1 : 0) + (hasBirthYear ? 1 : 0) + (hasBirthPlace ? 1 : 0) + (hasEndOrLiving ? 1 : 0);
  if (score >= 4 || (maskLiving && person.isLiving && hasPhoto)) {
    return { tier: 'complete', missing, score };
  }
  if (score >= 2) {
    return { tier: 'partial', missing, score };
  }
  return { tier: 'sparse', missing, score };
}

/**
 * Evaluates narrative / oral history / media richness for the Stories & Voices lens.
 * Returns { tier: 'rich' | 'some' | 'none', count: number, hasAudio: boolean }
 */
export function evaluateStoryRichness(person) {
  if (!person) return { tier: 'none', count: 0, hasAudio: false };
  const stories = Array.isArray(person.stories) ? person.stories : [];
  const hasAudio = stories.some(s => Boolean(s?.audioDataUrl || s?.audioPath || s?.transcript));
  const mediaCount = Array.isArray(person.media) ? person.media.length : 0;
  const galleryCount = (Array.isArray(person.gallery) ? person.gallery.length : 0) + mediaCount;
  const worksCount = Array.isArray(person.publications) ? person.publications.length : 0;
  const total = stories.length + galleryCount + worksCount;

  if (hasAudio || stories.length >= 2 || total >= 4) {
    return { tier: 'rich', count: total, hasAudio };
  }
  if (total >= 1 || Boolean(person.notes?.length)) {
    return { tier: 'some', count: total || 1, hasAudio: false };
  }
  return { tier: 'none', count: 0, hasAudio: false };
}

/**
 * Resolves WCAG-accessible wedge fill, accent bar, and bucket label for any person & color lens.
 */
export function resolvePersonLens(person, lens = 'branch', { theme = null, isDark = false, quadrant = 0, maskLiving = false } = {}) {
  const activeLens = VALID_COLOR_LENSES.includes(lens) ? lens : 'branch';
  if (!person || activeLens === 'branch') {
    const fallbackFill = theme?.fanColors?.[Math.min(3, Math.max(0, quadrant))] || (isDark ? '#2B3A35' : '#DCE7DE');
    return {
      lens: 'branch',
      fill: fallbackFill,
      accent: theme?.accentGold || '#B68938',
      bucketKey: `q${quadrant}`,
      bucketLabel: 'Family Branch',
      detail: '',
    };
  }

  if (activeLens === 'heritage') {
    const h = getHeritageOrigin(person);
    return {
      lens: 'heritage',
      fill: isDark ? h.dark : h.light,
      accent: h.accent,
      bucketKey: h.key,
      bucketLabel: h.label,
      detail: h.label,
    };
  }

  if (activeLens === 'gaps') {
    const res = evaluateResearchCompleteness(person, { maskLiving });
    if (res.tier === 'complete') {
      return {
        lens: 'gaps',
        fill: isDark ? '#1D4433' : '#CFE6D6',
        accent: '#1E6B45',
        bucketKey: 'complete',
        bucketLabel: 'Complete Record',
        detail: 'Portrait & vitals verified',
      };
    }
    if (res.tier === 'partial') {
      return {
        lens: 'gaps',
        fill: isDark ? '#543D17' : '#F6DFB1',
        accent: '#B57310',
        bucketKey: 'partial',
        bucketLabel: 'Needs Photo / Details',
        detail: res.missing.length ? `Missing: ${res.missing.join(', ')}` : 'Partial vitals',
      };
    }
    return {
      lens: 'gaps',
      fill: isDark ? '#5A2622' : '#F2C7BF',
      accent: '#B23A2A',
      bucketKey: 'sparse',
      bucketLabel: 'Research Gap',
      detail: res.missing.length ? `Missing: ${res.missing.join(', ')}` : 'Sparse record',
    };
  }

  // 'stories' lens
  const sr = evaluateStoryRichness(person);
  if (sr.tier === 'rich') {
    return {
      lens: 'stories',
      fill: isDark ? '#4B2858' : '#E2CCF0',
      accent: '#7D3CA3',
      bucketKey: 'rich',
      bucketLabel: sr.hasAudio ? 'Voice & Rich Stories' : 'Rich Stories & Media',
      detail: `${sr.count} stories/media`,
    };
  }
  if (sr.tier === 'some') {
    return {
      lens: 'stories',
      fill: isDark ? '#1B464A' : '#CAE5E7',
      accent: '#1E757D',
      bucketKey: 'some',
      bucketLabel: 'Has Notes / Photos',
      detail: `${sr.count} item(s)`,
    };
  }
  return {
    lens: 'stories',
    fill: isDark ? '#2B2B2E' : '#EAE4D8',
    accent: '#8B8273',
    bucketKey: 'none',
    bucketLabel: 'Awaiting Stories',
    detail: 'Invite a memory',
  };
}

/**
 * Returns compact legend entries for SVG / UI overlays whenever a non-default lens is active.
 */
export function getLensLegend(lens = 'branch', { isDark = false, isShire = false } = {}) {
  if (lens === 'branch') return [];
  if (lens === 'gaps') {
    return [
      { key: 'complete', label: 'Complete', fill: isDark ? '#1D4433' : '#CFE6D6', accent: '#1E6B45' },
      { key: 'partial', label: 'Needs Photo/Dates', fill: isDark ? '#543D17' : '#F6DFB1', accent: '#B57310' },
      { key: 'sparse', label: 'Research Gap', fill: isDark ? '#5A2622' : '#F2C7BF', accent: '#B23A2A' },
    ];
  }
  if (lens === 'stories') {
    return [
      { key: 'rich', label: 'Voices & Rich Stories', fill: isDark ? '#4B2858' : '#E2CCF0', accent: '#7D3CA3' },
      { key: 'some', label: 'Has Notes/Media', fill: isDark ? '#1B464A' : '#CAE5E7', accent: '#1E757D' },
      { key: 'none', label: 'Needs a Story', fill: isDark ? '#2B2B2E' : '#EAE4D8', accent: '#8B8273' },
    ];
  }
  if (lens === 'heritage') {
    const picked = isShire
      ? HERITAGE_BUCKETS.filter(b => b.key.startsWith('shire_'))
      : HERITAGE_BUCKETS.filter(b => !b.key.startsWith('shire_')).slice(0, 5);
    return [
      ...picked.map(b => ({ key: b.key, label: b.label, fill: isDark ? b.dark : b.light, accent: b.accent })),
      { key: UNKNOWN_HERITAGE.key, label: 'Unknown', fill: isDark ? UNKNOWN_HERITAGE.dark : UNKNOWN_HERITAGE.light, accent: UNKNOWN_HERITAGE.accent },
    ];
  }
  return [];
}

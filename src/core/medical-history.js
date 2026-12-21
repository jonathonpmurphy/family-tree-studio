/**
 * medical-history.js — 100% Local Clinical Family Medical History Card Generator.
 * Deterministic biological pedigree traversal (Self, Siblings, Parents, 4 Grandparents,
 * 8 Great-Grandparents) summarizing ages, recorded causes of death (`2 CAUS` / notes),
 * and recurring hereditary health signals for doctor visits & intake forms.
 */

import { getParentPair, getSiblings, displayName } from './gedcom-parser.js';
import { computeAgeAtDate } from './analytics.js';

export const CLINICAL_CONDITIONS = [
  {
    key: 'cardiac',
    label: 'Heart / Cardiovascular',
    pattern: /\b(heart\s*attack|myocardial\s*infarction|coronary|cardiac|cardiovascular|heart\s*disease|heart\s*failure|stent|bypass|angina|arrhythmia|atrial\s*fib|a-?fib|congestive\s*heart|lipoprotein|lp\(a\)|cholesterol|arteriosclerosis|atherosclerosis|aneurysm|valve)\b/i,
  },
  {
    key: 'hypertension',
    label: 'High Blood Pressure',
    pattern: /\b(hypertension|high\s*blood\s*pressure)\b/i,
  },
  {
    key: 'stroke',
    label: 'Stroke / Cerebrovascular',
    pattern: /\b(stroke|cerebrovascular|cerebral\s*hemorrhage|brain\s*hemorrhage|apoplexy|tia\b)\b/i,
  },
  {
    key: 'cancer',
    label: 'Cancer / Oncology',
    pattern: /\b(cancer|carcinoma|melanoma|leukemia|lymphoma|sarcoma|tumor|tumour|malignan\w+|oncology|mesothelioma)\b/i,
  },
  {
    key: 'diabetes',
    label: 'Diabetes / Metabolic',
    pattern: /\b(diabetes|diabetic|type\s*[12]\s*diabetes|insulin|hypoglycemia|metabolic)\b/i,
  },
  {
    key: 'respiratory',
    label: 'Lung / Respiratory',
    pattern: /\b(pneumonia|copd|emphysema|asthma|tuberculosis|consumption|pulmonary|respiratory\s*failure|bronchitis|lung\s*disease)\b/i,
  },
  {
    key: 'neuro',
    label: 'Neurological / Memory',
    pattern: /\b(alzheimer|dementia|parkinson|epilepsy|seizure|multiple\s*sclerosis|als\b|huntington)\b/i,
  },
  {
    key: 'renal',
    label: 'Kidney / Liver',
    pattern: /\b(kidney|renal|nephritis|bright'?s\s*disease|liver|cirrhosis|hepatitis)\b/i,
  },
  {
    key: 'thyroid',
    label: 'Thyroid / Autoimmune',
    pattern: /\b(thyroid|hypothyroid|hyperthyroid|graves|hashimoto|lupus|rheumatoid|celiac|autoimmune)\b/i,
  },
];

const HEALTH_HINT_RE = /\b(cause\s*of\s*death|died\s*(?:of|from)|medical|health|hospital|surgery|diagnosis|diagnosed|condition|hereditary|genetic|heart|cardiac|stent|cholesterol|lipoprotein|stroke|cancer|diabetes|hypertension|blood\s*pressure|pneumonia|alzheimer|dementia|parkinson|asthma|copd|kidney|renal|thyroid|aneurysm|arthritis|tuberculosis|influenza|sepsis|covid)\b/i;

export function extractHealthSignals(person) {
  if (!person) return { causeOfDeath: '', healthNotes: [], conditions: [] };

  let causeOfDeath = (person.causeOfDeath || person.death?.cause || '').trim();
  const healthNotes = [];
  const seen = new Set();
  const pushNote = (txt) => {
    const clean = String(txt || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    healthNotes.push(clean.slice(0, 220));
  };

  // 1. Check death event notes & explicit CAUS / Medical events
  for (const ev of person.events || []) {
    if (ev.tag === 'CAUS' && (ev.value || ev.cause)) {
      const c = (ev.cause || ev.value || '').trim();
      if (!causeOfDeath) causeOfDeath = c;
      else if (c.toLowerCase() !== causeOfDeath.toLowerCase()) pushNote(`Cause: ${c}`);
    } else if (ev.tag === 'DEAT') {
      if (ev.cause && !causeOfDeath) causeOfDeath = ev.cause.trim();
      for (const n of ev.notes || []) {
        const txt = (n.text || '').trim();
        if (txt && HEALTH_HINT_RE.test(txt)) {
          if (!causeOfDeath && txt.length <= 120) causeOfDeath = txt;
          else pushNote(txt);
        }
      }
    } else if (/medical|health|cause\s*of\s*death|condition|diagnosis/i.test(ev.label || '') || ev.tag === 'HEAL') {
      const combined = [ev.date?.display, ev.value || ev.cause, ...(ev.notes || []).map(n => n.text)].filter(Boolean).join(' — ');
      if (combined) pushNote(combined);
    }
  }

  // 2. Scan person notes for health/cause sentences (keep strictly health-related lines!)
  for (const rawNote of person.notes || []) {
    const sentences = String(rawNote || '').split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
    for (const s of sentences) {
      if (!HEALTH_HINT_RE.test(s)) continue;
      const mDied = s.match(/\b(?:cause\s*of\s*death\s*[:\-]\s*|died\s+(?:of|from)\s+)([^.;\n]{3,90})/i);
      if (mDied && !causeOfDeath) {
        causeOfDeath = mDied[1].trim();
      } else {
        pushNote(s);
      }
    }
  }

  // 3. Scan stories marked medical or containing explicit clinical keywords
  for (const st of person.stories || []) {
    const isMedStory = st.category === 'medical' || /medical|health|heart|cardiac|cause/i.test(st.title || '');
    if (isMedStory && st.body) {
      pushNote(`${st.title ? `${st.title}: ` : ''}${st.body}`);
    }
  }

  // 4. Tag recognized condition categories across cause + healthNotes
  const corpus = [causeOfDeath, ...healthNotes].join(' ');
  const conditions = [];
  for (const cond of CLINICAL_CONDITIONS) {
    if (cond.pattern.test(corpus)) {
      conditions.push({ key: cond.key, label: cond.label });
    }
  }

  return {
    causeOfDeath,
    healthNotes: healthNotes.slice(0, 4),
    conditions,
  };
}

function summarizePersonForCard(person, relation, maskLiving, currentYear) {
  const masked = maskLiving && person.isLiving;
  const name = displayName(person, maskLiving);
  const birthYear = masked ? null : (person.birth?.date?.year ?? null);
  const deathYear = masked ? null : (person.death?.date?.year ?? null);
  const ageAtDeath = !masked && person.death ? computeAgeAtDate(person.birth?.date, person.death?.date) : null;
  const currentAge = !masked && person.isLiving && birthYear && currentYear >= birthYear && (currentYear - birthYear) <= 115
    ? (currentYear - birthYear)
    : null;

  const signals = masked
    ? { causeOfDeath: '', healthNotes: [], conditions: [] }
    : extractHealthSignals(person);

  let ageLabel = 'Age unknown';
  if (masked) {
    ageLabel = 'Living (masked)';
  } else if (person.isLiving) {
    ageLabel = currentAge !== null ? `Living · Age ${currentAge}` : 'Living';
  } else if (ageAtDeath !== null) {
    ageLabel = `Lived ${ageAtDeath} yrs`;
  } else if (birthYear && deathYear && deathYear >= birthYear) {
    ageLabel = `Lived ${deathYear - birthYear} yrs`;
  } else if (deathYear) {
    ageLabel = `Died ${deathYear}`;
  } else {
    ageLabel = 'Deceased';
  }

  const yearsDisplay = masked
    ? 'Living'
    : [birthYear ? `b. ${birthYear}` : '', deathYear ? `d. ${deathYear}` : (person.isLiving ? 'Living' : '')].filter(Boolean).join(' – ');

  return {
    id: person.id,
    relation,
    name,
    sex: person.sex || 'U',
    isLiving: Boolean(person.isLiving),
    birthYear,
    deathYear,
    ageAtDeath,
    currentAge,
    ageLabel,
    yearsDisplay,
    causeOfDeath: signals.causeOfDeath,
    healthNotes: signals.healthNotes,
    conditions: signals.conditions,
    status: person.isLiving
      ? (signals.healthNotes.length > 0 ? 'recorded' : 'living')
      : (signals.causeOfDeath || signals.healthNotes.length > 0 ? 'recorded' : 'missing_cause'),
  };
}

export function buildFamilyMedicalCard(tree, rootId, options = {}) {
  const maskLiving = Boolean(options.maskLiving);
  const currentYear = options.currentYear || new Date().getFullYear();
  const root = tree?.individuals?.get(rootId);
  if (!root) return null;

  const sections = [];
  const allRows = [];

  const addSection = (id, title, rows) => {
    if (rows.length === 0) return;
    sections.push({ id, title, rows });
    allRows.push(...rows);
  };

  // 1. Self & Siblings
  const selfRow = summarizePersonForCard(root, 'Self (Patient)', maskLiving, currentYear);
  const siblings = getSiblings(root, tree.families, tree.individuals);
  const sibRows = siblings.slice(0, 12).map(sib => {
    const role = sib.sex === 'F' ? 'Sister' : sib.sex === 'M' ? 'Brother' : 'Sibling';
    return summarizePersonForCard(sib, role, maskLiving, currentYear);
  });
  addSection('self_siblings', 'Self & Siblings', [selfRow, ...sibRows]);

  // 2. Biological Parents
  const { father, mother } = getParentPair(root, tree.families, tree.individuals);
  const parentRows = [];
  if (father) parentRows.push(summarizePersonForCard(father, 'Father', maskLiving, currentYear));
  if (mother) parentRows.push(summarizePersonForCard(mother, 'Mother', maskLiving, currentYear));
  addSection('parents', 'Parents', parentRows);

  // 3. Biological Grandparents (4)
  const gpRows = [];
  const ggpRows = [];
  const inspectSide = (parent, sideLabel) => {
    if (!parent) return;
    const { father: gf, mother: gm } = getParentPair(parent, tree.families, tree.individuals);
    if (gf) {
      gpRows.push(summarizePersonForCard(gf, `${sideLabel} Grandfather`, maskLiving, currentYear));
      const { father: ggf, mother: ggm } = getParentPair(gf, tree.families, tree.individuals);
      if (ggf) ggpRows.push(summarizePersonForCard(ggf, `${sideLabel} Great-Grandfather (${gf.surname || 'Paternal'})`, maskLiving, currentYear));
      if (ggm) ggpRows.push(summarizePersonForCard(ggm, `${sideLabel} Great-Grandmother (${gf.surname || 'Paternal'})`, maskLiving, currentYear));
    }
    if (gm) {
      gpRows.push(summarizePersonForCard(gm, `${sideLabel} Grandmother`, maskLiving, currentYear));
      const { father: ggf, mother: ggm } = getParentPair(gm, tree.families, tree.individuals);
      if (ggf) ggpRows.push(summarizePersonForCard(ggf, `${sideLabel} Great-Grandfather (${gm.surname || 'Maternal'})`, maskLiving, currentYear));
      if (ggm) ggpRows.push(summarizePersonForCard(ggm, `${sideLabel} Great-Grandmother (${gm.surname || 'Maternal'})`, maskLiving, currentYear));
    }
  };
  inspectSide(father, 'Paternal');
  inspectSide(mother, 'Maternal');

  addSection('grandparents', 'Grandparents (4 Lines)', gpRows);
  addSection('great_grandparents', 'Great-Grandparents', ggpRows);

  // Aggregate summary statistics (excluding Self from ancestor longevity average)
  const ancestors = [...parentRows, ...gpRows, ...ggpRows];
  const ancestorAges = ancestors.map(r => r.ageAtDeath).filter(a => typeof a === 'number' && a > 0);
  const averageLongevity = ancestorAges.length > 0
    ? Math.round(ancestorAges.reduce((acc, v) => acc + v, 0) / ancestorAges.length)
    : null;

  const deceasedRows = allRows.filter(r => !r.isLiving);
  const recordedCausesCount = allRows.filter(r => Boolean(r.causeOfDeath || r.healthNotes.length > 0)).length;
  const missingCausesCount = deceasedRows.filter(r => !r.causeOfDeath && r.healthNotes.length === 0).length;

  const condCounts = new Map();
  for (const r of allRows) {
    for (const c of r.conditions) {
      const prev = condCounts.get(c.key) || { key: c.key, label: c.label, count: 0, relatives: [] };
      prev.count += 1;
      prev.relatives.push(r.relation);
      condCounts.set(c.key, prev);
    }
  }
  const recurringConditions = Array.from(condCounts.values()).sort((a, b) => b.count - a.count);

  // Build crisp, doctor-intake / MyChart pasteable plain text
  const lines = [
    `FAMILY MEDICAL HISTORY CARD — ${selfRow.name.toUpperCase()}`,
    `Generated locally from ${tree.meta?.treeName || 'Family Tree Studio'} on ${new Date().toISOString().slice(0, 10)}`,
    averageLongevity ? `Average Documented Ancestor Lifespan: ${averageLongevity} years (${ancestorAges.length} ancestors)` : '',
    recurringConditions.length > 0
      ? `Notable Conditions Mentioned: ${recurringConditions.map(c => `${c.label} (${c.count}: ${c.relatives.join(', ')})`).join('; ')}`
      : 'Notable Conditions Mentioned: None recorded yet in tree notes/CAUS tags',
    '',
  ].filter(Boolean);

  for (const sec of sections) {
    lines.push(`${sec.title.toUpperCase()}:`);
    for (const r of sec.rows) {
      const causePart = r.causeOfDeath
        ? `Cause: ${r.causeOfDeath}`
        : r.healthNotes.length > 0
          ? `Notes: ${r.healthNotes.join(' | ')}`
          : r.isLiving
            ? 'No conditions recorded'
            : 'Cause of death not yet recorded';
      const extraNotes = r.causeOfDeath && r.healthNotes.length > 0 ? ` · ${r.healthNotes.join(' | ')}` : '';
      lines.push(`• ${r.relation}: ${r.name} (${r.yearsDisplay || r.ageLabel}${r.yearsDisplay ? `, ${r.ageLabel}` : ''}) — ${causePart}${extraNotes}`);
    }
    lines.push('');
  }

  return {
    rootId: root.id,
    rootName: selfRow.name,
    sections,
    stats: {
      totalRelatives: allRows.length,
      deceasedCount: deceasedRows.length,
      recordedCausesCount,
      missingCausesCount,
      averageLongevity,
      recurringConditions,
    },
    plainText: lines.join('\n').trim(),
  };
}

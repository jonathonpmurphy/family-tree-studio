/**
 * gedcom-compiler.js — Standards-compliant GEDCOM 5.5.1 round-trip compiler.
 * Folds approved sidecar patches & stories cleanly back into an exportable .ged
 * so archivists always own a portable master GEDCOM file.
 */

function emitNoteLines(text, level = 1) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const lines = [];
  const rawLines = clean.split('\n');
  rawLines.forEach((rawLine, idx) => {
    // Wrap lines cleanly at 200 chars using CONC
    let rem = rawLine;
    let first = true;
    while (rem.length > 0 || first) {
      const chunk = rem.slice(0, 200);
      rem = rem.slice(200);
      if (idx === 0 && first) lines.push(`${level} NOTE ${chunk}`);
      else if (first) lines.push(`${level + 1} CONT ${chunk}`);
      else lines.push(`${level + 1} CONC ${chunk}`);
      first = false;
    }
  });
  return lines;
}

export function compileMergedGedcom(tree, draftOverlay = {}) {
  const out = [];
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  out.push('0 HEAD');
  out.push('1 SOUR Family Tree Studio');
  out.push('2 NAME Family Tree Studio (Merged Archive)');
  out.push(`2 _TREE ${tree.meta?.treeName || 'Family Tree'}`);
  if (tree.meta?.ancestryTreeId) {
    out.push(`3 RIN ${tree.meta.ancestryTreeId}`);
  }
  out.push(`1 DATE ${today}`);
  out.push('1 GEDC');
  out.push('2 VERS 5.5.1');
  out.push('2 FORM LINEAGE-LINKED');
  out.push('1 CHAR UTF-8');

  // Sources
  for (const s of tree.sources.values()) {
    out.push(`0 ${s.id} SOUR`);
    if (s.title) out.push(`1 TITL ${s.title.replace(/\r?\n/g, ' ')}`);
    if (s.author) out.push(`1 AUTH ${s.author.replace(/\r?\n/g, ' ')}`);
    if (s.pub) out.push(`1 PUBL ${s.pub.replace(/\r?\n/g, ' ')}`);
  }

  // Individuals
  const draftStories = draftOverlay.stories || {};
  const draftPatches = draftOverlay.patches || {};

  for (const p of tree.individuals.values()) {
    const patch = draftPatches[p.id] || {};
    const given = patch.given ?? p.given ?? '';
    const surname = patch.surname ?? p.surname ?? '';
    const suffix = p.nameSuffix || '';
    const gedName = surname ? `${given} /${surname}/${suffix ? ' ' + suffix : ''}`.trim() : (p.name || 'Unknown');
    const preferredName = (patch.preferredName ?? p.preferredName ?? '').trim();
    const allNicks = Array.from(new Set([
      ...(p.nicknames || []),
      ...(Array.isArray(patch.nicknames) ? patch.nicknames : []),
    ].map(s => String(s || '').trim()).filter(Boolean)));

    out.push(`0 ${p.id} INDI`);
    out.push(`1 NAME ${gedName}`);
    if (given) out.push(`2 GIVN ${given}`);
    if (surname) out.push(`2 SURN ${surname}`);
    for (const nk of allNicks) out.push(`2 NICK ${nk}`);
    if (preferredName) out.push(`2 _PREF ${preferredName}`);
    if (p.sex && p.sex !== 'U') out.push(`1 SEX ${p.sex}`);

    const allEvents = [...(p.events || []), ...(patch.events || [])];
    for (const ev of allEvents) {
      const tag = ev.tag || 'EVEN';
      const val = ev.value ? ` ${ev.value}` : '';
      out.push(`1 ${tag}${val}`);
      if (tag === 'EVEN' && ev.label && ev.label !== 'Event') out.push(`2 TYPE ${ev.label}`);
      const dateDisp = typeof ev.date === 'string' ? ev.date : ev.date?.display;
      if (dateDisp) out.push(`2 DATE ${dateDisp}`);
      if (ev.place) out.push(`2 PLAC ${ev.place}`);
      for (const sid of ev.sources || []) out.push(`2 SOUR ${sid}`);
    }

    for (const note of p.notes || []) {
      out.push(...emitNoteLines(note, 1));
    }

    const extraStories = [...(p.stories || []), ...(draftStories[p.id] || [])];
    for (const st of extraStories) {
      const header = [st.title, st.author ? `by ${st.author}` : '', st.date ? `(${st.date})` : ''].filter(Boolean).join(' ');
      const full = header ? `[Story: ${header}]\n${st.body || ''}` : (st.body || '');
      out.push(...emitNoteLines(full, 1));
    }

    for (const fid of p.famc || []) out.push(`1 FAMC ${fid}`);
    for (const fid of p.fams || []) out.push(`1 FAMS ${fid}`);
    for (const sid of p.sourceIds || []) out.push(`1 SOUR ${sid}`);
  }

  // Families
  for (const fam of tree.families.values()) {
    out.push(`0 ${fam.id} FAM`);
    if (fam.husb) out.push(`1 HUSB ${fam.husb}`);
    if (fam.wife) out.push(`1 WIFE ${fam.wife}`);
    for (const cid of fam.children || []) out.push(`1 CHIL ${cid}`);
    for (const ev of fam.events || []) {
      out.push(`1 ${ev.tag || 'MARR'}`);
      const d = typeof ev.date === 'string' ? ev.date : ev.date?.display;
      if (d) out.push(`2 DATE ${d}`);
      if (ev.place) out.push(`2 PLAC ${ev.place}`);
    }
  }

  out.push('0 TRLR');
  return out.join('\n') + '\n';
}

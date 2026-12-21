/**
 * family-pulse.js — "On This Day" & Upcoming Family Birthdays / Anniversaries Pulse Engine.
 * Scans any parsed GEDCOM tree for today's historical milestones and upcoming living birthdays
 * and wedding anniversaries within the next 14 days.
 */

const MONTH_NAMES = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function daysUntilNext(month, day, refDate) {
  const refY = refDate.getFullYear();
  const refStart = new Date(refY, refDate.getMonth(), refDate.getDate());
  let target = new Date(refY, month - 1, day);
  if (target < refStart) target = new Date(refY + 1, month - 1, day);
  return Math.round((target - refStart) / 86400000);
}

export function buildFamilyPulse(tree, refDate = new Date(), windowDays = 14) {
  if (!tree) return { onThisDay: [], upcomingBirthdays: [], upcomingAnniversaries: [], totalHighlights: 0 };
  const refM = refDate.getMonth() + 1;
  const refD = refDate.getDate();
  const refY = refDate.getFullYear();

  const onThisDay = [];
  const upcomingBirthdays = [];
  const upcomingAnniversaries = [];

  for (const p of tree.individuals.values()) {
    const labelName = p.preferredName ? `${p.preferredName} (${p.name})` : (p.name || p.id);
    const bDate = p.birth?.date;
    if (bDate?.month && bDate?.day) {
      const daysAway = daysUntilNext(bDate.month, bDate.day, refDate);
      if (daysAway === 0) {
        const yrs = bDate.year ? refY - bDate.year : null;
        if (p.isLiving) {
          upcomingBirthdays.push({
            personId: p.id,
            name: labelName,
            month: bDate.month,
            day: bDate.day,
            dateLabel: `${MONTH_NAMES[bDate.month]} ${bDate.day}`,
            daysAway: 0,
            turningAge: yrs && yrs > 0 && yrs < 120 ? yrs : null,
            isToday: true,
          });
        } else {
          onThisDay.push({
            kind: 'birth',
            icon: '🌱',
            personId: p.id,
            year: bDate.year || null,
            yearsAgo: yrs && yrs > 0 ? yrs : null,
            headline: `${p.name} was born${bDate.year ? ` (${bDate.year})` : ''}`,
            sub: p.birth?.place || '',
          });
        }
      } else if (p.isLiving && daysAway > 0 && daysAway <= windowDays) {
        const nextY = (bDate.month < refM || (bDate.month === refM && bDate.day < refD)) ? refY + 1 : refY;
        const turningAge = bDate.year ? nextY - bDate.year : null;
        upcomingBirthdays.push({
          personId: p.id,
          name: labelName,
          month: bDate.month,
          day: bDate.day,
          dateLabel: `${MONTH_NAMES[bDate.month]} ${bDate.day}`,
          daysAway,
          turningAge: turningAge && turningAge > 0 && turningAge < 120 ? turningAge : null,
          isToday: false,
        });
      }
    }

    // Other dated life milestones on this exact day
    for (const ev of p.events || []) {
      if (ev.tag === 'BIRT' || !ev.date?.month || !ev.date?.day) continue;
      if (ev.date.month === refM && ev.date.day === refD) {
        const yrs = ev.date.year ? refY - ev.date.year : null;
        onThisDay.push({
          kind: (ev.tag || 'EVEN').toLowerCase(),
          icon: ev.tag === 'DEAT' ? '🕯️' : (ev.tag === 'IMMI' || ev.tag === 'EMIG' ? '🚢' : '📜'),
          personId: p.id,
          year: ev.date.year || null,
          yearsAgo: yrs && yrs > 0 ? yrs : null,
          headline: `${p.name} — ${ev.label || ev.tag}${ev.date.year ? ` (${ev.date.year})` : ''}`,
          sub: ev.place || ev.value || '',
        });
      }
    }
  }

  for (const fam of tree.families.values()) {
    const marr = (fam.events || []).find(e => e.tag === 'MARR' && e.date?.month && e.date?.day);
    if (!marr) continue;
    const h = fam.husb ? tree.individuals.get(fam.husb) : null;
    const w = fam.wife ? tree.individuals.get(fam.wife) : null;
    if (!h && !w) continue;
    const couple = [h?.preferredName || h?.given || h?.name, w?.preferredName || w?.given || w?.name].filter(Boolean).join(' & ');
    const daysAway = daysUntilNext(marr.date.month, marr.date.day, refDate);
    if (daysAway === 0) {
      const yrs = marr.date.year ? refY - marr.date.year : null;
      if (h?.isLiving || w?.isLiving) {
        upcomingAnniversaries.push({
          personId: h?.id || w?.id,
          couple,
          dateLabel: `${MONTH_NAMES[marr.date.month]} ${marr.date.day}`,
          daysAway: 0,
          yearsMarried: yrs && yrs > 0 ? yrs : null,
          isToday: true,
        });
      } else {
        onThisDay.push({
          kind: 'marriage',
          icon: '💍',
          personId: h?.id || w?.id,
          year: marr.date.year || null,
          yearsAgo: yrs && yrs > 0 ? yrs : null,
          headline: `${couple} married${marr.date.year ? ` (${marr.date.year})` : ''}`,
          sub: marr.place || '',
        });
      }
    } else if ((h?.isLiving || w?.isLiving) && daysAway > 0 && daysAway <= windowDays) {
      const nextY = (marr.date.month < refM || (marr.date.month === refM && marr.date.day < refD)) ? refY + 1 : refY;
      const yrs = marr.date.year ? nextY - marr.date.year : null;
      upcomingAnniversaries.push({
        personId: h?.id || w?.id,
        couple,
        dateLabel: `${MONTH_NAMES[marr.date.month]} ${marr.date.day}`,
        daysAway,
        yearsMarried: yrs && yrs > 0 ? yrs : null,
        isToday: false,
      });
    }
  }

  upcomingBirthdays.sort((a, b) => a.daysAway - b.daysAway || a.name.localeCompare(b.name));
  upcomingAnniversaries.sort((a, b) => a.daysAway - b.daysAway || a.couple.localeCompare(b.couple));
  onThisDay.sort((a, b) => (b.year || 0) - (a.year || 0));

  return {
    dateDisplay: `${MONTH_NAMES[refM]} ${refD}`,
    onThisDay,
    upcomingBirthdays,
    upcomingAnniversaries,
    totalHighlights: onThisDay.length + upcomingBirthdays.length + upcomingAnniversaries.length,
  };
}

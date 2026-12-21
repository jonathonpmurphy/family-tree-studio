/**
 * scan-ocr.js — 100% Browser-Local Document / Newspaper Scan OCR & Voice Transcript Extractor.
 *
 * Deterministic parsing for historical obituaries, marriage announcements, military notices,
 * census records, and spoken oral history transcripts — zero server uploads required!
 */

const MONTH_RX = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const FULL_DATE_RX = new RegExp(`(${MONTH_RX}\\.?\\s+\\d{1,2},?\\s+(?:1[789]|20)\\d{2}|\\d{1,2}\\s+${MONTH_RX}\\.?\\s+(?:1[789]|20)\\d{2}|(?:1[789]|20)\\d{2})`, 'i');

function cleanPlace(raw = '') {
  return String(raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;:.–—-]+|[\s,;:.–—-]+$/g, '')
    .replace(/\b(?:at age|aged|after|following|surrounded|peacefully|at home|on\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)).*$/i, '')
    .trim()
    .slice(0, 110);
}

function normalizeWhitespace(raw = '') {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/-\n([a-z])/g, '$1') // rejoin hyphenated newspaper column wraps
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractRelativeMentions(text) {
  const found = [];
  const seen = new Set();
  const patterns = [
    /(?:survived by|beloved (?:husband|wife|spouse|father|mother|son|daughter|brother|sister) of|preceded in death by|married(?:\s+to)?|wed|loving parents?)\s+([^.;\n]{3,140})/gi,
  ];
  const nameRx = /\b([A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z]+){1,2})\b/g;
  const stopWords = new Set(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'Memorial', 'Church', 'Cemetery', 'Funeral', 'Home', 'Services', 'Mass', 'United States']);

  for (const pat of patterns) {
    let m;
    while ((m = pat.exec(text)) !== null) {
      const clause = m[1];
      let nm;
      while ((nm = nameRx.exec(clause)) !== null) {
        const cand = nm[1].trim();
        if (stopWords.has(cand) || stopWords.has(cand.split(' ')[0])) continue;
        const key = cand.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          found.push(cand);
        }
      }
    }
  }
  return found.slice(0, 14);
}

/**
 * Deterministically parses OCR'd newspaper scans, obituaries, marriage notices, or voice transcripts
 * into structured GEDCOM-compatible life events, surviving/mentioned relatives, and a clean story summary.
 */
export function parseHistoricalDocumentText(rawText = '', { personName = '', sourceTitle = '' } = {}) {
  const cleaned = normalizeWhitespace(rawText);
  if (!cleaned) {
    return {
      docType: 'biography',
      headline: sourceTitle || 'Archived Document Note',
      cleanedSummary: '',
      events: [],
      mentionedRelatives: [],
      suggestedDate: '',
      suggestedPlace: '',
    };
  }

  let docType = 'biography';
  if (/\b(?:obituary|passed away|died peacefully|funeral|interred|burial|survived by|preceded in death)\b/i.test(cleaned)) {
    docType = 'obituary';
  } else if (/\b(?:marriage|wed|united in matrimony|nuptials|bride|groom|wedding)\b/i.test(cleaned)) {
    docType = 'marriage_notice';
  } else if (/\b(?:enlisted|discharged|regiment|infantry|u\.?s\.?\s*(?:navy|army|air force|marines|coast guard)|world war|veteran)\b/i.test(cleaned)) {
    docType = 'military_record';
  }

  const events = [];
  const seenKey = new Set();
  const pushEv = (ev) => {
    if (!ev || !ev.tag) return;
    const key = `${ev.tag}|${(ev.date || '').toLowerCase()}|${(ev.place || '').toLowerCase()}|${(ev.value || '').toLowerCase()}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    events.push(ev);
  };

  // 1. Self-contained education, occupation & residence extraction
  const eduMatch = cleaned.match(/\b(?:graduated from|attended|degree from)\s+([A-Z][^.;\n]{2,80})/i);
  if (eduMatch) {
    const seg = eduMatch[1];
    const dm = seg.match(FULL_DATE_RX);
    pushEv({ tag: 'EDUC', label: 'Education', date: dm ? dm[1].trim() : '', place: cleanPlace(seg.replace(/\bin\s+\d{4}.*$/i, '')), value: '' });
  }
  const resiMatch = cleaned.match(/\b(?:moved to|lived in|resided in|settled in)\s+([A-Z][^.;\n]{2,80})/i);
  if (resiMatch) {
    const seg = resiMatch[1];
    const dm = seg.match(FULL_DATE_RX);
    pushEv({ tag: 'RESI', label: 'Residence', date: dm ? dm[1].trim() : '', place: cleanPlace(seg.replace(/\b(?:in|around|from)\s+\d{4}.*$/i, '')), value: '' });
  }
  const occMatch = cleaned.match(/\b(?:worked as|career as|employed as)\s+(?:a|an)?\s*([a-zA-Z][^.;,\n]{2,60})/i);
  if (occMatch) {
    pushEv({ tag: 'OCCU', label: 'Occupation', date: '', place: '', value: occMatch[1].replace(/\b(?:after|before|in|at|for)\b.*$/i, '').trim() });
  }

  // 2. Birth extraction ("born June 14, 1924 in Chicago, Illinois")
  const birtMatch = cleaned.match(/\b(?:born|b\.)\s+(?:on\s+)?([^.;\n]{4,120})/i);
  if (birtMatch) {
    const seg = birtMatch[1];
    const dm = seg.match(FULL_DATE_RX);
    const pm = seg.match(/\b(?:in|at)\s+([A-Z][^.;\n]{2,80})/);
    if (dm || pm) {
      pushEv({
        tag: 'BIRT',
        label: 'Birth',
        date: dm ? dm[1].trim() : '',
        place: pm ? cleanPlace(pm[1]) : '',
        value: '',
      });
    }
  }

  // 3. Death extraction ("passed away on October 12, 1998 in Chicago, Illinois")
  const deatMatch = cleaned.match(/\b(?:passed away|died|death occurred|departed this life)\s+(?:peacefully\s+)?(?:on\s+)?([^.;\n]{4,140})/i);
  if (deatMatch) {
    const seg = deatMatch[1];
    const dm = seg.match(FULL_DATE_RX);
    const pm = seg.match(/\b(?:in|at)\s+([A-Z][^.;\n]{2,80})/);
    if (dm || pm) {
      pushEv({
        tag: 'DEAT',
        label: 'Death',
        date: dm ? dm[1].trim() : '',
        place: pm ? cleanPlace(pm[1]) : '',
        value: '',
      });
    }
  }

  // 4. Burial / Cemetery extraction ("interred at Calvary Cemetery, Evanston, Illinois")
  const buriMatch = cleaned.match(/\b(?:buried|interred|interment|burial|laid to rest)\s+(?:will be\s+)?(?:in|at)\s+([A-Z][^.;\n]{3,110})/i);
  if (buriMatch) {
    const cemPlace = cleanPlace(buriMatch[1]);
    if (cemPlace) {
      pushEv({
        tag: 'BURI',
        label: 'Burial',
        date: '',
        place: cemPlace,
        value: 'Cemetery / Burial',
      });
    }
  }

  // 5. Marriage extraction ("married Jane Doe on June 18, 1952 in Boston, Massachusetts")
  const marrMatch = cleaned.match(/\b(?:married|wed|united in marriage)\s+([^.;\n]{4,140})/i);
  if (marrMatch) {
    const seg = marrMatch[1];
    const dm = seg.match(FULL_DATE_RX);
    const pm = seg.match(/\b(?:in|at)\s+([A-Z][^.;\n]{2,80})/);
    if (dm || pm) {
      pushEv({
        tag: 'MARR',
        label: 'Marriage',
        date: dm ? dm[1].trim() : '',
        place: pm ? cleanPlace(pm[1]) : '',
        value: 'Marriage Record',
      });
    }
  }

  // 6. Military service branch fallback if parseBioTextToFacts didn't catch branch wording
  if (!events.some(e => e.tag === 'MILT')) {
    const milMatch = cleaned.match(/\b(?:served in|veteran of|enlisted in)\s+(?:the\s+)?(U\.?S\.?\s*(?:Navy|Army|Air Force|Marine Corps|Marines|Coast Guard)|World War [I12V]+|Korean War|Vietnam War)([^.;\n]{0,60})/i);
    if (milMatch) {
      const dm = (milMatch[2] || '').match(FULL_DATE_RX);
      pushEv({
        tag: 'MILT',
        label: 'Military Service',
        date: dm ? dm[1].trim() : '',
        place: '',
        value: milMatch[1].trim(),
      });
    }
  }

  const mentionedRelatives = extractRelativeMentions(cleaned);
  const firstDate = events.find(e => e.date)?.date || (cleaned.match(FULL_DATE_RX)?.[1] || '');
  const firstPlace = events.find(e => e.place)?.place || '';

  const defaultHeadlines = {
    obituary: personName ? `Obituary Archive — ${personName}` : 'Historical Newspaper Obituary',
    marriage_notice: personName ? `Marriage Announcement — ${personName}` : 'Historical Marriage Notice',
    military_record: personName ? `Military Service Note — ${personName}` : 'Military Service Record',
    biography: personName ? `Archived Document — ${personName}` : 'Archived Biography Note',
  };

  return {
    docType,
    headline: sourceTitle || defaultHeadlines[docType] || 'Archived Document',
    cleanedSummary: cleaned.slice(0, 2400),
    events,
    mentionedRelatives,
    suggestedDate: firstDate,
    suggestedPlace: firstPlace,
  };
}

/**
 * Extracts dates, places, and structured life facts from a live spoken Voice Oral History transcript.
 */
export function extractVoiceTranscriptFacts(transcriptText = '', { personName = '' } = {}) {
  const parsed = parseHistoricalDocumentText(transcriptText, {
    personName,
    sourceTitle: personName ? `Voice Oral History — ${personName}` : 'Voice Oral History',
  });
  const cleaned = normalizeWhitespace(transcriptText);
  // Also spot conversational year & city hints like "back in 1968 in Chicago"
  let suggestedDate = parsed.suggestedDate;
  if (!suggestedDate) {
    const ym = cleaned.match(/\b(1[89]\d{2}|20[0-2]\d)\b/);
    if (ym) suggestedDate = ym[1];
  }
  let suggestedPlace = parsed.suggestedPlace;
  if (!suggestedPlace) {
    const pm = cleaned.match(/\b(?:in|near|from)\s+([A-Z][a-z]+(?:,\s*[A-Z][A-Za-z. ]{1,24})?)/);
    if (pm) suggestedPlace = cleanPlace(pm[1]);
  }
  return {
    transcript: cleaned,
    suggestedDate,
    suggestedPlace,
    facts: parsed.events,
    mentionedRelatives: parsed.mentionedRelatives,
  };
}

let tesseractLoadPromise = null;

async function loadClientTesseract() {
  if (typeof window === 'undefined') throw new Error('Browser environment required for client-side OCR.');
  if (window.Tesseract) return window.Tesseract;
  if (!tesseractLoadPromise) {
    tesseractLoadPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      s.async = true;
      s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR engine loaded without Tesseract global.')));
      s.onerror = () => reject(new Error('Could not load local OCR engine (check internet connection or paste text manually).'));
      document.head.appendChild(s);
    });
  }
  return tesseractLoadPromise;
}

/**
 * Runs 100% client-side Optical Character Recognition on a newspaper or document image file.
 * Images stay strictly inside the user's browser — never uploaded to any third-party OCR server!
 */
export async function runBrowserImageOcr(fileOrDataUrl, { onProgress } = {}) {
  if (!fileOrDataUrl) throw new Error('Select a newspaper or document scan image first.');

  // 1. Try native Chromium TextDetector API if available (instant, zero download)
  if (typeof window !== 'undefined' && typeof window.TextDetector === 'function' && typeof createImageBitmap === 'function') {
    try {
      onProgress?.('Reading text using native browser OCR…', 25);
      const bmp = await createImageBitmap(fileOrDataUrl);
      const detector = new window.TextDetector();
      const blocks = await detector.detect(bmp);
      const text = (blocks || []).map(b => b.rawValue).filter(Boolean).join('\n').trim();
      if (text.length >= 20) {
        onProgress?.('Finished reading scan!', 100);
        return { text, engine: 'native-text-detector' };
      }
    } catch {}
  }

  // 2. Fallback to 100% browser-local WebAssembly Tesseract.js
  onProgress?.('Loading local OCR engine in browser…', 10);
  const Tesseract = await loadClientTesseract();
  const result = await Tesseract.recognize(fileOrDataUrl, 'eng', {
    logger: (m) => {
      if (m?.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(`Reading scan locally… ${Math.round(m.progress * 100)}%`, Math.round(20 + m.progress * 80));
      }
    },
  });
  const text = normalizeWhitespace(result?.data?.text || '');
  onProgress?.('Finished reading scan!', 100);
  return { text, engine: 'tesseract-wasm' };
}

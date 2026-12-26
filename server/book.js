import { readTextAsset } from './runtime.js';

const ROMAN_MAP = {
  I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10,
  XI: 11, XII: 12, XIII: 13, XIV: 14, XV: 15, XVI: 16, XVII: 17, XVIII: 18,
  XIX: 19, XX: 20, XXI: 21, XXII: 22
};
const NUM_TO_ROMAN = Object.fromEntries(Object.entries(ROMAN_MAP).map(([r, n]) => [n, r]));

let _resources = null;
let _plan = null;

export function getResources() {
  if (!_resources) {
    _resources = JSON.parse(readTextAsset('data/resources.json'));
  }
  return _resources;
}

export function getStudyPlan() {
  if (!_plan) {
    _plan = JSON.parse(readTextAsset('data/study_plan.json'));
  }
  return _plan;
}

export function listChapters(db) {
  return db.prepare(`
    SELECT id, num, roman, ord, part, part_title, short_title, full_title,
           reference, first_perusal, summary, section_count, word_count, est_minutes
    FROM chapters ORDER BY ord ASC
  `).all().map((c) => ({ ...c, first_perusal: Boolean(c.first_perusal) }));
}

export function getChapter(db, idOrNum) {
  let ch = db.prepare('SELECT * FROM chapters WHERE id = ?').get(String(idOrNum).toLowerCase());
  if (!ch) {
    const n = parseChapterNumber(idOrNum);
    if (n !== null) {
      ch = db.prepare('SELECT * FROM chapters WHERE num = ?').get(n);
    }
  }
  if (!ch) return null;
  const sections = db.prepare(`
    SELECT id, chapter_id, chapter_num, chapter_roman, section_num, reference, heading, content, plain_text, footnotes_json
    FROM sections WHERE chapter_id = ? ORDER BY section_num ASC
  `).all(ch.id).map((s) => ({
    ...s,
    footnotes: JSON.parse(s.footnotes_json || '[]'),
  }));
  return { ...ch, first_perusal: Boolean(ch.first_perusal), sections };
}

export function parseChapterNumber(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toUpperCase().replace(/^CH(AP(TER)?)?\.?\s*/, '');
  if (s === 'PREFACE') return 0;
  if (s === 'NOTE' || s === "AUTHOR'S NOTE") return -1;
  if (ROMAN_MAP[s]) return ROMAN_MAP[s];
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n >= 1 && n <= 22) return n;
  }
  return null;
}

/**
 * Parse a reference like "Ch. III §15", "Chapter 6 section 10", "III. 15", "Preface §2", "Ch. VII"
 * Returns { chapter_num, section_start, section_end } or null.
 */
export function parseReference(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();

  // Preface or Note
  let m = s.match(/^(preface|note|author'?s\s+note)(?:\s*(?:§|sec\.?|section|\.)\s*(\d+)(?:\s*[-–]\s*(\d+))?)?$/i);
  if (m) {
    const chapter_num = m[1].toLowerCase().startsWith('pref') ? 0 : -1;
    const start = m[2] ? Number(m[2]) : null;
    const end = m[3] ? Number(m[3]) : start;
    return { chapter_num, section_start: start, section_end: end };
  }

  // Chapter Roman or Arabic with optional section
  m = s.match(/^(?:ch(?:ap(?:ter)?)?\.?\s*)?([IVX]+|\d{1,2})(?:\s*(?:§|sec\.?|section|art\.?|\.|,|:)\s*(\d+)(?:\s*[-–]\s*(\d+))?)?$/i);
  if (m) {
    const chapter_num = parseChapterNumber(m[1]);
    if (chapter_num === null) return null;
    const start = m[2] ? Number(m[2]) : null;
    const end = m[3] ? Number(m[3]) : start;
    return { chapter_num, section_start: start, section_end: end };
  }
  return null;
}

export function getPassage(db, rawRef) {
  const comp = getCompanionPassage(db, rawRef);
  if (comp) return comp;

  const parsed = parseReference(rawRef);
  if (!parsed) return null;
  const ch = db.prepare('SELECT * FROM chapters WHERE num = ?').get(parsed.chapter_num);
  if (!ch) return null;

  let rows;
  if (parsed.section_start != null) {
    rows = db.prepare(`
      SELECT id, chapter_id, chapter_num, chapter_roman, section_num, reference, heading, content, plain_text, footnotes_json
      FROM sections
      WHERE chapter_id = ? AND section_num BETWEEN ? AND ?
      ORDER BY section_num ASC
    `).all(ch.id, parsed.section_start, parsed.section_end);
  } else {
    rows = db.prepare(`
      SELECT id, chapter_id, chapter_num, chapter_roman, section_num, reference, heading, content, plain_text, footnotes_json
      FROM sections
      WHERE chapter_id = ?
      ORDER BY section_num ASC
    `).all(ch.id);
  }
  if (!rows.length) return null;

  const sections = rows.map((s) => ({ ...s, footnotes: JSON.parse(s.footnotes_json || '[]') }));
  let reference;
  if (parsed.section_start == null) {
    reference = ch.reference;
  } else if (parsed.section_start === parsed.section_end) {
    reference = sections[0].reference;
  } else {
    const prefix = ch.num > 0 ? `Ch. ${ch.roman}` : ch.short_title;
    reference = `${prefix} §${parsed.section_start}–${parsed.section_end}`;
  }
  return {
    reference,
    chapter_id: ch.id,
    chapter_num: ch.num,
    chapter_title: ch.short_title,
    sections,
  };
}

export function sanitizeFtsQuery(q, any = false) {
  const cleaned = String(q || '')
    .replace(/[^\p{L}\p{N}\s"]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  // Preserve quoted phrases
  const tokens = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    if (m[1]) tokens.push(`"${m[1].trim()}"`);
    else if (m[2] && m[2].length > 1) tokens.push(m[2]);
  }
  if (!tokens.length) return '';
  return tokens.join(any ? ' OR ' : ' ');
}

export function searchBook(db, query, { limit = 15, chapter_id = null, any = false } = {}) {
  const fts = sanitizeFtsQuery(query, any);
  if (!fts) return { query, results: [] };

  const sql = chapter_id
    ? `SELECT s.id, s.chapter_id, s.chapter_num, s.chapter_roman, s.section_num, s.reference,
              s.heading, s.content, s.plain_text, c.short_title AS chapter_title,
              snippet(sections_fts, 2, '<mark>', '</mark>', '…', 36) AS snippet
       FROM sections_fts
       JOIN sections s ON s.id = sections_fts.rowid
       JOIN chapters c ON c.id = s.chapter_id
       WHERE sections_fts MATCH ? AND s.chapter_id = ?
       ORDER BY rank
       LIMIT ?`
    : `SELECT s.id, s.chapter_id, s.chapter_num, s.chapter_roman, s.section_num, s.reference,
              s.heading, s.content, s.plain_text, c.short_title AS chapter_title,
              snippet(sections_fts, 2, '<mark>', '</mark>', '…', 36) AS snippet
       FROM sections_fts
       JOIN sections s ON s.id = sections_fts.rowid
       JOIN chapters c ON c.id = s.chapter_id
       WHERE sections_fts MATCH ?
       ORDER BY rank
       LIMIT ?`;

  try {
    const rows = chapter_id
      ? db.prepare(sql).all(fts, chapter_id, limit)
      : db.prepare(sql).all(fts, limit);
    return { query, results: rows };
  } catch {
    // Fallback to OR search if syntax failed
    const fallback = sanitizeFtsQuery(query.replace(/"/g, ''), true);
    if (!fallback) return { query, results: [] };
    try {
      const rows = chapter_id
        ? db.prepare(sql).all(fallback, chapter_id, limit)
        : db.prepare(sql).all(fallback, limit);
      return { query, results: rows };
    } catch {
      return { query, results: [] };
    }
  }
}

export function extractKeywords(text) {
  const stop = new Set([
    'what', 'does', 'boole', 'mean', 'about', 'with', 'from', 'that', 'this', 'have',
    'they', 'their', 'there', 'which', 'when', 'where', 'how', 'why', 'who', 'explain',
    'tell', 'chapter', 'section', 'book', 'laws', 'thought', 'between', 'into', 'than',
    'then', 'some', 'more', 'most', 'only', 'also', 'such', 'does', 'could', 'would',
    'should', 'being', 'been', 'were', 'here', 'just', 'like', 'give', 'example', 'walk'
  ]);
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w))
    .slice(0, 8);
}

export function findReferencesInText(text) {
  const found = [];
  const re = /\b(?:Ch(?:ap(?:ter)?)?\.?\s*(?:[IVX]+|\d{1,2})(?:\s*(?:§|sec\.?|section|\.|,)\s*\d+(?:\s*[-–]\s*\d+)?)?|Preface(?:\s*§\s*\d+)?|Author'?s\s+Note(?:\s*§\s*\d+)?)\b/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (parseReference(m[0])) found.push(m[0]);
  }
  return [...new Set(found)];
}

export function listCompanionSources(db) {
  try {
    return db.prepare(`
      SELECT id, short_name, title, author, year, page_count, chunk_count, word_count, summary
      FROM companion_sources ORDER BY id ASC
    `).all();
  } catch {
    return [];
  }
}

export function getCompanionPassage(db, rawRef) {
  const s = String(rawRef || '').trim();
  const m = s.match(/^(Thomson|Outline(?:\s+of\s+the\s+Necessary\s+Laws\s+of\s+Thought)?|Whately|Elements\s+of\s+Logic|Boole\s*1847|Mathematical\s+Analysis\s+of\s+Logic|MAL)\s*(?:,?\s*(?:p\.?|pp\.?|page)\s*(\d+)(?:\s*[-–]\s*(\d+))?|§\s*(\d+))$/i);
  if (!m) return null;

  let sourceId = 'thomson';
  let refPrefix = 'Thomson';
  if (/^(whately|elements)/i.test(m[1])) {
    sourceId = 'whately';
    refPrefix = 'Whately';
  } else if (/^(boole\s*1847|mathematical|mal)/i.test(m[1])) {
    sourceId = 'mal1847';
    refPrefix = 'Boole 1847';
  }

  try {
    const src = db.prepare('SELECT * FROM companion_sources WHERE id = ?').get(sourceId);
    if (!src) return null;
    let rows = [];
    if (m[2]) {
      const p1 = Number(m[2]);
      const p2 = m[3] ? Number(m[3]) : p1;
      rows = db.prepare(`
        SELECT id, source_id, pdf_page, book_page, section_hint, reference, content
        FROM companion_chunks
        WHERE source_id = ? AND book_page BETWEEN ? AND ?
        ORDER BY book_page ASC, pdf_page ASC
        LIMIT 4
      `).all(sourceId, p1, p2);
      if (!rows.length) {
        rows = db.prepare(`
          SELECT id, source_id, pdf_page, book_page, section_hint, reference, content
          FROM companion_chunks
          WHERE source_id = ? AND pdf_page BETWEEN ? AND ?
          ORDER BY pdf_page ASC
          LIMIT 4
        `).all(sourceId, p1, p2);
      }
    } else if (m[4]) {
      const secNum = m[4];
      rows = db.prepare(`
        SELECT id, source_id, pdf_page, book_page, section_hint, reference, content
        FROM companion_chunks
        WHERE source_id = ? AND (section_hint LIKE ? OR content LIKE ?)
        ORDER BY book_page ASC
        LIMIT 3
      `).all(sourceId, `%§${secNum}%`, `%§ ${secNum}%`);
    }
    if (!rows.length) return null;
    const sections = rows.map((r) => ({
      id: r.id,
      chapter_id: null,
      section_num: r.book_page,
      reference: r.reference,
      heading: r.section_hint || `Page ${r.book_page}`,
      content: r.content,
      plain_text: r.content,
      footnotes: [],
    }));
    return {
      reference: sections.length === 1 ? sections[0].reference : `${refPrefix} p. ${rows[0].book_page}–${rows[rows.length - 1].book_page}`,
      chapter_id: null,
      chapter_num: null,
      is_companion: true,
      source_id: src.id,
      source_title: src.title,
      chapter_title: `${src.author} — ${src.title}`,
      sections,
    };
  } catch {
    return null;
  }
}

export function searchCompanion(db, query, { limit = 8, source_id = null, any = false } = {}) {
  const fts = sanitizeFtsQuery(query, any);
  if (!fts) return { query, results: [] };

  const sql = source_id
    ? `SELECT c.id, c.source_id, c.pdf_page, c.book_page, c.section_hint, c.reference, c.content,
              s.short_name AS source_name, s.title AS source_title, s.author AS source_author,
              snippet(companion_fts, 4, '<mark>', '</mark>', '…', 36) AS snippet
       FROM companion_fts
       JOIN companion_chunks c ON c.id = companion_fts.chunk_id
       JOIN companion_sources s ON s.id = c.source_id
       WHERE companion_fts MATCH ? AND c.source_id = ?
       ORDER BY rank
       LIMIT ?`
    : `SELECT c.id, c.source_id, c.pdf_page, c.book_page, c.section_hint, c.reference, c.content,
              s.short_name AS source_name, s.title AS source_title, s.author AS source_author,
              snippet(companion_fts, 4, '<mark>', '</mark>', '…', 36) AS snippet
       FROM companion_fts
       JOIN companion_chunks c ON c.id = companion_fts.chunk_id
       JOIN companion_sources s ON s.id = c.source_id
       WHERE companion_fts MATCH ?
       ORDER BY rank
       LIMIT ?`;

  try {
    const rows = source_id
      ? db.prepare(sql).all(fts, source_id, limit)
      : db.prepare(sql).all(fts, limit);
    return { query, results: rows };
  } catch {
    const fallback = sanitizeFtsQuery(query.replace(/"/g, ''), true);
    if (!fallback) return { query, results: [] };
    try {
      const rows = source_id
        ? db.prepare(sql).all(fallback, source_id, limit)
        : db.prepare(sql).all(fallback, limit);
      return { query, results: rows };
    } catch {
      return { query, results: [] };
    }
  }
}

export { NUM_TO_ROMAN };

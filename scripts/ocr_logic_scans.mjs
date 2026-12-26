import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PAGES_DIR = path.join(ROOT, 'data', 'sources', 'logic_scans', 'pages');
const OUT_JSON = path.join(ROOT, 'data', 'sources', 'logic_scans', 'transcribed_mal1847.json');
const DB_PATH = path.join(ROOT, 'data', 'boole.db');

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
  console.error('Missing GEMINI_API_KEY');
  process.exit(1);
}

const MODEL = process.env.OCR_MODEL || 'gemini-2.5-flash';
const BATCH_SIZE = 4;
const CONCURRENCY = 4;

const manifest = JSON.parse(fs.readFileSync(path.join(PAGES_DIR, 'manifest.json'), 'utf8'));
let cache = {};
if (fs.existsSync(OUT_JSON)) {
  try {
    for (const item of JSON.parse(fs.readFileSync(OUT_JSON, 'utf8'))) {
      cache[item.seq] = item;
    }
  } catch {}
}

async function transcribeBatch(batch, attempt = 1) {
  const parts = [
    {
      text:
        'You are transcribing scanned pages of George Boole\'s 1847 book "The Mathematical Analysis of Logic". ' +
        'For EACH image in order, transcribe ALL text verbatim, converting mathematical formulas cleanly into LaTeX ($...$ inline, $$...$$ display). ' +
        'Return a JSON array with one object per page in the exact same order, containing:\n' +
        '- seq: integer (the exact seq number provided before each image)\n' +
        '- book_page: integer or null (the printed page number on the page if visible, else null)\n' +
        '- section_hint: string (section title/heading if present on this page, e.g. "First Principles", "Of Expression and Interpretation", "Of Conversion of Propositions", else "")\n' +
        '- content: string (clean verbatim markdown + LaTeX transcription; join hyphenated line-breaks; skip blank pages by returning "").',
    },
  ];

  for (const item of batch) {
    const b64 = fs.readFileSync(path.join(PAGES_DIR, item.img)).toString('base64');
    parts.push({ text: `Image seq=${item.seq} (from ${item.pdf} p.${item.pdf_page}):` });
    parts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${API_KEY}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(90000),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new Error(`HTTP ${res.status}: ${err.slice(0, 200)}`);
    }
    const data = await res.json();
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) throw new Error('Expected JSON array');
    return parsed;
  } catch (err) {
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * attempt));
      return transcribeBatch(batch, attempt + 1);
    }
    throw err;
  }
}

const pending = manifest.filter((m) => !cache[m.seq]);
const batches = [];
for (let i = 0; i < pending.length; i += BATCH_SIZE) {
  batches.push(pending.slice(i, i + BATCH_SIZE));
}

console.log(`Total pages: ${manifest.length} | Already cached: ${Object.keys(cache).length} | Batches to OCR: ${batches.length}`);

let nextIdx = 0;
let completedBatches = 0;

async function worker() {
  while (nextIdx < batches.length) {
    const idx = nextIdx++;
    const batch = batches[idx];
    const results = await transcribeBatch(batch);
    for (const r of results) {
      const m = batch.find((x) => x.seq === r.seq) || batch[0];
      cache[r.seq] = {
        seq: r.seq,
        pdf: m.pdf,
        pdf_page: m.pdf_page,
        book_page: r.book_page ?? null,
        section_hint: String(r.section_hint || '').trim(),
        content: String(r.content || '').trim(),
      };
    }
    completedBatches++;
    // Persist progress incrementally
    const ordered = Object.values(cache).sort((a, b) => a.seq - b.seq);
    fs.writeFileSync(OUT_JSON, JSON.stringify(ordered, null, 2), 'utf8');
    console.log(`  Batch ${completedBatches}/${batches.length} done (seq ${batch[0].seq}–${batch[batch.length - 1].seq})`);
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, batches.length)) }, () => worker()));

const allPages = Object.values(cache).sort((a, b) => a.seq - b.seq);
fs.writeFileSync(OUT_JSON, JSON.stringify(allPages, null, 2), 'utf8');

// Index into boole.db as source_id = 'mal1847'
const db = new DatabaseSync(DB_PATH);
const SOURCE_ID = 'mal1847';

const chunks = [];
let totalWords = 0;
for (const p of allPages) {
  const words = (p.content.match(/[A-Za-z]{2,}/g) || []).length;
  if (words < 15) continue;
  const pageLabel = p.book_page || p.seq;
  chunks.push({
    id: `${SOURCE_ID}_p${p.seq}`,
    source_id: SOURCE_ID,
    pdf_page: p.seq,
    book_page: pageLabel,
    section_hint: p.section_hint || '',
    reference: `Boole 1847 p. ${pageLabel}`,
    content: p.content,
  });
  totalWords += words;
}

db.prepare('DELETE FROM companion_chunks WHERE source_id = ?').run(SOURCE_ID);
db.prepare(`
  INSERT OR REPLACE INTO companion_sources
  (id, short_name, title, author, year, page_count, chunk_count, word_count, summary)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run(
  SOURCE_ID,
  'Boole (1847 Analysis of Logic)',
  'The Mathematical Analysis of Logic: Being an Essay Towards a Calculus of Deductive Reasoning',
  'George Boole',
  '1847',
  manifest.length,
  chunks.length,
  totalWords,
  'George Boole\'s groundbreaking 1847 treatise that launched symbolic algebraic logic—introducing elective symbols, the index law x² = x, conversion of propositions, syllogisms, hypotheticals, and the first form of Boole\'s Expansion Theorem.'
);

const ins = db.prepare(`
  INSERT INTO companion_chunks (id, source_id, pdf_page, book_page, section_hint, reference, content)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
for (const c of chunks) {
  ins.run(c.id, c.source_id, c.pdf_page, c.book_page, c.section_hint, c.reference, c.content);
}

db.exec(`
  DROP TABLE IF EXISTS companion_fts;
  CREATE VIRTUAL TABLE companion_fts USING fts5(
    chunk_id UNINDEXED,
    source_id UNINDEXED,
    reference,
    section_hint,
    content,
    tokenize = 'porter unicode61'
  );
  INSERT INTO companion_fts (chunk_id, source_id, reference, section_hint, content)
  SELECT id, source_id, reference, section_hint, content FROM companion_chunks;
  VACUUM;
`);

const srcCount = db.prepare('SELECT COUNT(*) AS n FROM companion_sources').get().n;
const chunkCount = db.prepare('SELECT COUNT(*) AS n FROM companion_chunks').get().n;
db.close();

const sizeMb = (fs.statSync(DB_PATH).size / (1024 * 1024)).toFixed(2);
console.log(`\nIndexed George Boole (1847) The Mathematical Analysis of Logic!`);
console.log(`  Pages indexed: ${chunks.length}/${manifest.length} | Words: ${totalWords.toLocaleString()}`);
console.log(`  DB: ${DB_PATH} (${sizeMb} MB) | ${srcCount} companion sources | ${chunkCount} total companion pages`);

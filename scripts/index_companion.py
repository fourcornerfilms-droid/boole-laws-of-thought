import os
import re
import sqlite3
import sys
import fitz

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DB_PATH = os.path.join(ROOT, 'data', 'boole.db')

PRESETS = {
    'thomson': {
        'pdf': r'c:\Users\KJ099\Downloads\An_Outline_of_the_Necessary_Laws_of_Thou.PDF.pdf',
        'short_name': 'Thomson (Outline)',
        'ref_prefix': 'Thomson',
        'title': 'An Outline of the Necessary Laws of Thought: A Treatise on Pure and Applied Logic',
        'author': 'William Thomson',
        'year': '1842 / 1860',
        'skip_pages': 7,
        'summary': (
            'William Thomson\'s classic treatise on Pure and Applied Logic, covering Language, '
            'Conception, Judgment, Syllogism (including Sir William Hamilton\'s quantification of the predicate), '
            'Applied Logic, Induction, Method, and an Appendix on Indian Logic.'
        ),
    },
    'whately': {
        'pdf': os.path.join(ROOT, 'data', 'sources', 'EuLogicElementsWhately.PDF.pdf'),
        'short_name': 'Whately (Elements of Logic)',
        'ref_prefix': 'Whately',
        'title': 'Elements of Logic',
        'author': 'Richard Whately',
        'year': '1826 / 1848',
        'skip_pages': 3,
        'summary': (
            'Archbishop Richard Whately\'s landmark Oxford treatise that revived formal Aristotelian logic in '
            '19th-century Britain—covering the Analytical Outline, Synthetical Compendium (Terms, Propositions, '
            'Syllogisms), Fallacies, the Province of Reasoning (Induction), and Ambiguous Terms.'
        ),
    },
}


def clean_ocr_page(raw_text, source_id):
    text = raw_text.replace('\r\n', '\n').replace('\r', '\n')
    lines = [l.strip() for l in text.split('\n')]

    book_page = None
    section_hint = ''

    # Detect page number and running header in top lines
    kept = []
    for idx, line in enumerate(lines):
        if not line:
            kept.append('')
            continue
        if idx < 6 and book_page is None and re.fullmatch(r'\d{1,3}', line):
            book_page = int(line)
            continue
        if idx < 6 and re.fullmatch(
            r'(OUTLINE OF THE|LAWS OF THOUGHT\.?|NECESSARY LAWS OF THOUGHT\.?|PURE AND APPLIED LOGIC\.?|'
            r'ANALYTICAL OUTLINE\.?|SYNTHETICAL COMPENDIUM\.?|OF FALLACIES\.?|PROVINCE OF REASONING\.?|'
            r'ELEMENTS OF LOGIC\.?|PREFACE\.?|INTRODUCTION\.?|APPENDIX\.?|INDEX\.?)',
            line,
            re.I,
        ):
            if not section_hint and len(line) > 4:
                section_hint = line.title().rstrip('.')
            continue
        if idx < 5 and re.match(r'^(?:Chap\.?\s*[IVX]+\.?\s*)?§\s*\d+\.?\]?', line, re.I):
            if not section_hint:
                section_hint = line.strip(' []')
            # Keep if it has prose after it, drop if pure running header
            if len(line) < 40 and ']' in line:
                continue
        if idx < 4 and re.match(r'^\d{1,3}\s+(OUTLINE OF THE|LAWS OF THOUGHT|ANALYTICAL|SYNTHETICAL|OF FALLACIES)', line, re.I):
            m = re.match(r'^(\d{1,3})', line)
            if m:
                book_page = int(m.group(1))
            continue
        kept.append(line)

    joined = '\n'.join(kept)

    if source_id == 'whately':
        # Internet Archive OCR has many single-word lines; rejoin cleanly
        joined = re.sub(r'([A-Za-z])-\s*\n\s*([a-z])', r'\1\2', joined)
        joined = re.sub(r'\n{2,}', '\n\n', joined)
        # Merge single newlines into spaces
        paras = [re.sub(r'\s+', ' ', p).strip() for p in joined.split('\n\n') if p.strip()]
        out = '\n\n'.join(paras)
        # Clean OCR spacing before punctuation
        out = re.sub(r'\s+([,;:.!?])', r'\1', out)
    else:
        joined = re.sub(r'([A-Za-z])-\n([a-z])', r'\1\2', joined)
        joined = re.sub(r'\n{3,}', '\n\n', joined)
        paras = []
        buf = []
        for line in joined.split('\n'):
            if not line.strip():
                if buf:
                    paras.append(' '.join(buf))
                    buf = []
            elif re.match(r'^(§\s*\d+|PART\s+[IVX]+|CHAPTER\s+[IVX]+|APPENDIX)', line):
                if buf:
                    paras.append(' '.join(buf))
                    buf = []
                buf.append(line)
            else:
                buf.append(line)
        if buf:
            paras.append(' '.join(buf))
        out = '\n\n'.join(paras)

    out = re.sub(r'[ \t]{2,}', ' ', out).strip()

    if not section_hint:
        sec_matches = re.findall(r'§\s*(\d{1,3})\.?\s*([^\n.;]{0,50})', out)
        if sec_matches:
            num, title = sec_matches[0]
            title = title.strip(' .:-]')
            section_hint = f'§{num}' + (f' {title}' if len(title) > 2 else '')

    return out, book_page, section_hint


def index_source(conn, source_id, pdf_override=None):
    meta = PRESETS[source_id]
    pdf_path = pdf_override or meta['pdf']
    if not os.path.exists(pdf_path):
        print(f'ERROR: PDF not found at {pdf_path}', file=sys.stderr)
        sys.exit(1)

    doc = fitz.open(pdf_path)
    total_pages = len(doc)

    chunks = []
    total_words = 0
    for i, page in enumerate(doc):
        pdf_page = i + 1
        if pdf_page <= meta['skip_pages']:
            continue
        raw = page.get_text('text') or ''
        if 'digitized by google' in raw.lower() and len(raw) < 600:
            continue
        cleaned, book_page, section_hint = clean_ocr_page(raw, source_id)
        words = len(re.findall(r'\b[A-Za-z]{2,}\b', cleaned))
        if words < 25:
            continue
        page_label = book_page if book_page is not None else pdf_page
        ref = f'{meta["ref_prefix"]} p. {page_label}'
        chunks.append({
            'id': f'{source_id}_p{pdf_page}',
            'source_id': source_id,
            'pdf_page': pdf_page,
            'book_page': page_label,
            'section_hint': section_hint,
            'reference': ref,
            'content': cleaned,
        })
        total_words += words

    cur = conn.cursor()
    cur.execute('DELETE FROM companion_chunks WHERE source_id = ?', (source_id,))
    cur.execute('''
        INSERT OR REPLACE INTO companion_sources
        (id, short_name, title, author, year, page_count, chunk_count, word_count, summary)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ''', (
        source_id, meta['short_name'], meta['title'],
        meta['author'], meta['year'], total_pages,
        len(chunks), total_words, meta['summary'],
    ))
    cur.executemany('''
        INSERT INTO companion_chunks (id, source_id, pdf_page, book_page, section_hint, reference, content)
        VALUES (:id, :source_id, :pdf_page, :book_page, :section_hint, :reference, :content)
    ''', chunks)

    print(f'Indexed "{meta["title"]}" ({meta["author"]})')
    print(f'  PDF pages: {total_pages} | Indexed pages: {len(chunks)} | Words: {total_words:,}')


def main():
    targets = sys.argv[1:] if len(sys.argv) > 1 else ['whately']
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    cur.executescript('''
        CREATE TABLE IF NOT EXISTS companion_sources (
            id TEXT PRIMARY KEY,
            short_name TEXT NOT NULL,
            title TEXT NOT NULL,
            author TEXT NOT NULL,
            year TEXT,
            page_count INTEGER,
            chunk_count INTEGER,
            word_count INTEGER,
            summary TEXT
        );
        CREATE TABLE IF NOT EXISTS companion_chunks (
            id TEXT PRIMARY KEY,
            source_id TEXT NOT NULL,
            pdf_page INTEGER NOT NULL,
            book_page INTEGER NOT NULL,
            section_hint TEXT DEFAULT '',
            reference TEXT NOT NULL,
            content TEXT NOT NULL,
            FOREIGN KEY (source_id) REFERENCES companion_sources(id)
        );
    ''')

    for t in targets:
        if t not in PRESETS:
            print(f'Unknown source preset: {t}. Available: {", ".join(PRESETS)}', file=sys.stderr)
            sys.exit(1)
        index_source(conn, t)

    # Rebuild FTS5 across all companion sources
    cur.executescript('''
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
    ''')

    conn.commit()
    cur.execute('VACUUM')
    total_sources = cur.execute('SELECT COUNT(*) FROM companion_sources').fetchone()[0]
    total_chunks = cur.execute('SELECT COUNT(*) FROM companion_chunks').fetchone()[0]
    conn.close()
    size_mb = os.path.getsize(DB_PATH) / (1024 * 1024)
    print(f'DB ready: {DB_PATH} ({size_mb:.2f} MB) | {total_sources} companion sources | {total_chunks} total pages indexed')


if __name__ == '__main__':
    main()

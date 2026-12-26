import os
import re
import sqlite3
import sys
import fitz

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DB_PATH = os.path.join(ROOT, 'data', 'boole.db')
DEFAULT_PDF = r'c:\Users\KJ099\Downloads\An_Outline_of_the_Necessary_Laws_of_Thou.PDF.pdf'

SOURCE_ID = 'thomson'
SOURCE_META = {
    'id': SOURCE_ID,
    'short_name': 'Thomson (Outline)',
    'title': 'An Outline of the Necessary Laws of Thought: A Treatise on Pure and Applied Logic',
    'author': 'William Thomson',
    'year': '1842 / 1860',
    'summary': (
        'William Thomson\'s classic treatise on Pure and Applied Logic, covering Language, '
        'Conception, Judgment, Syllogism (including Sir William Hamilton\'s quantification of the predicate), '
        'Applied Logic, Induction, Method, and an Appendix on Indian Logic. Serves as a companion '
        'philosophical and logical reference alongside George Boole\'s 1854 treatise.'
    ),
}


def clean_ocr_page(raw_text):
    text = raw_text.replace('\r\n', '\n').replace('\r', '\n')
    lines = [l.strip() for l in text.split('\n')]

    # Drop empty leading/trailing lines and common running headers
    cleaned_lines = []
    book_page = None
    for idx, line in enumerate(lines):
        if not line:
            cleaned_lines.append('')
            continue
        # Detect top page number (e.g. "114" or "44" near top 3 lines)
        if idx < 3 and re.fullmatch(r'\d{1,3}', line):
            book_page = int(line)
            continue
        if idx < 4 and re.fullmatch(r'(OUTLINE OF THE|LAWS OF THOUGHT\.?|NECESSARY LAWS OF THOUGHT\.?|PURE AND APPLIED LOGIC\.?|APPENDIX\.?|PART [IVX]+\.?)', line, re.I):
            continue
        if idx < 3 and re.match(r'^\d{1,3}\s+(OUTLINE OF THE|LAWS OF THOUGHT)', line, re.I):
            m = re.match(r'^(\d{1,3})', line)
            if m:
                book_page = int(m.group(1))
            continue
        cleaned_lines.append(line)

    joined = '\n'.join(cleaned_lines)
    # Rejoin hyphenated line breaks: "ob-\njects" -> "objects"
    joined = re.sub(r'([A-Za-z])-\n([a-z])', r'\1\2', joined)
    # Collapse single line breaks inside paragraphs while preserving double breaks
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

    # Detect § section hints on this page
    sec_matches = re.findall(r'§\s*(\d{1,3})\.?\s*([^\n.;]{0,55})', out)
    section_hint = ''
    if sec_matches:
        num, title = sec_matches[0]
        title = title.strip(' .:-')
        section_hint = f'§{num}' + (f' {title}' if len(title) > 2 else '')
    return out, book_page, section_hint


def main():
    pdf_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_PDF
    if not os.path.exists(pdf_path):
        print(f'ERROR: PDF not found at {pdf_path}', file=sys.stderr)
        sys.exit(1)

    doc = fitz.open(pdf_path)
    total_pages = len(doc)

    chunks = []
    total_words = 0
    for i, page in enumerate(doc):
        pdf_page = i + 1
        raw = page.get_text('text') or ''
        # Skip Google Books cover notice & near-empty / library stamp pages
        if pdf_page <= 7:
            continue
        if 'digitized by google' in raw.lower() and len(raw) < 600:
            continue
        cleaned, book_page, section_hint = clean_ocr_page(raw)
        words = len(re.findall(r'\b[A-Za-z]{2,}\b', cleaned))
        if words < 25:
            continue
        page_label = book_page if book_page is not None else pdf_page
        ref = f'Thomson p. {page_label}'
        chunks.append({
            'id': f'{SOURCE_ID}_p{pdf_page}',
            'source_id': SOURCE_ID,
            'pdf_page': pdf_page,
            'book_page': page_label,
            'section_hint': section_hint,
            'reference': ref,
            'content': cleaned,
        })
        total_words += words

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

        DROP TABLE IF EXISTS companion_fts;
        CREATE VIRTUAL TABLE companion_fts USING fts5(
            chunk_id UNINDEXED,
            source_id UNINDEXED,
            reference,
            section_hint,
            content,
            tokenize = 'porter unicode61'
        );
    ''')

    cur.execute('DELETE FROM companion_chunks WHERE source_id = ?', (SOURCE_ID,))
    cur.execute('''
        INSERT OR REPLACE INTO companion_sources
        (id, short_name, title, author, year, page_count, chunk_count, word_count, summary)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ''', (
        SOURCE_META['id'], SOURCE_META['short_name'], SOURCE_META['title'],
        SOURCE_META['author'], SOURCE_META['year'], total_pages,
        len(chunks), total_words, SOURCE_META['summary'],
    ))

    cur.executemany('''
        INSERT INTO companion_chunks (id, source_id, pdf_page, book_page, section_hint, reference, content)
        VALUES (:id, :source_id, :pdf_page, :book_page, :section_hint, :reference, :content)
    ''', chunks)

    # Populate FTS for all companion chunks
    cur.execute('''
        INSERT INTO companion_fts (chunk_id, source_id, reference, section_hint, content)
        SELECT id, source_id, reference, section_hint, content FROM companion_chunks
    ''')

    conn.commit()
    cur.execute('VACUUM')
    conn.close()

    size_mb = os.path.getsize(DB_PATH) / (1024 * 1024)
    print(f'Indexed "{SOURCE_META["title"]}" ({SOURCE_META["author"]})')
    print(f'  PDF pages: {total_pages} | Indexed pages: {len(chunks)} | Words: {total_words:,}')
    print(f'  Updated DB: {DB_PATH} ({size_mb:.2f} MB)')


if __name__ == '__main__':
    main()

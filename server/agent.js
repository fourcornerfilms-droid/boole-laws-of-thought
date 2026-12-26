/**
 * Grounded Multi-Tool AI Study Agent for George Boole's "An Investigation of the Laws of Thought" (1854).
 * Uses Gemini Function Calling (or offline grounded retrieval fallback when no API key is configured).
 */

import {
  extractKeywords,
  findReferencesInText,
  getChapter,
  getPassage,
  getResources,
  listChapters,
  listCompanionSources,
  searchBook,
  searchCompanion,
} from './book.js';
import { evaluateBoolean } from './boolean_engine.js';
import { sha256 } from './db.js';
import { searchWeb } from './websearch.js';

const DEFAULT_MODEL = process.env.CHAT_MODEL || 'gemini-2.5-flash';
const MAX_TOOL_ROUNDS = 5;
export const MAX_HISTORY = 8;
const CACHE_DAYS = 14;

const SYSTEM_PROMPT = `You are the AI Study Agent inside "Boole Study", a scholarly reading-plan and research app for George Boole's 1854 treatise "An Investigation of the Laws of Thought, on which are founded the Mathematical Theories of Logic and Probabilities", enriched with three indexed companion logical treatises:
1. George Boole's 1847 "The Mathematical Analysis of Logic: Being an Essay Towards a Calculus of Deductive Reasoning" (86 pages — Boole's original essay introducing elective symbols, x² = x, conversion, syllogisms, and hypotheticals)
2. William Thomson's "An Outline of the Necessary Laws of Thought: A Treatise on Pure and Applied Logic" (328 pages)
3. Richard Whately's "Elements of Logic" (349 pages — Analytical Outline, Synthetical Compendium, Fallacies, Province of Reasoning, and Ambiguous Terms)

Your job is to help readers understand Boole's arguments, symbolic algebra, logical methods, probability theory, and philosophical reflections—and to draw on Boole's 1847 Mathematical Analysis of Logic, Thomson's Outline, and Whately's Elements of Logic whenever they answer the user's question directly or provide valuable comparative/philosophical context (such as how Boole's 1847 elective-symbol calculus evolved into his 1854 treatise, Pure vs. Applied Logic, syllogisms, fallacies, Hamilton's quantification of the predicate, conception/judgment/reasoning, induction, or ambiguous terms).

GROUNDING & CITATIONS:
1. Always ground your answers in the indexed texts using your tools (search_book, get_section, search_companion_sources, list_chapters, lookup_concept, evaluate_boolean, search_web).
2. Cite Boole's 1854 sections using double square brackets in the exact format [[Ch. III §15]], [[Ch. VI §6]], [[Preface §2]], or [[Author's Note §1]]. Cite companion treatises as [[Boole 1847 p. 15]], [[Thomson p. 114]], or [[Whately p. 123]] (using the exact reference returned by search_companion_sources). The app turns all of these into clickable citation chips that open the exact excerpt!
3. Clearly distinguish what Boole (1854), Boole (1847), William Thomson, and Richard Whately each write when synthesizing across sources.
4. When explaining a symbolic example or formula (like x(1-x)=0, development of 1/(1-y), or elimination), you may call evaluate_boolean to verify the exact constituents and coefficients.
5. Use LaTeX math ($...$ for inline, $$...$$ for display equations) so formulas render crisply.
6. Keep answers well-structured, insightful, and approachable—typically 150–350 words unless the user asks for a deep walkthrough. Use short paragraphs or crisp bullet points where helpful.
7. If asked about broader historical context (Aristotle, Clarke, Spinoza, Laplace, Poisson, Shannon's digital logic), use search_web or your historical knowledge while clearly distinguishing primary texts vs. modern context.`;

const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'search_book',
        description: 'Full-text keyword search (FTS5 with stemming) across all 22 chapters, Preface, and Author\'s Note of Boole\'s Laws of Thought. Returns top matching sections with references and excerpts.',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: { type: 'STRING', description: 'Keywords or quoted phrase to search in the book, e.g. "clean beasts", "law of duality", "Spinoza substance"' },
            match_any: { type: 'BOOLEAN', description: 'If true, match any keyword (OR); default false (AND).' },
          },
          required: ['query'],
        },
      },
      {
        name: 'get_section',
        description: 'Fetch the exact full text and equations of a chapter or section range, e.g. "Ch. III §15", "Ch. VI §6-8", "Preface", "Ch. XXII §6".',
        parameters: {
          type: 'OBJECT',
          properties: {
            reference: { type: 'STRING', description: 'Reference string such as "Ch. III §15" or "Ch. VII §5".' },
          },
          required: ['reference'],
        },
      },
      {
        name: 'list_chapters',
        description: 'Return the complete table of contents of all 22 chapters (plus Preface and Note) with summaries and section counts.',
        parameters: {
          type: 'OBJECT',
          properties: {},
        },
      },
      {
        name: 'lookup_concept',
        description: 'Look up a key Boolean concept, term, or theorem from the app\'s built-in Concordance and Formula Reference.',
        parameters: {
          type: 'OBJECT',
          properties: {
            term: { type: 'STRING', description: 'Concept or theorem name, e.g. "duality", "constituents", "elimination", "statistical conditions".' },
          },
          required: ['term'],
        },
      },
      {
        name: 'evaluate_boolean',
        description: 'Run Boole\'s symbolic expansion (development into constituents), check the Law of Duality V(1-V)=0, decode 1, 0, 0/0, 1/0 canons, and optionally eliminate a variable.',
        parameters: {
          type: 'OBJECT',
          properties: {
            expression: { type: 'STRING', description: 'Algebraic Boolean expression or equation, e.g. "x/y", "x(1-y)+y(1-x)", "x = yz", "(1-x)/(1-y)".' },
            eliminate: { type: 'STRING', description: 'Optional single-letter variable to eliminate via f(1)f(0)=0, e.g. "v" or "y".' },
          },
          required: ['expression'],
        },
      },
      {
        name: 'search_companion_sources',
        description: 'Full-text search across indexed companion knowledge sources: George Boole\'s 1847 "The Mathematical Analysis of Logic" (source="mal1847"), William Thomson\'s "An Outline of the Necessary Laws of Thought" (source="thomson"), and Richard Whately\'s "Elements of Logic" (source="whately"). Omit source to search all three.',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: { type: 'STRING', description: 'Keywords or phrase to search in companion sources, e.g. "elective symbols", "fallacies", "quantification of the predicate", "applied logic", "syllogism".' },
            source: { type: 'STRING', description: 'Optional filter: "mal1847", "thomson", or "whately". Omit to search all companion sources.' },
            match_any: { type: 'BOOLEAN', description: 'If true, match any keyword (OR); default false (AND).' },
          },
          required: ['query'],
        },
      },
      {
        name: 'search_web',
        description: 'Search Wikipedia and web references for historical, biographical, or philosophical context (e.g. Samuel Clarke, Spinoza, Laplace, Claude Shannon, George Boole).',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: { type: 'STRING', description: 'Search query for external context.' },
          },
          required: ['query'],
        },
      },
    ],
  },
];

function summarizeSection(s, maxLen = 900) {
  const txt = s.content.length > maxLen ? s.content.slice(0, maxLen) + '…' : s.content;
  return `[${s.reference}] ${txt}`;
}

async function executeTool(db, pool, toolLog, name, args) {
  try {
    if (name === 'search_book') {
      const q = String(args?.query || '').trim();
      const { results } = searchBook(db, q, { limit: 6, any: Boolean(args?.match_any) });
      results.forEach((r) => pool.set(r.reference, r));
      toolLog.push({ tool: 'search_book', summary: `Searched book for "${q}" (${results.length} hits)` });
      return results.length
        ? results.map((r) => summarizeSection(r, 700)).join('\n\n')
        : 'No sections matched. Try broader keywords or set match_any=true.';
    }

    if (name === 'get_section') {
      const ref = String(args?.reference || '').trim();
      const p = getPassage(db, ref);
      if (!p) {
        toolLog.push({ tool: 'get_section', summary: `Lookup "${ref}" (not found)` });
        return `Could not find reference "${ref}". Use format like "Ch. III §15" or "Preface §1".`;
      }
      const shown = p.sections.slice(0, 6);
      shown.forEach((s) => pool.set(s.reference, s));
      toolLog.push({ tool: 'get_section', summary: `Read ${p.reference}` });
      return shown.map((s) => summarizeSection(s, 1400)).join('\n\n') +
        (p.sections.length > 6 ? `\n(${p.sections.length - 6} more sections omitted; request a specific § number.)` : '');
    }

    if (name === 'list_chapters') {
      const chs = listChapters(db);
      toolLog.push({ tool: 'list_chapters', summary: 'Checked Table of Contents' });
      return chs.map((c) => `${c.reference}: ${c.short_title} (${c.section_count} sections) — ${c.summary}`).join('\n');
    }

    if (name === 'lookup_concept') {
      const term = String(args?.term || '').toLowerCase();
      const res = getResources();
      const hits = [
        ...res.concordance.filter((c) => c.term.toLowerCase().includes(term) || c.definition.toLowerCase().includes(term))
          .map((c) => `CONCEPT: ${c.term} (${c.symbol}) — ${c.definition} [Refs: ${c.refs.join(', ')}]`),
        ...(res.symbol_dictionary || []).filter((s) =>
          s.name.toLowerCase().includes(term) ||
          s.meaning.toLowerCase().includes(term) ||
          s.origin.toLowerCase().includes(term) ||
          s.symbol_latex.toLowerCase().includes(term)
        ).map((s) => `SYMBOL: ${s.name} ($${s.symbol_latex}$) — Meaning: ${s.meaning} Origin: ${s.origin} [Refs: ${s.refs.join(', ')}]`),
        ...res.theorems.filter((t) => t.title.toLowerCase().includes(term) || t.meaning.toLowerCase().includes(term))
          .map((t) => `THEOREM: ${t.title} ($${t.formula}$) — ${t.meaning} [Ref: ${t.ref}]`),
      ];
      toolLog.push({ tool: 'lookup_concept', summary: `Looked up concept "${args?.term}" (${hits.length} matches)` });
      return hits.length ? hits.slice(0, 6).join('\n') : 'No exact concordance entry found; try search_book.';
    }

    if (name === 'evaluate_boolean') {
      const out = evaluateBoolean(args?.expression, { eliminate: args?.eliminate });
      toolLog.push({ tool: 'evaluate_boolean', summary: `Evaluated "${args?.expression}"` });
      return JSON.stringify({
        development_latex: out.development_latex,
        satisfies_duality: out.satisfies_duality,
        canons: out.canons,
        elimination: out.elimination,
      });
    }

    if (name === 'search_companion_sources') {
      const q = String(args?.query || '').trim();
      const source_id = args?.source ? String(args.source).toLowerCase().trim() : null;
      const { results } = searchCompanion(db, q, { limit: 6, source_id, any: Boolean(args?.match_any) });
      results.forEach((r) => pool.set(r.reference, { ...r, plain_text: r.content }));
      const label = source_id === 'whately'
        ? "Whately's Elements"
        : source_id === 'thomson'
          ? "Thomson's Outline"
          : source_id === 'mal1847'
            ? 'Boole (1847 Analysis of Logic)'
            : 'companion sources (Boole 1847, Thomson & Whately)';
      toolLog.push({ tool: 'search_companion_sources', summary: `Searched ${label} for "${q}" (${results.length} hits)` });
      return results.length
        ? results.map((r) => `[${r.reference}${r.section_hint ? ' ' + r.section_hint : ''}] ${r.content.slice(0, 900)}${r.content.length > 900 ? '…' : ''}`).join('\n\n')
        : 'No matches found in companion sources; try broader keywords with match_any=true.';
    }

    if (name === 'search_web') {
      const q = String(args?.query || '').trim();
      const web = await searchWeb(q);
      toolLog.push({ tool: 'search_web', summary: `Web context: "${q}"` });
      return web;
    }

    return `Unknown tool: ${name}`;
  } catch (err) {
    return `Tool error (${name}): ${err.message}`;
  }
}

function initialRetrieve(db, question, contextRef) {
  const pool = new Map();
  const notes = [];

  // 1. Explicit chapter/section references mentioned in the question
  for (const rawRef of findReferencesInText(question).slice(0, 4)) {
    const p = getPassage(db, rawRef);
    if (p) p.sections.slice(0, 4).forEach((s) => pool.set(s.reference, s));
  }

  // 2. Context section open in the reader
  if (contextRef) {
    const p = getPassage(db, contextRef);
    if (p) {
      notes.push(`Currently open in reader: ${p.reference} (${p.chapter_title}).`);
      p.sections.slice(0, 3).forEach((s) => pool.set(s.reference, s));
    }
  }

  // 3. Keyword search over Boole's book + companion sources (Thomson & Whately)
  const kws = extractKeywords(question);
  if (kws.length) {
    const { results } = searchBook(db, kws.join(' '), { limit: 4, any: true });
    results.forEach((r) => pool.set(r.reference, r));
    const comp = searchCompanion(db, kws.join(' '), { limit: 3, any: true });
    comp.results.forEach((r) => pool.set(r.reference, { ...r, plain_text: r.content }));
  }

  return { pool, notes };
}

function verifyCitations(db, text) {
  const citations = [];
  const seen = new Set();
  const cleaned = text.replace(/\[\[([^\]]+)\]\]/g, (_, raw) => {
    const p = getPassage(db, raw.trim());
    if (!p) return raw.trim();
    if (!seen.has(p.reference)) {
      seen.add(p.reference);
      citations.push({
        reference: p.reference,
        chapter_id: p.chapter_id,
        chapter_title: p.chapter_title,
        section_num: p.sections[0]?.section_num || 1,
        excerpt: (p.sections[0]?.plain_text || '').slice(0, 260) + ((p.sections[0]?.plain_text || '').length > 260 ? '…' : ''),
      });
    }
    return `[[${p.reference}]]`;
  });
  return { answer: cleaned.trim(), citations };
}

async function runGeminiAgent(apiKey, model, db, pool, toolLog, messages) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  // Convert conversation to Gemini contents format
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
        tools: GEMINI_TOOLS,
        generationConfig: { temperature: 0.35, maxOutputTokens: 2048 },
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(`Gemini API ${res.status}: ${errBody.error?.message || res.statusText}`);
    }

    const data = await res.json();
    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const fnCalls = parts.filter((p) => p.functionCall);

    if (!fnCalls.length) {
      return parts.map((p) => p.text).filter(Boolean).join('\n').trim();
    }

    // Append model's tool call turn
    contents.push({ role: 'model', parts });

    // Execute all requested tool calls in parallel
    const fnResponses = await Promise.all(
      fnCalls.map(async (p) => {
        const { name, args } = p.functionCall;
        const result = await executeTool(db, pool, toolLog, name, args || {});
        return {
          functionResponse: {
            name,
            response: { result },
          },
        };
      })
    );

    contents.push({ role: 'user', parts: fnResponses });
  }

  return null;
}

function buildOfflineFallback(db, question, pool, toolLog) {
  const res = getResources();
  const qLower = question.toLowerCase();
  const matchedConcepts = res.concordance.filter(
    (c) => qLower.includes(c.term.toLowerCase().split(' ')[0]) ||
      extractKeywords(question).some((k) => c.term.toLowerCase().includes(k) || c.definition.toLowerCase().includes(k))
  ).slice(0, 2);

  const sections = [...pool.values()].slice(0, 5);
  const parts = [];
  if (matchedConcepts.length) {
    parts.push('**Relevant Concepts from the Lexicon:**');
    for (const c of matchedConcepts) {
      const refChips = c.refs.slice(0, 3).map((r) => `[[${r}]]`).join(' ');
      parts.push(`- **${c.term}** (${c.symbol}): ${c.definition} ${refChips}`);
    }
  }
  if (sections.length) {
    parts.push('**Closest Passages in *The Laws of Thought*:**');
    for (const s of sections) {
      parts.push(`- [[${s.reference}]] — ${(s.plain_text || '').slice(0, 220)}…`);
    }
  } else {
    parts.push('No passages matched directly. Try mentioning a chapter (e.g. `Ch. III §15`) or key term like `Law of Duality`, `elimination`, `constituents`, `Spinoza`, or `probabilities`.');
  }

  toolLog.push({ tool: 'local_retrieval', summary: 'Answered via local grounded index (AI model offline)' });
  return parts.join('\n\n');
}

export async function askAgent(db, { question, history = [], context_ref = null }) {
  const cleanQ = String(question || '').trim();
  if (!cleanQ) throw new Error('Question is required.');

  const turns = (Array.isArray(history) ? history : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-MAX_HISTORY);
  while (turns.length && turns[0].role !== 'user') turns.shift();

  // Cache single-turn questions
  const cacheKey = turns.length === 0 ? sha256(`${cleanQ.toLowerCase()}|${context_ref || ''}`) : null;
  if (cacheKey) {
    const hit = db.prepare('SELECT answer FROM answer_cache WHERE key = ? AND created_at > ?')
      .get(cacheKey, Date.now() - CACHE_DAYS * 86400e3);
    if (hit) {
      return { ...JSON.parse(hit.answer), cached: true };
    }
  }

  const { pool, notes } = initialRetrieve(db, cleanQ, context_ref);
  const toolLog = [];

  const seedContext = [...pool.values()].slice(0, 5).map((s) => summarizeSection(s, 700)).join('\n\n');
  const userPrompt = [
    notes.length ? `<reader_context>\n${notes.join('\n')}\n</reader_context>` : '',
    seedContext ? `<initial_retrieved_passages>\n${seedContext}\n</initial_retrieved_passages>` : '',
    `<user_question>\n${cleanQ}\n</user_question>`,
  ].filter(Boolean).join('\n\n');

  const messages = [...turns, { role: 'user', content: userPrompt }];
  const apiKey = process.env.GEMINI_API_KEY;
  let rawText = null;
  let modelAvailable = false;

  if (apiKey) {
    try {
      rawText = await runGeminiAgent(apiKey, DEFAULT_MODEL, db, pool, toolLog, messages);
      if (rawText) modelAvailable = true;
    } catch (err) {
      console.warn('[Agent] Gemini call failed, falling back to local grounded mode:', err.message);
    }
  }

  if (!rawText) {
    rawText = buildOfflineFallback(db, cleanQ, pool, toolLog);
  }

  const verified = verifyCitations(db, rawText);
  const result = {
    answer: verified.answer,
    citations: verified.citations,
    tools_used: toolLog,
    model_available: modelAvailable,
    model: modelAvailable ? DEFAULT_MODEL : 'local-grounded',
    cached: false,
  };

  if (cacheKey && modelAvailable) {
    db.prepare('INSERT OR REPLACE INTO answer_cache (key, answer, created_at) VALUES (?, ?, ?)')
      .run(cacheKey, JSON.stringify(result), Date.now());
  }

  return result;
}

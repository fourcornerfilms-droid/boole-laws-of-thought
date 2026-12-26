const STORAGE_KEY = 'boole_study_state_v1';
const DEVICE_KEY = 'boole_study_device_id';

const defaultState = () => ({
  completed: {},      // { ch1: '2026-12-26', ... }
  bookmarks: {},      // { 'Ch. III §15': { ref, chapter_id, section_num, excerpt, created_at } }
  highlights: {},     // { 'Ch. III §15': true }
  notes: {},          // { 'Ch. III §15': 'My reflection...' }
  firstPerusalOnly: false,
  theme: 'light',     // light | sepia | dark
  fontSize: 18,
  activeWeek: 1,
  lastChapter: 'ch1',
  chatHistory: [],    // [{ role, content, citations?, tools_used?, model? }]
});

const app = {
  tab: 'today',
  resourceSubtab: 'concordance',
  chapters: [],
  chapterMap: new Map(),
  plan: null,
  resources: null,
  health: null,
  state: loadLocalState(),
  readerChapter: null,
  readerHighlightSection: null,
  chatContextRef: null,
  chatLoading: false,
  labResult: null,
  labExpr: 'x = yz',
  labElim: '',
};

function getDeviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = 'dev_' + Math.random().toString(36).slice(2, 12);
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

function loadLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...defaultState(), ...JSON.parse(raw) } : defaultState();
  } catch {
    return defaultState();
  }
}

let syncTimer = null;
function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(app.state));
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    fetch('/v1/local/progress', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ device_id: getDeviceId(), state: app.state }),
    }).catch(() => {});
  }, 400);
}

function applyAppearance() {
  document.documentElement.setAttribute('data-theme', app.state.theme);
  document.documentElement.style.setProperty('--reader-size', `${app.state.fontSize}px`);
  const lbl = document.getElementById('theme-label');
  if (lbl) lbl.textContent = app.state.theme[0].toUpperCase() + app.state.theme.slice(1);
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMath(el) {
  if (window.renderMathInElement) {
    window.renderMathInElement(el, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
      ],
      throwOnError: false,
    });
  }
}

/** Convert simple markdown + [[Ref]] citations into safe HTML while preserving $...$ and $$...$$ */
function renderRichText(raw) {
  const mathTokens = [];
  let s = String(raw || '');
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, (m) => {
    const i = mathTokens.push(m) - 1;
    return `@@M${i}@@`;
  });
  s = s.replace(/\$([^$\n]+?)\$/g, (m) => {
    const i = mathTokens.push(m) - 1;
    return `@@M${i}@@`;
  });

  s = esc(s);
  // Citations [[Ch. III §15]]
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, ref) =>
    `<button type="button" class="cite-chip" data-cite="${ref}">📖 ${ref}</button>`
  );
  // Footnote markers [fn:1]
  s = s.replace(/\[fn:(\d+)\]/g, '<sup>[$1]</sup>');
  // Bold & italic (support nested italics inside bold)
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');

  // Paragraphs / headings / blockquotes / bullet lists
  const blocks = s.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const html = blocks.map((b) => {
    if (/^#{2,4}\s+/.test(b)) {
      const m = b.match(/^(#{2,4})\s+(.+)/);
      const level = Math.min(4, Math.max(3, m[1].length));
      return `<h${level} style="margin:12px 0 6px;">${m[2]}</h${level}>`;
    }
    if (b.startsWith('&gt; ')) {
      return `<blockquote>${b.replace(/^&gt;\s?/gm, '').replace(/\n/g, '<br>')}</blockquote>`;
    }
    if (/^- /m.test(b)) {
      const items = b.split('\n').map((l) => l.replace(/^- /, '').trim()).filter(Boolean);
      return `<ul>${items.map((it) => `<li>${it}</li>`).join('')}</ul>`;
    }
    return `<p>${b.replace(/\n/g, '<br>')}</p>`;
  }).join('');

  return html.replace(/@@M(\d+)@@/g, (_, idx) => mathTokens[Number(idx)]);
}

function getTrackChapters() {
  return app.state.firstPerusalOnly
    ? app.chapters.filter((c) => c.first_perusal)
    : app.chapters;
}

function getStats() {
  const track = getTrackChapters();
  const completedIds = track.filter((c) => app.state.completed[c.id]);
  const pct = track.length ? Math.round((completedIds.length / track.length) * 100) : 0;
  const totalMinutes = track.reduce((a, c) => a + c.est_minutes, 0);
  const doneMinutes = completedIds.reduce((a, c) => a + c.est_minutes, 0);
  const bookmarkCount = Object.keys(app.state.bookmarks).length;
  const noteCount = Object.values(app.state.notes).filter((n) => n && n.trim()).length;
  return { total: track.length, done: completedIds.length, pct, totalMinutes, doneMinutes, bookmarkCount, noteCount };
}

function toggleChapterDone(chId) {
  if (app.state.completed[chId]) {
    delete app.state.completed[chId];
    showToast('Marked as unread');
  } else {
    app.state.completed[chId] = new Date().toISOString().slice(0, 10);
    showToast('Progress saved!');
  }
  saveState();
  render();
}

async function openChapter(chId, sectionNum = null) {
  app.tab = 'reader';
  app.state.lastChapter = chId;
  app.readerHighlightSection = sectionNum;
  saveState();
  updateTabButtons();
  const view = document.getElementById('view');
  view.innerHTML = `<div class="card" style="text-align:center;padding:40px;">Loading chapter…</div>`;
  const res = await fetch(`/v1/chapters/${encodeURIComponent(chId)}`);
  if (!res.ok) {
    showToast('Could not load chapter');
    return;
  }
  app.readerChapter = await res.json();
  render();
  if (sectionNum) {
    setTimeout(() => {
      const target = document.getElementById(`sec-${sectionNum}`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.add('focus-flash');
        setTimeout(() => target.classList.remove('focus-flash'), 2400);
      }
    }, 80);
  } else {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

async function openCitationModal(rawRef) {
  const backdrop = document.getElementById('modal-backdrop');
  const title = document.getElementById('modal-title');
  const kicker = document.getElementById('modal-kicker');
  const body = document.getElementById('modal-body');
  const foot = document.getElementById('modal-foot');

  kicker.textContent = 'Citation Preview';
  title.textContent = rawRef;
  body.innerHTML = '<p style="color:var(--muted)">Fetching passage…</p>';
  foot.innerHTML = '';
  backdrop.hidden = false;

  try {
    const res = await fetch(`/v1/passage?ref=${encodeURIComponent(rawRef)}`);
    if (!res.ok) throw new Error('Not found');
    const data = await res.json();
    kicker.textContent = data.is_companion ? `Companion Source · ${data.chapter_title}` : data.chapter_title;
    title.textContent = data.reference;
    body.innerHTML = data.sections.slice(0, 4).map((s) => `
      <div style="margin-bottom:16px;">
        <div style="margin-bottom:6px;"><span class="sec-num-badge">${esc(s.reference)}</span>${s.heading && data.is_companion ? `<span style="margin-left:8px;font-size:12.5px;color:var(--muted);">${esc(s.heading)}</span>` : ''}</div>
        <div class="prose">${renderRichText(s.content)}</div>
      </div>
    `).join('');
    renderMath(body);
    const firstSec = data.sections[0]?.section_num || 1;
    foot.innerHTML = data.is_companion
      ? `<button type="button" class="btn btn-primary btn-sm" id="modal-ask">Ask AI about this</button>`
      : `
        <button type="button" class="btn btn-secondary btn-sm" id="modal-ask">Ask AI about this</button>
        <button type="button" class="btn btn-primary btn-sm" id="modal-open">Open in Reader →</button>
      `;
    const openBtn = document.getElementById('modal-open');
    if (openBtn) {
      openBtn.onclick = () => {
        closeModal();
        openChapter(data.chapter_id, firstSec);
      };
    }
    document.getElementById('modal-ask').onclick = () => {
      closeModal();
      askAboutSection(data.reference);
    };
  } catch {
    body.innerHTML = `<p>Could not find passage <strong>${esc(rawRef)}</strong> in the database.</p>`;
  }
}

function closeModal() {
  document.getElementById('modal-backdrop').hidden = true;
}

function askAboutSection(ref, prefill = '') {
  app.chatContextRef = ref;
  app.tab = 'chat';
  updateTabButtons();
  render();
  const input = document.getElementById('chat-input');
  if (input) {
    if (prefill) input.value = prefill;
    input.focus();
  }
}

function updateTabButtons() {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === app.tab);
  });
}

/* ==================== RENDER VIEWS ==================== */

function renderTodayView() {
  const stats = getStats();
  const weeks = app.plan.weeks;
  const wk = weeks.find((w) => w.week === app.state.activeWeek) || weeks[0];
  const wkChapters = wk.chapters.map((id) => app.chapterMap.get(id)).filter(Boolean);
  const nextUnread = getTrackChapters().find((c) => !app.state.completed[c.id]) || app.chapters[0];

  return `
    <section class="hero-card">
      <div class="hero-kicker">George Boole · 1854 · ${app.state.firstPerusalOnly ? 'First-Perusal Track (21 Chapters)' : 'Complete Treatise (24 Sections)'}</div>
      <h1 class="hero-title">An Investigation of the Laws of Thought</h1>
      <p class="hero-sub">Study Boole's founding treatise of Boolean algebra, symbolic logic, and probability theory with a guided ${app.plan.total_weeks}-week plan (1 chapter per week), interactive Boolean Lab, concordance, and grounded AI Study Agent.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button type="button" class="btn" style="background:#fff;color:#1E3A8A;" data-open-ch="${nextUnread.id}">
          ${stats.done > 0 ? `Continue: ${esc(nextUnread.reference)}` : `Start Reading: ${esc(nextUnread.reference)}`} →
        </button>
        <button type="button" class="btn" style="background:rgba(255,255,255,0.16);color:#fff;border-color:rgba(255,255,255,0.28);" data-goto="chat">
          Ask Boole AI Agent
        </button>
      </div>
      <div class="progress-bar-wrap"><div class="progress-bar-fill" style="width:${stats.pct}%"></div></div>
      <div class="stats-row">
        <div class="stat-box"><div class="stat-val">${stats.done} / ${stats.total}</div><div class="stat-lbl">Chapters Read (${stats.pct}%)</div></div>
        <div class="stat-box"><div class="stat-val">Week ${wk.week}</div><div class="stat-lbl">of ${app.plan.total_weeks} Guided Weeks</div></div>
        <div class="stat-box"><div class="stat-val">${stats.bookmarkCount}</div><div class="stat-lbl">Bookmarks Saved</div></div>
        <div class="stat-box"><div class="stat-val">${stats.noteCount}</div><div class="stat-lbl">Study Notes</div></div>
      </div>
    </section>

    <div class="section-header">
      <h2>Week ${wk.week}: ${esc(wk.theme)}</h2>
      <div style="display:flex;gap:6px;">
        <button type="button" class="btn btn-secondary btn-sm" id="prev-week" ${wk.week <= 1 ? 'disabled' : ''}>← Prev</button>
        <button type="button" class="btn btn-secondary btn-sm" id="next-week" ${wk.week >= weeks.length ? 'disabled' : ''}>Next →</button>
      </div>
    </div>

    <div class="card">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <span class="badge badge-blue">${esc(wk.part_title)}</span>
      </div>
      <p style="margin:0 0 12px;color:var(--ink-secondary);">${esc(wk.focus)}</p>
      <div style="background:var(--accent-soft);padding:12px 14px;border-radius:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div style="font-size:13.5px;"><strong>Key Study Question:</strong> ${esc(wk.key_question)}</div>
        <button type="button" class="btn btn-primary btn-sm" id="ask-week-q">Discuss with AI</button>
      </div>
    </div>

    <div class="chapter-list">
      ${wkChapters.map((c) => renderChapterRow(c)).join('')}
    </div>

    <div class="section-header">
      <h2>Quick Study Resources</h2>
    </div>
    <div class="grid-2">
      <div class="card" style="margin:0;">
        <span class="badge badge-gold">Interactive Tool</span>
        <h3 style="margin:8px 0 6px;">Boolean Algebra & Expansion Lab</h3>
        <p style="margin:0 0 12px;font-size:13.5px;color:var(--muted);">Test Boole's Development Theorem $f(x,y)$, decode $\\frac{0}{0}$ and $\\frac{1}{0}$ coefficients, and run elimination $f(1)f(0)=0$ live.</p>
        <button type="button" class="btn btn-secondary btn-sm" data-open-res="lab">Open Boolean Lab →</button>
      </div>
      <div class="card" style="margin:0;">
        <span class="badge badge-blue">Reference</span>
        <h3 style="margin:8px 0 6px;">Concordance & Theorem Sheet</h3>
        <p style="margin:0 0 12px;font-size:13.5px;color:var(--muted);">Explore 19 core Boolean concepts, 13 foundational equations, and historical context from Aristotle to Claude Shannon.</p>
        <button type="button" class="btn btn-secondary btn-sm" data-open-res="concordance">Browse Resources →</button>
      </div>
    </div>
  `;
}

function renderChapterRow(c) {
  const isDone = Boolean(app.state.completed[c.id]);
  const optional = !c.first_perusal;
  return `
    <div class="chapter-item ${isDone ? 'done' : ''}">
      <button type="button" class="check-circle ${isDone ? 'checked' : ''}" data-toggle-ch="${c.id}" aria-label="Mark ${esc(c.reference)} as read">✓</button>
      <div class="chapter-meta">
        <div class="chapter-title-row">
          <span class="chapter-ref">${esc(c.reference)}</span>
          <span class="chapter-name">${esc(c.short_title)}</span>
          ${optional ? '<span class="badge badge-gold">Optional on 1st Perusal</span>' : ''}
          ${isDone ? '<span class="badge badge-green">Read</span>' : ''}
        </div>
        <p class="chapter-summary">${esc(c.summary)}</p>
        <div class="chapter-submeta">
          <span>${c.section_count} sections</span>
          <span>${c.word_count.toLocaleString()} words</span>
          <span>~${c.est_minutes} min read</span>
        </div>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-open-ch="${c.id}">Read</button>
    </div>
  `;
}

function renderPlanView() {
  const parts = [1, 2, 3, 4].map((p) => ({
    part: p,
    title: app.chapters.find((c) => c.part === p)?.part_title || `Part ${p}`,
    weeks: app.plan.weeks.filter((w) => w.part === p),
  }));

  return `
    <div class="section-header" style="margin-top:0;">
      <div>
        <h2>${app.plan.total_weeks}-Week Guided Study Plan</h2>
        <p style="margin:4px 0 0;color:var(--muted);font-size:14px;">${esc(app.plan.subtitle)}</p>
      </div>
      <label style="display:inline-flex;align-items:center;gap:8px;font-size:13.5px;font-weight:600;cursor:pointer;">
        <input type="checkbox" id="toggle-first-perusal" ${app.state.firstPerusalOnly ? 'checked' : ''}>
        First-Perusal Track (skip Ch. X, XIV, XIX)
      </label>
    </div>

    ${parts.map((pt) => `
      <div class="section-header"><h2>${esc(pt.title)}</h2></div>
      ${pt.weeks.map((wk) => {
        const chs = wk.chapters.map((id) => app.chapterMap.get(id)).filter(Boolean)
          .filter((c) => !app.state.firstPerusalOnly || c.first_perusal);
        const allDone = chs.length > 0 && chs.every((c) => app.state.completed[c.id]);
        return `
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
              <div>
                <span class="badge ${allDone ? 'badge-green' : 'badge-blue'}">Week ${wk.week}</span>
                <strong style="margin-left:8px;font-size:15.5px;">${esc(wk.theme)}</strong>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" data-set-week="${wk.week}">Set as Current Week</button>
            </div>
            <p style="margin:0 0 12px;font-size:13.5px;color:var(--muted);">${esc(wk.focus)}</p>
            <div class="chapter-list">
              ${chs.map((c) => renderChapterRow(c)).join('')}
            </div>
          </div>
        `;
      }).join('')}
    `).join('')}
  `;
}

function renderReaderView() {
  const ch = app.readerChapter;
  if (!ch) {
    return `<div class="card" style="text-align:center;padding:40px;">Select a chapter to read…</div>`;
  }
  const idx = app.chapters.findIndex((c) => c.id === ch.id);
  const prevCh = idx > 0 ? app.chapters[idx - 1] : null;
  const nextCh = idx >= 0 && idx < app.chapters.length - 1 ? app.chapters[idx + 1] : null;
  const isDone = Boolean(app.state.completed[ch.id]);

  return `
    <div class="reader-toolbar">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <select class="reader-select" id="reader-ch-select" aria-label="Select Chapter">
          ${app.chapters.map((c) => `<option value="${c.id}" ${c.id === ch.id ? 'selected' : ''}>${esc(c.reference)} — ${esc(c.short_title)}</option>`).join('')}
        </select>
        <span class="badge">${ch.section_count} sections · ~${ch.est_minutes} min</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <button type="button" class="btn btn-secondary btn-sm" id="font-dec" title="Smaller text">A−</button>
        <button type="button" class="btn btn-secondary btn-sm" id="font-inc" title="Larger text">A+</button>
        <button type="button" class="btn btn-primary btn-sm" id="reader-ask-ch">Ask AI</button>
      </div>
    </div>

    <article class="card" style="padding:26px 28px;">
      <header class="reader-header">
        <div class="kicker">${esc(ch.part_title)} · ${esc(ch.reference)}</div>
        <h1>${esc(ch.full_title)}</h1>
        ${!ch.first_perusal ? '<span class="badge badge-gold">Boole notes this chapter may be omitted on a first perusal</span>' : ''}
        <div class="summary-box"><strong>Chapter Guide:</strong> ${esc(ch.summary)}</div>
      </header>

      <div id="reader-sections">
        ${ch.sections.map((s) => {
          const isHl = Boolean(app.state.highlights[s.reference]);
          const isBm = Boolean(app.state.bookmarks[s.reference]);
          const noteVal = app.state.notes[s.reference] || '';
          return `
            <section class="article-block ${isHl ? 'highlighted' : ''}" id="sec-${s.section_num}">
              <div class="article-top">
                <span class="sec-num-badge">${esc(s.reference)}</span>
                <div class="article-actions">
                  <button type="button" class="mini-action ${isHl ? 'active' : ''}" data-hl="${esc(s.reference)}">Highlight</button>
                  <button type="button" class="mini-action ${isBm ? 'active' : ''}" data-bm="${esc(s.reference)}" data-bm-sec="${s.section_num}">${isBm ? '★ Saved' : '☆ Bookmark'}</button>
                  <button type="button" class="mini-action ${noteVal ? 'active' : ''}" data-note-toggle="${esc(s.reference)}">Note</button>
                  <button type="button" class="mini-action" data-ask-sec="${esc(s.reference)}">Ask AI</button>
                </div>
              </div>
              ${s.heading ? `<div style="font-weight:700;margin-bottom:8px;color:var(--accent);">${esc(s.heading)}</div>` : ''}
              <div class="prose">${renderRichText(s.content)}</div>
              ${s.footnotes && s.footnotes.length ? `
                <div class="footnotes">
                  ${s.footnotes.map((fn, i) => `<div><strong>[${i + 1}]</strong> ${renderRichText(fn)}</div>`).join('')}
                </div>
              ` : ''}
              <div class="note-box" id="note-box-${s.section_num}" ${noteVal ? '' : 'hidden'}>
                <div style="font-weight:700;margin-bottom:6px;font-size:12px;">Personal Study Note (${esc(s.reference)})</div>
                <textarea data-note-input="${esc(s.reference)}" placeholder="Write your thoughts, derivations, or questions…">${esc(noteVal)}</textarea>
              </div>
            </section>
          `;
        }).join('')}
      </div>

      <div class="reader-footer-nav">
        <div>${prevCh ? `<button type="button" class="btn btn-secondary" data-open-ch="${prevCh.id}">← ${esc(prevCh.reference)}</button>` : ''}</div>
        <button type="button" class="btn ${isDone ? 'btn-success' : 'btn-primary'}" data-toggle-ch="${ch.id}">
          ${isDone ? '✓ Chapter Completed' : 'Mark Chapter as Read & Save Progress'}
        </button>
        <div>${nextCh ? `<button type="button" class="btn btn-secondary" data-open-ch="${nextCh.id}">${esc(nextCh.reference)} →</button>` : ''}</div>
      </div>
    </article>
  `;
}

function renderSearchView() {
  return `
    <div class="section-header" style="margin-top:0;">
      <h2>Full-Text Search (319 Sections)</h2>
    </div>
    <div class="card">
      <form class="search-bar" id="search-form">
        <input type="text" class="input" id="search-input" placeholder='Search keywords or "exact phrase" (e.g. duality, clean beasts, Spinoza, Laplace)…' value="${esc(app._lastSearch || '')}">
        <select class="reader-select" id="search-chapter">
          <option value="">All Chapters</option>
          ${app.chapters.map((c) => `<option value="${c.id}" ${app._lastSearchCh === c.id ? 'selected' : ''}>${esc(c.reference)}: ${esc(c.short_title)}</option>`).join('')}
        </select>
        <button type="submit" class="btn btn-primary">Search</button>
      </form>
      <div style="display:flex;gap:6px;flex-wrap:wrap;font-size:12.5px;color:var(--muted);">
        <span>Try:</span>
        ${['law of duality', 'clean beasts', 'universe of discourse', 'Spinoza', 'Aristotle', 'jury', 'elimination'].map((q) =>
          `<button type="button" class="cite-chip" data-quick-search="${q}">${q}</button>`
        ).join('')}
      </div>
    </div>
    <div id="search-results">
      ${renderSearchResultsHtml(app._searchResults)}
    </div>
  `;
}

function renderSearchResultsHtml(data) {
  if (!data) {
    return `<div class="card" style="text-align:center;color:var(--muted);padding:32px;">Enter a keyword or phrase above to search Boole's 1854 <em>Laws of Thought</em> plus companion works by Boole (1847 <em>Mathematical Analysis of Logic</em>), William Thomson (<em>Outline</em>), and Richard Whately (<em>Elements of Logic</em>).</div>`;
  }
  const comp = data.companion_results || [];
  if (!data.results.length && !comp.length) {
    return `<div class="card" style="text-align:center;color:var(--muted);padding:32px;">No matches found for <strong>${esc(data.query)}</strong>. Try fewer words or different phrasing.</div>`;
  }
  return `
    ${data.results.length ? `
      <p style="font-size:13px;color:var(--muted);margin:0 0 12px;">Showing ${data.results.length} matching sections in <strong>Boole's Laws of Thought</strong> for <strong>${esc(data.query)}</strong></p>
      <div class="chapter-list">
        ${data.results.map((r) => `
          <div class="card" style="margin:0;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
              <div>
                <span class="chapter-ref">${esc(r.reference)}</span>
                <span style="margin-left:8px;font-weight:700;">${esc(r.chapter_title)}</span>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-ghost btn-sm" data-ask-sec="${esc(r.reference)}">Ask AI</button>
                <button type="button" class="btn btn-secondary btn-sm" data-open-ch="${r.chapter_id}" data-open-sec="${r.section_num}">Open →</button>
              </div>
            </div>
            <p style="margin:0;font-size:14px;color:var(--ink-secondary);">${r.snippet}</p>
          </div>
        `).join('')}
      </div>
    ` : ''}
    ${comp.length ? `
      <p style="font-size:13px;color:var(--muted);margin:20px 0 12px;">Showing ${comp.length} companion excerpts across <strong>Boole (1847), Thomson &amp; Whately</strong></p>
      <div class="chapter-list">
        ${comp.map((c) => `
          <div class="card" style="margin:0;border-left:3px solid var(--accent);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
              <div>
                <span class="badge badge-gold">${esc(c.reference)}</span>
                <span style="margin-left:8px;font-weight:700;font-size:13.5px;">${esc(c.source_author)}${c.section_hint ? ' · ' + esc(c.section_hint) : ''}</span>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-ghost btn-sm" data-ask-sec="${esc(c.reference)}">Ask AI</button>
                <button type="button" class="btn btn-secondary btn-sm" data-cite="${esc(c.reference)}">Preview</button>
              </div>
            </div>
            <p style="margin:0;font-size:14px;color:var(--ink-secondary);">${c.snippet}</p>
          </div>
        `).join('')}
      </div>
    ` : ''}
  `;
}

function renderResourcesView() {
  const sub = app.resourceSubtab;
  return `
    <div class="section-header" style="margin-top:0;">
      <h2>Study Resources & Interactive Lab</h2>
    </div>
    <div class="subtabs">
      <button type="button" class="subtab-btn ${sub === 'concordance' ? 'active' : ''}" data-subtab="concordance">Concordance & Lexicon</button>
      <button type="button" class="subtab-btn ${sub === 'symbols' ? 'active' : ''}" data-subtab="symbols">Symbol Dictionary</button>
      <button type="button" class="subtab-btn ${sub === 'theorems' ? 'active' : ''}" data-subtab="theorems">Formula & Theorem Sheet</button>
      <button type="button" class="subtab-btn ${sub === 'lab' ? 'active' : ''}" data-subtab="lab">Boolean Algebra Lab</button>
      <button type="button" class="subtab-btn ${sub === 'history' ? 'active' : ''}" data-subtab="history">Timeline & Scholarship</button>
      <button type="button" class="subtab-btn ${sub === 'notes' ? 'active' : ''}" data-subtab="notes">My Bookmarks & Notes</button>
    </div>
    <div id="resource-content">
      ${sub === 'concordance' ? renderConcordanceSubtab() : ''}
      ${sub === 'symbols' ? renderSymbolsSubtab() : ''}
      ${sub === 'theorems' ? renderTheoremsSubtab() : ''}
      ${sub === 'lab' ? renderBooleanLabSubtab() : ''}
      ${sub === 'history' ? renderHistorySubtab() : ''}
      ${sub === 'notes' ? renderNotesSubtab() : ''}
    </div>
  `;
}

function renderConcordanceSubtab() {
  const q = (app._concFilter || '').toLowerCase();
  const items = app.resources.concordance.filter(
    (c) => !q || c.term.toLowerCase().includes(q) || c.definition.toLowerCase().includes(q) || c.category.toLowerCase().includes(q)
  );
  return `
    <div class="card" style="padding:14px;">
      <input type="text" class="input" id="conc-filter" placeholder="Filter terms (e.g. duality, constituents, elimination, probability)…" value="${esc(app._concFilter || '')}" style="width:100%;">
    </div>
    <div class="grid-2">
      ${items.map((c) => `
        <div class="card" style="margin:0;display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
              <span class="badge badge-blue">${esc(c.category)}</span>
            </div>
            <h3 style="margin:0 0 6px;font-size:16px;">${esc(c.term)}</h3>
            <div class="formula-display">${c.symbol}</div>
            <p style="margin:0 0 12px;font-size:13.5px;color:var(--ink-secondary);">${esc(c.definition)}</p>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">
            ${c.refs.map((r) => `<button type="button" class="cite-chip" data-cite="${esc(r)}">${esc(r)}</button>`).join('')}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderSymbolsSubtab() {
  const all = app.resources.symbol_dictionary || [];
  const cat = app._symCategory || 'All';
  const q = (app._symFilter || '').toLowerCase();
  const categories = ['All', 'Class & Logic', 'Operators & Relations', 'Functions & Canons', 'Probability & Analysis'];
  const items = all.filter((s) => {
    const catOk = cat === 'All' || s.category === cat;
    const qOk = !q ||
      s.name.toLowerCase().includes(q) ||
      s.meaning.toLowerCase().includes(q) ||
      s.origin.toLowerCase().includes(q) ||
      s.symbol_latex.toLowerCase().includes(q) ||
      s.category.toLowerCase().includes(q);
    return catOk && qOk;
  });

  return `
    <div class="card" style="padding:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div>
          <h3 style="margin:0 0 2px;font-size:16px;">Mathematical Symbol Dictionary (${all.length} Symbols)</h3>
          <p style="margin:0;font-size:13px;color:var(--muted);">Every mathematical and logical symbol used in <em>The Laws of Thought</em> (1854), with its meaning in Boole's system, historical origin, and book citations.</p>
        </div>
      </div>
      <input type="text" class="input" id="sym-filter" placeholder="Search symbols, names, meanings, or historical origins (e.g. Descartes, 0/0, sigma, bar, Euler)…" value="${esc(app._symFilter || '')}" style="width:100%;margin-bottom:10px;">
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${categories.map((c) => `<button type="button" class="btn ${cat === c ? 'btn-primary' : 'btn-secondary'} btn-sm" data-sym-cat="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
    </div>

    <div class="grid-2">
      ${items.map((s) => `
        <div class="card" style="margin:0;display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
              <span class="badge badge-blue">${esc(s.category)}</span>
            </div>
            <h3 style="margin:0 0 6px;font-size:16px;">${esc(s.name)}</h3>
            <div class="formula-display">$$${s.symbol_latex}$$</div>
            <p style="margin:0 0 8px;font-size:13.5px;color:var(--ink-secondary);"><strong>Meaning in Boole:</strong> ${esc(s.meaning)}</p>
            <p style="margin:0 0 10px;font-size:13px;color:var(--muted);"><strong>Historical Origin:</strong> ${esc(s.origin)}</p>
            ${s.example_latex ? `<div style="background:var(--card-subtle);padding:8px 10px;border-radius:8px;margin-bottom:10px;font-size:13px;"><strong>Example:</strong> $${s.example_latex}$</div>` : ''}
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">
            ${s.refs.map((r) => `<button type="button" class="cite-chip" data-cite="${esc(r)}">📖 ${esc(r)}</button>`).join('')}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderTheoremsSubtab() {
  return `
    <div class="grid-2">
      ${app.resources.theorems.map((t) => `
        <div class="card" style="margin:0;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span class="badge badge-gold">${esc(t.part)}</span>
            <button type="button" class="cite-chip" data-cite="${esc(t.ref)}">${esc(t.ref)}</button>
          </div>
          <h3 style="margin:0 0 6px;font-size:16px;">${esc(t.title)}</h3>
          <div class="formula-display">$$${t.formula}$$</div>
          <p style="margin:0;font-size:13.5px;color:var(--ink-secondary);">${esc(t.meaning)}</p>
        </div>
      `).join('')}
    </div>
  `;
}

function renderBooleanLabSubtab() {
  const presets = [
    { label: 'Clean Beasts (Ch. VI)', expr: 'x = yz', elim: '' },
    { label: 'Exclusive OR (Ch. IV)', expr: 'x(1-y) + y(1-x)', elim: '' },
    { label: 'Inclusive OR (Ch. IV)', expr: 'x + y(1-x)', elim: '' },
    { label: 'Fraction (1-x)/(1-y) (Ch. V)', expr: '(1-x)/(1-y)', elim: '' },
    { label: 'All Men Are Mortal (Elim v)', expr: 'y - v*x', elim: 'v' },
    { label: 'Wealth Def. (Elim r)', expr: 'w - s*t*(p + r*(1-p))', elim: '' },
  ];

  const r = app.labResult;
  return `
    <div class="card">
      <h3 style="margin:0 0 6px;">Interactive Boole Development & Elimination Lab</h3>
      <p style="margin:0 0 12px;font-size:13.5px;color:var(--muted);">
        Enter any Boolean expression or equation in up to 4 variables (<code>x, y, z, w, v</code>) to compute Boole's <strong>Development Theorem</strong> (Ch. V), check the <strong>Law of Duality</strong> $V(1-V)=0$, decode <strong>Canons of Interpretation</strong> ($1, 0, \\frac{0}{0}, \\frac{1}{0}$), and run <strong>Elimination</strong> $f(1)f(0)=0$ (Ch. VII).
      </p>
      <div class="lab-presets">
        ${presets.map((p) => `<button type="button" class="btn btn-secondary btn-sm" data-lab-preset="${esc(p.expr)}" data-lab-elim="${esc(p.elim)}">${esc(p.label)}</button>`).join('')}
      </div>
      <form id="lab-form" class="search-bar">
        <input type="text" class="input" id="lab-expr" value="${esc(app.labExpr)}" placeholder="e.g. x/y  or  x(1-y)+y(1-x)  or  x = yz" style="font-family:var(--mono);">
        <input type="text" class="input" id="lab-elim" value="${esc(app.labElim)}" placeholder="Eliminate var (optional, e.g. v)" style="max-width:210px;font-family:var(--mono);">
        <button type="submit" class="btn btn-primary">Evaluate</button>
      </form>
    </div>

    ${r ? (r.error ? `<div class="card" style="border-color:var(--danger);color:var(--danger);">${esc(r.error)}</div>` : `
      <div class="card">
        ${r.equation_note ? `<div class="badge badge-blue" style="margin-bottom:8px;">${esc(r.equation_note)}</div>` : ''}
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <h3 style="margin:0;">Boole Development (Chapter V)</h3>
          <span class="badge ${r.satisfies_duality ? 'badge-green' : 'badge-gold'}">
            ${r.satisfies_duality ? '✓ Satisfies Law of Duality V(1−V)=0' : '△ Does NOT satisfy V(1−V)=0 (requires interpretation canons)'}
          </span>
        </div>
        <div class="formula-display">$$${r.development_latex}$$</div>

        <div class="grid-2" style="margin-top:12px;">
          <div style="background:var(--card-subtle);padding:12px;border-radius:10px;font-size:13px;">
            <strong>Canons of Interpretation (Ch. VI §12):</strong>
            <ul style="margin:6px 0 0;padding-left:18px;">
              <li><strong>Coeff 1 (All taken):</strong> ${r.canons.whole_class_A.length ? `$${r.canons.whole_class_A.join(' + ')}$` : 'None'}</li>
              <li><strong>Coeff 0/0 (Indefinite $v$):</strong> ${r.canons.indefinite_C.length ? `$${r.canons.indefinite_C.join(' + ')}$` : 'None'}</li>
              <li><strong>Coeff 1/0 or other (Must equal 0):</strong> ${r.canons.impossible_D.length ? `$${r.canons.impossible_D.join(',\\; ')} = 0$` : 'None'}</li>
            </ul>
          </div>
          ${r.elimination ? `
            <div style="background:var(--accent-soft);padding:12px;border-radius:10px;font-size:13px;">
              <strong>Elimination of <code>${esc(r.elimination.variable)}</code> via $f(1)f(0)=0$ (Ch. VII):</strong>
              <div style="margin-top:8px;font-size:15px;">$$${r.elimination.result_latex}$$</div>
            </div>
          ` : `
            <div style="background:var(--card-subtle);padding:12px;border-radius:10px;font-size:13px;">
              <strong>Tip:</strong> Enter a variable like <code>${esc(r.variables[0] || 'x')}</code> in the <em>Eliminate var</em> box to compute $f(1)f(0)=0$!
            </div>
          `}
        </div>

        <table class="truth-table">
          <thead>
            <tr>
              ${r.variables.map((v) => `<th>$${v}$</th>`).join('')}
              <th>Constituent</th>
              <th>Coefficient</th>
              <th>Meaning</th>
            </tr>
          </thead>
          <tbody>
            ${r.truth_table.map((row) => `
              <tr>
                ${r.variables.map((v) => `<td>${row.assignment[v]}</td>`).join('')}
                <td>$${row.constituent_latex}$</td>
                <td class="${row.kind === 'one' ? 'coeff-one' : row.kind === 'indefinite' ? 'coeff-indef' : row.kind === 'impossible' ? 'coeff-imp' : ''}">$${row.coeff_latex}$</td>
                <td>${row.kind === 'one' ? 'Whole class' : row.kind === 'zero' ? 'Excluded (0)' : row.kind === 'indefinite' ? 'Indefinite (some/none/all)' : 'Equate constituent to 0'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `) : ''}
  `;
}

function renderHistorySubtab() {
  return `
    <div class="section-header" style="margin-top:0;"><h2>Indexed Companion Knowledge Sources (AI + Search)</h2></div>
    <div class="grid-2" style="margin-bottom:20px;">
      <div class="card" style="margin:0;border-left:4px solid var(--accent);">
        <span class="badge badge-green">1847 · Full Scanned Treatise</span>
        <h3 style="margin:8px 0 4px;font-size:16px;">George Boole — <em>The Mathematical Analysis of Logic</em></h3>
        <p style="margin:0;font-size:13.5px;color:var(--ink-secondary);">
          Boole's groundbreaking 1847 essay introducing elective symbols, $x^2=x$, conversion, syllogisms, and hypotheticals. Indexed with LaTeX math and clickable <code>[[Boole 1847 p. X]]</code> citations.
        </p>
      </div>
      <div class="card" style="margin:0;border-left:4px solid var(--accent);">
        <span class="badge badge-green">328 Pages · 84,733 Words</span>
        <h3 style="margin:8px 0 4px;font-size:16px;">William Thomson — <em>An Outline of the Necessary Laws of Thought</em></h3>
        <p style="margin:0;font-size:13.5px;color:var(--ink-secondary);">
          <em>A Treatise on Pure and Applied Logic</em> (1842/1860). Indexed in SQLite FTS5 for Ask AI and Search, with clickable <code>[[Thomson p. X]]</code> citations.
        </p>
      </div>
      <div class="card" style="margin:0;border-left:4px solid var(--accent);">
        <span class="badge badge-green">349 Pages · 98,708 Words</span>
        <h3 style="margin:8px 0 4px;font-size:16px;">Richard Whately — <em>Elements of Logic</em></h3>
        <p style="margin:0;font-size:13.5px;color:var(--ink-secondary);">
          Analytical Outline, Synthetical Compendium, Fallacies, Province of Reasoning, and Ambiguous Terms (1826/1848). Indexed in SQLite FTS5 with clickable <code>[[Whately p. X]]</code> citations.
        </p>
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 14px;">Intellectual Lineage: Aristotle to Digital Computing</h3>
      <div class="timeline">
        ${app.resources.historical_timeline.map((t) => `
          <div class="timeline-item">
            <span class="badge badge-blue">${esc(t.year)}</span>
            <strong style="margin-left:8px;">${esc(t.figure)}</strong>
            <p style="margin:4px 0 0;font-size:13.5px;color:var(--ink-secondary);">${esc(t.event)}</p>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="section-header"><h2>External Scholarly Resources</h2></div>
    <div class="grid-2">
      ${app.resources.external_resources.map((r) => `
        <div class="card" style="margin:0;">
          <span class="badge badge-gold">${esc(r.type)}</span>
          <h3 style="margin:8px 0 6px;font-size:15.5px;"><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)} ↗</a></h3>
          <p style="margin:0;font-size:13.5px;color:var(--muted);">${esc(r.description)}</p>
        </div>
      `).join('')}
    </div>
  `;
}

function renderNotesSubtab() {
  const bms = Object.values(app.state.bookmarks);
  const notes = Object.entries(app.state.notes).filter(([, txt]) => txt && txt.trim());
  return `
    <div class="grid-2">
      <div class="card" style="margin:0;">
        <h3 style="margin:0 0 12px;">Bookmarked Sections (${bms.length})</h3>
        ${bms.length ? bms.map((b) => `
          <div style="padding:10px 0;border-bottom:1px solid var(--line);">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <button type="button" class="cite-chip" data-cite="${esc(b.ref)}">${esc(b.ref)}</button>
              <button type="button" class="btn btn-ghost btn-sm" data-open-ch="${b.chapter_id}" data-open-sec="${b.section_num}">Open →</button>
            </div>
            <p style="margin:6px 0 0;font-size:13px;color:var(--muted);">${esc(b.excerpt)}</p>
          </div>
        `).join('') : '<p style="color:var(--muted);font-size:13.5px;">No bookmarks yet. Tap <strong>☆ Bookmark</strong> on any section in the Reader.</p>'}
      </div>

      <div class="card" style="margin:0;">
        <h3 style="margin:0 0 12px;">Personal Study Notes (${notes.length})</h3>
        ${notes.length ? notes.map(([ref, txt]) => `
          <div style="padding:10px 0;border-bottom:1px solid var(--line);">
            <button type="button" class="cite-chip" data-cite="${esc(ref)}">${esc(ref)}</button>
            <p style="margin:6px 0 0;font-size:13.5px;white-space:pre-wrap;">${esc(txt)}</p>
          </div>
        `).join('') : '<p style="color:var(--muted);font-size:13.5px;">No study notes yet. Tap <strong>Note</strong> on any section in the Reader.</p>'}
      </div>
    </div>
  `;
}

function renderChatView() {
  const aiStatus = app.health?.ai_configured
    ? `<span class="badge badge-green">● Live AI Agent (${esc(app.health.model)})</span>`
    : `<span class="badge badge-gold">● Grounded Local Mode (Add GEMINI_API_KEY for LLM)</span>`;

  return `
    <div class="section-header" style="margin-top:0;">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <h2>Ask Boole AI Study Agent</h2>
        ${aiStatus}
      </div>
      ${app.state.chatHistory.length ? '<button type="button" class="btn btn-secondary btn-sm" id="clear-chat">Clear Chat</button>' : ''}
    </div>

    ${app.chatContextRef ? `
      <div class="card" style="padding:12px 16px;background:var(--accent-soft);border-color:color-mix(in srgb,var(--accent) 30%,transparent);display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:13.5px;"><strong>Reading Context:</strong> Asking about <button type="button" class="cite-chip" data-cite="${esc(app.chatContextRef)}">${esc(app.chatContextRef)}</button></span>
        <button type="button" class="btn btn-ghost btn-sm" id="clear-context">✕</button>
      </div>
    ` : ''}

    <div class="chat-shell">
      <div class="chat-messages" id="chat-messages">
        ${app.state.chatHistory.length === 0 ? `
          <div class="card">
            <h3 style="margin:0 0 6px;">Ask anything about <em>The Laws of Thought</em></h3>
            <p style="margin:0 0 12px;font-size:14px;color:var(--muted);">
              This agent searches all 22 chapters &amp; 319 sections of Boole's 1854 <em>Laws of Thought</em>, plus three full indexed companion works—Boole's 1847 <em>Mathematical Analysis of Logic</em>, William Thomson's <em>Outline of the Necessary Laws of Thought</em>, and Richard Whately's <em>Elements of Logic</em>—verifies symbolic algebra with the Boolean Engine, checks the Concordance &amp; Symbol Dictionary, and cites clickable passages.
            </p>
            <div class="starter-grid">
              ${app.resources.starter_prompts.map((p) => `<button type="button" class="starter-btn" data-starter="${esc(p)}">${esc(p)}</button>`).join('')}
            </div>
          </div>
        ` : app.state.chatHistory.map((m) => `
          <div class="msg ${m.role === 'user' ? 'msg-user' : 'msg-assistant'}">
            ${m.role === 'assistant' && m.tools_used && m.tools_used.length ? `
              <div class="tool-trace">
                ${m.tools_used.map((t) => `<span class="tool-pill">⚙ ${esc(t.summary)}</span>`).join('')}
              </div>
            ` : ''}
            <div>${m.role === 'user' ? esc(m.content) : renderRichText(m.content)}</div>
            ${m.role === 'assistant' && m.citations && m.citations.length ? `
              <div class="citations-bar">
                <span style="font-size:12px;font-weight:700;color:var(--muted);margin-right:4px;">Sources:</span>
                ${m.citations.map((c) => `<button type="button" class="cite-chip" data-cite="${esc(c.reference)}">📖 ${esc(c.reference)}</button>`).join('')}
              </div>
            ` : ''}
          </div>
        `).join('')}
        ${app.chatLoading ? `<div class="msg msg-assistant" style="color:var(--muted);"><em>Boole Agent is searching the treatise and verifying citations…</em></div>` : ''}
      </div>

      <form class="chat-composer" id="chat-form">
        <input type="text" id="chat-input" placeholder="Ask about a chapter, theorem, equation, or philosophical argument…" ${app.chatLoading ? 'disabled' : ''}>
        <button type="submit" class="btn btn-primary" ${app.chatLoading ? 'disabled' : ''}>Send</button>
      </form>
    </div>
  `;
}

function openSettingsModal() {
  const backdrop = document.getElementById('modal-backdrop');
  document.getElementById('modal-kicker').textContent = 'Preferences & Backups';
  document.getElementById('modal-title').textContent = 'Study Settings';
  const body = document.getElementById('modal-body');
  const foot = document.getElementById('modal-foot');

  body.innerHTML = `
    <div style="display:grid;gap:16px;">
      <div>
        <label style="font-weight:700;display:block;margin-bottom:6px;">Reading Theme</label>
        <div style="display:flex;gap:8px;">
          ${['light', 'sepia', 'dark'].map((t) => `<button type="button" class="btn ${app.state.theme === t ? 'btn-primary' : 'btn-secondary'} btn-sm" data-set-theme="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
        </div>
      </div>
      <div>
        <label style="font-weight:700;display:block;margin-bottom:6px;">Reader Font Size (${app.state.fontSize}px)</label>
        <input type="range" min="15" max="24" value="${app.state.fontSize}" id="set-font-range" style="width:100%;">
      </div>
      <div>
        <label style="display:flex;align-items:center;gap:8px;font-weight:600;cursor:pointer;">
          <input type="checkbox" id="set-first-perusal" ${app.state.firstPerusalOnly ? 'checked' : ''}>
          First-Perusal Track (omit Ch. X, XIV, XIX as suggested in Preface)
        </label>
      </div>
      <div style="padding-top:12px;border-top:1px solid var(--line);display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-secondary btn-sm" id="export-progress">Download Progress (.json)</button>
        <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
          Restore from File
          <input type="file" accept="application/json" id="import-progress" hidden>
        </label>
        <button type="button" class="btn btn-ghost btn-sm" style="color:var(--danger);" id="reset-progress">Reset All Progress</button>
      </div>
    </div>
  `;
  foot.innerHTML = `<button type="button" class="btn btn-primary btn-sm" id="settings-done">Done</button>`;
  backdrop.hidden = false;

  body.querySelectorAll('[data-set-theme]').forEach((b) => {
    b.onclick = () => {
      app.state.theme = b.dataset.setTheme;
      saveState();
      applyAppearance();
      openSettingsModal();
    };
  });
  document.getElementById('set-font-range').oninput = (e) => {
    app.state.fontSize = Number(e.target.value);
    saveState();
    applyAppearance();
  };
  document.getElementById('set-first-perusal').onchange = (e) => {
    app.state.firstPerusalOnly = e.target.checked;
    saveState();
    render();
  };
  document.getElementById('export-progress').onclick = () => {
    const blob = new Blob([JSON.stringify(app.state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `boole-study-progress-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    showToast('Progress exported!');
  };
  document.getElementById('import-progress').onchange = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      app.state = { ...defaultState(), ...data };
      saveState();
      applyAppearance();
      closeModal();
      render();
      showToast('Progress restored!');
    } catch {
      showToast('Invalid JSON backup file');
    }
  };
  document.getElementById('reset-progress').onclick = () => {
    if (!confirm('Reset all reading progress, bookmarks, and notes?')) return;
    app.state = defaultState();
    saveState();
    applyAppearance();
    closeModal();
    render();
    showToast('Progress reset');
  };
  document.getElementById('settings-done').onclick = closeModal;
}

async function runBooleanLab() {
  try {
    const res = await fetch('/v1/boolean/evaluate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expression: app.labExpr, eliminate: app.labElim || null }),
    });
    app.labResult = await res.json();
    if (!res.ok) app.labResult = { error: app.labResult.error || 'Evaluation failed' };
  } catch (e) {
    app.labResult = { error: e.message };
  }
  render();
}

async function sendChat(question) {
  const q = String(question || '').trim();
  if (!q || app.chatLoading) return;
  app.state.chatHistory.push({ role: 'user', content: q });
  app.chatLoading = true;
  saveState();
  render();

  const historyPayload = app.state.chatHistory.slice(-9, -1).map((m) => ({ role: m.role, content: m.content }));
  try {
    const res = await fetch('/v1/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: q, history: historyPayload, context_ref: app.chatContextRef }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Agent error');
    app.state.chatHistory.push({
      role: 'assistant',
      content: data.answer,
      citations: data.citations || [],
      tools_used: data.tools_used || [],
      model: data.model,
    });
  } catch (e) {
    app.state.chatHistory.push({
      role: 'assistant',
      content: `Sorry, I encountered an error: ${e.message}`,
      citations: [],
      tools_used: [],
    });
  } finally {
    app.chatLoading = false;
    saveState();
    render();
    const msgs = document.getElementById('chat-messages');
    if (msgs) msgs.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }
}

/* ==================== MAIN RENDER & WIRING ==================== */

function render() {
  const view = document.getElementById('view');
  if (app.tab === 'today') view.innerHTML = renderTodayView();
  else if (app.tab === 'plan') view.innerHTML = renderPlanView();
  else if (app.tab === 'reader') view.innerHTML = renderReaderView();
  else if (app.tab === 'search') view.innerHTML = renderSearchView();
  else if (app.tab === 'resources') view.innerHTML = renderResourcesView();
  else if (app.tab === 'chat') view.innerHTML = renderChatView();

  renderMath(view);
  wireViewEvents(view);
}

function wireViewEvents(view) {
  // Delegated click handlers inside main view
  view.querySelectorAll('[data-open-ch]').forEach((b) => {
    b.onclick = () => openChapter(b.dataset.openCh, b.dataset.openSec ? Number(b.dataset.openSec) : null);
  });
  view.querySelectorAll('[data-toggle-ch]').forEach((b) => {
    b.onclick = () => toggleChapterDone(b.dataset.toggleCh);
  });
  view.querySelectorAll('[data-cite]').forEach((b) => {
    b.onclick = () => openCitationModal(b.dataset.cite);
  });
  view.querySelectorAll('[data-goto]').forEach((b) => {
    b.onclick = () => { app.tab = b.dataset.goto; updateTabButtons(); render(); };
  });
  view.querySelectorAll('[data-open-res]').forEach((b) => {
    b.onclick = () => {
      app.tab = 'resources';
      app.resourceSubtab = b.dataset.openRes;
      updateTabButtons();
      render();
      if (b.dataset.openRes === 'lab' && !app.labResult) runBooleanLab();
    };
  });
  view.querySelectorAll('[data-ask-sec]').forEach((b) => {
    b.onclick = () => askAboutSection(b.dataset.askSec, `Explain ${b.dataset.askSec} in clear terms.`);
  });

  // Today view week nav
  const prevWk = document.getElementById('prev-week');
  if (prevWk) prevWk.onclick = () => { app.state.activeWeek = Math.max(1, app.state.activeWeek - 1); saveState(); render(); };
  const nextWk = document.getElementById('next-week');
  if (nextWk) nextWk.onclick = () => { app.state.activeWeek = Math.min(app.plan.total_weeks, app.state.activeWeek + 1); saveState(); render(); };
  const askWk = document.getElementById('ask-week-q');
  if (askWk) {
    askWk.onclick = () => {
      const wk = app.plan.weeks.find((w) => w.week === app.state.activeWeek) || app.plan.weeks[0];
      app.tab = 'chat';
      updateTabButtons();
      render();
      sendChat(wk.key_question);
    };
  }

  // Plan view
  const fp = document.getElementById('toggle-first-perusal');
  if (fp) fp.onchange = (e) => { app.state.firstPerusalOnly = e.target.checked; saveState(); render(); };
  view.querySelectorAll('[data-set-week]').forEach((b) => {
    b.onclick = () => {
      app.state.activeWeek = Number(b.dataset.setWeek);
      app.tab = 'today';
      saveState();
      updateTabButtons();
      render();
    };
  });

  // Reader view
  const chSel = document.getElementById('reader-ch-select');
  if (chSel) chSel.onchange = (e) => openChapter(e.target.value);
  const fDec = document.getElementById('font-dec');
  if (fDec) fDec.onclick = () => { app.state.fontSize = Math.max(15, app.state.fontSize - 1); saveState(); applyAppearance(); };
  const fInc = document.getElementById('font-inc');
  if (fInc) fInc.onclick = () => { app.state.fontSize = Math.min(24, app.state.fontSize + 1); saveState(); applyAppearance(); };
  const rAsk = document.getElementById('reader-ask-ch');
  if (rAsk) rAsk.onclick = () => askAboutSection(app.readerChapter.reference);

  view.querySelectorAll('[data-hl]').forEach((b) => {
    b.onclick = () => {
      const ref = b.dataset.hl;
      if (app.state.highlights[ref]) delete app.state.highlights[ref];
      else app.state.highlights[ref] = true;
      saveState();
      render();
    };
  });
  view.querySelectorAll('[data-bm]').forEach((b) => {
    b.onclick = () => {
      const ref = b.dataset.bm;
      if (app.state.bookmarks[ref]) {
        delete app.state.bookmarks[ref];
        showToast('Bookmark removed');
      } else {
        const sec = app.readerChapter.sections.find((s) => s.reference === ref);
        app.state.bookmarks[ref] = {
          ref,
          chapter_id: app.readerChapter.id,
          section_num: Number(b.dataset.bmSec),
          excerpt: (sec?.plain_text || '').slice(0, 180) + '…',
          created_at: Date.now(),
        };
        showToast(`Bookmarked ${ref}`);
      }
      saveState();
      render();
    };
  });
  view.querySelectorAll('[data-note-toggle]').forEach((b) => {
    b.onclick = () => {
      const sec = app.readerChapter.sections.find((s) => s.reference === b.dataset.noteToggle);
      if (!sec) return;
      const box = document.getElementById(`note-box-${sec.section_num}`);
      if (box) {
        box.hidden = !box.hidden;
        if (!box.hidden) box.querySelector('textarea')?.focus();
      }
    };
  });
  view.querySelectorAll('[data-note-input]').forEach((ta) => {
    ta.oninput = () => {
      app.state.notes[ta.dataset.noteInput] = ta.value;
      saveState();
    };
  });

  // Search view
  const sForm = document.getElementById('search-form');
  if (sForm) {
    sForm.onsubmit = async (e) => {
      e.preventDefault();
      const q = document.getElementById('search-input').value.trim();
      const ch = document.getElementById('search-chapter').value;
      app._lastSearch = q;
      app._lastSearchCh = ch;
      if (!q) return;
      const res = await fetch(`/v1/search?q=${encodeURIComponent(q)}&chapter=${encodeURIComponent(ch)}&limit=25`);
      app._searchResults = await res.json();
      render();
    };
  }
  view.querySelectorAll('[data-quick-search]').forEach((b) => {
    b.onclick = async () => {
      app._lastSearch = b.dataset.quickSearch;
      app._lastSearchCh = '';
      const res = await fetch(`/v1/search?q=${encodeURIComponent(app._lastSearch)}&limit=25`);
      app._searchResults = await res.json();
      render();
    };
  });

  // Resources subtabs
  view.querySelectorAll('[data-subtab]').forEach((b) => {
    b.onclick = () => {
      app.resourceSubtab = b.dataset.subtab;
      render();
      if (app.resourceSubtab === 'lab' && !app.labResult) runBooleanLab();
    };
  });
  const cf = document.getElementById('conc-filter');
  if (cf) {
    cf.oninput = (e) => {
      app._concFilter = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const nf = document.getElementById('conc-filter');
      if (nf) { nf.focus(); nf.setSelectionRange(pos, pos); }
    };
  }
  const sf = document.getElementById('sym-filter');
  if (sf) {
    sf.oninput = (e) => {
      app._symFilter = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const nf = document.getElementById('sym-filter');
      if (nf) { nf.focus(); nf.setSelectionRange(pos, pos); }
    };
  }
  view.querySelectorAll('[data-sym-cat]').forEach((b) => {
    b.onclick = () => {
      app._symCategory = b.dataset.symCat;
      render();
    };
  });

  // Boolean Lab
  const labForm = document.getElementById('lab-form');
  if (labForm) {
    labForm.onsubmit = (e) => {
      e.preventDefault();
      app.labExpr = document.getElementById('lab-expr').value.trim();
      app.labElim = document.getElementById('lab-elim').value.trim();
      runBooleanLab();
    };
  }
  view.querySelectorAll('[data-lab-preset]').forEach((b) => {
    b.onclick = () => {
      app.labExpr = b.dataset.labPreset;
      app.labElim = b.dataset.labElim || '';
      runBooleanLab();
    };
  });

  // Chat view
  const cForm = document.getElementById('chat-form');
  if (cForm) {
    cForm.onsubmit = (e) => {
      e.preventDefault();
      const inp = document.getElementById('chat-input');
      const val = inp.value.trim();
      if (!val) return;
      inp.value = '';
      sendChat(val);
    };
  }
  view.querySelectorAll('[data-starter]').forEach((b) => {
    b.onclick = () => sendChat(b.dataset.starter);
  });
  const clrChat = document.getElementById('clear-chat');
  if (clrChat) clrChat.onclick = () => { app.state.chatHistory = []; saveState(); render(); };
  const clrCtx = document.getElementById('clear-context');
  if (clrCtx) clrCtx.onclick = () => { app.chatContextRef = null; render(); };
}

async function init() {
  applyAppearance();

  // Wire global header & nav
  document.getElementById('brand-link').onclick = () => { app.tab = 'today'; updateTabButtons(); render(); };
  document.getElementById('theme-btn').onclick = () => {
    const order = ['light', 'sepia', 'dark'];
    app.state.theme = order[(order.indexOf(app.state.theme) + 1) % order.length];
    saveState();
    applyAppearance();
  };
  document.getElementById('settings-btn').onclick = openSettingsModal;
  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-backdrop').onclick = (e) => { if (e.target.id === 'modal-backdrop') closeModal(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.onclick = () => {
      app.tab = b.dataset.tab;
      updateTabButtons();
      if (app.tab === 'reader' && !app.readerChapter) {
        openChapter(app.state.lastChapter || 'ch1');
      } else {
        render();
      }
    };
  });

  // Fetch initial data in parallel
  const [chRes, planRes, resRes, healthRes] = await Promise.all([
    fetch('/v1/chapters').then((r) => r.json()),
    fetch('/v1/plan').then((r) => r.json()),
    fetch('/v1/resources').then((r) => r.json()),
    fetch('/v1/health').then((r) => r.json()),
  ]);

  app.chapters = chRes.chapters;
  app.chapters.forEach((c) => app.chapterMap.set(c.id, c));
  app.plan = planRes;
  app.resources = resRes;
  app.health = healthRes;

  render();
}

init();

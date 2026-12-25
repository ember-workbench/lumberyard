// The data of the fake server: a small index of three pages in two projects, the HTML of each
// page (a Skillsaw page in embed mode, cut down), and three users.
import type { IndexPage, IndexProject, KbIndex } from 'kb/lib/kb-index'
import type { KbUser } from 'kb/services/session'

export const ANA: KbUser = { id: 'gh:101', login: 'ana', name: 'Ana Lima', avatarUrl: '' }
export const BEN: KbUser = { id: 'gh:102', login: 'ben', name: 'Ben Okafor', avatarUrl: '' }
export const CAL: KbUser = { id: 'gh:103', login: 'cal', name: 'Cal Reyes', avatarUrl: '' }

export const USERS = [ANA, BEN, CAL]

/** The owner names of the pages, to logins (`people.json`). */
export const PEOPLE: Record<string, string> = { 'Ben Okafor': 'ben', 'Ana Lima': 'ana' }

/** The team livery of Acme Labs in the PRD of the livery (FR-16, FR-17). */
export const ACME_LIVERY = {
  name: 'Acme Labs',
  mark: 'AL',
  accent: '#2f5bd3',
  accentDark: '#8fb0ff',
  paper: '#f2f4f8',
}

/** A PNG of one pixel: a logo for the fake server. */
export const PNG_LOGO = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  c => c.charCodeAt(0),
)

export const CODEGEN = 'millwork/prd/2026-11-20-codegen'
export const ONE_CONTRACT = 'millwork/adr/0001-one-contract'
export const OFFLINE = 'dovetail/prd/2026-10-01-offline-sync'

/**
 * The paragraphs of each section of each page. A paragraph that starts with `html:` is HTML; one
 * that starts with `diagram:` is a Mermaid diagram (a `pre.mermaid` that the page draws again).
 */
export const PAGE_TEXT: Record<string, Record<string, string[]>> = {
  [CODEGEN]: {
    summary: [
      'Millwork reads one OpenAPI contract and writes the schemas, the enums and the validators.',
      'The client and the server read the same contract, so they agree on each record.',
    ],
    goals: [
      'One contract for each record. The generated files are committed.',
      'No hand-written schema in the app. The same contract drives the mocks.',
    ],
    design: [
      'The codegen walks the components of the contract and writes one file for each kind of output.',
      'A value object, such as an anchor, is a Millwork value: it has no id of its own.',
      'diagram:flowchart LR\n  contract[OpenAPI contract] --> files[Generated files]',
    ],
  },
  [ONE_CONTRACT]: {
    context: [
      'Two teams wrote the same record twice, and the two copies drifted apart.',
      'html:See <a href="../../prd/2026-11-20-codegen/index.html">the codegen PRD</a>, <a href="#decision">the decision</a> and <a href="../../prd/2099-01-01-gone/index.html">an old page</a>.',
    ],
    decision: ['We keep one contract in the repo. The client and the server generate from it.'],
  },
  [OFFLINE]: {
    summary: [
      'A write that the user makes offline waits in a queue, and goes out when the device is online.',
    ],
    queue: ['The queue keeps each write in IndexedDB until the server answers it.'],
  },
}

function page(fields: Partial<IndexPage> & Pick<IndexPage, 'id' | 'title' | 'kind'>): IndexPage {
  const [project = '', ...rest] = fields.id.split('/')
  const key = rest.join('/')
  const text = PAGE_TEXT[fields.id] ?? {}
  return {
    project,
    key,
    status: 'Draft',
    state: 'draft',
    owner: 'Ben Okafor',
    summary: '',
    date: '2026-11-20',
    url: `https://example.com/${project}/docs/${key}/index.html`,
    parent: null,
    group: '',
    sections: Object.keys(text).map(id => ({ id, title: SECTION_TITLES[id] ?? id })),
    sha256: `sha-${fields.id}-1`,
    changes: [{ date: '2026-11-20', author: 'Ben Okafor', change: 'First version' }],
    ...fields,
  }
}

const SECTION_TITLES: Record<string, string> = {
  summary: 'Summary',
  goals: 'Goals and non-goals',
  design: 'Proposed design',
  context: 'Context',
  decision: 'Decision',
  queue: 'The write queue',
}

/** New copies of the projects of the index. */
const projects = (): IndexProject[] => [
  {
    slug: 'millwork',
    repo: 'ember-workbench/millwork',
    name: 'Millwork',
    docs: 'https://example.com/millwork/',
    pagesUrl: 'https://example.com/millwork/docs/',
    kb: '',
    problem: '',
    groups: [
      {
        id: 'codegen',
        title: 'Codegen',
        summary: 'How the contract becomes code.',
        pages: [CODEGEN, ONE_CONTRACT],
      },
    ],
  },
  {
    slug: 'dovetail',
    repo: 'ember-workbench/dovetail',
    name: 'Dovetail',
    docs: 'https://example.com/dovetail/',
    pagesUrl: 'https://example.com/dovetail/docs/',
    kb: '',
    problem: '',
    groups: [{ id: 'sync', title: 'Sync', summary: '', pages: [OFFLINE] }],
  },
]

/** New copies of the pages of the index. */
const pages = (): IndexPage[] => [
  page({
    id: CODEGEN,
    kind: 'prd',
    title: 'Codegen from one contract',
    summary: 'One contract drives the schemas, the enums and the validators.',
    group: 'Codegen',
  }),
  page({
    id: ONE_CONTRACT,
    kind: 'adr',
    title: 'One contract for the client and the server',
    status: 'Accepted',
    state: 'accepted',
    owner: 'Ana Lima',
    parent: CODEGEN,
    group: 'Codegen',
  }),
  page({
    id: OFFLINE,
    kind: 'prd',
    title: 'Offline writes that always arrive',
    summary: 'The write queue and the optimistic ledger.',
    group: 'Sync',
  }),
]

/** A new copy of the index of the fake server. */
export function fixtureIndex(): KbIndex {
  return {
    version: 1,
    name: 'Ember Workbench',
    url: 'https://example.com/knowledge-base/',
    changed: '2026-12-05',
    projects: projects(),
    pages: pages(),
  }
}

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// The page side of the Skillsaw embed messages, cut down: `ready`, `nav` and `open` for the
// links, and `theme` and `go` from the app. The page keeps what it got in the attributes of an
// empty, hidden `[data-test-frame-state]`, so a test can read it (it has no text, so the
// anchors do not see it).
//
// After `ready`, the script changes the page as the Skillsaw runtime and Mermaid do: a "Share"
// button in each section heading, and each `pre.mermaid` drawn as a diagram with other text. So
// the text of the page in the frame is not the text of its HTML.
const EMBED_SCRIPT = `
(function () {
  var opaque = location.origin === 'null';
  var tell = function (msg) {
    msg.skillsawKb = 1;
    parent.postMessage(msg, opaque ? '*' : location.origin);
  };
  var state = document.querySelector('[data-test-frame-state]');
  addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var d = e.data;
    if (!d || d.skillsawKb !== 1) return;
    if (typeof d.theme === 'string') state.setAttribute('data-theme', d.theme);
    if (typeof d.go === 'string') {
      state.setAttribute('data-go', d.go);
      var el = d.go && document.getElementById(d.go);
      if (el) el.scrollIntoView({ block: 'start' });
    }
  });
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    var href = a.getAttribute('href');
    if (href.charAt(0) === '#') tell({ type: 'nav', path: location.pathname, part: href.slice(1) });
    else if (/^https?:/.test(href)) tell({ type: 'open', href: href });
    else tell({ type: 'nav', path: href, part: '' });
  }, true);
  var sections = [].map.call(document.querySelectorAll('main section[id] > h2'), function (h) {
    return { id: h.parentElement.id, text: h.textContent.trim() };
  });
  tell({ type: 'ready', path: location.pathname, part: '', title: document.title, sections: sections });
  [].forEach.call(document.querySelectorAll('main section[id] > h2'), function (h) {
    var share = document.createElement('button');
    share.type = 'button';
    share.className = 'share';
    share.textContent = 'Share';
    h.append(' ', share);
  });
  [].forEach.call(document.querySelectorAll('pre.mermaid'), function (pre) {
    var labels = (pre.textContent.match(/\\[[^\\]]*\\]/g) || []).map(function (l) { return l.slice(1, -1); });
    var drawn = document.createElement('div');
    drawn.className = 'diagram';
    drawn.setAttribute('data-test-frame-diagram', '');
    drawn.textContent = labels.join(' \u2192 ');
    pre.replaceWith(drawn);
  });
})();
`

/** The line over the title of a Skillsaw page, by kind. It is CSS content, not text. */
const EYEBROW: Record<string, string> = {
  prd: 'Product requirements',
  adr: 'Architecture decision',
}

/** The style of a page in the frame. */
const PAGE_STYLE = `  /* The Skillsaw page style, cut down (the livery tokens of the PRD and ADR pages). It is CSS
     only: the text of the page, where the anchors are, stays the same. */
  :root { --accent: #8a5a2b; --paper: #f4f3f0; --surface: #fff; --ink: #181818; --text: #2e2e2e;
    --muted: #5b5b5b; --line: #eceae6; --line-strong: #dcdad5; }
  body { margin: 0; background: var(--paper); color: var(--text);
    font: 16px/1.6 -apple-system, 'Segoe UI', system-ui, sans-serif; }
  main.sheet { box-sizing: border-box; max-width: 46rem; margin: 1.5rem auto 0; padding: 2.5rem 2rem 40vh;
    background: var(--surface); border: 1px solid var(--line); border-radius: 12px 12px 0 0; }
  main.sheet::before { display: block; margin-bottom: 0.5rem; color: var(--muted); font-size: 0.75rem;
    letter-spacing: 0.14em; text-transform: uppercase; content: attr(data-eyebrow); }
  h1 { margin: 0 0 0.75rem; color: var(--ink); font-size: 1.9375rem; line-height: 1.25;
    letter-spacing: -0.02em; }
  .lead { margin: 0 0 1.5rem; padding-bottom: 1.5rem; border-bottom: 1px solid var(--line);
    font-size: 1.25rem; line-height: 1.5; }
  section { margin-top: 2rem; }
  h2 { margin: 0 0 0.75rem; color: var(--ink); font-size: 1.5625rem; line-height: 1.25; }
  a { color: color-mix(in oklab, var(--accent) 62%, var(--ink)); }
  [data-test-frame-state] { display: none; }
  .share { margin-left: 0.5rem; padding: 0 0.5rem; border: 1px solid var(--line-strong);
    border-radius: 9999px; background: var(--surface); color: var(--muted); font-size: 0.75rem; }
  .diagram { padding: 1rem; border: 1px solid var(--line-strong); border-radius: 8px;
    background: var(--paper); text-align: center; }
  @media (max-width: 40rem) { main.sheet { margin-top: 0; padding: 1.5rem 1rem 40vh; border-radius: 0; } }
`

/** The HTML of one paragraph of `PAGE_TEXT`. */
function paragraphHtml(paragraph: string): string {
  if (paragraph.startsWith('html:')) return `<p>${paragraph.slice(5)}</p>`
  if (paragraph.startsWith('diagram:'))
    return `<pre class="mermaid">${escape(paragraph.slice(8))}</pre>`
  return `<p>${escape(paragraph)}</p>`
}

const sectionHtml = (section: { id: string; title: string }, text: string[]): string =>
  `<section id="${escape(section.id)}">\n<h2>${escape(section.title)}</h2>\n${text.map(paragraphHtml).join('\n')}\n</section>`

/** The HTML of a page: `main.sheet`, a `section[id]` with an `h2` for each section. */
export function pageHtml(entry: IndexPage, text: Record<string, string[]> = {}): string {
  const sections = entry.sections.map(s => sectionHtml(s, text[s.id] ?? [])).join('\n')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(entry.title)}</title>
<style>
${PAGE_STYLE}</style>
</head>
<body>
<main class="sheet" data-eyebrow="${escape(EYEBROW[entry.kind] ?? entry.kind)}" data-test-frame-page>
<h1>${escape(entry.title)}</h1>
<p class="lead">${escape(entry.summary)}</p>
${sections}
<p data-test-frame-state hidden></p>
</main>
<script>${EMBED_SCRIPT}</script>
</body>
</html>`
}

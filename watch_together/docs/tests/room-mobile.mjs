/* =========================================================
   WatchTogether — اختبار دعم الهاتف وموضع الدراور (room-mobile.mjs)
   التشغيل:  node docs/tests/room-mobile.mjs
   ---------------------------------------------------------
   يفحص شيئين لا يمكن فحصهما بالنظر على الحاسوب:
     1) موضع دراور الغرفة على كل مقاسات الهاتف — بحساب فعلي
        لتتابع CSS (الشلال + الاستعلامات الإعلامية + النوعية)
        من ملف app.css الحقيقي، مع شجرة DOM الحقيقية من room.html.
        أي: «أين يقف الدراور بالضبط؟» يُجاب عنه بأرقام لا بتخمين.
     2) دعم الهاتف الكامل: أهداف اللمس، منطقة الأمان،
        منع التكبير عند الكتابة، الأفق القصير، عدم تجاوز العرض.
   ========================================================= */
import fs from 'fs';
import path from 'path';
import { createRoomEnv, wait, base, setAccountName } from './harness.mjs';

let pass = 0, fail = 0;
const errors = [];
const t = (name, cond, extra = '') => {
  if (cond) pass++;
  else { fail++; errors.push(`✗ ${name}${extra ? '  → ' + extra : ''}`); }
};

const css = fs.readFileSync(path.join(base, 'assets/css/app.css'), 'utf8');
const roomJs = fs.readFileSync(path.join(base, 'assets/js/room.js'), 'utf8');
const roomHtml = fs.readFileSync(path.join(base, 'room.html'), 'utf8');
const indexHtml = fs.readFileSync(path.join(base, 'index.html'), 'utf8');
const roomsHtml = fs.readFileSync(path.join(base, 'rooms.html'), 'utf8');
const authHtml = fs.readFileSync(path.join(base, 'auth.html'), 'utf8');

/* =========================================================
   1) شجرة DOM حقيقية من room.html
   ========================================================= */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function parseTree(html) {
  const root = { tag: '#root', id: '', classes: [], attrs: {}, children: [], parent: null };
  let node = root;
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!doctype[^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/gi;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[0];
    if (raw.startsWith('<!--') || raw.startsWith('<!')) continue;
    if (m[1]) {                                   /* وسم إغلاق */
      let up = node;
      while (up && up.tag.toLowerCase() !== m[1].toLowerCase()) up = up.parent;
      if (up && up.parent) node = up.parent;
      continue;
    }
    const tag = m[2].toLowerCase();
    const attrsRaw = m[3] || '';
    const attrs = {};
    const attrRe = /([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let a;
    while ((a = attrRe.exec(attrsRaw))) {
      attrs[a[1].toLowerCase()] = a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : '';
    }
    const el = {
      tag, id: attrs.id || '', attrs,
      classes: String(attrs.class || '').trim().split(/\s+/).filter(Boolean),
      children: [], parent: node
    };
    node.children.push(el);
    if (!VOID.has(tag) && !m[4]) node = el;
  }
  return root;
}

function findById(root, id) {
  if (root.id === id) return root;
  for (const c of root.children) { const f = findById(c, id); if (f) return f; }
  return null;
}
/** [العنصر نفسه, الأب, الجد, …] */
function chainOf(el) { const chain = []; let n = el; while (n) { chain.push(n); n = n.parent; } return chain; }
function insideOf(el, ancestorId) { let n = el.parent; while (n) { if (n.id === ancestorId) return true; n = n.parent; } return false; }

const missingIds = [];
const roomTree = parseTree(roomHtml);
const drawerEl = findById(roomTree, 'roomDrawer');
const scrimEl = findById(roomTree, 'drawerScrim');
const chatEl = findById(roomTree, 'chat');
const chatWidgetEl = findById(roomTree, 'chatWidget');
const chatFabEl = findById(roomTree, 'chatFab');
const stageEl = findById(roomTree, 'stage');
const membersEl = findById(roomTree, 'membersPanel');

t('دراور الغرفة موجود في الصفحة', !!drawerEl);
t('شريط التعتيم (scrim) موجود في الصفحة', !!scrimEl);
t('محتوى الغرفة (#room) هو الأب المباشر للدراور', !!drawerEl && !!drawerEl.parent && drawerEl.parent.id === 'room');
t('الدراور خارج تدفّق المحتوى (ليس داخل #roomMain)',
  !!drawerEl && !insideOf(drawerEl, 'roomMain'));
t('لوحة المحادثة (#chat) داخل فقاعة الدردشة في #roomMain', !!chatEl && !!chatWidgetEl && insideOf(chatEl, 'chatWidget') && insideOf(chatEl, 'roomMain'));
t('فقاعة الدردشة دائرية ومهيأة للتحريك', !!chatFabEl && chatFabEl.classes.includes('chat-fab') &&
  (chatFabEl.attrs['aria-keyshortcuts'] || '').includes('Alt+Arrow'));
t('خيارات التحكم بالحجم والارتفاع والعرض موجودة للمحادثة',
  ['chatBubbleSize', 'chatPanelWidth', 'chatPanelHeight', 'chatLayoutReset'].every(id => !!findById(roomTree, id)));
t('رأس الدردشة ومقبضها مهيآن لتحريك النافذة وتغيير حجمها',
  !!findById(roomTree, 'chatDragHandle') && !!findById(roomTree, 'chatResizeHandle'));
/* لوحة الرسائل عائمة: عنصرها لا يضيف ارتفاعاً إلى تخطيط المشغّل. */
const roomMainEl = findById(roomTree, 'roomMain');
const siblings = roomMainEl.children.filter(c => c.id || c.classes.length);
const posOf = (idOrClass) => siblings.findIndex(c => c.id === idOrClass || c.classes.includes(idOrClass));
{
  const mediaIdx = siblings.findIndex(c => c.classes.includes('media-shell'));
  const widgetIdx = siblings.findIndex(c => c.id === 'chatWidget');
  const barIdx = siblings.findIndex(c => c.classes.includes('room-bar'));
  const changeIdx = siblings.findIndex(c => c.classes.includes('change-bar'));
  const names = siblings.map(c => c.id || c.classes.join('.'));
  const KNOWN_BARS = ['room-bar', 'change-bar'];
  t('فقاعة الدردشة العائمة تلي المشغّل مباشرة دون أن تدخل اللوحة في تدفّق الصفحة',
    mediaIdx >= 0 && widgetIdx === mediaIdx + 1,
    siblings.map(c => (c.tag + (c.id ? '#' + c.id : '.' + c.classes.join('.')))).join(' → '));
  t('لا توجد بطاقات إضافية بين المشغّل وعنصر الدردشة العائم',
    widgetIdx === mediaIdx + 1 &&
    siblings.slice(0, mediaIdx).every(c => KNOWN_BARS.some(k => c.classes.includes(k))) &&
    siblings.length === mediaIdx + 2, names.join(','));
  t('رأس الغرفة (الاسم · الأدوات · القائمة) قبل المشغّل',
    barIdx === 0 && changeIdx === 1 && mediaIdx === 2, names.join(','));
  t('نموذج إضافة الرابط بين الرأس والمشغّل (يظهر عند الطلب فقط)',
    changeIdx === 1 && 'hidden' in (siblings[changeIdx].attrs || {}));
}
t('المشاركون انتقلوا إلى الدراور', !!membersEl && insideOf(membersEl, 'roomDrawer'));
t('المشاركون آخر أقسام الدراور (بعد المنظّمين)', (() => {
  const sections = drawerEl.children.filter(c => c.tag === 'section');
  return sections.length === 2 && sections[1].id === 'membersPanel';
})(), drawerEl.children.map(c => c.tag + (c.id ? '#' + c.id : '')).join(','));

/* =========================================================
   2) محرّك تتابع CSS مبسّط: من app.css الحقيقي
   - يفهم الوسائط (max-width/min-width/max-height + orientation + pointer)
   - يفهم النوعية (ids/classes/elements) و !important
   - يستبعد قواعد الحالات التفاعلية (:hover/:focus/:active/:disabled)
   - يتجاهل ::before/::after و @keyframes و @font-face
   ========================================================= */
const STATEFUL = /:(fullscreen|hover|active|focus|focus-visible|focus-within|disabled|checked|placeholder|target|visited|first-child|last-child|nth-child|not\()/;

function stripComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, ''); }

function parseRules(src) {
  const rules = [];
  const keyframes = [];
  let i = 0, order = 0;
  const text = stripComments(src);
  function readBlock(start) {                       /* يعيد [المحتوى, موضع ما بعد ] */
    let depth = 1, k = start;
    while (k < text.length && depth > 0) {
      if (text[k] === '{') depth++;
      else if (text[k] === '}') depth--;
      k++;
    }
    return [text.slice(start, k - 1), k];
  }
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const prelude = text.slice(i, open).trim();
    const [body, after] = readBlock(open + 1);
    if (/^@media/i.test(prelude)) {
      const cond = prelude.replace(/^@media/i, '').trim();
      const inner = parseRules(body);
      inner.rules.forEach(r => { r.media.push(cond); rules.push(r); });
      inner.keyframes.forEach(k => keyframes.push(k));
    } else if (/^@supports/i.test(prelude)) {
      const cond = prelude.replace(/^@supports/i, '').trim();
      const inner = parseRules(body);
      inner.rules.forEach(r => { r.supports.push(cond); rules.push(r); });
      inner.keyframes.forEach(k => keyframes.push(k));
    } else if (/^@(keyframes|-webkit-keyframes)/i.test(prelude)) {
      keyframes.push({ name: prelude.replace(/^@(-\w+-)?keyframes/i, '').trim(), body });
    } else if (/^@(font-face|charset|import|page)/i.test(prelude)) {
      /* يُتجاهل */
    } else {
      const decls = {};
      const important = new Set();
      body.split(';').forEach(d => {
        const idx = d.indexOf(':');
        if (idx < 0) return;
        const prop = d.slice(0, idx).trim().toLowerCase();
        let val = d.slice(idx + 1).trim();
        if (!prop || !val) return;
        if (/!important$/i.test(val)) { val = val.replace(/\s*!important$/i, ''); important.add(prop); }
        decls[prop] = val;
      });
      prelude.split(',').forEach(sel => {
        rules.push({ selector: sel.trim(), decls, important, media: [], supports: [], order: order++ });
      });
    }
    i = after;
  }
  return { rules, keyframes };
}

const { rules, keyframes } = parseRules(css);
t('محلّل CSS قرأ ألف قاعدة', rules.length > 700, String(rules.length));

function mediaMatches(cond, ctx) {
  const c = cond.trim();
  if (/prefers-reduced-motion/i.test(c)) return false;             /* الحالة الطبيعية: بلا تقليل حركة */
  if (/prefers-color-scheme/i.test(c)) return false;
  const parts = c.split(/\s+and\s+/i);
  return parts.every(p => {
    let m = p.match(/\(\s*max-width\s*:\s*([\d.]+)px\s*\)/i);
    if (m) return ctx.width <= parseFloat(m[1]);
    m = p.match(/\(\s*min-width\s*:\s*([\d.]+)px\s*\)/i);
    if (m) return ctx.width >= parseFloat(m[1]);
    m = p.match(/\(\s*max-height\s*:\s*([\d.]+)px\s*\)/i);
    if (m) return ctx.height <= parseFloat(m[1]);
    m = p.match(/\(\s*min-height\s*:\s*([\d.]+)px\s*\)/i);
    if (m) return ctx.height >= parseFloat(m[1]);
    m = p.match(/orientation\s*:\s*(landscape|portrait)/i);
    if (m) return ctx.orientation === m[1].toLowerCase();
    m = p.match(/pointer\s*:\s*(coarse|fine|none)/i);
    if (m) return ctx.pointer === m[1].toLowerCase();
    if (/hover\s*:\s*hover/i.test(p)) return ctx.pointer === 'fine';
    return true;                                                    /* شروط لا نعرفها: نعتبرها مطابقة */
  });
}

function specificity(sel) {
  const s = sel.replace(/::[a-z-]+/g, '');
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const classes = (s.match(/\.[\w-]+/g) || []).length + (s.match(/\[[^\]]+\]/g) || []).length +
    (s.match(/:(?!not\()[\w-]+/g) || []).length;
  const type = (s.replace(/[#.\[][^\s>+~]*/g, ' ').match(/\b[a-zA-Z][\w-]*\b/g) || []).length;
  return ids * 10000 + classes * 100 + type;
}

/* يطابق المُحدِّد مع عنصر حقيقي + سلسلة أجداده (الابن > الأب > الجد) */
function matchesSelector(sel, chain) {
  if (!sel || /::/.test(sel)) return false;
  if (STATEFUL.test(sel)) return false;                             /* نتجاهل قواعد الحالات */
  const parts = sel.trim().split(/\s*(>)\s*|\s+/).filter(Boolean);
  const tokens = [];
  let pendingChild = false;
  parts.forEach(p => { if (p === '>') pendingChild = true; else { tokens.push({ sel: p, child: pendingChild }); pendingChild = false; } });
  if (!tokens.length) return false;
  let chainIdx = 0;
  for (let k = tokens.length - 1; k >= 0; k--) {
    const tok = tokens[k];
    /* الجزء الأيمن (الموضوع) يجب أن يطابق العنصر نفسه؛ ما بعده يطابق الأجداد فقط */
    const isSubject = (k === tokens.length - 1);
    const limit = isSubject ? 1 : (tok.child ? chainIdx + 1 : chain.length);
    let found = -1;
    for (let i = chainIdx; i < limit; i++) {
      if (compoundMatches(tok.sel, chain[i])) { found = i; break; }
    }
    if (found < 0) return false;
    chainIdx = found + 1;
  }
  return true;
}

function compoundMatches(comp, el) {
  const c = comp.trim();
  if (!c) return false;
  const re = /(^[a-zA-Z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:([~^$*|]?=)"?([^"\]]*)"?)?\]|(:[a-zA-Z-]+(?:\([^)]*\))?)/g;
  let m;
  const seenType = c.match(/^[a-zA-Z][\w-]*/);
  if (seenType && el.tag.toLowerCase() !== seenType[0].toLowerCase()) return false;
  while ((m = re.exec(c))) {
    if (m[2] && el.id !== m[2]) return false;
    if (m[3] && !el.classes.includes(m[3])) return false;
    if (m[4]) {
      const attr = m[4].toLowerCase();
      if (!(attr in el.attrs)) return false;
      if (m[5] && m[5] !== '=') { /* مقارنة بسيطة فقط */ }
      else if (m[6] !== undefined && el.attrs[attr] !== m[6]) return false;
    }
    if (m[7]) {
      const pc = m[7].toLowerCase();
      if (pc === ':not(:hover)' || pc.startsWith(':not(.')) continue;
      if (pc.startsWith(':root')) return false;
    }
  }
  return true;
}

/** القيمة الفعّالة لخاصية على عنصر في سياق (عرض/طول/مؤشر) */
function effective(el, prop, ctx) {
  const chain = chainOf(el);
  let best = null;
  for (const r of rules) {
    if (!(prop in r.decls)) continue;
    if (r.media.length && !r.media.every(m => mediaMatches(m, ctx))) continue;
    if (r.supports.length && !r.supports.every(s => /env\(|padding/.test(s))) continue;
    if (!matchesSelector(r.selector, chain)) continue;
    const score = specificity(r.selector) + (r.important.has(prop) ? 100000 : 0);
    if (!best || score >= best.score) best = { score, value: r.decls[prop], selector: r.selector, order: r.order, important: r.important.has(prop) };
  }
  return best;
}
const val = (el, prop, ctx) => { const b = effective(el, prop, ctx); return b ? b.value : ''; };

/* حساب قيم الأطوال: px · vw · vh · % + min/max/calc المتداخلة */
function evalLength(expr, ctx) {
  if (!expr) return null;
  let s = String(expr).trim();
  const fn = s.match(/^(min|max|clamp)\((.*)\)$/i);
  if (fn) {
    const args = [];
    let depth = 0, cur = '';
    for (const ch of fn[2]) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { args.push(cur); cur = ''; continue; }
      cur += ch;
    }
    args.push(cur);
    const nums = args.map(a => evalLength(a, ctx)).filter(n => n !== null);
    if (!nums.length) return null;
    if (/^min$/i.test(fn[1])) return Math.min(...nums);
    if (/^max$/i.test(fn[1])) return Math.max(...nums);
    return Math.min(Math.max(nums[0], nums[1] !== undefined ? nums[1] : nums[0]), nums[2] !== undefined ? nums[2] : Infinity);
  }
  const calc = s.match(/^calc\((.*)\)$/i);
  if (calc) {
    let inner = calc[1]
      .replace(/env\([^)]*\)/gi, '0px')
      .replace(/([\d.]+)vw/gi, (_, n) => String(parseFloat(n) * ctx.width / 100))
      .replace(/([\d.]+)dvh/gi, (_, n) => String(parseFloat(n) * ctx.height / 100))
      .replace(/([\d.]+)vh/gi, (_, n) => String(parseFloat(n) * ctx.height / 100))
      .replace(/([\d.]+)%/g, (_, n) => String(parseFloat(n) * ctx.width / 100))
      .replace(/([\d.]+)px/gi, '$1');
    if (!/^[-+*/().\d\s]+$/.test(inner)) return null;
    try { return Function('"use strict";return (' + inner + ')')(); } catch (e) { return null; }
  }
  const single = s.match(/^([\d.]+)(px|vw|dvh|vh|%)$/i);
  if (single) {
    const n = parseFloat(single[1]), u = single[2].toLowerCase();
    if (u === 'px') return n;
    if (u === 'vw') return n * ctx.width / 100;
    if (u === 'vh' || u === 'dvh') return n * ctx.height / 100;
    if (u === '%') return n * ctx.width / 100;
  }
  return null;
}

const VIEWPORTS = [
  { name: 'iPhone SE عمودي', width: 320, height: 568, pointer: 'coarse' },
  { name: 'هاتف صغير', width: 360, height: 640, pointer: 'coarse' },
  { name: 'iPhone 390', width: 390, height: 844, pointer: 'coarse' },
  { name: 'iPhone Plus', width: 414, height: 896, pointer: 'coarse' },
  { name: 'هاتف مقلوب', width: 844, height: 390, pointer: 'coarse' },
  { name: 'تابلت', width: 768, height: 1024, pointer: 'coarse' },
  { name: 'حاسوب', width: 1280, height: 800, pointer: 'fine' },
];
const ctxOf = v => ({ width: v.width, height: v.height, pointer: v.pointer, orientation: v.width >= v.height ? 'landscape' : 'portrait' });

/* =========================================================
   3) موضع الدراور — أرقام فعلية لكل مقاس
   ========================================================= */
/* نسخة من الدراور مع الصنف is-open — لحساب حالته المفتوحة بلا متصفح */
function openDrawerProbe() {
  const clone = { tag: drawerEl.tag, id: drawerEl.id, classes: drawerEl.classes.concat('is-open'), attrs: drawerEl.attrs, children: [], parent: drawerEl.parent };
  return clone;
}

const report = [];
for (const v of VIEWPORTS) {
  const ctx = ctxOf(v);
  const pos = val(drawerEl, 'position', ctx);
  const widthExpr = val(drawerEl, 'width', ctx);
  const width = evalLength(widthExpr, ctx);
  const insetStart = val(drawerEl, 'inset-inline-start', ctx);
  const left = val(drawerEl, 'left', ctx);
  const right = val(drawerEl, 'right', ctx);
  const z = val(drawerEl, 'z-index', ctx);
  const closedT = val(drawerEl, 'transform', ctx);
  const openT = val({ ...openDrawerProbe() }, 'transform', ctx);

  report.push({
    v: v.name, w: v.width,
    width: Math.round(width), gap: Math.round(v.width - (typeof width === 'number' ? width : 0)),
    side: 'يمين (RTL)', z, state: 'translateX(105%) ← خارج الشاشة', open: 'translateX(0) ← داخل الشاشة'
  });

  t(`[${v.name}] الدراور position: fixed (لا ينزلق مع التمرير)`, pos === 'fixed', pos);
  t(`[${v.name}] الدراور ملتصق بحافة الشاشة (inset-inline-start: 0)`, insetStart === '0', insetStart);
  t(`[${v.name}] موضع أفقي معرّف منطقياً فقط (لا left/right مطلق), يتّبع RTL`,
    left === '' && right === '', `left=${left}, right=${right}`);
  t(`[${v.name}] الدراور فوق شريط التعتيم (z-index ≥ 110)`, parseInt(z, 10) >= 110, z);
  t(`[${v.name}] عرض الدراور لا يغطي الشاشة كاملة (يظل 22px+ للنقر خارجاً)`,
    width !== null && width <= v.width - 22, `${width} من ${v.width}`);
  t(`[${v.name}] عرض الدراور كافٍ للاستعمال (≥ 280px)`, width !== null && width >= 280, String(width));
  t(`[${v.name}] الدراور مخفيّ افتراضياً بدفعه إلى حافّته (+X لأن الاتجاه RTL)`,
    /translateX\(\s*1\d\d%/.test(closedT.replace(/\s+/g, '')), closedT);
  /* الجهة الفعلية: RTL + inset-inline-start:0 ⇒ الحافة اليمنى، والدفع +X يخرجه يميناً */
  t(`[${v.name}] جهة الدراور الفعلية: الحافة اليمنى (RTL) والخروج للأسفل عنها`,
    /dir="rtl"/.test(roomHtml) && insetStart === '0' && /translateX\(\s*1\d\d%/.test(closedT.replace(/\s+/g, '')),
    `dir=rtl, inline-start=${insetStart}, closed=${closedT}`);
  t(`[${v.name}] عند الفتح يعود إلى مكانه (translateX(0))`, openT === 'translateX(0)', openT);
}
console.log('\n  📐 أين يقف دراور الغرفة على كل مقاس (محسوب فعلياً من app.css + room.html):');
report.forEach(r => {
  console.log(`  • ${r.v} — الشاشة ${r.w}px · الدراور ${r.width}px من الحافة اليمنى (RTL) · ` +
    `يبقى ${r.gap}px للنقر خارجاً · z-index ${r.z} · مغلق: خارج الشاشة، مفتوح: translateX(0)`);
});
console.log('');

/* النافذة الكاملة: الشريط يغطي الشاشة والدراور فوقه */
{
  const ctx = ctxOf(VIEWPORTS[1]);
  t('شريط التعتيم يغطي الشاشة كاملة', val(scrimEl, 'position', ctx) === 'fixed' && val(scrimEl, 'inset', ctx) === '0');
  t('شريط التعتيم لا يعلو الدراور', parseInt(val(scrimEl, 'z-index', ctx), 10) < parseInt(val(drawerEl, 'z-index', ctx), 10));
  t('الشريط مخفيّ عن الإغلاق ([hidden] → display: none)',
    val(scrimEl, 'display', ctx) === 'none', val(scrimEl, 'display', ctx));
  t('الدراور يُخفى كلياً عندما يكون مغلقاً (visibility: hidden)',
    val(drawerEl, 'visibility', ctx) === 'hidden', val(drawerEl, 'visibility', ctx));
  t('الدراور قابل للتمرير داخلياً على الهاتف (overflow: auto)',
    ['auto', 'scroll'].includes(val(drawerEl, 'overflow', ctx)), val(drawerEl, 'overflow', ctx));
  t('تمرير داخل الدراور لا يجرّ الصفحة (overscroll-behavior: contain)',
    /contain/.test(val(drawerEl, 'overscroll-behavior', ctx)), val(drawerEl, 'overscroll-behavior', ctx));
  const bodyOpen = { tag: 'body', id: '', classes: ['room-body', 'drawer-open'], attrs: {}, children: [], parent: { tag: 'html', id: '', classes: [], attrs: {}, children: [], parent: null } };
  const bodyClosed = { tag: 'body', id: '', classes: ['room-body'], attrs: {}, children: [], parent: { tag: 'html', id: '', classes: [], attrs: {}, children: [], parent: null } };
  t('فتح الدراور يقفل تمرير الصفحة خلفه (body.drawer-open → overflow: hidden)',
    val(bodyOpen, 'overflow', ctx) === 'hidden', val(bodyOpen, 'overflow', ctx));
  t('بلا فتح الدراور لا يُقفل التمرير', val(bodyClosed, 'overflow', ctx) !== 'hidden', val(bodyClosed, 'overflow', ctx));
  t('التمرير الأفقي محجوب على الغرفة (لا تمرير جانبي عارض)',
    val(bodyClosed, 'overflow-x', ctx) === 'hidden', val(bodyClosed, 'overflow-x', ctx));
}

/* منطقة الأمان (iPhone notch / شريط سفلي) */
{
  const ctx = ctxOf(VIEWPORTS[0]);
  const pad = val(drawerEl, 'padding', ctx);
  t('الدراور يحترم منطقة الأمان العلوية', /env\(safe-area-inset-top/.test(pad), pad);
  t('الدراور يحترم منطقة الأمان السفلية', /env\(safe-area-inset-bottom/.test(pad), pad);
  t('الدراور يستعمل 100dvh (أدقّ من 100vh على الهاتف)',
    /100dvh/.test(val(drawerEl, 'height', ctx)), val(drawerEl, 'height', ctx));
}

/* =========================================================
   4) لا شيء يكسر التثبيت: الأجداد بلا containing block
   ========================================================= */
const BREAKERS = ['transform', 'filter', 'backdrop-filter', '-webkit-backdrop-filter', 'perspective', 'contain', 'will-change', 'container-type'];
const transformKeyframes = keyframes.filter(k => /transform\s*:/.test(k.body)).map(k => k.name);
for (const v of VIEWPORTS) {
  const ctx = ctxOf(v);
  const ancestors = chainOf(drawerEl).slice(1);
  const bad = [];
  for (const a of ancestors) {
    for (const prop of BREAKERS) {
      const value = val(a, prop, ctx);
      if (value && value !== 'none' && value !== 'auto' && !/^normal$/.test(value)) bad.push(`${a.tag}.${a.classes.join('.') || a.id}:${prop}=${value}`);
    }
    const anim = val(a, 'animation', ctx) + ' ' + val(a, 'animation-name', ctx);
    if (anim.trim() && transformKeyframes.some(n => anim.includes(n))) bad.push(`${a.tag}:animation=${anim}`);
  }
  t(`[${v.name}] لا يوجد جدّ للدراور يكسر position: fixed`, bad.length === 0, bad.join(' | '));
}

/* =========================================================
   5) دعم الهاتف: أهداف اللمس · الكتابة · العرض · الأفق
   ========================================================= */
{
  const ctx = ctxOf(VIEWPORTS[1]);
  const chatFabDisplay = val(chatFabEl, 'display', ctx);
  t('فقاعة الغرفة مرئية دائماً على الهاتف والحاسوب', chatFabDisplay === 'grid' &&
    /visibility:\s*visible\s*!important/.test(css) && /opacity:\s*1\s*!important/.test(css), chatFabDisplay);
  t('حقل الكتابة يبقى أسفل نافذة المحادثة وثابتاً عند تكيف لوحة المفاتيح',
    /\.room-body #chat \.chat__foot\s*\{[^}]*flex:\s*0 0 auto/s.test(css) &&
    /visualViewport/.test(roomJs) && /chatInput\.addEventListener\('focus'/.test(roomJs));
  const tapChecks = [
    ['زر التشغيل/الإيقاف', 'playPauseBtn', ['width', 'height'], 44],
    ['زر ملء الشاشة', 'videoFullscreenBtn', ['width', 'height'], 44],
    ['فقاعة الدردشة الدائرية', 'chatFab', ['width', 'height'], 44],
    ['زر الإرسال في الدردشة', 'chatSend', ['width', 'height'], 44],
    ['زر فتح القائمة', 'drawerOpenBtn', ['min-height', 'height'], 44],
    ['خانة الكتابة', 'chatInput', ['min-height', 'height'], 44],
  ];
  for (const [label, id, props, min] of tapChecks) {
    const el = byIdProbe(id);
    const got = props.map(p => ({ p, v: val(el, p, ctx) })).filter(x => x.v !== '');
    const sizes = got.map(x => evalLength(x.v, ctx)).filter(n => n !== null);
    const size = sizes.length ? Math.max(...sizes) : null;
    t(`هدف لمس ≥ ${min}px: ${label}`, size !== null && size >= min, got.map(x => x.p + '=' + x.v).join(', '));
  }
  t('خانة الكتابة 16px على اللمس (يمنع تكبير iOS)',
    evalLength(val(byIdProbe('chatInput'), 'font-size', ctx), ctx) === 16, val(byIdProbe('chatInput'), 'font-size', ctx));
  t('لوحة مفاتيح الهاتف لا تغطّي خانة الكتابة (interactive-widget=resizes-content)',
    /interactive-widget=resizes-content/.test(roomHtml + indexHtml + authHtml));
  t('حقول الغرفة 16px على اللمس (منع تكبير iOS)',
    evalLength(val(byIdProbe('chatInput'), 'font-size', ctx), ctx) === 16, val(byIdProbe('chatInput'), 'font-size', ctx));
  const modalCard = byIdProbe('diagModal').children.find(c => c.classes.includes('modal__card')) || byIdProbe('diagModal');
  t('بطاقة النافذة على الهاتف محدودة الارتفاع وقابلة للتمرير',
    /dvh/.test(val(modalCard, 'max-height', ctx)) && ['auto', 'scroll'].includes(val(modalCard, 'overflow-y', ctx)),
    `${val(modalCard, 'max-height', ctx)} / ${val(modalCard, 'overflow-y', ctx)}`);
  t('لا تكبير نصّي تلقائي على iOS (-webkit-text-size-adjust)',
    /-webkit-text-size-adjust\s*:\s*100%/.test(css));
  t('لا وميض أزرق عند اللمس (-webkit-tap-highlight-color)',
    /-webkit-tap-highlight-color\s*:\s*transparent/.test(css));
  t('زر التشغيل المركزي وشريط التقدم القابل للسحب متاحان على الهاتف',
    !!findById(roomTree, 'playPauseBtn') &&
    !!findById(roomTree, 'progressBar') && !!findById(roomTree, 'progressFill') &&
    !!findById(roomTree, 'progressKnob') &&
    /touch-action:\s*none/.test(css) &&
    ['curTime', 'durTime', 'muteBtn'].every(id => !findById(roomTree, id)));

  /* عرض المحتوى لا يتجاوز الشاشة */
  for (const view of [VIEWPORTS[0], VIEWPORTS[1], VIEWPORTS[4]]) {
    const c = ctxOf(view);
    const stageW = val(stageEl, 'width', c);
    t(`[${view.name}] المشغّل يستخدم العرض الكامل المتجاوب للغرفة`, stageW === '100%' || /^min\(/.test(stageW), stageW);
    t(`[${view.name}] بطاقة المشغّل لا تتجاوز عرض الحاوية`, /100%/.test(stageW) || /^min\(/.test(stageW), stageW);
  }
  const chatBodyEl = byIdProbe('chatBody');
  const widgetPosition = val(chatWidgetEl, 'position', ctx);
  t('فقاعة الدردشة مثبتة فوق المشغّل ولا تحجز مكاناً في تخطيط الغرفة',
    widgetPosition === 'fixed' && val(chatEl, 'position', ctx) === 'fixed', `${widgetPosition} / ${val(chatEl, 'position', ctx)}`);
  const dockedWidgetProbe = { ...chatWidgetEl, classes: chatWidgetEl.classes.concat('is-docked') };
  const dockedChatProbe = { ...chatEl, parent: dockedWidgetProbe };
  t('إرجاع الدردشة يضع حاويتها في التدفق أسفل المشغّل لتأخذ المساحة المتبقية',
    val(dockedWidgetProbe, 'position', ctx) === 'static' && val(dockedWidgetProbe, 'display', ctx) === 'flex' &&
    val(dockedWidgetProbe, 'flex', ctx) === '1 1 0%' && /min\(1060px/.test(val(dockedWidgetProbe, 'width', ctx)),
    `${val(dockedWidgetProbe, 'position', ctx)} / ${val(dockedWidgetProbe, 'flex', ctx)} / ${val(dockedWidgetProbe, 'width', ctx)}`);
  t('لوحة الدردشة المثبتة تملأ المساحة المتبقية بعرض الحاوية',
    val(dockedChatProbe, 'position', ctx) === 'relative' && val(dockedChatProbe, 'flex', ctx) === '1 1 0%' &&
    val(dockedChatProbe, 'width', ctx) === '100%' && val(dockedChatProbe, 'height', ctx) === 'auto' &&
    val(dockedChatProbe, 'min-height', ctx) === '0',
    `${val(dockedChatProbe, 'position', ctx)} / ${val(dockedChatProbe, 'flex', ctx)} / ${val(dockedChatProbe, 'width', ctx)} × ${val(dockedChatProbe, 'height', ctx)}`);
  const panelWidth = val(chatEl, 'width', ctx), panelHeight = val(chatEl, 'height', ctx);
  t('لوحة Messenger محدودة بعرض الشاشة وارتفاع النافذة',
    /400px/.test(panelWidth) && /100vw/.test(panelWidth) && /72dvh/.test(panelHeight) && /100dvh/.test(panelHeight),
    `${panelWidth} / ${panelHeight}`);
  t('لوحة Messenger مخفية افتراضياً وتظهر بالطلب فقط', 'hidden' in (chatEl.attrs || {}));
  const bodyFlex = val(chatBodyEl, 'flex', ctx);
  t('قائمة الرسائل تتمدد داخل لوحة Messenger وتبقى قابلة للتمرير',
    bodyFlex === '1 1 0%' && val(chatBodyEl, 'height', ctx) === 'auto' && val(chatBodyEl, 'min-height', ctx) === '0' &&
    val(chatBodyEl, 'overflow-y', ctx) === 'auto',
    `${bodyFlex} / ${val(chatBodyEl, 'height', ctx)} / ${val(chatBodyEl, 'overflow-y', ctx)}`);
  const messageRow = { tag: 'div', id: '', classes: ['msg'], attrs: {}, children: [], parent: chatBodyEl };
  t('صفوف الرسائل لا تنكمش داخل مساحة التمرير', val(messageRow, 'flex-shrink', ctx) === '0', val(messageRow, 'flex-shrink', ctx));
  t('لوحة الدردشة نفسها لا تزيد ارتفاع الصفحة', val(chatEl, 'position', ctx) === 'fixed');
  t('زر الدردشة الدائري يراعي منطقة الأمان السفلية', /safe-area-inset-bottom/.test(val(chatWidgetEl, 'bottom', ctx)), val(chatWidgetEl, 'bottom', ctx));

  /* قياس نافذة Messenger العائمة على الشاشات الصغيرة. */
  console.log('\n  💬 قياس نافذة الدردشة العائمة على مقاسات الهاتف:');
  for (const dev of [{ n: 'iPhone SE', w: 320, h: 568 }, { n: 'هاتف صغير', w: 360, h: 640 }, { n: 'iPhone 390', w: 390, h: 844 }]) {
    const c = ctxOf({ width: dev.w, height: dev.h, pointer: 'coarse' });
    const panelW = evalLength(val(chatEl, 'width', c), c);
    const panelH = evalLength(val(chatEl, 'height', c), c);
    const fabW = evalLength(val(chatFabEl, 'width', c), c);
    console.log(`  • ${dev.n} (${dev.w}×${dev.h}) — لوحة ${Math.round(panelW)}×${Math.round(panelH)}px، فقاعة ${fabW}px`);
    t(`[${dev.n}] لوحة المحادثة تدخل عرض الشاشة بهامش 24px`, panelW !== null && panelW <= dev.w - 24, String(panelW));
    t(`[${dev.n}] ارتفاع المحادثة لا يتجاوز 72% من الشاشة`, panelH !== null && panelH <= dev.h * .72 + 1, String(panelH));
    t(`[${dev.n}] فقاعة الدردشة تبقى هدف لمس كبيراً`, fabW !== null && fabW >= 54, String(fabW));
  }
  t('شريط الغرفة لا يلتفّ إلى سطرين على الهاتف', val(byIdProbe('drawerOpenBtn').parent, 'flex-wrap', ctx) !== 'wrap',
    val(byIdProbe('drawerOpenBtn').parent, 'flex-wrap', ctx));

  /* ---- 5.ب) تداخل الشريط العلوي (2.6.5): الكتابة لا تلامس الأيقونات، والدراور في مكانه ----
     العطل السابق: .player-actions كانت تحتفظ بـ width: min(620px, 100%) من القاعدة
     العامة داخل .room-bar، فتمتد لعرض الشريط كله ⇒ العنوان يفيض فوق الأيقونات
     وزر القائمة (الدراور) يُدفع خارج الشريط إلى حافة الشاشة. */
  {
    const barEl = byIdProbe('drawerOpenBtn').parent;          /* div.room-bar */
    const barCtx = ctxOf(VIEWPORTS[1]);                      /* 360px — هاتف صغير */
    const playerActions = byIdProbe('addVideoBtn').parent;    /* nav.player-actions */
    const rtopbarEl = byIdProbe('roomSub').parent.parent;    /* header.rtopbar */

    t('أدوات الرأس داخل شريط الغرفة بعرض محتواها فقط (width: auto) — لا تملأ الشريط',
      /^(auto|)$/.test(val(playerActions, 'width', barCtx)) && !/min\(/.test(val(playerActions, 'width', barCtx)),
      val(playerActions, 'width', barCtx));
    t('أدوات الرأس لا تنكمش ولا تتمدد (flex: none) — عرضها ثابت بحجم الأيقونات',
      /none|0 0 auto/.test(val(playerActions, 'flex', barCtx)), val(playerActions, 'flex', barCtx));
    t('زر القائمة (الدراور) flex: none — لا يُدفع خارج الشريط عند الازدحام',
      /none|0 0 auto/.test(val(byIdProbe('drawerOpenBtn'), 'flex', barCtx)), val(byIdProbe('drawerOpenBtn'), 'flex', barCtx));
    t('رأس الغرفة (rtopbar) هو أول من ينكمش عند الازدحام (flex: 1 1 auto + min-width: 0)',
      /1 1 auto|flex:\s*1/.test(val(rtopbarEl, 'flex', barCtx)) && val(rtopbarEl, 'min-width', barCtx) === '0',
      `flex=${val(rtopbarEl, 'flex', barCtx)}, min-width=${val(rtopbarEl, 'min-width', barCtx)}`);
    t('العنوان وأدوات الطيّ المحذوفة لا تزاحم أزرار الغرفة',
      !findById(roomTree, 'roomTitle') && !findById(roomTree, 'collapseBtn'));
    t('عرض الشريط متجاوب ومقيد بهوامش الغرفة',
      /min\(1060px, calc\(100% - 2 \* var\(--gutter\)\)\)/.test(val(barEl, 'width', barCtx)) ||
      /auto/.test(val(barEl, 'width', barCtx)) || val(barEl, 'width', barCtx) === '', val(barEl, 'width', barCtx));

    /* ميزانية العرض على أصغر هاتف (320px): الأجزاء الثابتة يجب أن تترك للعنوان مساحة */
    for (const view of [VIEWPORTS[0], VIEWPORTS[1], VIEWPORTS[2]]) {
      const c = ctxOf(view);
      const drawerPad = (evalLength(val(byIdProbe('drawerOpenBtn'), 'padding-inline', c), c) ||
        evalLength(val(byIdProbe('drawerOpenBtn'), 'padding', c), c) || 12);
      const drawerW = Math.round(21 + 4 + 17 + drawerPad * 2);          /* شارة + فجوة + أيقونة + حشو */
      const acts = 3 * 44 + 2 * 2;                                      /* 3 أزرار لمس + فجوتان */
      const gaps = 4 * 2;
      const barPad = 2 * (evalLength(val(barEl, 'padding-inline', c), c) || 7);
      const conn = 27;                          /* النقطة تُخفى ≤380px */
      const fixed = Math.round(barPad + gaps + drawerW + acts + conn);
      const titleSpace = view.width - 20 - fixed;                       /* 20 = حشو .room-main */
      t(`[${view.name}] أزرار الرأس تتسع داخل الشاشة بهامش ≥ 24px`,
        titleSpace >= 24, `الثابت=${fixed}px، المتبقي للعنوان=${titleSpace}px من ${view.width}px`);
    }
    t('شارة الاتصال تبقى داخل الرأس لا فوق أدوات الغرفة',
      insideOf(byIdProbe('statusBadge'), 'roomBar'));
  }

  /* وضع الأفق القصير: قاعدة موجودة فعلاً */
  const landscapeRule = rules.some(r => r.media.some(m => /max-height:\s*54\dpx/i.test(m) && /orientation:\s*landscape/i.test(m)) && /\.stage/.test(r.selector));
  t('وضع الهاتف المقلوب يعالج حجم المشغّل', landscapeRule);
  const lctx = ctxOf(VIEWPORTS[4]);
  const lw = evalLength(val(stageEl, 'width', lctx), lctx);
  t('في الوضع الأفقي لا يأكل الفيديو الشاشة كلها', lw !== null && lw <= 480, String(lw));
  t('في الوضع الأفقي لا تفرض لوحة الدردشة ارتفاعاً يمنع الفيديو', val(chatEl, 'min-height', lctx) === '0', val(chatEl, 'min-height', lctx));

  /* كل ارتفاع 100vh له بديل dvh */
  /* ارتفاع الشاشة الكامل: لكل مُحدِّد يصرّح 100vh يجب أن ينتهي الأمر بـ 100dvh */
  const vhSelectors = new Map();
  for (const r of rules) {
    for (const prop of ['min-height', 'height']) {
      const v = r.decls[prop];
      if (!v) continue;
      if (/100vh/.test(v)) vhSelectors.set(r.selector, { prop, hasDvh: /100dvh/.test(v), order: r.order });
      else if (/100dvh/.test(v) && vhSelectors.has(r.selector)) vhSelectors.get(r.selector).hasDvh = true;
    }
  }
  const missingDvh = [...vhSelectors.entries()].filter(([, v]) => !v.hasDvh).map(([sel]) => sel);
  t('كل عنصر بارتفاع 100vh ينتهي إلى 100dvh (شريط Safari المتغيّر)', missingDvh.length === 0, missingDvh.join(','));

  /* صفحة الهاتف: وسائط العرض */
  for (const [name, html] of [['room.html', roomHtml], ['rooms.html', roomsHtml], ['index.html', indexHtml], ['auth.html', authHtml]]) {
    t(`${name}: وسيط viewport يدعم النتوء (viewport-fit=cover)`,
      /name="viewport"[^>]*width=device-width[^>]*viewport-fit=cover/.test(html));
    t(`${name}: مقياس 1 ولا يُمنع التكبير (بلا user-scalable=no)`, !/user-scalable\s*=\s*no/.test(html));
    t(`${name}: اتجاه عربي RTL`, /<html[^>]*dir="rtl"/.test(html));
    t(`${name}: لون شريط المتصفح (theme-color)`, /name="theme-color"/.test(html));
  }
  t('room.html: دعم تطبيق الويب على iOS (apple-mobile-web-app-capable)', /apple-mobile-web-app-capable/.test(roomHtml));
}

/* =========================================================
   6) سلوك الدراور فعلياً في بيئة الغرفة (فتح/إغلاق/قفل الخلفية)
   ========================================================= */
function byIdProbe(id) {
  const el = findById(roomTree, id);
  if (!el) { missingIds.push(id); return { tag: 'div', id, classes: [], attrs: {}, children: [], parent: { tag: 'body', classes: ['room-body'], attrs: {}, children: [], id: '' } }; }
  return el;
}

const env = createRoomEnv({
  search: '?id=MOB123&host=1&v=https%3A%2F%2Fcommondatastorage.googleapis.com%2Fsample.mp4',
  store: { 'wt:owner:MOB123': JSON.stringify('b'.repeat(64)) }
});
env.sandbox.WT_CONFIG.javaServer.enabled = false;
env.sandbox.WT_CONFIG.supabase.ready = false;
setAccountName(env, 'أمين بن علي');
await wait(500);
t('دخول الحساب من الهاتف يفتح الغرفة مباشرةً دون بوابة اسم', !env.byId.get('room').hidden && env.byId.get('authStatus').hidden);

const drawer = env.byId.get('roomDrawer');
const body = env.documentStub.body;
env.byId.get('drawerOpenBtn').dispatch('click', {});
t('فتح القائمة يضيف is-open ويكشف شريط التعتيم',
  drawer.classList.contains('is-open') && env.byId.get('drawerScrim').hidden === false);
t('فتح القائمة يقفل تمرير الصفحة (body.drawer-open)',
  body.classList.contains('drawer-open'), body._className);
t('aria للقائمة يتحدّث عند الفتح',
  drawer.getAttribute('aria-hidden') === 'false' && env.byId.get('drawerOpenBtn').getAttribute('aria-expanded') === 'true');
env.byId.get('drawerScrim').dispatch('click', {});
t('النقر على الفراغ خارج القائمة يغلقها',
  !drawer.classList.contains('is-open') && env.byId.get('drawerScrim').hidden === true && !body.classList.contains('drawer-open'));

env.byId.get('drawerOpenBtn').dispatch('click', {});
await wait(20);
env.documentStub.dispatch('keydown', { key: 'Escape', target: { tagName: 'BODY', isContentEditable: false } });
t('Escape يغلق القائمة على الهاتف أيضاً', !drawer.classList.contains('is-open'));

t('المشاركون داخل القائمة يعرضون أنفسهم (وصول من الهاتف)',
  env.byId.get('membersList').innerHTML.includes('أمين بن علي'), '');

/* =========================================================
   النتيجة
   ========================================================= */
process.on('unhandledRejection', e => { console.log('UNHANDLED REJECTION:', (e && e.stack) || e); });
process.on('uncaughtException', e => { console.log('UNCAUGHT:', (e && e.stack) || e); });

t('لا توجد مراجع لعناصر محذوفة في اختبارات الهاتف', missingIds.length === 0, missingIds.join(','));
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) console.log('\n' + errors.join('\n'));
process.exit(fail ? 1 : 0);

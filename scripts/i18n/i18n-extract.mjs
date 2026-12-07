#!/usr/bin/env node
// F5.1b (plan FUNTICO_ADVENTURE): extrae las cadenas visibles de la AVENTURA (escenas, diálogos, combos, respuestas de
// fallo, diario, pistas, verbos) y escribe el catálogo inglés versionado del build Funtico:
//   src/i18n/adventure/en.json      { strings: { clave: texto inglés } }  (lo que se traduce)
//   src/i18n/adventure/context.json { clave: { kinds, speakers, scenes, vars, len, n, where[] } } (para quien traduce)
// Clave = adventureKey(texto) (copia de src/i18n/adventureCore.ts; un test comprueba que coinciden).
// Determinista: archivos y claves en orden fijo, sin fechas. Solo lee el repo.
// Uso: node scripts/i18n/i18n-extract.mjs            escribe los dos archivos
//      node scripts/i18n/i18n-extract.mjs --check    rc 1 si los archivos no están al día (CI)
//      node scripts/i18n/i18n-extract.mjs --report   tabla de recuentos (markdown) por tipo y por escena
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = path.join(ROOT, 'src/i18n/adventure');
const EN_FILE = path.join(OUT_DIR, 'en.json');
const CTX_FILE = path.join(OUT_DIR, 'context.json');

export function normalizeAdventureText(text) {
  return text.replace(/\s+/g, ' ').trim();
}

export function adventureKey(text) {
  const s = normalizeAdventureText(text);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, '0');
}

/** Claves cuyo valor (cadena) es texto visible. */
const TEXT_KEYS = new Set(['text', 'name', 'title', 'label', 'display', 'speaker', 'chapter', 'goal', 'hint']);
/** Claves cuyo valor es id / condición aunque sea una lista de cadenas. */
const ID_KEYS = new Set([
  '_doc', 'id', 'items', 'when', 'shownWhen', 'openWhen', 'doneWhen', 'blockedWhen', 'flags', 'requires', 'npcId',
  'treeId', 'sceneId', 'key', 'flag', 'screen', 'overlay', 'actor', 'dir', 'rule', 'contract', 'type', 'op', 'sfx',
  'music', 'image', 'sprite', 'texture', 'anim', 'puzzle', 'next', 'goto', 'colors', 'ambient', 'assets', 'audio',
  'render', 'maskMapping', 'walkableAreas', 'conditionalOverlays', 'transitions', 'verbs',
]);
const ID_LIKE = /^[a-z0-9_:!.\-/#]+$/;
const VERBS = new Set(['LOOK', 'USE', 'TALK', 'PICK', 'OPEN', 'CLOSE', 'PUSH', 'PULL', 'GIVE', 'WALK']);

/** Variables y marcadores que la traducción tiene que conservar. */
export function markersOf(text) {
  const out = new Set();
  for (const m of text.matchAll(/\$?\{[^}]*\}|%[sd]|\n|<[^>]+>/g)) out.add(m[0] === '\n' ? '\\n' : m[0]);
  return [...out].sort();
}

function kindFor(segs, key, op) {
  if (op === 'achievement') return 'achievement';
  if (op === 'titleCard' || key === 'chapter' || (key === 'title' && segs.length <= 1)) return 'title';
  if (key === 'name') return 'name';
  if (key === 'speaker') return 'speaker';
  if (key === 'label' || key === 'display') return 'screen';
  if (segs.includes('choices')) return 'choice';
  if (segs.includes('dialogues')) return 'dialogue';
  if (segs.includes('combos') || segs.includes('itemCombos')) return 'combo';
  if (segs.includes('useResponses') || segs.includes('giveResponses')) return 'response';
  if (segs.includes('onEnter') || segs.includes('cinematics')) return 'enter';
  const verb = [...segs].reverse().find((s) => VERBS.has(s));
  if (verb === 'LOOK') return 'look';
  if (verb) return 'verb-line';
  return 'say';
}

function collector() {
  const map = new Map(); // key -> { text, occ: [] }
  const add = (text, occ) => {
    if (typeof text !== 'string' || !/\p{L}/u.test(text)) return;
    const key = adventureKey(text);
    const norm = normalizeAdventureText(text);
    const cur = map.get(key);
    if (cur && cur.norm !== norm) throw new Error(`colisión de clave ${key}: «${cur.norm}» / «${norm}»`);
    if (cur) cur.occ.push(occ);
    else map.set(key, { text, norm, occ: [occ] });
  };
  return { map, add };
}

/** Recorrido genérico de un JSON de contenido. `classify(segs, key, op)` da el tipo. */
function walkJson(node, segs, ctx, add, classify, speaker) {
  if (Array.isArray(node)) {
    node.forEach((v, i) => {
      if (typeof v === 'string') {
        const parent = segs[segs.length - 1];
        if (ID_KEYS.has(parent) || ID_LIKE.test(v)) return;
        add(v, { ...ctx, path: [...segs, i].join('.'), kind: classify(segs, parent, null), speaker: speaker ?? 'player' });
      } else walkJson(v, [...segs, i], ctx, add, classify, speaker);
    });
    return;
  }
  if (!node || typeof node !== 'object') return;
  const op = typeof node.op === 'string' ? node.op : null;
  const sp = typeof node.speaker === 'string' ? node.speaker : speaker;
  for (const [k, v] of Object.entries(node)) {
    if (ID_KEYS.has(k)) continue;
    if (typeof v === 'string') {
      if (!TEXT_KEYS.has(k)) continue;
      const kind = classify(segs, k, op);
      add(v, { ...ctx, path: [...segs, k].join('.'), kind, speaker: kind === 'name' || kind === 'speaker' || kind === 'title' || kind === 'screen' ? null : (sp ?? 'player') });
    } else walkJson(v, [...segs, k], ctx, add, classify, sp);
  }
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

/** Cadenas sueltas del motor (verbos y preposiciones de la línea de frase). */
function engineStrings(add) {
  const grab = (file, constName, kind) => {
    const src = readFileSync(path.join(ROOT, file), 'utf8');
    const m = src.match(new RegExp(`const ${constName}[^=]*=\\s*\\{([\\s\\S]*?)\\};`));
    if (!m) throw new Error(`no encuentro ${constName} en ${file}`);
    for (const s of m[1].matchAll(/:\s*'([^']+)'/g)) add(s[1], { file, scene: null, path: constName, kind, speaker: null });
  };
  grab('src/types/game.types.ts', 'VERB_LABELS', 'verb');
  grab('src/ui/ScummUI.ts', 'SHORT_VERB_LABELS', 'verb');
  grab('src/systems/Sentence.ts', 'TWO_OBJECT_VERBS', 'sentence');
  // F5.1d: títulos, subtítulos y logro de cada capítulo (rótulo, diario, aviso de logro)
  const chSrc = readFileSync(path.join(ROOT, 'src/systems/ChapterManager.ts'), 'utf8');
  for (const m of chSrc.matchAll(/^\s*(title|subtitle|achievementText):\s*"([^"]+)"/gm)) {
    add(m[2], { file: 'src/systems/ChapterManager.ts', scene: null, path: `CHAPTERS.${m[1]}`, kind: m[1] === 'achievementText' ? 'achievement' : 'title', speaker: null });
  }
  // F5.1d: pestañas del diario (JournalPanel las pinta con `localize(label, 'ui')` desde una lista)
  for (const t of ['GOALS', 'NOTES']) add(t, { file: 'src/ui/JournalPanel.ts', scene: null, path: 'tabs', kind: 'ui', speaker: null });
  // F5.1d: textos fijos del motor pintados con `localize('literal', 'kind')` (diario, avisos, «click to continue»…)
  for (const dir of ['src/ui', 'src/scenes', 'src/systems']) {
    for (const f of readdirSync(path.join(ROOT, dir)).filter((x) => x.endsWith('.ts')).sort()) {
      const file = `${dir}/${f}`;
      const src = readFileSync(path.join(ROOT, file), 'utf8');
      for (const m of src.matchAll(/\blocalize\('((?:[^'\\]|\\.)+)',\s*'(\w+)'\)/g)) {
        add(m[1].replace(/\\(.)/g, '$1'), { file, scene: null, path: 'localize', kind: m[2], speaker: null });
      }
    }
  }
}

// ─── 7-dic: textos visibles escritos en el CÓDIGO (no en los JSON) ──────────────────────────────────────────────────
// Antes solo se leían los `localize('literal')` de src/ui|scenes|systems con comilla simple, y se escapaban las frases
// que el motor dice desde TS (descripciones y respuestas de los objetos del inventario, «abrir el sobre», créditos,
// logros, frases de carga, avisos de guardado…): salían en inglés con el juego en es/ja. Ahora, con el AST de TypeScript:
//   R1 `localize(<literal>, '<tipo>')` en cualquier archivo y con cualquier comilla
//   R2 `….emit('say' | 'sayBrief', <literal>)` (también los dos lados de un `a ? 'x' : 'y'`)
//   R3 `ctx.say(<literal>)` / `….sayBrief(<literal>)` del ScriptEngine
//   R4 `showToast(<estado>, <literal>)` y `addItem(<id>, <nombre>)`
//   R5 TABLAS: valores de texto de las constantes y funciones listadas en CODE_TABLES
// Lo que va a la consola, a un Error o a la QA no se pinta y no se recoge.

const CODE_SKIP = /^src\/(i18n|qa|stats|funtico\/sdk)\/|^src\/config\/voice\.config\.ts$|\.d\.ts$/;

/** archivo → nombres de constante, miembro estático o función cuyos textos se pintan (con `localize` al usarlos). */
const CODE_TABLES = {
  'src/ui/ScummUI.ts': { names: ['ITEM_DESCS', 'ITEM_VERB_RESPONSES'], kind: 'say' },
  'src/scenes/PreloadScene.ts': { names: ['LOADING_TIPS'], kind: 'ui' },
  'src/config/achievements.config.ts': { names: ['ACHIEVEMENTS', 'ACHIEVEMENT_TEXT_TO_ID'], kind: 'achievement', props: ['name', 'description'], keys: true },
  'src/ui/CinematicOverlay.ts': { names: ['showCredits'], kind: 'ui', props: ['text'] },
  'src/systems/Journal.ts': { names: ['ANON_FALLBACK'], kind: 'hint' },
  'src/systems/FailResponses.ts': { names: ['LAST_RESORT'], kind: 'fail' },
  'src/systems/SaveSlots.ts': { names: ['saveErrorMessage'], kind: 'ui' },
  'src/web3/dashboardData.ts': { names: ['RIG_PIN_TIP', 'dashboardStatus', 'founderStatus'], kind: 'screen' },
};

function listTs(dir, acc = []) {
  for (const f of readdirSync(path.join(ROOT, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = `${dir}/${f.name}`;
    if (f.isDirectory()) listTs(p, acc);
    else if (p.endsWith('.ts') && !CODE_SKIP.test(p)) acc.push(p);
  }
  return acc;
}

const isText = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);

/** Literales de una expresión que puede pintarse: el literal, los dos lados de un ternario, `a ?? 'b'`, paréntesis. */
function literalsOf(n, out = []) {
  if (!n) return out;
  if (isText(n)) out.push(n);
  else if (ts.isParenthesizedExpression(n)) literalsOf(n.expression, out);
  else if (ts.isConditionalExpression(n)) { literalsOf(n.whenTrue, out); literalsOf(n.whenFalse, out); }
  else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) literalsOf(n.right, out);
  return out;
}

/** Todos los literales de texto bajo `node` (para tablas); con `props`, solo los valores de esas propiedades. */
function tableLiterals(node, spec, out = []) {
  const visit = (n) => {
    if (ts.isPropertyAssignment(n)) {
      const key = n.name && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) ? n.name.text : null;
      if (spec.keys && ts.isStringLiteral(n.name)) out.push(n.name);
      if (!spec.props || spec.props.includes(key)) out.push(...literalsOf(n.initializer));
      if (!isText(n.initializer)) ts.forEachChild(n.initializer, visit);
      return;
    }
    if (!spec.props && (ts.isArrayLiteralExpression(n.parent ?? {}) || ts.isReturnStatement(n.parent ?? {}) || ts.isVariableDeclaration(n.parent ?? {})) && isText(n)) {
      out.push(n);
      return;
    }
    if (!spec.props && ts.isReturnStatement(n)) { out.push(...literalsOf(n.expression)); return; }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

const nameOf = (n) => (n.name && (ts.isIdentifier(n.name) || ts.isPrivateIdentifier(n.name)) ? n.name.text : null);

function codeStrings(add) {
  for (const file of listTs('src')) {
    const src = readFileSync(path.join(ROOT, file), 'utf8');
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
    const table = CODE_TABLES[file];
    const put = (lit, kind, how) => add(lit.text, { file, scene: null, path: how, kind, speaker: kind === 'say' || kind === 'fail' ? 'player' : null });
    const visit = (n) => {
      if (table && (ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n))
        && table.names.includes(nameOf(n))) {
        for (const lit of tableLiterals(n.initializer ?? n.body ?? n, table)) put(lit, table.kind, nameOf(n));
      }
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf);
        const fn = callee.split('.').pop().replace(/\?$/, '');
        const a = n.arguments;
        if (fn === 'localize' && a.length >= 2 && isText(a[0]) && isText(a[1])) put(a[0], a[1].text, 'localize');
        else if (fn === 'emit' && a.length >= 2 && isText(a[0]) && (a[0].text === 'say' || a[0].text === 'sayBrief')) {
          for (const lit of literalsOf(a[1])) put(lit, 'say', `emit:${a[0].text}`);
        } else if ((fn === 'say' || fn === 'sayBrief') && callee !== fn && a.length >= 1) {
          for (const lit of literalsOf(a[0])) put(lit, 'say', fn);
        } else if (fn === 'showToast' && a.length >= 2) {
          for (const lit of literalsOf(a[1])) put(lit, 'ui', 'showToast');
        } else if (fn === 'addItem' && a.length >= 2) {
          for (const lit of literalsOf(a[1])) put(lit, 'name', 'addItem');
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
}

export function extract() {
  const { map, add } = collector();
  const scenesDir = path.join(ROOT, 'assets/scenes');
  for (const scene of readdirSync(scenesDir).sort()) {
    const f = path.join(scenesDir, scene, 'scene.json');
    if (!existsSync(f)) continue;
    walkJson(readJson(f), [], { file: rel(f), scene }, add, kindFor, null);
  }
  walkJson(readJson(path.join(ROOT, 'assets/config/global.json')), [], { file: 'assets/config/global.json', scene: null }, add, kindFor, null);
  walkJson(readJson(path.join(ROOT, 'assets/config/fail-responses.json')), [], { file: 'assets/config/fail-responses.json', scene: null }, add, () => 'fail', 'player');
  const jdir = path.join(ROOT, 'assets/journal');
  for (const j of readdirSync(jdir).filter((x) => x.endsWith('.json')).sort()) {
    const classify = (segs) => (segs.includes('hints') || segs.includes('anonIdle') ? 'hint' : 'journal');
    walkJson(readJson(path.join(jdir, j)), [], { file: `assets/journal/${j}`, scene: `journal:${j.replace('.json', '')}` }, add, classify, null);
  }
  engineStrings(add);
  codeStrings(add);

  const keys = [...map.keys()].sort();
  const strings = {};
  const context = {};
  for (const k of keys) {
    const e = map.get(k);
    strings[k] = e.text;
    const uniq = (xs) => [...new Set(xs.filter((x) => x != null))].sort();
    context[k] = {
      kinds: uniq(e.occ.map((o) => o.kind)),
      speakers: uniq(e.occ.map((o) => o.speaker)),
      scenes: uniq(e.occ.map((o) => o.scene)),
      vars: markersOf(e.text),
      len: e.norm.length,
      n: e.occ.length,
      where: e.occ.slice(0, 4).map((o) => `${o.file}#${o.path}`),
    };
  }
  return { strings, context, occurrences: [...map.values()].flatMap((e) => e.occ.map((o) => ({ ...o, words: e.norm.split(' ').length }))) };
}

const EN_DOC = 'F5.1b: catálogo inglés de la aventura (lo genera scripts/i18n/i18n-extract.mjs; NO editar a mano). Clave = adventureKey(texto). Contexto en context.json.';

export function render({ strings, context }) {
  return {
    en: JSON.stringify({ _doc: EN_DOC, strings }, null, 1) + '\n',
    ctx: JSON.stringify(context, null, 0).replace(/\},"/g, '},\n"') + '\n',
  };
}

function report(ex) {
  const byKind = new Map();
  const byScene = new Map();
  for (const o of ex.occurrences) {
    const k = o.kind;
    const s = o.scene ?? path.basename(o.file);
    for (const [m, id] of [[byKind, k], [byScene, s]]) {
      const c = m.get(id) ?? { occ: 0, uniq: new Set(), words: 0 };
      c.occ++;
      m.set(id, c);
    }
  }
  // únicas y palabras por grupo (de la cadena normalizada)
  for (const [k, txt] of Object.entries(ex.strings)) {
    const c = ex.context[k];
    const w = normalizeAdventureText(txt).split(' ').length;
    for (const kind of c.kinds) { const g = byKind.get(kind); if (!g.uniq.has(k)) { g.uniq.add(k); g.words += w; } }
    const scenes = c.scenes.length ? c.scenes : [path.basename(c.where[0].split('#')[0])];
    for (const sc of scenes) { const g = byScene.get(sc); if (g && !g.uniq.has(k)) { g.uniq.add(k); g.words += w; } }
  }
  const table = (title, m) => {
    const rows = [...m.entries()].sort((a, b) => b[1].uniq.size - a[1].uniq.size);
    let s = `| ${title} | Apariciones | Únicas | Palabras (únicas) |\n|---|---:|---:|---:|\n`;
    for (const [id, c] of rows) s += `| ${id} | ${c.occ} | ${c.uniq.size} | ${c.words} |\n`;
    return s;
  };
  const total = Object.keys(ex.strings).length;
  const words = Object.values(ex.strings).reduce((a, t) => a + normalizeAdventureText(t).split(' ').length, 0);
  console.log(`Total: ${ex.occurrences.length} apariciones, ${total} cadenas únicas, ${words} palabras (únicas).\n`);
  console.log(table('Tipo', byKind));
  console.log(table('Escena / archivo', byScene));
  console.log('(una cadena que aparece en varios tipos/escenas cuenta en cada uno; el total no es la suma)');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const ex = extract();
  const out = render(ex);
  if (process.argv.includes('--report')) report(ex);
  else if (process.argv.includes('--check')) {
    const cur = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
    const stale = [[EN_FILE, out.en], [CTX_FILE, out.ctx]].filter(([f, s]) => cur(f) !== s).map(([f]) => rel(f));
    if (stale.length) {
      console.error(`i18n-extract --check: desactualizado: ${stale.join(', ')}. Ejecuta node scripts/i18n/i18n-extract.mjs`);
      process.exit(1);
    }
    console.log(`i18n-extract --check: al día (${Object.keys(ex.strings).length} cadenas)`);
  } else {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(EN_FILE, out.en);
    writeFileSync(CTX_FILE, out.ctx);
    console.log(`i18n-extract: ${Object.keys(ex.strings).length} cadenas → ${rel(EN_FILE)}, ${rel(CTX_FILE)}`);
  }
}

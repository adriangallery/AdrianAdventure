// Valida los vdf renderizados: sintaxis KeyValues, ids numericos, rutas y lista de ficheros por deposito.
// Uso: node validar-vdf.mjs <app_build.vdf>
import fs from 'node:fs';
import path from 'node:path';

function parse(src, file) {
  const toks = [];
  const re = /"((?:[^"\\]|\\.)*)"|([{}])|(\/\/[^\n]*)|(\s+)|(.)/gy;
  let m, line = 1;
  while ((m = re.exec(src))) {
    if (m[4] !== undefined || m[3] !== undefined) { line += (m[0].match(/\n/g) || []).length; continue; }
    if (m[5] !== undefined) throw new Error(`${file}:${line}: caracter inesperado «${m[5]}» (cadenas entre comillas)`);
    toks.push({ t: m[2] ?? 's', v: m[1] ?? m[2], line });
  }
  let i = 0;
  function block(top) {
    const o = [];
    while (i < toks.length) {
      const k = toks[i];
      if (k.t === '}') { if (top) throw new Error(`${file}:${k.line}: '}' sobrante`); i++; return o; }
      if (k.t !== 's') throw new Error(`${file}:${k.line}: se esperaba una clave`);
      i++;
      const v = toks[i];
      if (!v) throw new Error(`${file}:${k.line}: clave «${k.v}» sin valor`);
      if (v.t === '{') { i++; o.push([k.v, block(false)]); }
      else if (v.t === 's') { i++; o.push([k.v, v.v]); }
      else throw new Error(`${file}:${v.line}: '}' donde iba el valor de «${k.v}»`);
    }
    if (!top) throw new Error(`${file}: falta '}' (llaves sin balancear)`);
    return o;
  }
  return block(true);
}
const get = (o, k) => (o.find(([a]) => a.toLowerCase() === k.toLowerCase()) || [])[1];
const all = (o, k) => o.filter(([a]) => a.toLowerCase() === k.toLowerCase()).map(([, v]) => v);

const errs = [];
const err = (m) => errs.push(m);
const num = (v, n) => { if (!/^\d+$/.test(v ?? '')) err(`${n} no es numerico: «${v}»`); };
const read = (f) => parse(fs.readFileSync(f, 'utf8'), f);

function walk(dir, rel = '') {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out = out.concat(walk(path.join(dir, e.name), r));
    else out.push({ rel: r, size: fs.statSync(path.join(dir, e.name)).size });
  }
  return out;
}
const glob = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');

try {
  const appFile = process.argv[2];
  const app = get(read(appFile), 'AppBuild');
  if (!Array.isArray(app)) throw new Error('falta bloque AppBuild');
  num(get(app, 'AppID'), 'AppID');
  const root = get(app, 'ContentRoot');
  if (!root || !fs.existsSync(root)) err(`ContentRoot de app no existe: ${root}`);
  const out = get(app, 'BuildOutput');
  if (!out) err('falta BuildOutput');
  const deps = get(app, 'Depots');
  if (!Array.isArray(deps) || !deps.length) err('AppBuild sin Depots');
  for (const [id, f] of deps || []) {
    num(id, 'DepotID');
    if (!fs.existsSync(f)) { err(`vdf de deposito no existe: ${f}`); continue; }
    const d = get(read(f), 'DepotBuildConfig');
    if (!Array.isArray(d)) { err(`${f}: falta DepotBuildConfig`); continue; }
    num(get(d, 'DepotID'), 'DepotBuildConfig.DepotID');
    if (get(d, 'DepotID') !== id) err(`${f}: DepotID ${get(d, 'DepotID')} != ${id} del AppBuild`);
    const cr = get(d, 'ContentRoot');
    if (!cr || !fs.existsSync(cr) || !fs.statSync(cr).isDirectory()) { err(`${f}: ContentRoot no existe: ${cr}`); continue; }
    const ex = all(d, 'FileExclusion').map(glob);
    const maps = all(d, 'FileMapping').filter(Array.isArray);
    if (!maps.length) err(`${f}: sin FileMapping`);
    const files = new Map();
    for (const m of maps) {
      const lp = get(m, 'LocalPath');
      if (lp !== '*') { if (!lp || !fs.existsSync(path.join(cr, lp))) err(`${f}: LocalPath no existe: ${lp}`); continue; }
      for (const x of walk(cr)) if (!ex.some((r) => r.test(path.basename(x.rel)) || r.test(x.rel))) files.set(x.rel, x.size);
    }
    const total = [...files.values()].reduce((a, b) => a + b, 0);
    console.log(`deposito ${id}: ${files.size} ficheros, ${(total / 1048576).toFixed(1)} MiB (${cr})`);
    const top = [...files].sort((a, b) => b[1] - a[1]).slice(0, 5);
    for (const [n, s] of top) console.log(`  ${(s / 1048576).toFixed(1).padStart(8)} MiB  ${n}`);
    if (!files.size) err(`${f}: deposito vacio`);
    if ([...files.keys()].some((n) => /(^|\/)steam_appid\.txt$/.test(n))) err(`${f}: steam_appid.txt dentro del deposito`);
  }
} catch (e) { err(e.message); }
if (errs.length) { for (const e of errs) console.error('ERROR: ' + e); process.exit(1); }
console.log('vdf OK');

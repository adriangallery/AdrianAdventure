import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
const W = process.cwd();
const imp = (p) => import(pathToFileURL(join(W, p)).href);
const esbuild = (await imp('node_modules/esbuild/lib/main.js')).default;
const { loadFunticoSdk } = await imp('tests/funtico-sdk-loader.mjs');
const { createFunticoRelay } = await imp('save-server/funtico.js');
const { createTriageRuns, loadServerCatalog } = await imp('save-server/funtico-triage-runs.js');
const src = readFileSync(join(W, 'tests/funtico-rooms-flow.test.mjs'), 'utf8');
const a = src.indexOf('const ANY ='), z = src.indexOf('let dir; let file;');
const { STUBS, MATCH } = new Function(src.slice(a, z) + '; return {STUBS, MATCH};')();
const out = '/tmp/bundle-'+process.pid+'.mjs';
await esbuild.build({ stdin: { resolveDir: W, loader: 'ts', contents: `export { RoomScene } from './src/funtico/rooms/RoomScene'; export * as flow from './src/funtico/rooms/flow'; export { createBridge, FUNTICO_PUBLIC_PLACEHOLDER } from './src/funtico/FunticoBridge';` },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  plugins: [{ name: 'd', setup(b) { for (const [filter, path] of MATCH) b.onResolve({ filter }, () => ({ path, namespace: 'doble' }));
    b.onLoad({ filter: /.*/, namespace: 'doble' }, (x) => ({ contents: STUBS[x.path], loader: 'js' }));
    b.onResolve({ filter: /FunticoPhaserSDK$/ }, (x) => (x.kind === 'dynamic-import' ? { path: x.path, external: true } : undefined)); } }] });
const catalog = loadServerCatalog();
const ROOM = '11111111-aaaa-4aaa-8aaa-111111111111';
// lo que la pantalla AFIRMA sale de los textos de verdad: toda clave que diga «no se ha cobrado» en algún idioma
const SAYS = { en: /NOTHING WAS CHARGED|NOT CHARGED/, es: /NO SE (TE )?HA COBRADO/, ja: /(まだ|^)支払いはありません/m };
const claimKeys = new Set(Object.entries(SAYS).flatMap(([l, re]) => Object.entries(JSON.parse(readFileSync(join(W, `src/funtico/i18n/locales/${l}.json`), 'utf8'))).filter(([k, v]) => k.startsWith('rooms.') && re.test(v)).map(([k]) => k)));
console.log('afirman:', [...claimKeys].join(' '));
const CLAIM = new RegExp(`(${[...claimKeys].map((k) => k.replace(/\./g, '\\.')).join('|')})(?![A-Za-z.])`);
const rng = (s) => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const res = (s, b) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
const N0 = +process.argv[2] || 1, N1 = +process.argv[3] || 200, VERB = process.argv[4] === 'v';
let n = 0; const stats = { ok: 0, held: 0, charges: 0, stuck: 0, bad: 0, maxPress: 0 }; const seenBad = {};
for (let seed = N0; seed <= N1; seed++) {
  const r = rng(seed); const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const dir = mkdtempSync('/tmp/d-');
  const M = await import(`${pathToFileURL(out)}?${++n}`);
  const d = {}; const mem = () => { const q = {}; return { getItem: (k) => q[k] ?? null, setItem: (k, v) => { q[k] = String(v); } }; };
  globalThis.localStorage = { getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = String(v); } }; globalThis.window = { __funtico: {} };
  const clock = { t: Date.now() }; const trace = []; const log = (...x) => { trace.push(x.join(' ')); if (VERB) console.log(...x); };
  const P = { fee: 250, faults: true, session: null, visible: true, listed: true, split: true, ppVisible: true, quotes: new Map(), charges: [], shown: {} };
  const DEL = r() < 0.2, NOSPLIT = r() < 0.25, PPLAG = process.argv[5] === 'pplag'; const rate = pick([0.1, 0.25, 0.45]); const zero = r() < 0.25; const lag = r() < 0.3; const fees = zero ? [0, 250, 400] : [100, 250, 400];
  const cfg = () => ({ id: ROOM, type: 'singleplayer', size: 5, ticket: { type: P.fee ? 1 : 0, currency_amount: P.fee, item_id: null, item: null }, prize_pool: { platform_fee: { value: 20 } }, computed: { stake: 1250, deposit_stake: 1250, platform_fee: 250 }, prize_distribution: P.fee && P.split ? [{ place: 1, prizes: [{ type: 'DepositStakePoolShare', Percentage: 80 }], xp: null }] : [], details: { name: 'C', description: null, tier: 0, has_password: false } });
  const funtico = async (url, init = {}) => {
    const u = new URL(url); const key = `${init.method || 'GET'} ${u.pathname}`; const who = init.headers?.Authorization;
    if (key === 'POST /Auth/funtico-auth') return res(200, { Token: 'jwt-1', token: 'jwt-1', AccessToken: 'jwt-1' });
    if (key === 'GET /User/get-full-data') return res(200, { UserId: 77, PlatformId: 1058, Name: 'p' });
    if (key === 'GET /User/vouchers') return res(200, { Data: [] });
    const f = P.faults && r() < (key.endsWith('start-room-sp') ? 0.6 : rate) ? pick(key.endsWith('start-room-sp') ? ['net', 'net', 503, 'lost', 409] : ['net', 503, 'lost', 'lost', 409, 429]) : null;
    if (f) log('   fallo', key, f);
    if (f === 'net') throw new TypeError('x'); if (typeof f === 'number') return res(f, { message: 'nope' });
    const lost = (x) => { if (f === 'lost') throw new TypeError('lost'); return x; };
    if (key === 'GET /Rooms/get-rooms') return lost(res(200, { Data: P.listed ? [cfg()] : [], Cursor: '' }));
    if (key === 'GET /Rooms/get-room') return lost(res(200, cfg()));
    if (key === 'GET /Rooms/pre-paid') return lost(res(200, { data: P.session && P.ppVisible ? [{ id: ROOM, attempts_left: 1 }] : [] }));
    if (key === 'POST /Rooms/join-room') { if (P.session && P.visible) return lost(res(200, { id: ROOM, game_session_id_or_match_id: P.session, lobby_quote: null })); const id = randomUUID(); P.quotes.set(id, { fee: P.fee }); return lost(res(200, { id: ROOM, game_session_id_or_match_id: null, lobby_quote: { id, exp: 'x' } })); }
    if (key === 'POST /Rooms/start-room-sp') { const q = P.quotes.get(u.searchParams.get('sessionOrMatchId')); if (!q || q.used || q.expired) return res(409, { message: 'quote used' }); q.used = true; P.session = randomUUID(); P.visible = !lag; if (PPLAG) { P.visible = false; P.ppVisible = false; }
      P.charges.push(q.fee); log('   COBRO', q.fee, 'por', who, 'enseñado', P.shown[who]); if (P.shown[who] !== q.fee) P.err = `importe ${q.fee} != ${P.shown[who]}`; if (P.charges.filter((x) => x > 0).length > 1) P.err = 'DOBLE COBRO'; return lost(res(200, { id: P.session, game_session_id_or_match_id: null, lobby_quote: null })); }
    return res(404, {});
  };
  const env = { FUNTICO_ENABLED: '1', FUNTICO_ENV: 'staging', FUNTICO_PUBLIC_KEY: M.FUNTICO_PUBLIC_PLACEHOLDER, FUNTICO_PRIVATE_KEY: 'RealTestKey-xyz-' + randomBytes(8).toString('hex'), FUNTICO_SEED_SALT: randomBytes(32).toString('hex'), FUNTICO_ROOMS_ENABLED: '1' };
  const quiet = { warn() {}, error() {} };
  const triage = createTriageRuns({ env, dataDir: dir, now: () => clock.t, log: quiet, catalog });
  const relay = createFunticoRelay({ env, dataDir: dir, now: () => clock.t, log: quiet, fetch: funtico, validators: triage.validators, local: triage.local, rooms: triage.rooms });
  let fl = 0; const browser = async (u, i) => { fl++; try { return await browser0(u, i); } finally { fl--; } };
  const browser0 = async (url, init = {}) => { const p = new URL(String(url)); if (!String(url).startsWith('https://game.example')) return res(404, {});
    const x = await relay({ method: init.method ?? 'GET', path: p.pathname.slice('/save-api/funtico'.length), search: p.search, headers: { authorization: new Headers(init.headers).get('authorization') ?? undefined }, bodyText: init.body ?? '' });
    if (init.method !== 'POST' && /\/room\/[^/]+$/.test(p.pathname) && x.status === 200) P.res = JSON.parse(x.body).reserved; if (x.status >= 400) log('   relay', x.status, p.pathname.slice(17), x.body);
    if (p.pathname.endsWith('/start') && x.status === 200 && p.pathname.includes('/room/')) P.in = true;
    if (init.method === 'POST' && P.faults && r() < rate / 3) { log('   respuesta perdida al cliente', p.pathname); throw new TypeError('client lost'); }
    return new Response(x.body, { status: x.status, headers: { 'content-type': x.contentType } }); };
  globalThis.fetch = browser;
  const any = () => new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : any()), apply: () => any(), set: () => true });
  let s, bridge, gone;
  const load = () => { bridge = M.createBridge({ search: '?token=t', origin: 'https://game.example', storage: mem(), sdkLoader: loadFunticoSdk, fetch: browser });
    s = new M.RoomScene(); Object.assign(s, { registry: { get: () => bridge }, time: { addEvent() {} }, add: any(), sys: { isActive: () => !gone }, scene: { key: 'RoomScene', start: (key, data) => { s.next = { key, data }; gone = true; } } }); };
  const go = () => { gone = false; s.next = null; s.init({ roomId: ROOM }); s.create(); };
  const settle = async () => { const end = Date.now() + 60000; let q0 = 0; while (Date.now() < end) { if (!fl && (s.next || (s.phase !== 'loading' && !s.busy))) { if (++q0 > 12) return; } else q0 = 0; await new Promise((q) => setImmediate(q)); } throw new Error('cuelga'); };
  const look = () => { const x = `${s.alertTxt.text} | ${s.infoTxt.text} | ${s.noteTxt.text}`; const paid = P.charges.some((q) => q > 0);
    if (s.next) return; const m = CLAIM.exec(x); if (m && P.res) stats['reserva+' + m[0]] = (stats['reserva+' + m[0]] ?? 0) + 1, (globalThis.ex ??= {})['reserva+' + m[0]] ??= seed;
    if (paid && m && !P.err) P.err = `AFIRMA NO COBRADO ${m[0]}`;
    if (s.phase !== 'loading' && !s.exit.text) P.err = 'SIN BOTON DE SALIR'; };
  const press = (all) => { const opts = ['main']; if (all && s.onAlt) opts.push('alt', 'alt'); if (all) opts.push('exit'); const b = all ? pick(opts) : 'main';
    const m = s.main.text; const k = /"fee":"(\d+)/.exec(m); log('pulsa', b, s.phase, b === 'alt' ? s.alt.text : b === 'main' ? m : 'salir', '|', s.alertTxt.text, '|', s.infoTxt.text.replace(/\n/g, ' '));
    stats[b] = (stats[b] ?? 0) + 1;
    if (b === 'exit') { s.leave(); return; }
    if (b === 'alt') { if (s.alt.text !== 'rooms.release') P.err = 'alt raro ' + s.alt.text; stats.release = (stats.release ?? 0) + 1; P.shown['Bearer jwt-1'] = null; s.onAlt(); return; }
    if (s.phase === 'confirm') { P.shown['Bearer jwt-1'] = k ? +k[1] : 0; if (/rooms.reserved/.test(s.alertTxt.text)) stats.held++; }
    else if (/checkEntry/.test(m)) P.shown['Bearer jwt-1'] = null; else if (s.phase === 'seat') P.shown['Bearer jwt-1'] = 0;
    if (!s.onMain) { P.err = 'sin main'; return; } s.onMain(); };
  // vuelta desde la lista como la hace el juego: solo si la sala sale en una fila
  const viaList = async () => { const marks = M.flow.roomMarks(77); const st = await Promise.all(marks.map((q) => bridge.getRoomState(q.info.id))); const l = await bridge.listRooms();
    const rows = M.flow.roomRows(marks, st, l.ok ? l.value : null); log('lista', JSON.stringify(rows.map((q) => q.action))); return rows.length > 0; };
  const other = async () => { P.shown['Bearer jwt-2'] = P.fee; const c = (path, q, body) => relay({ method: 'POST', path, search: q, headers: { authorization: 'Bearer jwt-2' }, bodyText: body ?? '' });
    const j = await c('/Rooms/join-room', `?idempotencyKey=${randomUUID()}&getLobbyQuote=true`, JSON.stringify({ tournamentId: ROOM, communityId: null, password: '', UseVoucher: false, EntryFee: P.fee, Currency: P.fee ? 1 : 0 }));
    log('otro dispositivo join', j.status, j.body); if (j.status !== 200) return; const q = JSON.parse(j.body).lobby_quote?.id; if (q) log('otro start', (await c('/Rooms/start-room-sp', `?eventId=${ROOM}&sessionOrMatchId=${q}&isLobby=true`)).status); };
  let resSeed; let presses = 0, entered = false;
  try {
    load(); go(); await settle();
    for (let i = 0; i < 14 && !P.err && !entered && !P.in; i++) {
      const w = r();
      if (w < 0.25) { P.fee = pick(fees); log('precio', P.fee); }
      if (w > 0.25 && w < 0.27) { for (const q of P.quotes.values()) q.expired = true; log('reservas caducadas'); }
      if (w > 0.27 && w < 0.34) { load(); log('recarga'); go(); await settle(); }
      if (w > 0.42 && w < 0.47 && DEL) { P.listed = !P.listed; log('listada', P.listed); } if (w > 0.47 && w < 0.55 && NOSPLIT) { P.split = !P.split; log('reparto', P.split); }
      let o; if (w > 0.34 && w < 0.42) { P.shown['Bearer jwt-2'] = P.fee; o = other(); }
      if (s.next) { if (s.next.key === 'TriageScene') { entered = true; break; } go(); await settle(); }
      look(); press(true); await settle(); look(); await o; clock.t += 1000;
    }
    P.faults = false; P.visible = true; P.ppVisible = true; P.split = true; await settle(); log('--- sin fallos');
    let prevTxt = '';
    while (!P.err && !P.in && !entered && presses < (+process.argv[6] || 15)) { if (s.next) { if (s.next.key === 'TriageScene') { entered = true; break; }
        if (!(await viaList())) { if (P.charges.length) P.err = 'COBRADO Y NO SALE EN LA LISTA'; else { stats.fueraSinCobro = (stats.fueraSinCobro ?? 0) + 1; entered = true; } break; }
        go(); await settle(); look(); if (s.next) continue; } press(false); presses++; clock.t += 10000; await settle(); look(); }
    if (!P.err && !entered && !P.in && !P.charges.length && s.phase !== 'loading' && s.exit.text) { const k = `sinJugar:${P.listed ? '' : 'cerrada:'}${P.fee ? 'pago' : 'gratis'}:${s.infoTxt.text.split('{')[0].slice(0, 30)}`; stats[k] = (stats[k] ?? 0) + 1; (globalThis.ex ??= {})[k] ??= seed; entered = true; }
    if (P.in) entered = true;
    if (!P.err && !entered) P.err = `SIN SALIDA ${JSON.stringify(s.error)} (cobros ${P.charges}) ${s.phase} ${s.infoTxt.text}`;
  } catch (e) { P.err = e.stack; }
  stats.maxPress = Math.max(stats.maxPress, presses); stats.charges += P.charges.length;
  if (P.err) { stats.bad++; const k = P.err.slice(0, 40); (seenBad[k] ??= []).push(seed); if (seenBad[k].length === 1) console.log('SEED', seed, P.err, '\n' + trace.join('\n')); } else stats.ok++;
  rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify(stats), JSON.stringify(Object.fromEntries(Object.entries(seenBad).map(([k, v]) => [k, [v.length, v.slice(0, 5)]]))), JSON.stringify(globalThis.ex)); rmSync(out, { force: true });
process.exit(0);

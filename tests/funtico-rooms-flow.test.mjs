// F12.6b: decisiones de las salas (flow.ts) y la RoomScene de verdad, con el puente simulado y sin pintar (Phaser, ui y
// textos son dobles). Cada prueba carga el módulo de cero: la partida sin entregar y el usuario viven en memoria.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ANY = `export const any=(own={})=>new Proxy(function(){},{get:(_,k)=>k in own?own[k]:k===Symbol.toPrimitive?()=>0:()=>any(own),set:(_,k,v)=>{own[k]=v;return true}});`;
const STUBS = {
  phaser: `export default {Scene:class{constructor(k){this.key=k}},Scale:{Events:{}},Scenes:{Events:{}},GameObjects:{},Math:{}};`,
  ui: `${ANY}
    class Txt{constructor(s){this.text=s;this.width=this.height=10;return new Proxy(this,{get:(o,k)=>k in o?o[k]:()=>o.self})}setText(s){this.text=s;return this.self}}
    export const txt=(_,s)=>{const o=new Txt(s);o.self=o;return o};
    export class Button{constructor(_s,id,t,f){this.id=id;this.text=t;this.bg=any({visible:true})}setText(t){this.text=t;return this}setVisible(v){this.shown=v;return this}place(){return 44}bound(){return{}}}
    export const C={},REG={bridge:'b'},MIN_TEXT=12,MIN_TOUCH=44;export const textBound=()=>({}),safeInsets=()=>({}),fitNameFont=()=>{};`,
  screen: `export const LOBBY='FunticoMenuScene';export class Screen{setupScreen(){this.heading={setText(){}};window.__funtico.screen={}}doLayout(){}}
    export class ScrollList{rows=[];setRows(r){this.rows=r}overflow(){return{}}step(){}}`,
  hof: `export class HofRow{constructor(_s,_i,e,me,_c,rank=String(e.rank),foot=''){this.e=e;this.me=me;this.rank=rank;this.foot=foot}footText(){return this.foot}destroy(){}setVisible(){}}`,
  icons: `export const iconTexture=()=>'';`,
  i18n: `export const t=(k,v)=>k+(v?JSON.stringify(v):'');export const ensureNameFont=async()=>{};`,
};
const MATCH = [[/^phaser$/, 'phaser'], [/^\.\.\/ui$/, 'ui'], [/(^|\/)Screen$/, 'screen'], [/HallOfFameScene$/, 'hof'], [/\/icons$/, 'icons'], [/\/i18n$/, 'i18n']];

let dir; let file; let n = 0;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'funtico-rooms-flow-'));
  file = join(dir, 'rooms.mjs');
  await esbuild.build({
    stdin: {
      resolveDir: ROOT, loader: 'ts',
      contents: `export { RoomScene } from './src/funtico/rooms/RoomScene'; export { RoomsScene } from './src/funtico/rooms/RoomsScene'; export * as flow from './src/funtico/rooms/flow';
        export { TriageModel } from './src/funtico/triage/TriageModel'; export { serializeTriage } from './src/funtico/triage/resume';
        export { createBridge, MOCK_ROOMS } from './src/funtico/FunticoBridge';`,
    },
    bundle: true, format: 'esm', platform: 'node', outfile: file, logLevel: 'error',
    plugins: [{ name: 'dobles', setup(b) {
      for (const [filter, path] of MATCH) b.onResolve({ filter }, () => ({ path, namespace: 'doble' }));
      b.onLoad({ filter: /.*/, namespace: 'doble' }, (a) => ({ contents: STUBS[a.path], loader: 'js' }));
      b.onResolve({ filter: /FunticoPhaserSDK$/ }, (a) => (a.kind === 'dynamic-import' ? { path: a.path, external: true } : undefined));
    } }],
  });
});
after(() => rmSync(dir, { recursive: true, force: true }));

const A = '00000000-0000-4000-8000-0000000000a0';
const B = '00000000-0000-4000-8000-0000000000a1';
const store = () => { const d = {}; return { getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = String(v); } }; };
const no = (status, serverCode, code = 'rejected') => ({ ok: false, error: { code, message: `x ${status}`, status, ...(serverCode ? { serverCode } : {}) } });
const wait = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error(`no llega: ${typeof what === 'function' ? what() : what}`); };

/** Módulos nuevos, puente simulado del jugador `a` y métodos cambiables con `patch` (valor null = el de verdad). */
async function setup() {
  const M = await import(`${pathToFileURL(file)}?${++n}`);
  globalThis.localStorage = store();
  globalThis.window = { __funtico: {} };
  const clock = { t: Date.now() };
  const real = M.createBridge({ search: '?mock=1&mockUser=a', storage: store(), now: () => clock.t });
  const patch = {}; const calls = { joinRoom: [], submitRoom: [], closeSession: [] };
  const bridge = new Proxy(real, { get: (o, k) => (typeof o[k] !== 'function' ? o[k] : (...a) => { calls[k]?.push(a); return (patch[k] ?? o[k])(...a); }) });
  const s = new M.RoomScene();
  const any = () => new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : any()), apply: () => any(), set: () => true });
  let gone = false;
  Object.assign(s, {
    registry: { get: () => bridge }, time: { addEvent() {} }, add: any(), sys: { isActive: () => !gone },
    scene: { key: 'RoomScene', start: (key, data) => { s.next = { key, data }; gone = true; } },
  });
  const go = (data) => { gone = false; s.next = null; s.init(data); s.create(); };
  const at = (phase) => wait(() => s.phase === phase, () => `${phase} (está en ${s.phase}: ${s.infoTxt?.text})`);
  const next = () => wait(() => s.next, () => `otra escena (${s.phase}: ${s.infoTxt?.text})`);
  /** Lo que hace TriageScene.create + jugar: sesión guardada con unos toques. */
  const playRun = async (room, { taps = 3 } = {}) => {
    const { run, runId } = s.next.data;
    const list = run.stations.slice(0, taps).map((st, i) => ({ t: (i + 1) * 3000, est: i, obj: st.obj, x: st.kind === 'relapse' ? st.correct : st.bounds.x + st.bounds.w / 2, y: st.kind === 'relapse' ? 0 : st.bounds.y + st.bounds.h / 2 }));
    const sessionId = `s-${room}`;
    await real.createSession(M.serializeTriage({ sessionId, seed: run.seed, runId, startedWallMs: clock.t, taps: list, events: [], room }), 'Rooms', room, sessionId);
    const model = M.TriageModel.resume(run, list, 200000, () => 0);
    assert.ok(model && model.result().score > 0);
    return model;
  };
  const enter = async (room) => { go({ roomId: room }); await at('confirm'); s.onMain(); await next(); assert.equal(s.next.key, 'TriageScene'); };
  const marks = () => Object.fromEntries(M.flow.roomMarks(7001).map((m) => [m.info.id === A ? 'A' : m.info.id === B ? 'B' : m.info.id, m.done]));
  const sessions = async () => (await real.getUnfinishedSessions()).value.SavedSessions.map((x) => x.SessionId);
  const state = async (room) => (await real.getRoomState(room)).value;
  return { M, s, real, patch, calls, clock, go, at, next, enter, playRun, marks, sessions, state };
}
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };

test('1: el envío falla por red, se sale y se vuelve: se entrega la misma partida con sus toques', async () => {
  const x = await setup();
  await x.enter(A);
  const model = await x.playRun(A);
  x.patch.submitRoom = async () => no(undefined, undefined, 'network');
  x.go({ roomId: A, model }); await x.at('error');
  x.s.leave();
  x.patch.submitRoom = null;
  x.go({ roomId: A }); await x.at('result');
  assert.equal((await x.state(A)).score, model.result().score);
  assert.deepEqual(await x.sessions(), [], 'entregada: su sesión guardada se cierra');
});

test('1: sin la partida en memoria, SEGUIR recupera la sesión guardada de ESTA sala aunque no sea la primera', async () => {
  const x = await setup();
  await x.enter(A);
  await x.playRun(A);
  x.M.flow.dropRun?.(A);
  const list = x.real.getUnfinishedSessions;
  await x.real.createSession('{"otra":1}', 'Practice', 'triage', 'p1');
  x.patch.getUnfinishedSessions = async () => { const r = await list(); r.value.SavedSessions.reverse(); return r; };
  x.go({ roomId: A }); await x.at('seat');
  assert.equal(x.s.main.text, 'rooms.resume');
  x.s.onMain(); await x.next();
  assert.equal(x.s.next.data.resume?.taps.length, 3);
  assert.equal(x.s.next.data.room, A);
});

test('1: si la sesión guardada no se deja leer, no se empieza de cero sin avisar', async () => {
  const x = await setup();
  await x.enter(A); await x.playRun(A);
  x.patch.reconnectSession = async () => no(undefined, undefined, 'network');
  x.go({ roomId: A }); await x.at('seat'); x.s.onMain(); await x.at('error');
  assert.equal(x.s.main.text, 'rooms.retry');
  x.patch.reconnectSession = null;
  x.s.onMain(); await x.next();
  assert.equal(x.s.next.data.resume?.taps.length, 3);
});

test('1: si las sesiones fallan por la red, REINTENTAR nunca empieza sin los toques (a media carrera o ya acabada)', async () => {
  for (const later of [0, 300000]) {
    const x = await setup();
    await x.enter(A);
    await x.playRun(A);
    x.patch.getUnfinishedSessions = async () => no(502, 'funtico_unavailable', 'network');
    x.clock.t += later;
    x.go({ roomId: A }); await x.at('seat');
    for (let i = 0; i < 3; i++) {
      x.s.onMain(); await x.at('error');
      assert.equal(x.s.main.text, 'rooms.retry');
      assert.equal(x.s.onAlt, null, 'no se ofrece perderlos');
    }
    x.patch.getUnfinishedSessions = null;
    x.s.onMain(); await x.next();
    assert.equal(x.s.next.data.resume?.taps.length, 3);
  }
});

test('1: sesión ilegible sin ser la red: perder los toques es otro botón, avisa y solo sale con tiempo', async () => {
  const x = await setup();
  await x.enter(A); await x.playRun(A);
  x.patch.reconnectSession = async () => no(undefined, undefined);
  x.go({ roomId: A }); await x.at('seat');
  x.s.onMain(); await x.at('error');
  assert.equal(x.s.onAlt, null, 'F12.13b-5: el SDK no dice si fue la red; al primer fallo solo se reintenta');
  assert.equal(x.s.infoTxt.text, 'rooms.err.down');
  x.s.onMain(); await x.at('error');
  assert.equal(x.s.main.text, 'rooms.retry');
  assert.equal(x.s.infoTxt.text, 'rooms.err.unread');
  assert.equal(x.s.alt.text, 'rooms.goBlind');
  const alt = x.s.onAlt;
  x.clock.t += 200000; // se acaba el tiempo con el aviso delante: ya no se puede, entregaría un 0
  alt(); await x.at('error');
  assert.equal(x.s.onAlt, null);
  x.clock.t -= 200000;
  alt(); await x.next();
  assert.equal(x.s.next.key, 'TriageScene');
  assert.equal(x.s.next.data.resume, undefined);
  assert.ok(x.s.next.data.startedWallMs, 'con el reloj del intento');
});

test('2: cobro sin respuesta y sala fuera de la lista: la nota sigue y se puede comprobar con la entrada de la nota', async () => {
  const x = await setup();
  x.patch.joinRoom = async (...a) => { await x.real.joinRoom(...a); return no(504, undefined, 'network'); };
  x.go({ roomId: A }); await x.at('confirm'); x.s.onMain(); await x.at('error');
  // el servidor aún no sabe que cobró
  x.patch.getRoomState = async () => ({ ok: true, value: { joined: false } });
  x.patch.listRooms = async () => ({ ok: true, value: [] });
  x.patch.joinRoom = null;
  x.go({ roomId: A }); await wait(() => x.s.phase !== 'loading', 'la sala');
  assert.deepEqual(x.marks(), { A: false });
  assert.equal(x.s.main.text, 'rooms.checkEntry');
  x.s.onMain(); await wait(() => x.s.main.text === 'rooms.play', 'la plaza');
  assert.equal(x.s.next, null, 'comprobar no empieza la partida');
  assert.notEqual(x.calls.joinRoom.at(-1)[1].entryFee, 250, 'comprobar no lleva la entrada');
  assert.deepEqual(x.marks(), { A: false });
  x.s.onMain(); await x.next();
  assert.equal(x.s.next.key, 'TriageScene');
});

test('2: comprobar una entrada sin pagar no cobra: lleva a la confirmación normal, con el precio de ahora', async () => {
  for (const [i, fee, alert] of [[0, 250, 'rooms.notCharged'], [0, 100, 'rooms.changed{"fee":"100\u00a0TICO"}'], [3, 0, 'rooms.notCharged']]) {
    const x = await setup();
    const info = { ...x.M.MOCK_ROOMS[i], entryFee: fee };
    await x.real.init(); x.M.flow.markRoom(7001, info, false);
    x.patch.listRooms = async () => ({ ok: true, value: [] });
    x.go({ roomId: info.id }); await x.at('seat');
    x.patch.joinRoom = async () => no(undefined, undefined, 'network');
    x.s.onMain(); await x.at('error');
    x.patch.joinRoom = null; x.patch.listRooms = null;
    x.s.onMain(); await x.at('confirm'); // REINTENTAR también solo comprueba
    assert.equal(x.s.alertTxt.text, alert);
    assert.match(x.s.noteTxt.text, /rooms\.oneTry/);
    assert.equal((await x.state(info.id)).joined, false, 'ni cobrada ni con plaza');
    assert.deepEqual(x.marks(), {});
    const { entryFee, currency } = x.M.MOCK_ROOMS[i];
    x.s.onMain(); await x.next();
    assert.deepEqual(x.calls.joinRoom.at(-1), [info.id, { confirmed: true, entryFee, currency }]);
  }
});

test('2: la lista de salas enseña esa fila', async () => {
  const { M } = await setup();
  const [a, b, c] = M.MOCK_ROOMS;
  const out = { ok: true, value: { joined: false } };
  const mark = (info, done = false) => ({ info, at: 1, done });
  const acts = (...args) => M.flow.roomRows(...args).map((r) => [r.info.id, r.action]);
  assert.deepEqual(acts([mark(a), mark(b), mark(c, true)], [out, out, out], [b]), [[a.id, 'check'], [b.id, 'join']]);
  assert.deepEqual(acts([mark(a)], [no(502, undefined, 'network')], null), [[a.id, 'check']]);
  const seat = (v) => ({ ok: true, value: { joined: true, ...v } });
  assert.deepEqual(acts([mark(a), mark(b), mark(c)], [seat({ started: true }), seat({}), seat({ submitted: true })], [a]), [[a.id, 'resume'], [b.id, 'play'], [c.id, 'view']]);
});

test('3: un «no» que no aclara si se cobró conserva la nota y REINTENTAR; uno definitivo la borra', async () => {
  const x = await setup();
  for (const [r, keep] of [
    [no(409, 'room_join_in_progress'), true], [no(404), true], [no(408), true], [no(429), true], [no(400), true], [no(401, 'Unauthorized'), true],
    [no(409, 'room_full'), false], [no(400, 'insufficient_balance'), false], [no(409, 'room_unsupported'), false],
  ]) {
    x.patch.joinRoom = async () => r;
    x.go({ roomId: A }); await x.at('confirm'); x.s.onMain(); await x.at('error');
    const tag = `${r.error.status} ${r.error.serverCode ?? ''}`;
    assert.deepEqual(x.marks(), keep ? { A: false } : {}, tag);
    assert.equal(x.s.main.text, keep ? 'rooms.retry' : 'rooms.others', tag);
  }
});

test('4: 429, 404 o 401 al entregar no cierran la partida; al reintentar se entrega', async () => {
  for (const r of [no(429), no(404), no(undefined, 'Unauthorized'), no(undefined, 'funtico_rejected')]) {
    const x = await setup();
    await x.enter(A);
    const model = await x.playRun(A);
    x.patch.submitRoom = async () => r;
    x.go({ roomId: A, model }); await x.at('error');
    assert.equal(x.s.main.text, 'rooms.retry', JSON.stringify(r.error));
    assert.equal(x.calls.closeSession.length, 0);
    assert.deepEqual(x.marks(), { A: false });
    x.patch.submitRoom = null;
    x.s.onMain(); await x.at('result');
    assert.equal((await x.state(A)).score, model.result().score);
    assert.deepEqual(x.marks(), { A: true });
  }
});

test('4: cierra solo si el servidor la da por entregada, rechazada o vencida', async () => {
  const { sendStep } = (await setup()).M.flow;
  const e = no(undefined, 'funtico_rejected').error;
  const st = (o) => ({ joined: true, started: true, validated: false, submitted: false, rejected: null, expiresAt: 100, serverTime: 50, ...o });
  assert.equal(sendStep(e, null), 'keep');
  assert.equal(sendStep(e, st({})), 'keep');
  assert.equal(sendStep(e, st({ validated: true, serverTime: 200 })), 'keep', 'validada: se puede entregar aunque haya vencido');
  assert.equal(sendStep(e, st({ validated: true, submitted: true })), 'sent');
  assert.equal(sendStep(e, st({ rejected: 'taps_too_fast' })), 'rejected');
  assert.equal(sendStep(e, st({ serverTime: 200 })), 'expired');
  assert.equal(sendStep(no(409, 'room_restart_required').error, st({})), 'restart');
  assert.equal(sendStep(no(502, undefined, 'network').error, st({ submitted: true })), 'keep');
});

test('5: la respuesta tardía de la entrega de A no toca la sesión ni la nota de B', async () => {
  const x = await setup();
  await x.enter(A);
  const model = await x.playRun(A);
  const g = gate();
  x.patch.submitRoom = async (...a) => { await g.p; return x.real.submitRoom(...a); };
  x.go({ roomId: A, model }); await wait(() => x.calls.submitRoom.length, 'el envío');
  x.s.leave();
  await x.enter(B); await x.playRun(B);
  g.open(); await wait(() => x.marks().A, 'la nota de A');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(x.marks(), { A: true, B: false });
  assert.equal(x.calls.closeSession.length, 0);
  assert.ok((await x.sessions()).includes(B));
});

test('5: el «no» tardío de la entrada de A no borra la nota de B', async () => {
  const x = await setup();
  const g = gate();
  x.patch.joinRoom = async (id, c) => { if (id === B) return x.real.joinRoom(id, c); await g.p; return no(409, 'room_full'); };
  x.go({ roomId: A }); await x.at('confirm'); x.s.onMain(); await wait(() => x.calls.joinRoom.length, 'la entrada');
  x.s.leave();
  await x.enter(B);
  g.open(); await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(x.marks(), { B: false });
});

test('5: el «no» tardío de una entrada no borra la nota de la siguiente a la misma sala', async () => {
  const x = await setup();
  const g = gate(); let i = 0;
  x.patch.joinRoom = async () => { if (i++) return no(504, undefined, 'network'); await g.p; return no(409, 'room_full'); };
  x.go({ roomId: A }); await x.at('confirm'); x.s.onMain(); await wait(() => x.calls.joinRoom.length, 'la entrada');
  x.s.leave();
  x.go({ roomId: A }); await x.at('confirm'); x.s.onMain(); await x.at('error');
  g.open(); await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(x.marks(), { A: false });
});

test('5: dos entregas a la vez de A con B en medio: ni la sesión ni la pantalla de B cambian', async () => {
  const x = await setup();
  await x.enter(A);
  const model = await x.playRun(A);
  const g = gate();
  x.patch.submitRoom = async (...a) => { await g.p; return x.real.submitRoom(...a); };
  x.go({ roomId: A, model }); await wait(() => x.calls.submitRoom.length === 1, 'el envío');
  x.go({ roomId: A }); await wait(() => x.calls.submitRoom.length === 2, 'el segundo');
  x.go({ roomId: B }); await x.at('confirm');
  g.open(); await wait(() => x.marks().A, 'la nota de A');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(x.s.phase, 'confirm');
  assert.equal(x.s.score, null);
  assert.equal(x.calls.closeSession.length, 0);
  assert.equal((await x.state(A)).score, model.result().score);
});

test('6: sin usuario no se puede pagar, y el fallo no se queda guardado', async () => {
  const x = await setup();
  x.patch.getUser = async () => no(502, undefined, 'network');
  x.go({ roomId: A }); await wait(() => x.s.phase !== 'loading', 'la sala');
  assert.equal(x.s.phase, 'error');
  assert.equal(x.s.main.text, 'rooms.retry');
  x.patch.getUser = null;
  x.s.onMain(); await x.at('confirm');
  x.s.onMain(); await x.next();
  assert.deepEqual(x.marks(), { A: false });
});

test('7: sala de pago sin reparto (o ilegible): no se ofrece pagar', async () => {
  const x = await setup();
  const room = (o) => async () => ({ ok: true, value: [{ ...x.M.MOCK_ROOMS[0], ...o }] });
  for (const prizes of [null, [], [{ place: 1, amount: null, prizes: [] }], [{ place: 1, amount: 700, prizes: [] }, { place: 2, amount: null, prizes: [{ raro: 1 }] }]]) {
    x.patch.listRooms = room({ prizes });
    x.go({ roomId: A }); await wait(() => x.s.phase !== 'loading', 'la sala');
    assert.equal(x.s.phase, 'error', JSON.stringify(prizes));
    assert.equal(x.s.main.text, 'rooms.retry');
  }
  assert.equal(x.calls.joinRoom.length, 0);
  x.patch.listRooms = room({ prizes: null, isFree: true, entryFee: 0, currency: 0 });
  x.go({ roomId: A }); await x.at('confirm');
});

test('menores: las notas sin terminar no se tiran; fila propia y puesto provisional', async () => {
  const x = await setup();
  const { flow, MOCK_ROOMS } = x.M;
  for (let i = 0; i < 9; i++) flow.markRoom(7001, { ...MOCK_ROOMS[0], id: `r${i}` }, i > 1);
  const ids = flow.roomMarks(7001).map((m) => m.info.id);
  assert.deepEqual(ids, ['r8', 'r7', 'r6', 'r1', 'r0']);
  for (let i = 0; i < 7; i++) flow.markRoom(7002, { ...MOCK_ROOMS[0], id: `p${i}` }, false);
  assert.equal(flow.roomMarks(7002).length, 7);
  assert.equal(flow.boardId('live', { id: 77, platformId: 1058 }), 1058);
  assert.equal(flow.boardId('mock', { id: 7001, platformId: 1 }), 7001);
  await x.enter(A);
  x.go({ roomId: A, model: await x.playRun(A) }); await x.at('result');
  assert.deepEqual(x.s.list.rows.map((r) => [r.me, r.rank]), [[true, '-']]);
  // sin los datos de la sala no se sabe cuántos faltan
  x.s.info = null;
  await x.s.loadBoard();
  assert.equal(x.s.noteTxt.text, 'rooms.pending');
});

test('F12.12a: tabla de reparto: un puesto por plaza, «—» el que no cobra; bote menor que las entradas', async () => {
  const { M } = await setup();
  const [paid, , , free] = M.MOCK_ROOMS;
  assert.deepEqual(M.flow.splitTable(paid).map((x) => [x.place, x.prize]), [[1, '500'], [2, '300'], [3, '200'], [4, '—'], [5, '—']]);
  assert.deepEqual(M.flow.splitTable(free).map((x) => x.prize), ['—', '—', '—', '—', '—']);
  assert.equal(M.flow.potBelowEntries(paid), true);
  assert.equal(M.flow.potBelowEntries({ ...paid, prizePool: paid.entryFee * paid.size }), false);
  assert.equal(M.flow.potBelowEntries({ ...paid, prizePool: 0 }), false, 'sin bote no se dice nada');
  assert.equal(M.flow.potBelowEntries(free), false);
});

test('F12.12a: la lista pone las gratis primero, detrás de las salas con plaza; el precio del botón y «cómo funcionan» salen de la sala', async () => {
  const { M } = await setup();
  const [a, b, , free] = M.MOCK_ROOMS;
  const seat = { ok: true, value: { joined: true } };
  assert.deepEqual(M.flow.roomRows([{ info: b, at: 1, done: false }], [seat], [...M.MOCK_ROOMS]).map((r) => r.info.tier), [b.tier, free.tier, a.tier, 2]);
  assert.deepEqual([M.flow.feeLabel(a), M.flow.feeLabel(free)], ['250', 'rooms.free']);
  assert.equal(M.flow.paidPlaces([...M.MOCK_ROOMS]), 3, 'la gratis, sin premios, no cuenta');
  assert.equal(M.flow.paidPlaces([a, { ...b, prizes: b.prizes.slice(0, 2) }]), null);
  assert.ok(M.flow.howLines([a]).includes('rooms.how.paid{"n":3}') && M.flow.howLines([a]).includes('rooms.how.close{"n":5}'));
  assert.ok(M.flow.howLines([]).includes('rooms.how.paidAny'));
});

test('F12.12a: resultado con premio por puesto, la entrada y «Otra», que solo abre la confirmación', async () => {
  const x = await setup();
  const { flow, MOCK_ROOMS } = x.M;
  const [a] = MOCK_ROOMS;
  assert.deepEqual([1, 3, 4].map((n) => flow.placePrize(a, n)), ['500\u00a0TICO', '200\u00a0TICO', '']);
  // forma real del SDK: el propio premio en TICO viene también en `prizes`, sin nombre
  const real = { ...a, prizes: [{ place: 1, amount: 750, prizes: [{ type: 'DepositStakePerPlayer', Currency: 1, Value: 750 }] }, { place: 2, amount: 300, prizes: [{ Name: 'Gorra' }] }] };
  assert.deepEqual([1, 2].map((n) => flow.placePrize(real, n)), ['750\u00a0TICO', '300\u00a0TICO+Gorra']);
  const other = { ...a, id: 'otra', entryFee: 300 };
  assert.equal(flow.nextRoom([a, other], a, []), other);
  assert.equal(flow.nextRoom([a, other], a, [{ info: other, at: 1, done: true }]), undefined);
  assert.equal(flow.nextRoom([{ ...other, prePaid: true }, { ...other, tier: 1 }], a, []), undefined);
  x.patch.listRooms = async () => ({ ok: true, value: [a, other] });
  await x.enter(A);
  x.go({ roomId: A, model: await x.playRun(A) }); await x.at('result');
  assert.deepEqual(x.s.list.rows.map((r) => r.footText()), ['500\u00a0TICO']);
  assert.ok(x.s.infoTxt.text.includes('rooms.entry') && x.s.noteTxt.text.includes('rooms.provisional'));
  assert.equal(x.s.main.text, 'rooms.another{"fee":"300"}');
  const paid = x.calls.joinRoom.length;
  x.s.onMain();
  assert.deepEqual([x.s.next.key, x.s.next.data], ['RoomScene', { roomId: 'otra' }]);
  assert.equal(x.calls.joinRoom.length, paid, 'no cobra');
});

test('F12.12a: saldo insuficiente: solo se avisa con un «no» claro y no bloquea pagar', async () => {
  for (const [r, warns] of [[{ ok: true, value: false }, true], [{ ok: true, value: true }, false], [{ ok: true, value: null }, false], [no(502, undefined, 'network'), false]]) {
    const x = await setup();
    x.patch.canAffordRoom = async () => r;
    x.go({ roomId: A }); await x.at('confirm');
    await new Promise((ok) => setTimeout(ok, 20));
    assert.equal(x.s.alertTxt.text, warns ? 'rooms.lowBalance' : '', JSON.stringify(r));
    assert.ok(x.s.onMain);
    assert.equal(await x.M.flow.lowBalance({ canAffordRoom: async () => r }, x.M.MOCK_ROOMS[3]), false, 'gratis');
  }
});

test('F12.13b-3: presupuesto rechazado: no se cobra, se enseña el precio otra vez y solo paga otro toque', async () => {
  const x = await setup();
  x.patch.joinRoom = async () => no(409, 'room_quote_rejected');
  x.go({ roomId: A }); await x.at('confirm'); x.s.onMain();
  await wait(() => x.s.phase !== 'confirm' && x.s.phase !== 'loading' || x.s.alertTxt.text, 'la respuesta');
  assert.equal(x.s.phase, 'confirm');
  assert.equal(x.s.main.text, 'rooms.pay{"fee":"250\u00a0TICO"}');
  assert.equal(x.s.alertTxt.text, 'rooms.notCharged');
  assert.equal(x.calls.joinRoom.length, 1, 'nada se repite solo');
  assert.equal((await x.state(A)).joined, false);
});

test('F12.13b-4: la misma respuesta al repetir la entrada acaba en «comprobar», que nunca cobra', async () => {
  for (const r of [no(502, 'funtico_unavailable', 'network'), no(400)]) {
    const x = await setup();
    x.patch.joinRoom = async () => r;
    x.go({ roomId: A }); await x.at('confirm'); x.s.onMain(); await x.at('error');
    assert.equal(x.s.main.text, 'rooms.retry');
    for (let i = 0; i < 3; i++) {
      x.s.onMain(); await x.at('error');
      assert.equal(x.s.infoTxt.text, 'rooms.err.unclear{"code":""}');
      assert.equal(x.s.main.text, 'rooms.checkEntry');
    }
    assert.deepEqual(x.calls.joinRoom.map((c) => c[1].entryFee), [250, 250, Number.MIN_VALUE, Number.MIN_VALUE]);
    assert.deepEqual(x.marks(), { A: false }, 'la nota sigue');
    x.patch.joinRoom = null;
    await x.real.joinRoom(A, { confirmed: true, entryFee: 250, currency: 1 }); // sí se había cobrado
    x.s.onMain(); await wait(() => x.s.main.text === 'rooms.play', 'la plaza');
  }
});

test('F12.13b-1 y 6: pagada sin plaza, o la lista dice que está pagada: nunca se enseña PAGAR', async () => {
  for (const r of [no(409, 'room_paid_no_session'), no(409, 'fee_changed')]) {
    const x = await setup();
    x.patch.listRooms = async () => ({ ok: true, value: [{ ...x.M.MOCK_ROOMS[0], prePaid: true }] });
    x.patch.joinRoom = async () => r;
    x.go({ roomId: A }); await x.at('seat'); x.s.onMain();
    await wait(() => x.s.phase !== 'loading', 'la respuesta');
    assert.equal(x.s.phase, 'error');
    assert.equal(x.s.infoTxt.text, 'rooms.err.paidNoSeat');
    assert.equal(x.s.main.text, 'rooms.checkEntry');
    assert.deepEqual(x.marks(), { A: false }, 'la nota sigue');
  }
});

test('F12.13c-1: con una entrada anterior sin aclarar se confirma el precio de aquella, y si ya no vale, el de ahora', async () => {
  const x = await setup();
  let reserved = null; // aún no consta al abrir (F12.14-5: si constara, la sala ya se abriría con ella)
  x.patch.listRooms = async () => ({ ok: true, value: [{ ...x.M.MOCK_ROOMS[0], entryFee: 400 }] });
  x.patch.getRoomState = async (id) => { const r = await x.real.getRoomState(id); return { ok: true, value: { ...r.value, reserved } }; };
  // como el servidor: con reserva solo vale su precio; Funtico la rechaza y desde entonces vale el nuevo
  x.patch.joinRoom = async (_id, c) => {
    if (c.entryFee !== (reserved?.entryFee ?? 400)) return no(409, 'fee_changed');
    if (reserved) { reserved = null; return no(409, 'fee_changed'); }
    return no(409, 'room_full');
  };
  const press = async () => { const k = x.calls.joinRoom.length; x.s.onMain(); await wait(() => x.calls.joinRoom.length > k && x.s.phase !== 'loading', 'la respuesta'); };
  x.go({ roomId: A }); await x.at('confirm');
  reserved = { entryFee: 250, currency: 1 };
  await press();
  assert.equal(x.s.phase, 'confirm');
  assert.equal(x.s.main.text, 'rooms.pay{"fee":"250\u00a0TICO"}');
  assert.equal(x.s.alertTxt.text, 'rooms.reserved{"now":"400\u00a0TICO","fee":"250\u00a0TICO"}');
  await press();
  assert.equal(x.s.main.text, 'rooms.pay{"fee":"400\u00a0TICO"}');
  await press();
  assert.equal(x.s.phase, 'error');
  assert.deepEqual(x.calls.joinRoom.map((c) => c[1].entryFee), [400, 250, 400]);
});

test('F12.13c-2: fallos de red distintos que se alternan cuentan como el mismo y llevan a «comprobar»', async () => {
  const x = await setup();
  const seq = [no(502, undefined, 'network'), no(502, 'funtico_unavailable', 'network'), no(undefined, undefined, 'network')];
  let i = 0; x.patch.joinRoom = async () => seq[i++ % 3];
  x.go({ roomId: A }); await x.at('confirm'); x.s.onMain(); await x.at('error');
  assert.equal(x.s.main.text, 'rooms.retry');
  x.s.onMain(); await x.at('error');
  assert.equal(x.s.main.text, 'rooms.checkEntry');
  x.s.onMain(); await x.at('error');
  assert.equal(x.s.main.text, 'rooms.checkEntry');
  assert.deepEqual(x.calls.joinRoom.map((c) => c[1].entryFee), [250, 250, Number.MIN_VALUE]);
});

test('F12.13c-4: un 4xx repetido conserva su motivo', async () => {
  const x = await setup();
  x.patch.joinRoom = async () => no(400, 'level_too_low');
  x.go({ roomId: A }); await x.at('confirm'); x.s.onMain(); await x.at('error');
  assert.equal(x.s.infoTxt.text, 'rooms.err.refused{"code":" (level_too_low)"}');
  x.s.onMain(); await x.at('error');
  assert.equal(x.s.infoTxt.text, 'rooms.err.unclear{"code":" (level_too_low)"}');
  assert.equal(x.s.main.text, 'rooms.checkEntry');
});

test('F12.13c-5: una gratis que la lista da por pagada vuelve a la confirmación, no a «pagada sin plaza»', async () => {
  const x = await setup();
  const free = x.M.MOCK_ROOMS[3];
  x.patch.listRooms = async () => ({ ok: true, value: [{ ...free, prePaid: true }] });
  x.patch.joinRoom = async () => no(409, 'fee_changed');
  x.go({ roomId: free.id }); await x.at('seat'); x.s.onMain(); await x.at('confirm');
  assert.equal(x.s.main.text, 'rooms.enterFree');
});

// ───────── F12.14: menores de las salas ─────────

/**
 * Sala A con una entrada anterior enviada por `fee` y sin aclarar, vista como la ve el servidor: con reserva solo vale su
 * precio (lo demás, `fee_changed` sin cobrar). `now` son los cambios de la sala. `asks`: entradas que llegaron.
 */
async function heldRoom({ fee = 250, now = {} } = {}) {
  const x = await setup();
  const h = { reserved: { entryFee: fee, currency: 1 }, charged: false };
  const room = { ...x.M.MOCK_ROOMS[0], ...now };
  x.patch.listRooms = async () => ({ ok: true, value: [room] });
  x.patch.getRoomState = async (id) => ({ ok: true, value: { ...(await x.real.getRoomState(id)).value, reserved: h.charged ? null : h.reserved } });
  x.patch.joinRoom = async (id, c) => {
    if (h.charged) return x.real.joinRoom(id, { confirmed: true, entryFee: 250, currency: 1 });
    return c.entryFee === h.reserved?.entryFee ? no(502, undefined, 'network') : no(409, 'fee_changed');
  };
  const answer = async (press) => { const k = x.calls.joinRoom.length; press(); await wait(() => x.calls.joinRoom.length > k && (x.s.next || x.s.phase !== 'loading'), 'la respuesta'); };
  return { ...x, h, room, fees: () => x.calls.joinRoom.map((c) => c[1].entryFee), answer };
}
const FREE = { entryFee: 0, currency: 0, isFree: true, prizePool: 0, prizes: [] };

test('F12.14-1: reserva sin aclarar y la sala pasa a gratis: acaba en una pantalla con salida, sin dar vueltas', async () => {
  const x = await heldRoom({ now: FREE });
  // la sala se abrió gratis antes de que constara la reserva
  const { reserved } = x.h; x.h.reserved = null;
  x.go({ roomId: A }); await x.at('confirm');
  x.h.reserved = reserved;
  await x.answer(() => x.s.onMain());
  assert.equal(x.s.phase, 'error');
  assert.match(x.s.infoTxt.text, /^rooms\.err\.held\{"fee":"250/);
  assert.equal(x.s.main.text, 'rooms.checkEntry');
  await x.answer(() => x.s.onMain()); // comprobar no lleva a «sin reparto» ni a una confirmación que no vale
  assert.match(x.s.infoTxt.text, /^rooms\.err\.held/);
  assert.equal(x.s.alt.text, 'rooms.release');
  await x.answer(() => x.s.onAlt()); await x.next();
  assert.equal(x.s.next.key, 'RoomsScene');
  assert.deepEqual(x.fees(), [0, Number.MIN_VALUE, Number.MIN_VALUE], 'nunca se ofrece ni se manda la entrada de antes');
});

test('F12.14-2: con una reserva y el precio más bajo se puede renunciar: no cobra y deja de abrirse sola', async () => {
  const x = await heldRoom({ now: { entryFee: 100 } });
  x.go({ roomId: A }); await x.at('confirm');
  assert.equal(x.s.alt.text, 'rooms.release', 'se ve al abrir, sin pulsar nada');
  assert.equal(x.s.main.text, 'rooms.pay{"fee":"250\u00a0TICO"}');
  assert.equal(x.s.alt.text, 'rooms.release');
  await x.answer(() => x.s.onAlt()); await x.next();
  assert.equal(x.s.next.key, 'RoomsScene');
  assert.deepEqual(x.fees(), [Number.MIN_VALUE]);
  assert.deepEqual(x.marks(), { A: true });
  // al volver, la reserva sigue siendo la del servidor: nunca se ofrece pagar 100 encima
  x.go({ roomId: A }); await x.at('confirm');
  assert.equal(x.s.main.text, 'rooms.pay{"fee":"250\u00a0TICO"}');
  assert.deepEqual(x.marks(), { A: true }, 'mirar no deshace la renuncia');
});

test('F12.14-2: renunciar a una que sí se había cobrado da la plaza, y sin respuesta no se da por renunciada', async () => {
  const x = await heldRoom({ now: { entryFee: 100 } });
  const { joinRoom } = x.patch;
  x.go({ roomId: A }); await x.at('confirm');
  assert.equal(x.s.alt.text, 'rooms.release');
  x.patch.joinRoom = async () => no(502, undefined, 'network');
  await x.answer(() => x.s.onAlt());
  assert.equal(x.s.phase, 'error');
  assert.deepEqual(x.marks(), { A: false });
  x.patch.joinRoom = joinRoom; x.h.charged = true;
  await x.answer(() => x.s.onMain());
  assert.equal(x.s.phase, 'seat');
  assert.equal(x.s.main.text, 'rooms.play');
  assert.deepEqual(x.marks(), { A: false });
});

test('F12.14-3: «no se ha cobrado» solo si consta: con la lista diciendo que está pagada, texto neutro', async () => {
  for (const was of [0, 250]) {
    const x = await setup();
    const free = x.M.MOCK_ROOMS[3];
    let now = { ...free, entryFee: was, isFree: !was, prePaid: true };
    x.patch.listRooms = async () => ({ ok: true, value: [now] });
    x.patch.joinRoom = async () => { now = { ...free, prePaid: true }; return no(409, 'fee_changed'); };
    x.go({ roomId: free.id }); await x.at('seat'); x.s.onMain(); await x.at('confirm');
    assert.equal(x.s.main.text, 'rooms.enterFree');
    assert.equal(x.s.alertTxt.text, 'rooms.unsure', `antes ${was}`);
  }
  // ya no se lista: no se sabe si está pagada
  const y = await setup();
  y.patch.joinRoom = async () => { y.patch.listRooms = async () => ({ ok: true, value: [] }); return no(409, 'fee_changed'); };
  y.go({ roomId: A }); await y.at('confirm'); y.s.onMain(); await y.at('error');
  assert.equal(y.s.infoTxt.text, 'rooms.err.gone');
});

test('F12.14-4: fallos de red alternados con 409 acaban ofreciendo «comprobar»', async () => {
  for (const other of [no(409, 'room_join_in_progress'), no(409, 'fee_changed'), no(409, 'room_quote_rejected')]) {
    const x = await setup();
    const seq = [no(502, undefined, 'network'), other];
    let i = 0; x.patch.joinRoom = async () => seq[i++ % 2];
    x.go({ roomId: A }); await x.at('confirm');
    let k = 0;
    while (x.s.main.text !== 'rooms.checkEntry' && k++ < 6) { const c = x.calls.joinRoom.length; x.s.onMain(); await wait(() => x.calls.joinRoom.length > c && x.s.phase !== 'loading', 'la respuesta'); }
    assert.equal(x.s.main.text, 'rooms.checkEntry', other.error.serverCode);
    assert.ok(k <= 3, `${other.error.serverCode}: ${k} toques`);
  }
});

test('F12.14-5: al abrir la sala se ve la reserva que ya hay, también sin nota en este navegador', async () => {
  const x = await heldRoom({ now: { entryFee: 400 } });
  x.go({ roomId: A }); await x.at('confirm');
  assert.equal(x.s.main.text, 'rooms.pay{"fee":"250\u00a0TICO"}');
  assert.equal(x.s.alertTxt.text, 'rooms.reserved{"now":"400\u00a0TICO","fee":"250\u00a0TICO"}');
  assert.equal(x.calls.joinRoom.length, 0, 'abrir no pide nada');
  assert.deepEqual(x.marks(), { A: false });
  // mismo precio: la confirmación de siempre, avisando de que quedó sin confirmar
  const y = await heldRoom();
  y.go({ roomId: A }); await y.at('confirm');
  assert.equal(y.s.main.text, 'rooms.pay{"fee":"250\u00a0TICO"}');
  assert.equal(y.s.alertTxt.text, 'rooms.unsure');
  // sin reparto y con una reserva: se pregunta, no se afirma que no se cobró
  const z = await heldRoom({ now: { prizes: null } });
  z.go({ roomId: A }); await wait(() => z.s.phase !== 'loading', 'la sala');
  assert.equal(z.s.main.text, 'rooms.checkEntry');
  for (let i = 0; i < 2; i++) { // comprobar sin que se aclare: ni «no se ha cobrado» ni PAGAR
    await z.answer(() => z.s.onMain());
    assert.match(z.s.infoTxt.text, /^rooms\.err\.held/);
    assert.equal(z.s.main.text, 'rooms.checkEntry');
  }
  assert.equal(z.s.alt.text, 'rooms.release');
  assert.deepEqual(z.marks(), { A: false });
  await z.answer(() => z.s.onAlt()); await z.next();
  assert.equal(z.s.next.key, 'RoomsScene');
  assert.deepEqual(z.fees(), Array(3).fill(Number.MIN_VALUE), 'comprobar y renunciar no llevan la entrada');
});

test('F12.14-6: el precio cambia pero la entrada ya consta: se da la plaza, no se ofrece PAGAR', async () => {
  for (const listDown of [false, true]) {
    const x = await heldRoom(); x.h.reserved = null;
    x.go({ roomId: A }); await x.at('confirm');
    x.patch.joinRoom = async () => {
      await x.real.joinRoom(A, { confirmed: true, entryFee: 250, currency: 1 }); // la otra pestaña
      if (listDown) x.patch.listRooms = async () => no(502, undefined, 'network');
      return no(409, 'fee_changed');
    };
    await x.answer(() => x.s.onMain());
    assert.equal(x.s.phase, 'seat');
    assert.equal(x.s.main.text, 'rooms.play');
    assert.deepEqual(x.marks(), { A: false });
    assert.equal(x.calls.joinRoom.length, 1);
  }
});

test('F12.14-7: con reserva y la sala fuera de la lista se ofrece comprobar, también sin nota', async () => {
  for (const paid of [false, true]) {
    const x = await heldRoom();
    x.patch.listRooms = async () => ({ ok: true, value: [] });
    x.go({ roomId: A }); await wait(() => x.s.phase !== 'loading', 'la sala');
    assert.equal(x.s.main.text, 'rooms.checkEntry');
    assert.equal(x.s.infoTxt.text, 'rooms.entry{"n":"250\u00a0TICO"}');
    x.h.charged = paid;
    await x.answer(() => x.s.onMain());
    if (paid) { assert.equal(x.s.main.text, 'rooms.play'); continue; }
    assert.match(x.s.infoTxt.text, /^rooms\.err\.held\{"fee":"250/);
    assert.equal(x.s.main.text, 'rooms.checkEntry');
    await x.answer(() => x.s.onAlt()); await x.next();
    assert.equal(x.s.next.key, 'RoomsScene');
    assert.deepEqual(x.fees(), [Number.MIN_VALUE, Number.MIN_VALUE]);
  }
  // con nota: desaparece de la lista entre abrirla y pagar; la nota sigue
  const y = await heldRoom({ now: { entryFee: 400 } });
  const { reserved } = y.h; y.h.reserved = null;
  y.go({ roomId: A }); await y.at('confirm');
  y.h.reserved = reserved; y.patch.listRooms = async () => ({ ok: true, value: [] });
  await y.answer(() => y.s.onMain());
  assert.equal(y.s.main.text, 'rooms.checkEntry');
  assert.deepEqual(y.marks(), { A: false });
});

test('F12.14: los textos de una reserva sin aclarar no afirman que no se haya cobrado', async () => {
  const claims = { en: /NOTHING WAS CHARGED|NOT CHARGED/, es: /NO SE (TE )?HA COBRADO/, ja: /(まだ|^)支払いはありません/m };
  for (const [lang, re] of Object.entries(claims)) {
    const d = JSON.parse(readFileSync(join(ROOT, `src/funtico/i18n/locales/${lang}.json`), 'utf8'));
    assert.match(d['rooms.notCharged'], re);
    for (const k of ['rooms.reserved', 'rooms.unsure', 'rooms.doubt', 'rooms.doubtWait', 'rooms.doubtReady', 'rooms.doubtWas', 'rooms.heldWait', 'rooms.err.held', 'rooms.err.heldNoSplit', 'rooms.err.heldWait', 'rooms.err.used', 'rooms.err.gone']) { assert.ok(d[k], `${lang} ${k}`); assert.doesNotMatch(d[k], re, `${lang} ${k}`); }
  }
});

// ───────── F12.15: lo que sacaron las historias al azar ─────────

test('F12.15-1: sin reparto no se afirma que no se haya cobrado: otro dispositivo puede pagar mientras se abre la sala', async () => {
  const x = await setup();
  x.patch.listRooms = async () => {
    await x.real.joinRoom(A, { confirmed: true, entryFee: 250, currency: 1 }); // el otro dispositivo, con el estado ya leído
    return { ok: true, value: [{ ...x.M.MOCK_ROOMS[0], prizes: null }] };
  };
  x.go({ roomId: A }); await x.at('error');
  assert.equal(x.s.infoTxt.text, 'rooms.err.noSplit');
  for (const [lang, re] of Object.entries({ en: /CHARGED/, es: /COBRADO/, ja: /支払いはありません/ })) {
    const d = JSON.parse(readFileSync(join(ROOT, `src/funtico/i18n/locales/${lang}.json`), 'utf8'));
    assert.ok(d['rooms.err.noSplit']); assert.doesNotMatch(d['rooms.err.noSplit'], re, lang);
  }
  x.s.onMain(); await x.at('seat'); // REINTENTAR enseña la plaza pagada
  assert.deepEqual(x.marks(), { A: false });
});

test('F12.15-2: reserva retirada que pudo cobrarse: ni «no se ha cobrado» ni se pierde de vista la sala', async () => {
  for (const [code, fee, alert] of [['room_quote_rejected', 250, 'rooms.doubt'], ['room_entry_unsettled', 250, 'rooms.doubt'], ['fee_changed', 400, 'rooms.doubtWas{"fee":"250\u00a0TICO"} rooms.doubt'], ['fee_changed', 0, 'rooms.doubtWas{"fee":"250\u00a0TICO"} rooms.unsure'], ['fee_changed', null, null]]) {
    const x = await heldRoom(); x.h.reserved = null;
    x.go({ roomId: A }); await x.at('confirm');
    x.patch.getRoomState = async (id) => ({ ok: true, value: { ...(await x.real.getRoomState(id)).value, reserved: null, doubt: { entryFee: 250, currency: 1 } } });
    x.patch.listRooms = async () => ({ ok: true, value: fee === null ? [] : [{ ...x.room, ...(fee ? { entryFee: fee } : FREE) }] });
    x.patch.joinRoom = async () => no(409, code);
    await x.answer(() => x.s.onMain());
    assert.deepEqual(x.marks(), { A: false }, `${code} ${fee}: la nota sigue`);
    if (alert) { assert.equal(x.s.phase, 'confirm'); assert.equal(x.s.alertTxt.text, alert); }
    else { assert.match(x.s.infoTxt.text, /^rooms\.err\.held\{"fee":"250/); assert.equal(x.s.main.text, 'rooms.checkEntry'); }
    if (!alert) continue;
    x.go({ roomId: A }); await x.at('confirm'); // al volver a abrirla, tampoco
    assert.equal(x.s.alertTxt.text, alert);
  }
});

test('F12.15-3: plaza pagada en otro dispositivo y la sala ya no se lista: se apunta y sale en la lista', async () => {
  const x = await setup();
  x.go({ roomId: A }); await x.at('confirm'); x.s.leave(); // aquí solo se ha visto
  await x.real.joinRoom(A, { confirmed: true, entryFee: 250, currency: 1 });
  x.patch.listRooms = async () => ({ ok: true, value: [] });
  x.go({ roomId: A }); await x.at('seat');
  assert.match(x.s.infoTxt.text, /rooms\.entry\{"n":"250/);
  assert.deepEqual(x.marks(), { A: false });
  const marks = x.M.flow.roomMarks(7001);
  assert.deepEqual(x.M.flow.roomRows(marks, [await x.real.getRoomState(A)], []).map((r) => [r.info.id, r.action]), [[A, 'play']]);
});

test('F12.15-4: otro dispositivo paga mientras se lee la lista tras un «no»: se da la plaza, no «no se ha cobrado»', async () => {
  const x = await setup();
  x.go({ roomId: A }); await x.at('confirm');
  x.patch.joinRoom = async () => no(409, 'fee_changed');
  const list = x.real.listRooms;
  x.patch.listRooms = async () => {
    await new Promise((r) => setTimeout(r, 20)); // el estado, si se pide a la vez, ya se ha leído
    await x.real.joinRoom(A, { confirmed: true, entryFee: 250, currency: 1 });
    return list();
  };
  x.s.onMain(); await wait(() => x.s.phase !== 'loading' && x.calls.joinRoom.length === 1, 'la respuesta');
  assert.equal(x.s.phase, 'seat', x.s.alertTxt.text);
});

test('F12.15-5: un «no» definitivo solo dice que no se ha cobrado si no consta otra entrada de la cuenta', async () => {
  const get = (x, extra) => async (id) => ({ ok: true, value: { ...(await x.real.getRoomState(id)).value, ...extra } });
  for (const [state, text] of [
    [{}, 'rooms.err.full'],
    [{ doubt: { entryFee: 250, currency: 1 } }, 'rooms.err.unclear{"code":" (room_full)"}'],
    [null, 'rooms.err.unclear{"code":" (room_full)"}'],
  ]) {
    const x = await setup();
    x.go({ roomId: A }); await x.at('confirm');
    x.patch.joinRoom = async () => no(409, 'room_full');
    x.patch.getRoomState = state ? get(x, state) : async () => no(502, undefined, 'network');
    x.s.onMain(); await x.at('error');
    assert.equal(x.s.infoTxt.text, text);
    assert.equal(x.s.main.text, text === 'rooms.err.full' ? 'rooms.others' : 'rooms.checkEntry');
    assert.deepEqual(x.marks(), text === 'rooms.err.full' ? {} : { A: false });
  }
  const y = await setup();
  y.go({ roomId: A }); await y.at('confirm');
  y.patch.joinRoom = async () => { await y.real.joinRoom(A, { confirmed: true, entryFee: 250, currency: 1 }); return no(409, 'room_full'); };
  y.s.onMain(); await y.at('seat');
});

test('F12.15-8: «no» seguro a esta entrada y la lista o el estado caen al releer: la nota sigue mientras no se lea que no queda otra', async () => {
  for (const st of ['doubt', 'reserved']) {
    const x = await heldRoom(); x.h.reserved = null;
    x.go({ roomId: A }); await x.at('confirm');
    const { getRoomState, listRooms } = x.patch;
    const extra = { reserved: null, doubt: null, [st]: { entryFee: 250, currency: 1 } };
    const other = async (id) => ({ ok: true, value: { ...(await x.real.getRoomState(id)).value, ...extra } });
    x.patch.getRoomState = other;
    x.patch.joinRoom = async () => no(409, 'fee_changed');
    x.patch.listRooms = async () => no(502, undefined, 'network');
    await x.answer(() => x.s.onMain());
    assert.equal(x.s.phase, 'error');
    assert.deepEqual(x.marks(), { A: false }, `${st}: lista caída`);
    assert.equal(x.M.flow.roomRows(x.M.flow.roomMarks(7001), [], []).length, 1, 'cerrada la sala, sigue en la lista');
    x.patch.listRooms = listRooms; x.patch.getRoomState = async () => no(502, undefined, 'network');
    x.s.onMain(); await x.at('error');
    assert.deepEqual(x.marks(), { A: false }, `${st}: estado caído`);
    x.patch.getRoomState = getRoomState; // y si al final no quedaba ninguna, se borra
    x.s.onMain(); await x.at('confirm');
    assert.equal(x.s.alertTxt.text, 'rooms.notCharged');
    assert.deepEqual(x.marks(), {});
  }
});

test('F12.15-8: se sale de la sala con la entrada en vuelo y llega un «no» seguro: la nota solo se borra si no consta otra', async () => {
  for (const [doubt, left] of [[null, {}], [{ entryFee: 250, currency: 1 }, { A: false }]]) {
    const x = await heldRoom(); x.h.reserved = null;
    x.go({ roomId: A }); await x.at('confirm');
    const g = gate();
    x.patch.joinRoom = async () => { await g.p; return no(409, 'room_full'); };
    x.patch.getRoomState = async (id) => ({ ok: true, value: { ...(await x.real.getRoomState(id)).value, reserved: null, doubt } });
    x.s.onMain(); await wait(() => x.calls.joinRoom.length, 'la entrada');
    x.s.leave(); g.open(); await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(x.marks(), left);
  }
});

test('F12.15-9: plaza recuperada con COMPROBAR, reservada en otro dispositivo y ya fuera de la lista: se apunta con su precio', async () => {
  const x = await setup();
  x.go({ roomId: A }); await x.at('confirm'); x.s.leave(); // aquí solo se ha visto
  const held = { entryFee: 100, currency: 1 };
  x.patch.listRooms = async () => ({ ok: true, value: [] });
  x.patch.getRoomState = async (id) => ({ ok: true, value: { ...(await x.real.getRoomState(id)).value, reserved: held, doubt: held } });
  x.go({ roomId: A }); await x.at('seat');
  assert.equal(x.s.main.text, 'rooms.checkEntry');
  assert.equal(x.s.infoTxt.text, 'rooms.entry{"n":"100\u00a0TICO"}');
  assert.deepEqual(x.marks(), {}, 'mirar no apunta nada');
  x.patch.getRoomState = null;
  x.patch.joinRoom = async (id) => x.real.joinRoom(id, { confirmed: true, entryFee: 250, currency: 1 });
  x.s.onMain(); await wait(() => x.s.main.text === 'rooms.play', 'la plaza');
  assert.deepEqual(x.marks(), { A: false });
  assert.equal(x.M.flow.roomMarks(7001)[0].info.entryFee, 100);
  x.s.leave();
  assert.deepEqual(x.M.flow.roomRows(x.M.flow.roomMarks(7001), [await x.real.getRoomState(A)], []).map((r) => r.action), ['play']);
});

test('F12.15-10: entrada sin aclarar y un «no» que no cambia (catálogo nuevo, sala llena): se puede renunciar, sin cobrar', async () => {
  for (const code of ['room_catalog_changed', 'room_full']) for (const st of ['reserved', 'doubt']) for (const listed of [true, false]) {
    const tag = `${code} ${st} ${listed}`;
    const x = await heldRoom();
    const extra = { reserved: null, doubt: null, [st]: { entryFee: 250, currency: 1 } };
    x.patch.getRoomState = async (id) => ({ ok: true, value: { ...(await x.real.getRoomState(id)).value, ...extra } });
    x.go({ roomId: A }); await x.at('confirm');
    if (!listed) x.patch.listRooms = async () => ({ ok: true, value: [] });
    x.patch.joinRoom = async () => no(409, code);
    for (let i = 0; i < 2; i++) {
      await x.answer(() => x.s.onMain());
      assert.equal(x.s.main.text, 'rooms.checkEntry', tag);
      assert.equal(x.s.alt.text, 'rooms.release', tag);
      assert.deepEqual(x.marks(), { A: false }, tag);
    }
    assert.equal(await x.M.flow.pendingRoom(x.real), A);
    await x.answer(() => x.s.onAlt()); await x.next();
    assert.equal(x.s.next.key, 'RoomsScene');
    assert.deepEqual(x.fees(), [250, Number.MIN_VALUE, Number.MIN_VALUE], tag);
    assert.deepEqual(x.marks(), { A: true }, tag);
    assert.equal(await x.M.flow.pendingRoom(x.real), null, 'deja de abrirse sola');
  }
});

test('F12.15-10: entrada retirada que pudo cobrarse y la sala se queda sin reparto: comprobar o renunciar, no un callejón', async () => {
  const x = await heldRoom({ now: { prizes: null } }); x.h.reserved = null;
  x.patch.getRoomState = async (id) => ({ ok: true, value: { ...(await x.real.getRoomState(id)).value, reserved: null, doubt: { entryFee: 250, currency: 1 } } });
  x.go({ roomId: A }); await x.at('seat');
  await x.answer(() => x.s.onMain());
  assert.match(x.s.infoTxt.text, /^rooms\.err\.heldNoSplit\{"fee":"250/);
  assert.equal(x.s.alt.text, 'rooms.release');
  await x.answer(() => x.s.onAlt()); await x.next();
  assert.deepEqual(x.marks(), { A: true });
});

test('F12.15-11: reintento antes de tiempo con la reserva en pie: la pantalla dice que hay que esperar', async () => {
  for (const fee of [250, 400]) {
    const x = await heldRoom({ now: { entryFee: fee } });
    x.go({ roomId: A }); await x.at('confirm');
    x.patch.joinRoom = async () => no(409, 'room_entry_unsettled');
    await x.answer(() => x.s.onMain());
    assert.equal(x.s.phase, 'confirm');
    // con otro precio se dicen las dos cosas (F12.6b9)
    assert.equal(x.s.alertTxt.text, fee === 250 ? 'rooms.doubt' : 'rooms.reserved{"now":"400\u00a0TICO","fee":"250\u00a0TICO"}\nrooms.doubt');
    assert.equal(x.s.main.text, 'rooms.pay{"fee":"250\u00a0TICO"}');
    assert.deepEqual(x.marks(), { A: false });
  }
});

test('F12.15-12: un 404 del estado sin el código del servidor (proxy) no es «no consta»: ni «no se ha cobrado» ni se borra la nota', async () => {
  for (const [r, text, marks] of [[no(404), 'rooms.err.unclear{"code":" (room_full)"}', { A: false }], [no(404, 'room_unknown'), 'rooms.err.full', {}]]) {
    const x = await setup();
    x.go({ roomId: A }); await x.at('confirm');
    x.patch.joinRoom = async () => no(409, 'room_full');
    x.patch.getRoomState = async () => r;
    x.s.onMain(); await x.at('error');
    assert.equal(x.s.infoTxt.text, text);
    assert.deepEqual(x.marks(), marks);
  }
});

// ───────── F12.6b9: menores pendientes ─────────

/** Estado del servidor con estos campos encima del simulado. */
const stateWith = (x, extra) => async (id) => ({ ok: true, value: { ...(await x.real.getRoomState(id)).value, ...extra } });
const WAS = { entryFee: 250, currency: 1 };

test('F12.6b9-1: entrada anterior que pudo cobrarse: la confirmación deja renunciar y la sala ya no se abre sola', async () => {
  for (const reserved of [null, WAS]) for (const code of [null, 'fee_changed']) { // al abrir la sala y tras un «no»; retirada o aún en pie al mismo precio
    const x = await heldRoom(); x.h.reserved = null;
    x.patch.getRoomState = stateWith(x, { reserved, doubt: WAS, waitMs: 0 });
    x.go({ roomId: A }); await x.at('confirm');
    assert.deepEqual(x.marks(), { A: false });
    if (code) await x.answer(() => x.s.onMain());
    assert.equal(x.s.phase, 'confirm');
    assert.equal(x.s.alt.text, 'rooms.release', String(code));
    assert.ok(x.s.onAlt);
    await x.answer(() => x.s.onAlt()); await x.next();
    assert.equal(x.s.next.key, 'RoomsScene');
    assert.equal(x.fees().at(-1), Number.MIN_VALUE, 'renunciar solo pregunta');
    assert.equal(await x.M.flow.pendingRoom(x.real), null, 'al recargar no se abre');
    x.go({ roomId: A }); await x.at('confirm');
    assert.equal(await x.M.flow.pendingRoom(x.real), null, 'y mirarla no lo deshace');
  }
});

test('F12.6b9-2: la espera que se enseña es la que da el servidor, baja sola y al acabar cambia el aviso', async () => {
  for (const [extra, wait, after] of [
    [{ reserved: null, doubt: WAS }, 'rooms.doubtWait{"time":"1:35"}', 'rooms.doubtReady'],
    [{ reserved: WAS, doubt: WAS }, 'rooms.doubtWait{"time":"1:35"}', 'rooms.unsure'],
  ]) {
    const x = await heldRoom();
    x.patch.getRoomState = stateWith(x, { ...extra, waitMs: 94200 });
    x.go({ roomId: A }); await x.at('confirm');
    assert.equal(x.s.alertTxt.text, wait, 'al abrir');
    x.patch.joinRoom = async () => no(409, 'room_entry_unsettled');
    x.patch.getRoomState = stateWith(x, { ...extra, waitMs: 5000 });
    await x.answer(() => x.s.onMain());
    assert.equal(x.s.alertTxt.text, 'rooms.doubtWait{"time":"0:05"}', 'insistir no la alarga');
    x.s.wait.until = Date.now() + 2500; x.s.tick();
    assert.equal(x.s.alertTxt.text, 'rooms.doubtWait{"time":"0:03"}');
    x.s.wait.until = Date.now() - 1; x.s.confirmAt = 0; x.s.tick();
    assert.equal(x.s.alertTxt.text, after);
    assert.ok(x.s.tooSoon(), 'el toque que iba de camino no paga');
    x.s.tick();
    assert.equal(x.s.alertTxt.text, after);
  }
  const { M } = await setup();
  assert.deepEqual([120000, 60000, 59001, 1].map(M.flow.waitTime), ['2:00', '1:00', '1:00', '0:01']);
  // un reenvío fallido (401, 429, 5xx) abre otra espera: el texto dice desde cuándo cuenta, y ninguno fija los minutos
  for (const [lang, re] of Object.entries({ en: /LAST CHARGE ATTEMPT/, es: /ÚLTIMO INTENTO DE COBRO/, ja: /最後の支払い処理/ })) {
    const d = JSON.parse(readFileSync(join(ROOT, `src/funtico/i18n/locales/${lang}.json`), 'utf8'));
    for (const k of ['rooms.doubtWait', 'rooms.heldWait']) { assert.match(d[k], re); assert.ok(d[k].includes('{time}')); }
    assert.doesNotMatch(d['rooms.doubt'], /\d/, lang);
  }
});

test('F12.6b9-3: renunciada antes de que conste el cobro: su fila sigue mientras pueda haber plaza, y si aparece se juega', async () => {
  const x = await heldRoom();
  x.go({ roomId: A }); await x.at('confirm');
  x.patch.getRoomState = stateWith(x, { reserved: null, doubt: WAS, waitMs: 0 });
  x.go({ roomId: A }); await x.at('confirm');
  await x.answer(() => x.s.onAlt()); await x.next();
  const { flow } = x.M;
  const marks = flow.roomMarks(7001);
  const rows = (st, open = []) => flow.roomRows(marks, [st], open).map((r) => r.action);
  const st = (extra) => ({ ok: true, value: { joined: false, reserved: null, doubt: null, ...extra } });
  assert.deepEqual(rows(st({ doubt: WAS })), ['check']);
  assert.deepEqual(rows(st({ reserved: WAS })), ['check']);
  assert.deepEqual(rows(no(502, undefined, 'network')), ['check'], 'sin respuesta no se da por perdida');
  assert.deepEqual(rows(st({ doubt: WAS }), [x.room]), ['join'], 'si se lista, una sola fila');
  assert.deepEqual(rows(st({})), []);
  assert.deepEqual(rows(no(404, 'room_unknown')), []);
  assert.deepEqual(rows(st({ joined: true })), ['play']);
  assert.deepEqual(flow.roomRows([{ info: x.room, at: 1, done: true }], [no(502)], []), [], 'una jugada, como antes');
  for (let i = 0; i < 9; i++) flow.markRoom(7001, { ...x.room, id: `r${i}` }, true);
  assert.ok(flow.roomMarks(7001).some((m) => m.info.id === A), 'las terminadas no la echan');
  // aparece el cobro: al abrirla vuelve a ser una sala pendiente
  await x.real.joinRoom(A, { confirmed: true, entryFee: 250, currency: 1 });
  x.patch.getRoomState = null;
  x.go({ roomId: A }); await x.at('seat');
  assert.equal(await flow.pendingRoom(x.real), A);
});

test('F12.6b9-4: la espera no tapa que el precio es otro, y sin reparto no se dice que la sala haya cambiado', async () => {
  const x = await heldRoom({ now: { entryFee: 400 } });
  x.patch.getRoomState = stateWith(x, { reserved: WAS, doubt: WAS, waitMs: 60000 });
  x.go({ roomId: A }); await x.at('confirm');
  assert.equal(x.s.alertTxt.text, 'rooms.heldWait{"now":"400\u00a0TICO","fee":"250\u00a0TICO","time":"1:00"}');
  assert.equal(x.s.alt.text, 'rooms.release');
  x.s.wait.until = 0; x.s.tick();
  assert.equal(x.s.alertTxt.text, 'rooms.reserved{"now":"400\u00a0TICO","fee":"250\u00a0TICO"}');
  for (const [now, key] of [[{ prizes: null }, 'heldNoSplit'], [FREE, 'held']]) for (const extra of [{ reserved: WAS, doubt: WAS }, ...(now === FREE ? [] : [{ reserved: null, doubt: WAS }])]) {
    const y = await heldRoom({ now });
    y.patch.getRoomState = stateWith(y, extra);
    y.go({ roomId: A }); await wait(() => y.s.phase !== 'loading', 'la sala');
    if (y.s.phase === 'seat') await y.answer(() => y.s.onMain());
    assert.equal(y.s.infoTxt.text, `rooms.err.${key}{"fee":"250\u00a0TICO"}`);
  }
  for (const [lang, re] of Object.entries({ en: /CHANGED/, es: /CAMBIADO/, ja: /変わ/ })) {
    const d = JSON.parse(readFileSync(join(ROOT, `src/funtico/i18n/locales/${lang}.json`), 'utf8'));
    assert.match(d['rooms.err.held'], re); assert.doesNotMatch(d['rooms.err.heldNoSplit'], re);
  }
});

test('F12.6b9-5: plaza o reserva de otro navegador en una sala que ni se lista ni se ha visto aquí: se apunta igual', async () => {
  // solo consta la reserva; al comprobar aparece la plaza
  const x = await setup();
  x.patch.listRooms = async () => ({ ok: true, value: [] });
  x.patch.getRoomState = stateWith(x, { reserved: WAS, doubt: WAS, waitMs: 0 });
  x.go({ roomId: A }); await x.at('seat');
  assert.equal(x.s.infoTxt.text, 'rooms.entry{"n":"250\u00a0TICO"}');
  x.patch.getRoomState = null;
  x.patch.joinRoom = async (id) => x.real.joinRoom(id, { confirmed: true, entryFee: 250, currency: 1 });
  x.s.onMain(); await wait(() => x.s.main.text === 'rooms.play', 'la plaza');
  assert.deepEqual(x.marks(), { A: false });
  assert.equal(x.s.infoTxt.text, 'rooms.entry{"n":"250\u00a0TICO"}', 'ni «0 plazas» ni bote inventados');
  // ya consta la plaza: no se sabe ni la entrada, y no se pinta ninguna
  const y = await setup();
  await y.real.init(); // sin iniciar, el puente rechaza la entrada (`not_initialized`) y no habría plaza que encontrar
  assert.ok((await y.real.joinRoom(A, { confirmed: true, entryFee: 250, currency: 1 })).ok, 'la plaza del otro navegador');
  const { listRooms } = y.patch;
  y.patch.listRooms = async () => ({ ok: true, value: [] });
  y.go({ roomId: A }); await y.at('seat');
  assert.equal(y.s.infoTxt.text, '');
  assert.deepEqual(y.marks(), { A: false });
  assert.equal(y.M.flow.tierText(y.M.flow.roomMarks(7001)[0].info), 'rooms.title');
  y.patch.listRooms = listRooms; // cuando se lista, la nota se completa
  y.go({ roomId: A }); await y.at('seat');
  assert.equal(y.M.flow.roomMarks(7001)[0].info.entryFee, 250);
});

test('F12.6b9-7: si falla la lista (o la consulta de pagadas, que va dentro) no se ofrece PAGAR', async () => {
  const x = await setup();
  x.patch.listRooms = async () => no(undefined, undefined, 'rejected'); // error del SDK, sin código
  x.go({ roomId: A }); await x.at('error');
  assert.equal(x.s.main.text, 'rooms.retry');
  assert.equal(x.calls.joinRoom.length, 0);
});

test('F12.6b9-9: la lista avisa de que se confirma antes de pagar, solo si hay de pago, y la comisión va sin cifras', async () => {
  const { M } = await setup();
  const [paid, , , free] = M.MOCK_ROOMS;
  assert.equal(M.flow.subText([free, paid]), 'rooms.sub{"n":5} rooms.confirmFirst');
  assert.equal(M.flow.subText([free]), 'rooms.sub{"n":5}');
  assert.equal(M.flow.subText([]), '');
  for (const lang of ['en', 'es', 'ja']) {
    const d = JSON.parse(readFileSync(join(ROOT, `src/funtico/i18n/locales/${lang}.json`), 'utf8'));
    assert.ok(d['rooms.confirmFirst'], lang);
    assert.doesNotMatch(d['rooms.fee'], /[\d%％]/, lang);
  }
});

test('F12.6b9-10: COMPROBAR no deshace la renuncia: solo vuelve a pendientes si aparece la plaza pagada', async () => {
  // fuera de la lista y con la entrada aún en duda; después, en la lista otra vez
  for (const extra of [{ reserved: WAS, doubt: WAS }, { reserved: null, doubt: WAS }]) for (const [paid, listed] of [[false, false], [false, true], [true, false]]) {
    const what = JSON.stringify({ ...extra, paid, listed });
    const x = await heldRoom(); const { listRooms } = x.patch;
    x.patch.getRoomState = stateWith(x, { ...extra, waitMs: 0 });
    x.go({ roomId: A }); await x.at('confirm');
    await x.answer(() => x.s.onAlt()); await x.next();
    assert.equal(x.s.next.key, 'RoomsScene', what);
    x.patch.listRooms = async () => ({ ok: true, value: [] });
    x.go({ roomId: A }); await x.at('seat');
    assert.equal(x.s.main.text, 'rooms.checkEntry', what);
    if (listed) x.patch.listRooms = listRooms;
    if (paid) { x.patch.getRoomState = null; x.patch.joinRoom = async (id) => x.real.joinRoom(id, { confirmed: true, entryFee: 250, currency: 1 }); }
    await x.answer(() => x.s.onMain());
    assert.equal(x.fees().at(-1), Number.MIN_VALUE, 'comprobar solo pregunta');
    assert.equal(x.s.phase, paid ? 'seat' : listed ? 'confirm' : 'error', what);
    assert.deepEqual(x.marks(), { A: !paid }, what);
    assert.equal(!!x.M.flow.roomMarks(7001)[0].released, !paid, what);
    assert.equal(await x.M.flow.pendingRoom(x.real), paid ? A : null, what);
  }
  // sin respuesta tampoco consta plaza; pagada según Funtico, sí
  for (const [answer, kept] of [[no(502, undefined, 'network'), true], [no(409, 'room_paid_no_session'), false]]) {
    const x = await heldRoom();
    x.go({ roomId: A }); await x.at('confirm');
    await x.answer(() => x.s.onAlt()); await x.next();
    x.patch.listRooms = async () => ({ ok: true, value: [] });
    x.go({ roomId: A }); await x.at('seat');
    x.patch.joinRoom = async () => answer;
    await x.answer(() => x.s.onMain());
    assert.deepEqual(x.marks(), { A: kept });
  }
  // confirmar el pago sí la deshace
  const x = await heldRoom();
  x.go({ roomId: A }); await x.at('confirm');
  await x.answer(() => x.s.onAlt()); await x.next();
  x.go({ roomId: A }); await x.at('confirm');
  await x.answer(() => x.s.onMain());
  assert.deepEqual(x.marks(), { A: false });
});

test('F12.6b9-11: duda ya sin reserva y otro precio: se dice el de antes, al abrir y tras un «no», sin afirmar que no se cobró', async () => {
  const lead = 'rooms.doubtWas{"fee":"250\u00a0TICO"} ';
  const x = await heldRoom({ now: { entryFee: 400 } }); x.h.reserved = null;
  x.patch.getRoomState = stateWith(x, { reserved: null, doubt: WAS, waitMs: 60000 });
  x.go({ roomId: A }); await x.at('confirm');
  const shown = (what) => {
    assert.equal(x.s.alertTxt.text, `${lead}rooms.doubtWait{"time":"1:00"}`, what);
    assert.equal(x.s.price, 'rooms.entry{"n":"400\u00a0TICO"}', what);
    assert.equal(x.s.main.text, 'rooms.pay{"fee":"400\u00a0TICO"}', what);
  };
  shown('al abrir');
  x.patch.joinRoom = async () => no(409, 'room_entry_unsettled');
  await x.answer(() => x.s.onMain());
  shown('tras un «no»');
  x.s.wait.until = 0; x.s.tick();
  assert.equal(x.s.alertTxt.text, `${lead}rooms.doubtReady`, 'al acabar la espera sigue');
  // la duda es del precio de ahora, pero lo último que se confirmó era otro
  const y = await heldRoom({ now: { entryFee: 400 } }); y.h.reserved = null;
  y.go({ roomId: A }); await y.at('confirm');
  y.patch.listRooms = async () => ({ ok: true, value: [{ ...y.room, entryFee: 250 }] });
  y.patch.getRoomState = stateWith(y, { reserved: null, doubt: WAS, waitMs: 0 });
  await y.answer(() => y.s.onMain());
  assert.equal(y.s.alertTxt.text, 'rooms.doubtWas{"fee":"250\u00a0TICO"} rooms.doubtReady');
  // mismo precio: nada que añadir
  y.go({ roomId: A }); await y.at('confirm');
  assert.equal(y.s.alertTxt.text, 'rooms.doubtReady');
  assert.equal(y.s.price, '');
  for (const lang of ['en', 'es', 'ja']) {
    const d = JSON.parse(readFileSync(join(ROOT, `src/funtico/i18n/locales/${lang}.json`), 'utf8'));
    assert.ok(d['rooms.doubtWas'].includes('{fee}'), lang);
    assert.doesNotMatch(d['rooms.doubtWas'], /CHARGED|COBRADO|支払/, lang);
  }
});

test('F12.6b9-12: reserva gratis de una sala que no se conoce: no se dice «sin bote»', async () => {
  const x = await setup();
  const held = { entryFee: 0, currency: 0 };
  x.patch.listRooms = async () => ({ ok: true, value: [] });
  x.patch.getRoomState = stateWith(x, { reserved: held });
  x.go({ roomId: A }); await x.at('seat');
  x.patch.joinRoom = async () => ({ ok: true, value: { roomId: A, sessionId: 's' } });
  x.s.onMain(); await wait(() => x.s.main.text === 'rooms.play', 'la plaza');
  assert.equal(x.s.infoTxt.text, 'rooms.entry{"n":"rooms.free"}');
  const { flow, MOCK_ROOMS } = x.M;
  assert.equal(flow.potText(flow.bareRoom(A, held)), '');
  assert.equal(flow.potText({ ...MOCK_ROOMS[0], ...FREE }), 'rooms.noPot', 'una gratis que se conoce sí lo dice');
});

// ───────── F12.6b11: renunciar, importe en duda y notas caducadas ─────────

test('F12.6b11-1: join-room no vuelve a contestar bien: se ofrece renunciar y, si ya había fallado otra vez, la renuncia vale', async () => {
  const down = no(502, 'funtico_unavailable', 'network');
  // dos fallos al pagar: comprobar o renunciar
  const x = await heldRoom();
  x.go({ roomId: A }); await x.at('confirm');
  x.patch.joinRoom = async () => down;
  await x.answer(() => x.s.onMain()); await x.answer(() => x.s.onMain());
  assert.equal(x.s.main.text, 'rooms.checkEntry');
  assert.equal(x.s.alt.text, 'rooms.release');
  await x.answer(() => x.s.onAlt()); await x.next();
  assert.equal(x.s.next.key, 'RoomsScene');
  assert.deepEqual(x.fees(), [250, 250, Number.MIN_VALUE], 'renunciar solo pregunta');
  assert.deepEqual(x.marks(), { A: true });
  assert.equal(await x.M.flow.pendingRoom(x.real), null, 'deja de abrirse sola');
  assert.deepEqual(x.M.flow.roomRows(x.M.flow.roomMarks(7001), [{ ok: true, value: { joined: false, reserved: WAS } }], []).map((r) => r.action), ['check'], 'y no se pierde de vista');
  // sala fuera de la lista: también desde «comprobar»; el primer fallo aún no la da por renunciada
  const y = await heldRoom();
  y.patch.listRooms = async () => ({ ok: true, value: [] });
  y.patch.joinRoom = async () => down;
  y.go({ roomId: A }); await y.at('seat');
  assert.equal(y.s.alt.text, 'rooms.release');
  await y.answer(() => y.s.onAlt());
  assert.equal(y.s.phase, 'error');
  assert.deepEqual(y.marks(), { A: false });
  await y.answer(() => y.s.onMain()); await y.next();
  assert.deepEqual(y.marks(), { A: true });
  assert.deepEqual(y.fees(), [Number.MIN_VALUE, Number.MIN_VALUE]);
  y.go({ roomId: A }); await y.at('seat');
  assert.equal(y.s.onAlt, null, 'ya renunciada: solo comprobar');
  // pagada según Funtico, o sesión caducada: insistir no la da por renunciada
  for (const r of [no(409, 'room_paid_no_session'), no(401, 'Unauthorized')]) {
    const z = await heldRoom();
    z.go({ roomId: A }); await z.at('confirm');
    z.patch.joinRoom = async () => down;
    await z.answer(() => z.s.onMain()); await z.answer(() => z.s.onMain());
    z.patch.joinRoom = async () => r;
    await z.answer(() => z.s.onAlt());
    assert.equal(z.s.phase, 'error');
    assert.deepEqual(z.marks(), { A: false }, r.error.serverCode);
  }
});

test('F12.6b11-3: el aviso de cobro dudoso da el importe del intento en duda, no el último que se confirmó', async () => {
  const x = await heldRoom({ now: { entryFee: 400 } }); x.h.reserved = null;
  x.go({ roomId: A }); await x.at('confirm');
  for (const fee of [250, 300]) { // la sala baja a 250; la duda es de 250 o de 300
    x.go({ roomId: A }); await x.at('confirm');
    const { listRooms } = x.patch;
    x.patch.listRooms = async () => ({ ok: true, value: [{ ...x.room, entryFee: 250 }] });
    x.patch.getRoomState = stateWith(x, { reserved: null, doubt: { entryFee: fee, currency: 1 }, waitMs: 60000 });
    await x.answer(() => x.s.onMain());
    assert.equal(x.s.alertTxt.text, `rooms.doubtWas{"fee":"${fee}\u00a0TICO"} rooms.doubtWait{"time":"1:00"}`);
    assert.equal(x.s.price, 'rooms.entry{"n":"250\u00a0TICO"}', 'y el precio nuevo, aparte');
    x.patch.listRooms = listRooms; x.patch.getRoomState = stateWith(x, { reserved: null, doubt: null });
  }
});

test('F12.6b11-4: las notas renunciadas que ya no se listan caducan, y nunca con cobro en duda, reserva, plaza o sin saberlo', async () => {
  const { M } = await setup();
  const { flow, MOCK_ROOMS } = M;
  const info = (id) => ({ ...MOCK_ROOMS[0], id });
  const st = (extra) => ({ ok: true, value: { joined: false, reserved: null, doubt: null, ...extra } });
  const cases = { // sala → [estado, ¿sigue la nota?]
    nada: [st({}), false], desconocida: [no(404, 'room_unknown'), false],
    duda: [st({ doubt: WAS }), true], reserva: [st({ reserved: WAS }), true], plaza: [st({ joined: true }), true],
    red: [no(502, undefined, 'network'), true], proxy: [no(404), true], listada: [st({}), true],
  };
  for (const id of Object.keys(cases)) flow.markRoom(7001, info(id), true, true);
  flow.markRoom(7001, info('pendiente'), false);
  flow.markRoom(7001, info('jugada'), true);
  const ids = () => flow.roomMarks(7001).map((m) => m.info.id).sort();
  const all = ids();
  const settled = (open) => { const marks = flow.roomMarks(7001); return flow.settledRooms(marks, marks.map((m) => cases[m.info.id]?.[0] ?? st({})), open); };
  flow.forgetReleased(7001, settled(null));
  assert.deepEqual(ids(), all, 'sin la lista no caduca ninguna');
  const gone = settled([info('listada')]);
  flow.markRoom(7001, info('nada'), false); // mientras llegaban las respuestas se volvió a pagar
  flow.forgetReleased(7001, gone);
  assert.ok(ids().includes('nada'));
  flow.markRoom(7001, info('nada'), true, true);
  flow.forgetReleased(7001, new Map([...gone].map(([id, at]) => [id, at - 1])));
  assert.ok(ids().includes('nada'), 'la nota ya no es la que se miró');
  flow.forgetReleased(7001, settled([info('listada')]));
  assert.deepEqual(ids(), all.filter((id) => cases[id]?.[1] ?? true));
});

// ───────── F12.6b11: una plaza pagada no se pierde de vista ─────────

/** La lista de salas (RoomsScene) de ese mismo jugador: filas que enseña tras cargar. */
async function lobbyRows(x) {
  const s = new x.M.RoomsScene();
  const any = () => new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : any()), apply: () => any(), set: () => true });
  Object.assign(s, { registry: x.s.registry, time: { addEvent() {} }, add: any(), sys: { isActive: () => true }, scene: { key: 'RoomsScene', start() {} } });
  s.create();
  await wait(() => s.loaded, 'la lista');
  return s.list.rows.map((r) => [r.info.id, r.action]);
}
const EMPTY = { joined: false, reserved: null, doubt: null };
/** Sala A sin nada en el relay (estado vacío); `listed`: cómo sale en la lista, o null si no sale. */
async function emptyRoom(listed) {
  const x = await heldRoom(); x.h.reserved = null;
  x.show = (over) => { x.patch.listRooms = async () => ({ ok: true, value: over ? [{ ...x.room, ...over }] : [] }); };
  x.show(listed);
  x.answers = (r) => { x.patch.joinRoom = async () => r; };
  return x;
}
const DOWN = no(502, 'funtico_unavailable', 'network');
const PAID = no(409, 'room_paid_no_session');

test('F12.6b11-5: prepagada sin sesión y ya sin listar: los 502 no la dan por renunciada, y la nota y la fila siguen', async () => {
  const x = await emptyRoom({ prePaid: true });
  x.answers(PAID);
  x.go({ roomId: A }); await x.at('seat');
  assert.equal(x.M.flow.isPaid(7001, A), true, 'basta con que la lista la dé por pagada');
  await x.answer(() => x.s.onMain());
  assert.equal(x.s.infoTxt.text, 'rooms.err.paidNoSeat');
  x.show(null); x.answers(DOWN);
  x.go({ roomId: A }); await x.at('seat');
  assert.equal(x.s.main.text, 'rooms.checkEntry');
  assert.equal(x.s.onAlt, null, 'pagada: no se ofrece renunciar');
  for (let i = 0; i < 3; i++) { await x.answer(() => x.s.onMain()); assert.equal(x.s.onAlt, null); }
  // ni aunque la renuncia llegue por otro lado (dos pestañas)
  for (let i = 0; i < 3; i++) await x.answer(() => void x.s.enter({ confirmed: true, entryFee: Number.MIN_VALUE, currency: 0 }, true));
  assert.deepEqual(x.marks(), { A: false });
  for (let i = 0; i < 2; i++) assert.deepEqual(await lobbyRows(x), [[A, 'check']], 'la fila se ve');
  assert.equal(x.M.flow.isPaid(7001, A), true);
  // «llena» no pasa por preguntar si está pagada: tampoco la borra
  x.answers(no(400, 'room_full'));
  await x.answer(() => x.s.onMain());
  assert.equal(x.s.infoTxt.text, 'rooms.err.paidNoSeat');
  assert.deepEqual(x.marks(), { A: false });
});

test('F12.6b11-5: misma visita: «está pagada», comprobar y reintentar con 502: no se ofrece renunciar', async () => {
  const x = await emptyRoom({});
  x.answers(PAID);
  x.go({ roomId: A }); await x.at('confirm');
  await x.answer(() => x.s.onMain());
  assert.equal(x.s.infoTxt.text, 'rooms.err.paidNoSeat');
  x.show(null); x.answers(DOWN);
  await x.answer(() => x.s.onMain());
  assert.equal(x.s.main.text, 'rooms.retry');
  await x.answer(() => x.s.onMain());
  assert.equal(x.s.main.text, 'rooms.checkEntry');
  assert.equal(x.s.onAlt, null);
  assert.deepEqual(x.marks(), { A: false });
  assert.deepEqual(await lobbyRows(x), [[A, 'check']]);
});

test('F12.6b11-5: la marca de pagada solo se quita con la plaza, la partida jugada o un «no» que pasó por preguntarlo', async () => {
  for (const how of ['plaza', 'jugada', 'no']) {
    const x = await emptyRoom(null);
    x.M.flow.markPaid(7001, x.room);
    assert.equal(x.M.flow.isPaid(7001, A), true);
    if (how === 'jugada') x.M.flow.markRoom(7001, x.room, true);
    else {
      x.go({ roomId: A }); await x.at('seat');
      x.answers(how === 'plaza' ? { ok: true, value: { roomId: A, sessionId: 's' } } : no(409, 'fee_changed'));
      await x.answer(() => x.s.onMain());
    }
    assert.equal(x.M.flow.isPaid(7001, A), false, how);
    assert.deepEqual(x.marks(), how === 'no' ? {} : { A: how === 'jugada' }, how);
  }
  // una nota antigua, sin marca, se lee igual; renunciar a una pagada no la termina
  const { M } = await setup();
  const { flow, MOCK_ROOMS: [room] } = M;
  localStorage.setItem('adrian_adventure_funtico_room_marks', JSON.stringify({ 7001: [{ info: room, at: 5, done: true, released: true }] }));
  assert.equal(flow.isPaid(7001, A), false);
  assert.deepEqual(flow.roomMarks(7001).map((m) => [m.at, m.done, m.released]), [[5, true, true]]);
  flow.markPaid(7001, room);
  flow.markRoom(7001, room, true, true);
  assert.deepEqual(flow.roomMarks(7001).map((m) => [m.done, m.released, m.paid]), [[false, undefined, true]]);
  // ya jugada: una lista de pagadas con retraso no la vuelve pendiente
  flow.markRoom(7001, room, true);
  flow.markPaid(7001, room);
  assert.deepEqual(flow.roomMarks(7001).map((m) => [m.done, m.paid]), [[true, undefined]]);
});

test('F12.6b18-1: renunciada por pagada y sin intentos: aunque la lista la siga dando por pagada, no vuelve a abrirse sola', async () => {
  const x = await emptyRoom({ prePaid: true });
  x.answers(no(409, 'room_entry_used'));
  x.go({ roomId: A }); await x.at('seat');
  await x.answer(() => x.s.onMain());
  await x.answer(() => x.s.onAlt()); await x.next();
  assert.equal(x.s.next.key, 'RoomsScene');
  assert.deepEqual(await lobbyRows(x), [[A, 'play']], 'sigue en la lista, para abrirla a mano');
  assert.deepEqual([x.marks(), x.M.flow.isPaid(7001, A)], [{ A: true }, false]);
  assert.equal(await x.M.flow.pendingRoom(x.real), null);
  // abrirla a mano y volver a intentarlo sí la deja pendiente
  x.go({ roomId: A }); await x.at('seat');
  assert.deepEqual(x.marks(), { A: true });
  x.answers(PAID);
  await x.answer(() => x.s.onMain());
  assert.equal(x.M.flow.isPaid(7001, A), true);
});

test('F12.6b11-5: insistir solo vale con reserva o cobro en duda en el servidor; con el estado vacío o sin leer, no', async () => {
  for (const [what, state, quits] of [
    ['reserva', { ok: true, value: { ...EMPTY, reserved: WAS } }, true], ['duda', { ok: true, value: { ...EMPTY, doubt: WAS } }, true],
    ['vacío', { ok: true, value: EMPTY }, false], ['sin leer', no(503, 'storage_unavailable', 'network'), false],
  ]) {
    const x = await emptyRoom(null);
    x.M.flow.markRoom(7001, x.room, false);
    x.answers(DOWN);
    x.go({ roomId: A }); await x.at('seat');
    await x.answer(() => x.s.onAlt());
    assert.equal(x.s.infoTxt.text, 'rooms.err.releaseDown{"code":""}', 'dice que se está renunciando');
    assert.equal(x.s.main.text, 'rooms.retry');
    x.patch.getRoomState = async () => state;
    await x.answer(() => x.s.onMain());
    assert.deepEqual(x.marks(), { A: quits }, what);
    assert.equal(x.s.next?.key, quits ? 'RoomsScene' : undefined, what);
  }
});

test('F12.6b11-6: la lista de salas olvida las renunciadas en las que ya no queda nada y marca las que Funtico da por pagadas', async () => {
  const x = await emptyRoom(null);
  x.M.flow.markRoom(7001, x.room, true, true);
  assert.deepEqual(await lobbyRows(x), []);
  assert.deepEqual(x.marks(), {}, 'olvidada');
  x.M.flow.markRoom(7001, x.room, true, true);
  x.show({ prePaid: true });
  assert.deepEqual(await lobbyRows(x), [[A, 'play']]);
  assert.equal(x.M.flow.isPaid(7001, A), true);
  x.show(null);
  assert.deepEqual(await lobbyRows(x), [[A, 'check']]);
});

test('F12.6b13-4: entregada pero el servidor ya no sabe la puntuación: no se enseña la de aquí', async () => {
  const sent = { ok: true, value: { score: null, alreadySent: true } };
  for (const r of [sent, no(200)]) {
    const x = await setup();
    await x.enter(A);
    const model = await x.playRun(A);
    const st = await x.state(A);
    x.patch.submitRoom = async () => r;
    x.patch.getRoomState = async () => ({ ok: true, value: { ...st, submitted: true, validated: false, score: null } });
    x.go({ roomId: A, model }); await x.at('result');
    assert.equal(x.s.score, null);
    assert.ok(!x.s.infoTxt.text.includes('rooms.score'), x.s.infoTxt.text);
    assert.deepEqual(x.marks(), { A: true });
  }
});

test('F12.6b13-3: resultado dañado en el servidor: texto propio al abrir y al entregar, y la nota se conserva', async () => {
  const x = await setup();
  await x.enter(A);
  const model = await x.playRun(A);
  for (const code of ['network', 'rejected']) {
    const bad = no(503, 'room_result_corrupt', code);
    x.patch.submitRoom = async () => bad;
    x.patch.getRoomState = async () => bad;
    for (const data of [{ roomId: A, model }, { roomId: A }]) {
      x.go(data); await x.at('error');
      assert.equal(x.s.infoTxt.text, 'rooms.err.resultLost');
      assert.deepEqual(x.marks(), { A: false });
    }
  }
});

test('F12.6b16-7: renunciar antes de tiempo con la sala fuera de la lista: se dice cuánto falta, y la cuenta baja', async () => {
  for (const extra of [{ reserved: WAS, doubt: WAS }, { reserved: null, doubt: WAS }]) {
    const x = await emptyRoom(null);
    x.M.flow.markRoom(7001, x.room, false);
    x.patch.getRoomState = stateWith(x, { ...extra, waitMs: 60000 });
    x.answers(no(409, 'room_entry_unsettled'));
    x.go({ roomId: A }); await x.at('seat');
    await x.answer(() => x.s.onAlt());
    assert.equal(x.s.phase, 'error');
    assert.equal(x.s.infoTxt.text, 'rooms.err.held{"fee":"250\u00a0TICO"}');
    assert.equal(x.s.alertTxt.text, 'rooms.err.heldWait{"time":"1:00"}');
    assert.equal(x.s.alt.text, 'rooms.release');
    x.s.wait.until = Date.now() + 2500; x.s.tick();
    assert.equal(x.s.alertTxt.text, 'rooms.err.heldWait{"time":"0:03"}');
    x.s.wait.until = 0; x.s.tick();
    assert.equal(x.s.alertTxt.text, '', 'ya se puede');
    assert.deepEqual(x.marks(), { A: false });
  }
});

test('F12.6b16-8: pagada y sin intentos: texto propio y RENUNCIAR a la primera, también si constaba pagada', async () => {
  for (const paid of [false, true]) {
    const x = await emptyRoom(paid ? { prePaid: true } : {});
    x.answers(no(409, 'room_entry_used'));
    x.go({ roomId: A }); await x.at(paid ? 'seat' : 'confirm');
    await x.answer(() => x.s.onMain());
    assert.equal(x.s.phase, 'error');
    assert.equal(x.s.infoTxt.text, 'rooms.err.used');
    assert.equal(x.s.main.text, 'rooms.checkEntry');
    assert.equal(x.s.alt.text, 'rooms.release');
    await x.answer(() => x.s.onAlt()); await x.next();
    assert.equal(x.s.next.key, 'RoomsScene');
    assert.equal(x.fees().at(-1), Number.MIN_VALUE, 'renunciar solo pregunta');
    assert.deepEqual(x.marks(), { A: true });
  }
});

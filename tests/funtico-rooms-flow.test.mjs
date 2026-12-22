// F12.6b: decisiones de las salas (flow.ts) y la RoomScene de verdad, con el puente simulado y sin pintar (Phaser, ui y
// textos son dobles). Cada prueba carga el módulo de cero: la partida sin entregar y el usuario viven en memoria.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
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
  hof: `export class HofRow{constructor(_s,_i,e,me,_c,rank=String(e.rank)){this.e=e;this.me=me;this.rank=rank}destroy(){}setVisible(){}}`,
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
      contents: `export { RoomScene } from './src/funtico/rooms/RoomScene'; export * as flow from './src/funtico/rooms/flow';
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
const wait = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error(`no llega: ${what}`); };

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
  const at = (phase) => wait(() => s.phase === phase, `${phase} (está en ${s.phase}: ${s.infoTxt?.text})`);
  const next = () => wait(() => s.next, `otra escena (${s.phase}: ${s.infoTxt?.text})`);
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
  x.s.onMain(); await x.next();
  assert.equal(x.s.next.key, 'TriageScene');
  assert.deepEqual(x.calls.joinRoom.at(-1), [A, { confirmed: true, entryFee: 250, currency: 1 }]);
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
});

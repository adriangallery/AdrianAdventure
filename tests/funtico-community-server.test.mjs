// F12.11: objetivo de comunidad en el save-server (funtico-community.js tras el relay). Funtico simulado que descifra y
// comprueba la firma con la clave REAL, como el SDK.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFunticoRelay } from '../save-server/funtico.js';
import { decrypt, hmacSha256, attemptKey, signKey } from '../save-server/funtico-crypto.js';
import { CLUE_CAP, MAX_REJECTIONS } from '../save-server/funtico-community.js';

const PUBLIC = 'pub-0123456789';
const PRIVATE = 'priv-ABCDEFGH-0123456789-zyxwvuts';
const USER = 4242;
const GOAL = '11111111-2222-3333-4444-555555555555';
const TTL = 3_600_000;
const quiet = { warn() {}, error() {} };
const baseEnv = () => ({ FUNTICO_ENABLED: '1', FUNTICO_PUBLIC_KEY: PUBLIC, FUNTICO_PRIVATE_KEY: PRIVATE, FUNTICO_COMMUNITY_ENABLED: '1', FUNTICO_COMMUNITY_CHAIN: 'case-files' });

function fakeFuntico(o = {}) {
  const f = { calls: [], status: 'Open', scoring: 'Sum', minSeconds: 0, value: 100, mine: 0, completed: [1, 2], done: new Map(), attempts: 0, live: null, failComplete: null, reject: new Set(), now: 0, expires: new Map(), ...o };
  const res = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  f.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}`;
    f.calls.push(key);
    if (key === 'GET /User/get-full-data') return res(200, { UserId: USER });
    if (key === 'GET /CommunityGoal/case-files') {
      return res(200, { Chain: { Key: 'case-files', Scoring: f.scoring, MinAttemptSeconds: f.minSeconds }, AwaitingNext: false, Goal: { GoalId: GOAL, Status: f.status, CurrentValue: f.value, TargetValue: 1000 }, Me: { Contributed: f.mine } });
    }
    if (key === 'GET /Campaign/levels') {
      return res(200, { Levels: [1, 2, 3, 4, 5].map((n) => ({ LevelId: `L${n}`, Status: f.completed.includes(n) ? 2 : 1, LevelJsonData: JSON.stringify({ chapter: n }) })) });
    }
    if (key === 'POST /CommunityGoal/attempt/start') {
      // como Funtico: un intento vivo se devuelve tal cual hasta su ExpiresAt
      if (f.live && f.now >= f.expires.get(f.live)) f.live = null;
      if (!f.live) {
        f.live = `aaaaaaaa-0000-0000-0000-00000000000${++f.attempts}`;
        f.expires.set(f.live, f.now + TTL);
      }
      return res(200, { Attempt: { AttemptId: f.live, GoalId: u.searchParams.get('goalId'), ExpiresAt: new Date(f.expires.get(f.live)).toISOString() } });
    }
    if (key === 'POST /CommunityGoal/attempt/complete') {
      const b = JSON.parse(init.body);
      assert.equal(b.Hash, hmacSha256(b.EncryptedData, signKey(PRIVATE)), 'firma con la clave real');
      const p = JSON.parse(decrypt(b.EncryptedData, attemptKey(b.AttemptId, PRIVATE)));
      assert.equal(p.AttemptId, b.AttemptId);
      if (!f.done.has(b.AttemptId) && f.now >= f.expires.get(b.AttemptId)) return res(400, { Error: 'AttemptExpired' });
      if (f.reject.has(b.AttemptId)) return res(400, { Error: 'SomethingNew' });
      if (f.failComplete === 'lost') { f.failComplete = null; apply(p); throw new TypeError('fetch failed'); }
      if (f.failComplete) return res(f.failComplete[0], { Error: f.failComplete[1] });
      return res(200, apply(p));
    }
    return res(404, 'nope');
  };
  function apply(p) {
    if (f.done.has(p.AttemptId)) return { ...f.done.get(p.AttemptId), Replayed: true };
    f.value += p.Contribution; f.mine += p.Contribution; f.live = null;
    const out = { Accepted: p.Contribution, ValueAfter: f.value, Replayed: false, payload: p };
    f.done.set(p.AttemptId, out);
    return out;
  }
  return f;
}

function mk({ env = baseEnv(), f = fakeFuntico(), dataDir = mkdtempSync(join(tmpdir(), 'community-')), log = quiet } = {}) {
  const relay = createFunticoRelay({ env, fetch: f.fetch, dataDir, log });
  const call = async (method, path, body, auth = 'Bearer jwt-player') => {
    const r = await relay({ method, path, headers: auth ? { authorization: auth } : {}, bodyText: body === undefined ? '' : JSON.stringify(body) });
    let parsed = r.body;
    try { parsed = JSON.parse(r.body); } catch { /* texto */ }
    return { status: r.status, body: parsed };
  };
  return { f, dataDir, call, goal: () => call('GET', '/community/goal'), give: (chapter, clues) => call('POST', '/community/contribute', { chapter, clues }) };
}

test('apagado por defecto: 404 y ni una llamada a Funtico', async () => {
  for (const env of [{ ...baseEnv(), FUNTICO_COMMUNITY_ENABLED: undefined }, { ...baseEnv(), FUNTICO_COMMUNITY_CHAIN: '' }]) {
    const s = mk({ env });
    assert.equal((await s.goal()).status, 404);
    assert.equal((await s.give(1, 3)).status, 404);
    assert.equal(s.f.calls.length, 0);
  }
});

test('encendido: las rutas de intentos de Funtico siguen cerradas para el navegador', async () => {
  const s = mk();
  for (const [m, p] of [['POST', '/CommunityGoal/attempt/start'], ['POST', '/CommunityGoal/attempt/complete'], ['GET', '/CommunityGoal/case-files']]) {
    assert.equal((await s.call(m, p)).status, 404, p);
  }
  assert.equal((await s.call('GET', '/community/goal', undefined, null)).status, 401);
});

test('el progreso es el de Funtico', async () => {
  const s = mk({ f: fakeFuntico({ mine: 7 }) });
  assert.deepEqual((await s.goal()).body, { open: true, current: 100, target: 1000, mine: 7 });
});

test('aporta 1 historia + pistas, con tope del capítulo', async () => {
  const s = mk();
  assert.deepEqual((await s.give(1, 3)).body, { open: true, current: 104, target: 1000, mine: 4, added: 4, repeated: false });
  assert.equal((await s.give(2, 999999)).body.added, 1 + CLUE_CAP[2]);
});

test('una sola contribución por jugador y capítulo, también tras reiniciar el servidor', async () => {
  const s = mk();
  await s.give(1, 3);
  const again = await s.give(1, 9);
  assert.deepEqual([again.body.added, again.body.repeated, again.body.mine], [4, true, 4]);
  const restarted = mk({ f: s.f, dataDir: s.dataDir });
  assert.equal((await restarted.give(1, 9)).body.repeated, true);
  assert.equal(s.f.value, 104);
  assert.equal(s.f.attempts, 1);
});

test('dos envíos a la vez cuentan una vez', async () => {
  const s = mk();
  await Promise.all([s.give(1, 2), s.give(1, 2)]);
  assert.equal(s.f.value, 103);
  assert.equal(s.f.attempts, 1);
});

test('caso no completado según Funtico: nada', async () => {
  const s = mk();
  const r = await s.give(3, 5);
  assert.deepEqual([r.status, r.body.error], [409, 'level_not_completed']);
  assert.ok(!s.f.calls.includes('POST /CommunityGoal/attempt/start'));
});

test('objetivo cerrado, o cadena mal configurada: open:false y sin intento', async () => {
  for (const o of [{ status: 'Closed' }, { status: 'Settled' }, { scoring: 'Best' }, { minSeconds: 30 }]) {
    const s = mk({ f: fakeFuntico(o) });
    assert.deepEqual((await s.goal()).body, { open: false }, JSON.stringify(o));
    assert.deepEqual((await s.give(1, 3)).body, { open: false });
    assert.ok(!s.f.calls.includes('POST /CommunityGoal/attempt/start'));
  }
});

test('respuesta perdida: el reintento repite el mismo intento y no suma dos veces', async () => {
  const s = mk();
  s.f.failComplete = 'lost';
  assert.equal((await s.give(1, 3)).status, 502);
  const r = await s.give(1, 8);
  assert.deepEqual([r.status, r.body.added, r.body.mine], [200, 4, 4]);
  assert.equal(s.f.attempts, 1);
});

test('lo que quedó a medias se cierra antes de abrir el capítulo siguiente', async () => {
  const s = mk();
  s.f.failComplete = [503, 'Unknown'];
  assert.equal((await s.give(1, 3)).status, 502);
  assert.equal((await s.give(2, 3)).status, 502);
  assert.equal(s.f.attempts, 1);
  s.f.failComplete = null;
  assert.equal((await s.give(2, 3)).body.mine, 8);
});

test('intento caducado: se descarta y el siguiente envío abre otro', async () => {
  const s = mk();
  s.f.failComplete = [400, 'AttemptExpired'];
  assert.equal((await s.give(1, 3)).status, 502);
  s.f.failComplete = null; s.f.live = null;
  assert.equal((await s.give(1, 3)).body.added, 4);
});

test('intento que Funtico rechaza siempre: al llegar al tope se descarta y el jugador puede seguir, sin contar dos veces', async () => {
  const s = mk();
  s.f.reject.add('aaaaaaaa-0000-0000-0000-000000000001');
  for (let i = 1; i < MAX_REJECTIONS; i++) assert.equal((await s.give(1, 3)).status, 502);
  // reiniciar el servidor no pone la cuenta a cero
  const r = mk({ f: s.f, dataDir: s.dataDir });
  assert.equal((await r.give(1, 3)).status, 502);
  assert.equal(s.f.attempts, 1, 'hasta el tope, siempre el mismo intento');
  // descartado aquí pero vivo en Funtico: `start` devuelve el mismo, en cualquier capítulo, y nada se cuenta
  for (let i = 0; i <= MAX_REJECTIONS; i++) assert.equal((await r.give(2, 0)).status, 502);
  assert.deepEqual([s.f.attempts, s.f.value], [1, 100]);
  s.f.now += TTL; // ExpiresAt
  assert.equal((await r.give(2, 0)).body.added, 1);
  assert.equal(s.f.attempts, 2);
  assert.equal((await r.give(1, 3)).body.added, 4);
  assert.equal((await r.give(1, 3)).body.repeated, true);
  assert.equal(s.f.value, 105);
});

test('red caída, 5xx, sesión caducada, límite de peticiones o respuesta sin Error no son rechazos: el intento se conserva', async () => {
  const s = mk();
  for (const fail of [[503, 'Unknown'], [500, 'Unknown'], [401, 'Unauthorized'], [429, 'TooManyRequests'], [408, 'Timeout'], [403, undefined], [403, 'Forbidden']]) {
    for (let i = 0; i <= MAX_REJECTIONS; i++) {
      s.f.failComplete = fail;
      assert.equal((await s.give(1, 3)).status, fail[0] === 401 ? 401 : 502);
    }
  }
  // se cuenta en Funtico y se pierde la respuesta: repetirlo da el primer resultado
  s.f.failComplete = 'lost';
  assert.equal((await s.give(1, 3)).status, 502);
  assert.equal((await s.give(1, 3)).body.added, 4);
  assert.equal(s.f.attempts, 1);
  assert.equal(s.f.value, 104);
});

test('contado con la respuesta perdida y luego 403 seguidos: no se descarta ni se cuenta dos veces', async () => {
  const s = mk();
  s.f.failComplete = 'lost';
  assert.equal((await s.give(1, 3)).status, 502);
  s.f.failComplete = [403, 'Forbidden'];
  for (let i = 0; i <= MAX_REJECTIONS; i++) assert.equal((await s.give(1, 3)).status, 502);
  s.f.failComplete = null;
  assert.equal((await s.give(1, 3)).body.added, 4);
  assert.deepEqual([s.f.attempts, s.f.value], [1, 104]);
});

test('un 403 con un motivo definitivo conocido sí descarta el intento', async () => {
  const s = mk();
  s.f.failComplete = [403, 'AttemptExpired'];
  assert.equal((await s.give(1, 3)).status, 502);
  s.f.failComplete = null; s.f.now += TTL;
  assert.equal((await s.give(1, 3)).body.added, 4);
  assert.equal(s.f.attempts, 2);
});

test('4xx sin Error de texto: 502 con una línea de log, sin token, usuario ni intento', async () => {
  const lines = [];
  const s = mk({ log: { warn: (...a) => lines.push(a.join(' ')), error: (...a) => lines.push(a.join(' ')) } });
  for (const status of [400, 403]) {
    s.f.failComplete = [status, undefined];
    assert.equal((await s.give(1, 3)).status, 502);
    assert.match(lines.at(-1) ?? '', new RegExp(`${status} sin Error`));
  }
  assert.equal(lines.length, 2);
  assert.doesNotMatch(lines.join(), /jwt-player|4242|aaaaaaaa|priv-/);
});

test('cuerpo: solo {chapter, clues}; la cifra del navegador no existe', async () => {
  const s = mk();
  for (const b of [{}, { chapter: 1 }, { chapter: '1', clues: 1 }, { chapter: 6, clues: 0 }, { chapter: 1, clues: -1 }, { chapter: 1, clues: 1.5 }, { chapter: 1, clues: 1, contribution: 500 }]) {
    assert.equal((await s.call('POST', '/community/contribute', b)).status, 400, JSON.stringify(b));
  }
  assert.equal(s.f.value, 100);
});

test('CLUE_CAP coincide con las notas del diario', () => {
  for (const [n, cap] of Object.entries(CLUE_CAP)) {
    assert.equal(JSON.parse(readFileSync(new URL(`../assets/journal/chapter-${n}.json`, import.meta.url))).notes.length, cap, `capítulo ${n}`);
  }
});

// F12.2 (plan FUNTICO_ADVENTURE): Campaign como invitado y paso de su progreso al jugador sin pisar nada mejor.
// node --experimental-strip-types --test tests/funtico-campaign-guest.test.mjs (en `npm run test:funtico`)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const G = await import('../src/funtico/campaign/progress.ts');
const P = await import('../src/funtico/campaign/progress.ts');

function memStore() {
  const m = new Map();
  return {
    m,
    keys: () => [...m.keys()],
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
const prog = (cases, active = {}) => ({ v: 1, cases, active });

test('invitado = sin token ni mock, o guest=1; guest=0 y mock=1 no', () => {
  assert.equal(G.isGuestSearch(''), true);
  assert.equal(G.isGuestSearch('?qa=1&view=campaign'), true);
  assert.equal(G.isGuestSearch('?token=abc'), false);
  assert.equal(G.isGuestSearch('?token=%20'), true);
  assert.equal(G.isGuestSearch('?mock=1'), false);
  assert.equal(G.isGuestSearch('?mock=1&guest=1'), true);
  assert.equal(G.isGuestSearch('?guest=0'), false);
  assert.equal(G.campaignUserId(true, 42), 'guest');
  assert.equal(G.campaignUserId(false, 42), 42);
  assert.equal(P.campaignKey(G.GUEST_ID, 'progress'), 'adrian_adventure_funtico_campaign_guest_progress');
});

test('el invitado solo abre GUEST_CASES', () => {
  assert.equal(G.guestCaseState('open', 1), 'open');
  assert.equal(G.guestCaseState('open', 2), 'locked');
  assert.equal(G.guestCaseState('soon', 2), 'soon');
});

test('mergeProgress: gana lo mejor de cada expediente', () => {
  const a = prog({ 1: { stars: 3, bestTimeS: 400, completions: 2 }, 2: { stars: 2, bestTimeS: null, completions: 1 } }, { ape_costume: true });
  const b = prog({ 1: { stars: 1, bestTimeS: 350, completions: 1 }, 3: { stars: 1, bestTimeS: 900, completions: 1 } });
  const m = G.mergeProgress(a, b);
  assert.deepEqual(m.cases['1'], { stars: 3, bestTimeS: 350, completions: 2 });
  assert.deepEqual(m.cases['2'], { stars: 2, bestTimeS: null, completions: 1 });
  assert.deepEqual(m.cases['3'], { stars: 1, bestTimeS: 900, completions: 1 });
  assert.deepEqual(m.active, { ape_costume: true });
  assert.deepEqual(G.mergeProgress(P.emptyProgress(), prog({ 1: { stars: 2, bestTimeS: 1, completions: 1 } }, { phone_theme: true })).active, { phone_theme: true });
});

test('migrateGuest: pasa progreso y partida, borra al invitado', () => {
  const s = memStore();
  P.saveProgressTo(s, 'guest', prog({ 1: { stars: 2, bestTimeS: 500, completions: 1 } }));
  s.setItem(P.campaignKey('guest', 'ch1_save'), 'G');
  s.setItem(P.campaignKey('guest', 'ch1_metrics'), 'GM');
  const r = G.migrateGuest(s, 77, s.keys());
  assert.equal(r.migrated, true);
  assert.deepEqual(r.copiedSaves, [1]);
  assert.deepEqual(P.loadProgress(s, 77).cases['1'], { stars: 2, bestTimeS: 500, completions: 1 });
  assert.equal(s.getItem(P.campaignKey(77, 'ch1_save')), 'G');
  assert.equal(s.getItem(P.campaignKey(77, 'ch1_metrics')), 'GM');
  assert.deepEqual(s.keys().filter((k) => k.includes('_guest_')), []);
  assert.equal(G.migrateGuest(s, 77, s.keys()).migrated, false, 'segunda vez: nada');
});

test('migrateGuest: no pisa un progreso ni una partida mejores del jugador', () => {
  const s = memStore();
  P.saveProgressTo(s, 77, prog({ 1: { stars: 3, bestTimeS: 400, completions: 2 }, 2: { stars: 2, bestTimeS: 700, completions: 1 } }));
  s.setItem(P.campaignKey(77, 'ch1_save'), 'MINE');
  P.saveProgressTo(s, 'guest', prog({ 1: { stars: 1, bestTimeS: 900, completions: 1 } }));
  s.setItem(P.campaignKey('guest', 'ch1_save'), 'G');
  s.setItem(P.campaignKey('guest', 'ch1_metrics'), 'GM');
  const r = G.migrateGuest(s, 77, s.keys());
  assert.equal(r.migrated, true);
  assert.deepEqual(r.copiedSaves, []);
  const p = P.loadProgress(s, 77);
  assert.deepEqual(p.cases['1'], { stars: 3, bestTimeS: 400, completions: 2 });
  assert.deepEqual(p.cases['2'], { stars: 2, bestTimeS: 700, completions: 1 });
  assert.equal(s.getItem(P.campaignKey(77, 'ch1_save')), 'MINE');
  assert.equal(s.getItem(P.campaignKey(77, 'ch1_metrics')), null);
  assert.deepEqual(s.keys().filter((k) => k.includes('_guest_')), []);
});

test('migrateGuest: la compra de pista sin confirmar del jugador sobrevive a la copia', () => {
  const pending = { id: 'compra-1', productId: 'hint', price: 10 };
  const guestLedger = { v: 1, freeUsed: true, paid: 0, given: ['g:1'], pending: null };
  for (const raw of [JSON.stringify(guestLedger), '{roto']) {
    const s = memStore();
    s.setItem(P.campaignKey(77, 'ch1_hints'), JSON.stringify({ v: 1, freeUsed: true, paid: 1, given: ['p:1', 'p:2'], pending }));
    s.setItem(P.campaignKey('guest', 'ch1_save'), 'G');
    s.setItem(P.campaignKey('guest', 'ch1_hints'), raw);
    assert.deepEqual(G.migrateGuest(s, 77, s.keys()).copiedSaves, [1]);
    const led = JSON.parse(s.getItem(P.campaignKey(77, 'ch1_hints')));
    assert.deepEqual(led.pending, pending);
    if (raw !== '{roto') assert.deepEqual(led, { ...guestLedger, pending }); // lo demás, de la partida copiada
  }
  // Sin compra pendiente se copia tal cual
  const s = memStore();
  s.setItem(P.campaignKey('guest', 'ch1_save'), 'G');
  s.setItem(P.campaignKey('guest', 'ch1_hints'), JSON.stringify(guestLedger));
  G.migrateGuest(s, 77, s.keys());
  assert.equal(s.getItem(P.campaignKey(77, 'ch1_hints')), JSON.stringify(guestLedger));
});

test('migrateGuest: sin jugador, como invitado o sin invitado no hace nada', () => {
  const s = memStore();
  P.saveProgressTo(s, 'guest', prog({ 1: { stars: 1, bestTimeS: 9, completions: 1 } }));
  assert.equal(G.migrateGuest(s, null, s.keys()).migrated, false);
  assert.equal(G.migrateGuest(s, 'guest', s.keys()).migrated, false);
  assert.ok(s.getItem(P.campaignKey('guest', 'progress')));
  const t = memStore();
  assert.equal(G.migrateGuest(t, 5, t.keys()).migrated, false);
  assert.equal(t.keys().length, 0);
});

test('migrateGuest: si no se puede guardar al jugador, el invitado se conserva', () => {
  const s = memStore();
  P.saveProgressTo(s, 'guest', prog({ 1: { stars: 1, bestTimeS: 9, completions: 1 } }));
  const ro = { ...s, setItem: () => { throw new Error('quota'); } };
  assert.equal(G.migrateGuest(ro, 5, s.keys()).migrated, false);
  assert.ok(s.getItem(P.campaignKey('guest', 'progress')));
});

test('migrateGuest: caso M5, la copia de un capítulo falla: no se borra nada suyo y se reintenta en la carga siguiente', () => {
  const pending = { id: 'compra-1', productId: 'hint', price: 10 };
  const own = JSON.stringify({ v: 1, freeUsed: true, paid: 1, given: ['p:1', 'p:2'], pending });
  const guestLedger = { v: 1, freeUsed: true, paid: 0, given: ['g:1'], pending: null };
  for (const bad of ['save', 'metrics', 'hints']) {
    const s = memStore();
    P.saveProgressTo(s, 'guest', prog({ 1: { stars: 2, bestTimeS: 500, completions: 1 } }));
    s.setItem(P.campaignKey(77, 'ch1_hints'), own);
    const group = { ch1_save: 'G', ch1_metrics: 'GM', ch1_hints: JSON.stringify(guestLedger) };
    for (const [k, v] of Object.entries(group)) s.setItem(P.campaignKey('guest', k), v);
    s.setItem(P.campaignKey('guest', 'ch2_save'), 'G2');
    const full = { ...s, setItem: (k, v) => { if (k === P.campaignKey(77, `ch1_${bad}`) && v !== own) throw new Error('quota'); s.setItem(k, v); } };
    const r = G.migrateGuest(full, 77, s.keys());
    assert.deepEqual([r.copiedSaves, r.failedSaves], [[2], [1]], bad);
    for (const [k, v] of Object.entries(group)) assert.equal(s.getItem(P.campaignKey('guest', k)), v, `${bad}: ${k} del invitado sigue`);
    // Ni a medias en el jugador (con `ch1_save` puesta, la carga siguiente la tomaría por suya)
    assert.equal(s.getItem(P.campaignKey(77, 'ch1_save')), null, bad);
    assert.equal(s.getItem(P.campaignKey(77, 'ch1_metrics')), null, bad);
    assert.equal(s.getItem(P.campaignKey(77, 'ch1_hints')), own, bad);
    // El capítulo copiado se limpia como siempre
    assert.equal(s.getItem(P.campaignKey(77, 'ch2_save')), 'G2');
    assert.equal(s.getItem(P.campaignKey('guest', 'ch2_save')), null);
    const again = G.migrateGuest(s, 77, s.keys());
    assert.deepEqual([again.copiedSaves, again.failedSaves], [[1], []], bad);
    assert.equal(s.getItem(P.campaignKey(77, 'ch1_save')), 'G');
    assert.equal(s.getItem(P.campaignKey(77, 'ch1_metrics')), 'GM');
    assert.deepEqual(JSON.parse(s.getItem(P.campaignKey(77, 'ch1_hints'))), { ...guestLedger, pending });
    assert.deepEqual(s.keys().filter((k) => k.includes('_guest_')), [], bad);
  }
});

// ─── Almacén con cuota real: cuenta los caracteres de claves y valores, como localStorage ───

const CAP = 100_000;
function quotaStore() {
  const s = memStore();
  const used = () => [...s.m].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const q = {
    ...s,
    used,
    setItem(k, v) {
      const old = s.m.has(k) ? k.length + s.m.get(k).length : 0;
      if (used() - old + k.length + v.length > CAP) throw new Error('QuotaExceededError');
      s.setItem(k, v);
    },
    /** Rellena con datos de otro hasta dejar `free` caracteres libres. */
    fill(free) { q.setItem('otra', ''); q.setItem('otra', 'x'.repeat(CAP - used() - free)); },
    snapshot: () => Object.fromEntries([...s.m].sort()),
  };
  return q;
}
const canSave = (s, user, n) => { try { P.chapterSaveStore(s, user, 1).setItem('adrian_adventure_save', 'J'.repeat(n)); return true; } catch { return false; } };
const HINTS = JSON.stringify({ v: 1, freeUsed: true, paid: 0, given: ['g:1'], pending: null });
/** Invitado con el capítulo 1 terminado una vez y otra partida en curso de ~7.000 caracteres. */
function fullGuest(free) {
  const s = quotaStore();
  P.saveProgressTo(s, 'guest', prog({ 1: { stars: 2, bestTimeS: 500, completions: 1 } }));
  s.setItem(P.campaignKey('guest', 'ch1_save'), 'G'.repeat(6000));
  s.setItem(P.campaignKey('guest', 'ch1_metrics'), 'm'.repeat(800));
  s.setItem(P.campaignKey('guest', 'ch1_hints'), HINTS);
  s.fill(free);
  return s;
}

test('migrateGuest con el almacén casi lleno: la partida pasa entera a la primera y el jugador puede guardar', () => {
  for (const free of [20, 500, 3000]) {
    const s = fullGuest(free);
    const r = G.migrateGuest(s, 77, s.keys());
    assert.deepEqual([r.migrated, r.copiedSaves, r.failedSaves], [true, [1], []], `libres ${free}`);
    assert.equal(s.getItem(P.campaignKey(77, 'ch1_save')), 'G'.repeat(6000));
    assert.equal(s.getItem(P.campaignKey(77, 'ch1_metrics')), 'm'.repeat(800));
    assert.equal(s.getItem(P.campaignKey(77, 'ch1_hints')), HINTS);
    assert.equal(P.loadProgress(s, 77).cases['1'].stars, 2);
    assert.deepEqual(s.keys().filter((k) => k.includes('_guest_')), []);
    assert.equal(r.removed.length, 4);
    for (const n of [2000, 4000, 6000]) assert.ok(canSave(s, 77, n), `libres ${free}: guardar ${n}`);
  }
});

test('migrateGuest: si ni moviendo cabe (clave del jugador más larga), invitado y jugador quedan como estaban', () => {
  const long = '123456789012345'; // 10 caracteres más que «guest» por clave
  for (const free of [0, 5, 10, 25, 39]) { // hacen falta 40: cuatro claves
    const s = fullGuest(free);
    const before = s.snapshot();
    const r = G.migrateGuest(s, long, s.keys());
    assert.deepEqual([r.copiedSaves, r.removed], [[], []], `libres ${free}`);
    assert.deepEqual(s.snapshot(), before, `libres ${free}`);
    s.fill(40); // se hace sitio: pasa en la carga siguiente
    assert.deepEqual(G.migrateGuest(s, long, s.keys()).copiedSaves, [1]);
    assert.deepEqual(s.keys().filter((k) => k.includes('_guest_')), []);
  }
});

test('migrateGuest: tras un paso fallido, la partida del invitado pasa igual aunque el jugador termine el capítulo', () => {
  for (const finishes of [true, false]) {
    const s = memStore();
    P.saveProgressTo(s, 'guest', prog({ 1: { stars: 2, bestTimeS: 500, completions: 1 } }));
    s.setItem(P.campaignKey('guest', 'ch1_save'), 'G');
    const full = { ...s, setItem: (k, v) => { if (k === P.campaignKey(77, 'ch1_save')) throw new Error('quota'); s.setItem(k, v); } };
    assert.deepEqual(G.migrateGuest(full, 77, s.keys()).failedSaves, [1]);
    if (finishes) P.saveProgressTo(s, 77, P.recordResult(P.loadProgress(s, 77), 1, 3, 400).progress);
    const r = G.migrateGuest(s, 77, s.keys());
    // Nunca se borra sin copiarla: si no la quiere, empieza de nuevo
    assert.deepEqual(r.copiedSaves, [1]);
    assert.equal(s.getItem(P.campaignKey(77, 'ch1_save')), 'G');
    assert.deepEqual(P.loadProgress(s, 77).cases['1'], finishes ? { stars: 3, bestTimeS: 400, completions: 2 } : { stars: 2, bestTimeS: 500, completions: 1 });
    assert.deepEqual(s.keys().filter((k) => k.includes('_guest_')), []);
  }
});

test('migrateGuest: quien ya terminó el capítulo con su cuenta y lo rejuega como invitado no pierde esa partida', () => {
  const s = memStore();
  P.saveProgressTo(s, 77, prog({ 1: { stars: 3, bestTimeS: 400, completions: 1 } }));
  s.setItem(P.campaignKey('guest', 'ch1_save'), 'G');
  assert.deepEqual(G.migrateGuest(s, 77, s.keys()).copiedSaves, [1]);
  assert.equal(s.getItem(P.campaignKey(77, 'ch1_save')), 'G');
  assert.deepEqual(P.loadProgress(s, 77).cases['1'], { stars: 3, bestTimeS: 400, completions: 1 });
});

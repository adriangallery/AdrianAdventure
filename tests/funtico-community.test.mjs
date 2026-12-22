// F12.11: objetivo de comunidad en el cliente (src/funtico/campaign/community.js y el puente).  npm run test:funtico
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const C = await import('../src/funtico/campaign/community.js');
const B = await import('../src/funtico/FunticoBridge.ts');

const kv = () => { const d = {}; return { getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; } }; };

test('apagado por defecto; nunca invitado; en simulado solo con ?qa (ninguna cifra inventada)', () => {
  const on = (o) => C.communityOn({ flag: undefined, mode: 'live', guest: false, search: '?token=x', ...o });
  for (const flag of [undefined, '', '0', 'false', null]) assert.equal(on({ flag }), false, String(flag));
  assert.equal(on({ flag: '1' }), true);
  assert.equal(on({ flag: '1', guest: true }), false);
  assert.equal(on({ flag: '1', mode: 'mock', search: '?mock=1' }), false);
  assert.equal(on({ mode: 'mock', search: '?mock=1&qa=1&community=1' }), true);
  assert.equal(C.qaCommunity('?token=x&qa=1&community=1'), null);
});

test('respuesta del servidor: cerrado o forma rara = nada', () => {
  assert.deepEqual(C.parseCommunity({ open: true, current: 4, target: 10, mine: 2 }), { current: 4, target: 10, mine: 2 });
  assert.equal(C.parseCommunity({ open: true, current: 4, target: 10, mine: 4, added: 4, repeated: false }).added, 4);
  assert.equal(C.parseCommunity({ open: true, current: 4, target: 10, mine: 4, added: 4, repeated: true }).added, undefined);
  for (const b of [null, {}, { open: false }, { open: true }, { open: true, current: -1, target: 10, mine: 0 }, { open: true, current: 1, target: 0, mine: 0 }, { open: true, current: '1', target: 10, mine: 0 }]) {
    assert.equal(C.parseCommunity(b), null, JSON.stringify(b));
  }
});

test('pistas: notas de ESE capítulo que están apuntadas', () => {
  assert.equal(C.cluesFound(['a', 'b', 'c'], ['b', 'c', 'z', 'c']), 2);
  assert.equal(C.cluesFound([], ['a']), 0);
});

test('puente simulado: una vez por capítulo; cerrado y sin ?qa no dan nada', async () => {
  const mk = async (search) => { const b = B.createBridge({ search, storage: kv() }); await b.init(); return b; };
  const b = await mk('?mock=1&qa=1&community=1');
  assert.equal((await b.contributeCommunity(1, 3)).value.added, 4);
  assert.equal((await b.contributeCommunity(1, 9)).value.added, undefined);
  assert.equal((await b.getCommunityGoal()).value.mine, 4);
  for (const q of ['?mock=1', '?mock=1&qa=1&community=closed']) assert.equal((await (await mk(q)).contributeCommunity(1, 3)).value, null, q);
  assert.equal((await (await mk('?mock=1&qa=1&community=fail')).getCommunityGoal()).ok, false);
});

test('textos en en/es/ja con los mismos huecos', () => {
  for (const lang of ['en', 'es', 'ja']) {
    const s = JSON.parse(readFileSync(new URL(`../src/funtico/i18n/locales/${lang}.json`, import.meta.url)));
    assert.match(s['community.goal'], /\{current\}.*\{target\}/, lang);
    assert.match(s['community.mine'], /\{mine\}/, lang);
    assert.match(s['community.mineAdded'], /\{mine\}.*\{n\}/, lang);
  }
});

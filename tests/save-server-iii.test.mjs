// Perfil de ZEROadventure III en el save-server. Node puro: node --test tests/save-server-iii.test.mjs (va en `npm run test:server`)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIiiSaves, parseProfile, MAX_BODY_BYTES } from '../save-server/iii.js';
import { createRateLimiter } from '../save-server/telemetry.js';

const A = '0x' + 'ab'.repeat(20), B = '0x' + 'cd'.repeat(20), NOW = 1_800_000_000_000;
const setup = (extra = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'iii-')), dir = join(root, 'iii');
  // firma válida = '0xaa' y solo para A
  const verify = async ({ address, message, signature }) => signature === '0xaa' && address === A && message === `ZEROadventure-auth:${A}:${NOW}`;
  const h = createIiiSaves({ dir, verify, now: () => NOW, ...extra });
  const call = (method, body, o = {}) => h({ method, address: A, signature: '0xaa', timestamp: NOW, ip: '1', bodyText: body === undefined ? '' : JSON.stringify(body), ...o });
  return { root, dir, call, end: () => rmSync(root, { recursive: true, force: true }) };
};
const data = { story: { room: 's4', coins: 12 }, meta: { best: 900 }, hat: 'tiger' };

test('guardar, leer y borrar; la ficha queda en su subdirectorio', async () => {
  const t = setup();
  assert.deepEqual((await t.call('GET')).body, { rev: 0, savedAt: null, data: null });
  assert.equal((await t.call('POST', { rev: 0, data })).body.rev, 1);
  const g = await t.call('GET');
  assert.deepEqual(g.body, { rev: 1, savedAt: NOW, data });
  assert.deepEqual(readdirSync(t.dir), [`${A}.json`]);
  assert.deepEqual(readdirSync(t.root), ['iii']);
  assert.equal((await t.call('DELETE')).status, 200);
  assert.equal(existsSync(join(t.dir, `${A}.json`)), false);
  t.end();
});

test('sin firma válida de ESA wallet no se lee, ni se guarda, ni se borra', async () => {
  const t = setup();
  await t.call('POST', { rev: 0, data });
  for (const o of [{ signature: undefined }, { signature: '0xbb' }, { timestamp: NOW - 25 * 3600e3 }, { address: B }]) {
    for (const m of ['GET', 'POST', 'DELETE']) assert.equal((await t.call(m, { rev: 1, data }, o)).status, 401, m + JSON.stringify(o));
  }
  assert.equal((await t.call('GET')).body.rev, 1);
  for (const address of ['', '../x', A + '0', null]) assert.equal((await t.call('GET', undefined, { address })).status, 400);
  t.end();
});

test('dos dispositivos: el segundo recibe 409 con la ficha actual y no la pisa', async () => {
  const t = setup();
  await t.call('POST', { rev: 0, data });
  const r = await t.call('POST', { rev: 0, data: { story: { room: 'lab' } } });
  assert.equal(r.status, 409);
  assert.equal(r.body.rev, 1);
  assert.deepEqual(r.body.data, data);
  assert.deepEqual((await t.call('GET')).body.data, data);
  assert.equal((await t.call('POST', { rev: 1, data: { story: { room: 'lab' } } })).body.rev, 2);
  t.end();
});

test('cuerpo: tipos, partes desconocidas y tamaño', async () => {
  for (const bad of ['{', '[]', '{}', '{"rev":0,"data":[]}', '{"rev":-1,"data":{}}', '{"rev":"0","data":{}}', '{"rev":0,"data":{"story":[]}}', '{"rev":0,"data":{"hat":{}}}']) {
    assert.equal(parseProfile(bad).ok, false, bad);
  }
  assert.deepEqual(parseProfile('{"rev":0,"data":{"meta":{"xp":1},"story":null,"otra":1}}').data, { meta: { xp: 1 } });
  const t = setup();
  assert.equal((await t.call('POST', { rev: 0, data: { story: { x: 'a'.repeat(MAX_BODY_BYTES) } } })).status, 413);
  assert.equal(existsSync(t.dir), false);
  t.end();
});

test('límite de ritmo por IP, antes de mirar la firma', async () => {
  const t = setup({ limit: createRateLimiter({ max: 2 }) });
  await t.call('GET'); await t.call('GET');
  assert.equal((await t.call('GET')).status, 429);
  assert.equal((await t.call('GET', undefined, { ip: '2' })).status, 200);
  t.end();
});

test('un temporal a medias de un corte no estorba', async () => {
  const t = setup();
  await t.call('POST', { rev: 0, data });
  writeFileSync(join(t.dir, `${A}.json.tmp`), '{"a');
  assert.equal((await t.call('GET')).body.rev, 1);
  assert.equal((await t.call('POST', { rev: 1, data })).body.rev, 2);
  t.end();
});

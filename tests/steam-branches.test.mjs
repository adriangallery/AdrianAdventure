// S1b (plan STEAM): en el build de Steam (`__IS_STEAM__`) las ramas de holder van por su sustituto `steam` (o por `else`),
// sin mirar ninguna cartera; `ifSteam` elige su rama; las opciones de diálogo con `gate` se abren con `steamWhen`.
// Se simula el define poniendo `globalThis.__IS_STEAM__` antes de cargar el módulo (con `?steam`: instancia aparte).
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__IS_STEAM__ = true;
const { ScriptEngine } = await import('../src/systems/ScriptEngine.ts?steam');
const { DialogueSystem } = await import('../src/systems/DialogueSystem.ts?steam');

function makeCtx() {
  let state = { flags: {}, inventory: [], visited: [], achievements: [] };
  let gatingCalls = 0;
  const ctx = {
    getState: () => state,
    setState: (fn) => { state = fn(state); },
    say: async () => {},
    checkGating: async () => { gatingCalls++; return true; },
    isWalletConnected: () => true,
    inventory: { hasItem: () => false, addItem() {}, removeItem() {} },
  };
  return { ctx, flags: () => state.flags, gatingCalls: () => gatingCalls };
}
const set = (flag) => ({ op: 'setFlag', flag, value: true });

test('web3Require en Steam: rama steam sin consultar la cartera', async () => {
  const { ctx, flags, gatingCalls } = makeCtx();
  await new ScriptEngine(ctx).execute([{ op: 'web3Require', rule: { type: 'ZERO_BALANCE' }, then: [set('t')], else: [set('e')], steam: [set('s')] }]);
  assert.deepEqual(flags(), { s: true });
  assert.equal(gatingCalls(), 0);
});

test('web3Require en Steam sin rama steam: va por else', async () => {
  const { ctx, flags } = makeCtx();
  await new ScriptEngine(ctx).execute([{ op: 'web3Require', rule: { type: 'ERC721' }, then: [set('t')], else: [set('e')] }]);
  assert.deepEqual(flags(), { e: true });
});

test('ifWalletConnected en Steam: steam, o else', async () => {
  const { ctx, flags } = makeCtx();
  const eng = new ScriptEngine(ctx);
  await eng.execute([{ op: 'ifWalletConnected', then: [set('t')], else: [set('e')], steam: [set('s')] }]);
  await eng.execute([{ op: 'ifWalletConnected', then: [set('t2')], else: [set('e2')] }]);
  assert.deepEqual(flags(), { s: true, e2: true });
});

test('ifSteam en Steam: then', async () => {
  const { ctx, flags } = makeCtx();
  await new ScriptEngine(ctx).execute([{ op: 'ifSteam', then: [set('t')], else: [set('e')] }]);
  assert.deepEqual(flags(), { t: true });
});

test('opción con gate en Steam: abierta solo con steamWhen cumplido', async () => {
  const flags = {};
  const ds = new DialogueSystem({ getFlag: (f) => !!flags[f], checkGating: async () => true });
  const gate = { type: 'ERC721', contract: '0x0', minBalance: 1 };
  const choices = [{ text: 'VIP', next: 'a', gate, steamWhen: 'has_vip_floppy' }, { text: 'Holder', next: 'a', gate }];
  // resolveChoices es privada en TS; aquí se llama directa (JS)
  const list = async () => (await ds.resolveChoices('t', 'a', choices)).map((c) => [c.choice.text, c.enabled]);
  assert.deepEqual(await list(), [['VIP', false], ['Holder', false]]);
  flags.has_vip_floppy = true;
  assert.deepEqual(await list(), [['VIP', true], ['Holder', false]]);
});

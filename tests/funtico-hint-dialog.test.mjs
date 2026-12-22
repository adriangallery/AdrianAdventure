// F12.13a (plan FUNTICO_ADVENTURE): cerrar la ventana de pistas mientras espera (campaign/hintDialog.ts, pixelDialog.ts),
// con un DOM mínimo.  npm run test:funtico
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

/** Las dos ventanas, empaquetadas con un Phaser de mentira (como en funtico-gates.test.mjs). */
const root = new URL('..', import.meta.url).pathname;
const out = await build({
  stdin: {
    contents: `export { HintDialog } from './src/funtico/campaign/hintDialog';
      export { GateDialog } from './src/funtico/campaign/gateDialog';
      export { t } from './src/funtico/i18n';`,
    resolveDir: root, loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', logLevel: 'error', alias: { '@': `${root}src` },
  define: { 'import.meta.env': '{}' }, loader: { '.woff2': 'empty', '.png': 'empty' },
  plugins: [{
    name: 'phaser', setup(b) {
      b.onResolve({ filter: /^phaser$/ }, () => ({ path: 'phaser', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'const P = new Proxy(function () {}, { get: (_t, k) => (k === "prototype" ? {} : k === Symbol.toPrimitive ? () => 0 : P), apply: () => P }); module.exports = P;' }));
    },
  }],
});

const keys = new Map();
class El {
  dataset = {}; style = {}; children = []; on = {};
  setAttribute() {}
  focus() {}
  remove() { document.body.children = document.body.children.filter((x) => x !== this); }
  appendChild(x) { this.children.push(x); return x; }
  replaceChildren(...x) { this.children = x; }
  addEventListener(k, f) { this.on[k] = f; }
  find(id) { return this.dataset.id === id ? this : this.children.map((c) => c.find(id)).find(Boolean); }
}
globalThis.document = { body: new El(), createElement: () => new El(), documentElement: new El() };
globalThis.window = { addEventListener: (k, f) => keys.set(k, f), removeEventListener: (k) => keys.delete(k) };
const { HintDialog, GateDialog, t } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
const find = (id) => document.body.find(id);
const click = (id, at = performance.now() + 1000) => find(id).on.click({ timeStamp: at });

test('comprando: se puede cerrar con el botón o con Escape, y dice qué pasa con la pista', () => {
  const d = new HintDialog();
  let n = 0;
  d.busy('buying', () => n++);
  assert.equal(find('hint-message').textContent, t('hint.buying'));
  click('hint-cancel', performance.now());
  assert.equal(n, 0, 'el segundo toque de un doble toque en «comprar» no cierra');
  click('hint-cancel');
  click('hint-cancel');
  assert.equal(n, 1);
  d.busy('balance', () => n++);
  assert.equal(find('hint-message').textContent, t('hint.busy'));
  keys.get('keydown')({ type: 'keydown', key: 'Escape', stopPropagation() {} });
  assert.equal(n, 2);
  d.close();
  assert.equal(document.body.children.length, 0);
});

test('la ventana de los expedientes (F12.9) sigue sin botón mientras espera', () => {
  const d = new GateDialog();
  d.busy(3);
  assert.ok(find('gate-message'));
  assert.equal(find('gate-cancel'), undefined);
  d.close();
});

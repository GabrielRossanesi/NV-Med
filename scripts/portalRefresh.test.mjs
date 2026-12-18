import assert from 'node:assert/strict';
import test from 'node:test';
import { watchPortalUpdates } from '../src/lib/portalRefresh.ts';

function setup(t, visibilityState = 'visible') {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const page = Object.assign(new EventTarget(), { visibilityState });
  const browser = new EventTarget();
  const load = t.mock.fn(async () => {});
  const stop = watchPortalUpdates(load, page, browser);
  t.after(stop);
  return { page, browser, load, stop };
}

test('Portal atualiza ao abrir e a cada minuto enquanto visível', async t => {
  const { load, page, browser } = setup(t);
  assert.equal(load.mock.callCount(), 1);
  await Promise.resolve();
  t.mock.timers.tick(59_999);
  assert.equal(load.mock.callCount(), 1);
  t.mock.timers.tick(1);
  assert.equal(load.mock.callCount(), 2);
  await Promise.resolve();
  page.visibilityState = 'hidden';
  page.dispatchEvent(new Event('visibilitychange'));
  browser.dispatchEvent(new Event('online'));
  t.mock.timers.tick(120_000);
  assert.equal(load.mock.callCount(), 2);
});

test('Portal retoma na volta à página, no foco e na reconexão sem sobrepor consultas', async t => {
  const { load, page, browser } = setup(t, 'hidden');
  assert.equal(load.mock.callCount(), 0);
  page.visibilityState = 'visible';
  page.dispatchEvent(new Event('visibilitychange'));
  browser.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(60_000);
  assert.equal(load.mock.callCount(), 1);
  await Promise.resolve();
  browser.dispatchEvent(new Event('focus'));
  assert.equal(load.mock.callCount(), 2);
  await Promise.resolve();
  browser.dispatchEvent(new Event('online'));
  assert.equal(load.mock.callCount(), 3);
});

test('Sair da visualização aborta a consulta e remove a atualização automática', async t => {
  const { load, page, browser, stop } = setup(t);
  const [signal] = load.mock.calls[0].arguments;
  assert.equal(signal.aborted, false);
  stop();
  assert.equal(signal.aborted, true);
  await Promise.resolve();
  page.dispatchEvent(new Event('visibilitychange'));
  browser.dispatchEvent(new Event('focus'));
  browser.dispatchEvent(new Event('online'));
  t.mock.timers.tick(60_000);
  assert.equal(load.mock.callCount(), 1);
});

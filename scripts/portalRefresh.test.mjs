import assert from 'node:assert/strict';
import test from 'node:test';
import { subscribePortalChanges, watchPortalUpdates } from '../src/lib/portalRefresh.ts';

function setup(t, visibilityState = 'visible') {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const page = Object.assign(new EventTarget(), { visibilityState });
  const browser = new EventTarget();
  const load = t.mock.fn(async () => {});
  const updates = new EventTarget();
  const stop = watchPortalUpdates(load, updates, page, browser);
  t.after(stop);
  return { page, browser, load, stop, updates };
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

test('Avisos durante uma consulta geram uma única releitura, sem aguardar o próximo minuto', async t => {
  const { updates, load, stop } = setup(t);
  updates.dispatchEvent(new Event('change'));
  updates.dispatchEvent(new Event('change'));
  assert.equal(load.mock.callCount(), 1);
  await Promise.resolve();
  assert.equal(load.mock.callCount(), 2);
  updates.dispatchEvent(new Event('change'));
  stop();
  await Promise.resolve();
  updates.dispatchEvent(new Event('change'));
  assert.equal(load.mock.callCount(), 2);
});

test('Somente empresas aprovadas recebem canais privados, com reconciliação e limpeza', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const updates = new EventTarget();
  const changed = t.mock.fn();
  updates.addEventListener('change', changed);
  const channels = [];
  const client = {
    realtime: { setAuth: t.mock.fn(async () => {}) },
    channel(topic, options) {
      const channel = {
        topic, options,
        on(type, filter, handler) {
          Object.assign(this, { type, filter, handler });
          return this;
        },
        subscribe(status) { this.status = status; },
      };
      channels.push(channel);
      return channel;
    },
    removeChannel: t.mock.fn(),
  };
  const stop = subscribePortalChanges(client, [
    { status: 'approved', organization_id: 'a' }, { status: 'approved', organization_id: 'a' },
    { status: 'pending', organization_id: 'b' }, { status: 'approved', organization_id: 'c' },
  ], updates);
  assert.equal(client.realtime.setAuth.mock.callCount(), 1);
  await Promise.resolve();
  assert.deepEqual(channels.map(c => c.topic), ['nv-portal:a', 'nv-portal:c']);
  for (const channel of channels) {
    assert.equal(channel.options.config.private, true);
    assert.equal(channel.type, 'broadcast');
    assert.deepEqual(channel.filter, { event: 'changed' });
    channel.status('SUBSCRIBED');
  }
  t.mock.timers.tick(120);
  assert.equal(changed.mock.callCount(), 1);
  channels[0].handler();
  channels[1].handler();
  t.mock.timers.tick(120);
  assert.equal(changed.mock.callCount(), 2);
  channels[0].status('SUBSCRIBED');
  t.mock.timers.tick(120);
  assert.equal(changed.mock.callCount(), 3);
  channels[0].handler();
  stop();
  channels[1].handler();
  t.mock.timers.tick(120);
  assert.equal(changed.mock.callCount(), 3);
  assert.equal(client.removeChannel.mock.callCount(), 2);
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceStaffUpdates, initialStaffUpdates, staffAreas, subscribeStaffChanges } from '../src/lib/staffRealtime.ts';

async function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const browser = new EventTarget();
  const notify = t.mock.fn();
  const handlers = new Map();
  const channel = {
    on(type, { event }, handle) {
      assert.equal(type, 'broadcast');
      handlers.set(event, handle);
      return this;
    },
    subscribe(handle) { this.status = handle; },
  };
  const client = {
    realtime: { setAuth: t.mock.fn(async () => {}) },
    channel: t.mock.fn(() => channel),
    removeChannel: t.mock.fn(),
  };
  const stop = subscribeStaffChanges(client, 'test', notify, page, browser);
  await Promise.resolve();
  return { page, browser, notify, handlers, channel, client, stop };
}

test('Painel usa um único canal privado e agrupa os avisos da mesma decisão', async t => {
  const { client, channel, handlers, notify, stop } = await setup(t);
  assert.equal(client.realtime.setAuth.mock.callCount(), 1);
  assert.equal(client.channel.mock.callCount(), 1);
  assert.deepEqual(client.channel.mock.calls[0].arguments, ['nv-staff:test', { config: { private: true } }]);
  channel.status('SUBSCRIBED');
  t.mock.timers.tick(120);
  assert.deepEqual(notify.mock.calls[0].arguments[0], staffAreas);
  handlers.get('queue')();
  handlers.get('schedule')();
  handlers.get('queue')();
  t.mock.timers.tick(120);
  assert.equal(notify.mock.callCount(), 2);
  assert.deepEqual(notify.mock.calls[1].arguments[0], ['queue', 'schedule']);
  stop();
  assert.equal(client.removeChannel.mock.callCount(), 1);
});

test('Candidatura isolada não invalida a escala, o diretório nem os documentos', () => {
  const next = advanceStaffUpdates(initialStaffUpdates, ['queue', 'queue']);
  assert.deepEqual(next, { ...initialStaffUpdates, queue: 1 });
  assert.equal(initialStaffUpdates.queue, 0);
});

test('Painel recupera alterações após ocultação e desconexão e descarta callbacks antigos', async t => {
  const { page, browser, channel, handlers, notify, stop } = await setup(t);
  page.visibilityState = 'hidden';
  channel.status('SUBSCRIBED');
  handlers.get('directory')();
  t.mock.timers.tick(60_120);
  assert.equal(notify.mock.callCount(), 0);
  page.visibilityState = 'visible';
  page.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(120);
  assert.equal(notify.mock.callCount(), 1);
  t.mock.timers.tick(60_000);
  assert.equal(notify.mock.callCount(), 1);
  channel.status('CHANNEL_ERROR');
  t.mock.timers.tick(60_000);
  t.mock.timers.tick(120);
  assert.equal(notify.mock.callCount(), 2);
  channel.status('SUBSCRIBED');
  t.mock.timers.tick(120);
  assert.equal(notify.mock.callCount(), 3);
  handlers.get('queue')();
  stop();
  handlers.get('schedule')();
  browser.dispatchEvent(new Event('online'));
  t.mock.timers.tick(60_120);
  assert.equal(notify.mock.callCount(), 3);
});

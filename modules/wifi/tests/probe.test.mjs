import assert from 'node:assert/strict';
import test from 'node:test';
import { Probe } from '../src/probe.ts';

const first = '01234567-aaaa-bbbb-cccc-123456789012';
const second = '87654321-aaaa-bbbb-cccc-123456789012';

test('a one-way ping does not connect, both peers can verify the round trip', () => {
  const a = new Probe(first, 'Álex', 0);
  const b = new Probe(second, 'Móvil 2', 400);
  const ping = a.ping(10);
  const reply = b.receive(ping, 410);
  assert.equal(reply.link, undefined);
  assert.equal(b.receive(ping, 411), undefined);
  assert.deepEqual(a.receive(reply.response, 26).link, { alias: 'Móvil 2', id: '87654321', rtt: 16 });
  const back = a.receive(b.ping(500), 110);
  assert.equal(b.receive(back.response, 512).link.alias, 'Álex');
});

test('rejects duplicate, delayed, foreign and stale-session replies', () => {
  const a = new Probe(first, 'A', 0);
  const b = new Probe(second, 'B', 0);
  const c = new Probe('99999999-aaaa-bbbb-cccc-123456789012', 'C', 0);
  const firstPing = a.ping(0);
  const secondPing = a.ping(1000);
  const delayed = b.receive(firstPing, 80).response;
  const reply = b.receive(secondPing, 1001).response;
  assert.ok(a.receive(reply, 1005).link);
  assert.equal(a.receive(reply, 2000), undefined);
  assert.equal(a.receive(delayed, 2001), undefined);
  assert.equal(a.receive(c.receive(a.ping(3000), 3001).response, 3005), undefined);
  c.ping(3000);
  assert.equal(c.receive(reply, 3003), undefined);
  assert.equal(a.expired(9005), true);
  assert.equal(a.receive(b.receive(a.ping(7500), 7501).response, 9008), undefined);
});

test('malformed messages and invalid aliases never confirm a link', () => {
  const a = new Probe(first, 'A', 0);
  const b = new Probe(second, 'B\nFake log', 0);
  const ping = a.ping(0);
  for (const data of ['null', '[]', '{}', 'x'.repeat(1025), '{', ping, b.receive(ping, 1).response]) {
    assert.equal(a.receive(data, 10), undefined);
  }
  assert.equal(a.expired(30000), true);
});

test('allows slow initial negotiation but still expires a silent connected peer', () => {
  const host = new Probe(first, 'A', 0);
  const client = new Probe(second, 'B', 12000);
  assert.equal(host.expired(12000), false);
  const reply = client.receive(host.ping(12000), 12010);
  assert.ok(host.receive(reply.response, 12020).link);
  assert.equal(host.expired(20020), true);
});


test('voice channel follows verified replies and disappears for text-only clients', () => {
  const a = new Probe(first, 'A', 0);
  const b = new Probe(second, 'B', 0);
  for (const [i, channel] of [0, 2, undefined, -1, 256].entries()) {
    const reply = b.receive(a.ping(i), i, channel);
    const link = a.receive(reply.response, i).link;
    assert.equal(link.voiceChannel, i < 2 ? channel : undefined);
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { channels, emptyChats, isTextPacket, TextSession } from '../src/chat.ts';
import { Probe } from '../src/probe.ts';

const first = '01234567-aaaa-bbbb-cccc-123456789012';
const second = '87654321-aaaa-bbbb-cccc-123456789012';

function pair() {
  const a = new Probe(first, 'Álex', 0);
  const b = new Probe(second, 'Bea', 0);
  function connect(local, remote) {
    const reply = remote.receive(local.ping(0), 1);
    const { link } = local.receive(reply.response, 2);
    const device = { chats: emptyChats, packets: [] };
    device.session = new TextSession(local.nonce, local.peerId, link.alias,
      data => device.packets.push(data), chats => { device.chats = chats; });
    return device;
  }
  return [connect(a, b), connect(b, a)];
}

test('one link carries independent channels in both directions, including out-of-order packets', () => {
  const [a, b] = pair();
  for (const channel of channels) a.session.send(channel, 'Para ' + channel, 0);
  b.session.send('Ruta', '¡Vamos! 🏔️', 0);
  for (const packet of a.packets.splice(0).reverse()) {
    assert.ok(isTextPacket(packet));
    b.session.receive(packet);
  }
  for (const packet of b.packets.splice(0)) a.session.receive(packet);
  b.session.receive(a.packets.shift());
  for (const channel of channels) {
    assert.equal(a.chats[channel][0].delivery, 'delivered');
    assert.deepEqual(b.chats[channel].filter(m => !m.delivery).map(m => m.body), ['Para ' + channel]);
    assert.equal(b.chats[channel].at(-1).author, 'Álex');
  }
  assert.equal(b.chats.Ruta[0].delivery, 'delivered');
  assert.equal(a.chats.Ruta[1].author, 'Bea');
  assert.equal(a.chats.Ruta[1].body, '¡Vamos! 🏔️');
  assert.equal(a.chats.General.length, 1);
  assert.equal(a.chats.Equipo.length, 1);
});

test('lost confirmation is recovered without duplicating the message', () => {
  const [a, b] = pair();
  a.session.send('Equipo', 'Hola', 100);
  b.session.receive(a.packets[0]);
  a.session.tick(1099);
  assert.equal(a.packets.length, 1);
  a.session.tick(1100);
  assert.equal(a.packets[1], a.packets[0]);
  b.session.receive(a.packets[1]);
  assert.equal(b.chats.Equipo.length, 1);
  assert.equal(b.packets.length, 2);
  a.session.receive(b.packets[1].replace('Equipo', 'Ruta'));
  assert.equal(a.chats.Equipo[0].delivery, 'sending');
  a.session.receive(b.packets[1]);
  a.session.tick(2100);
  assert.equal(a.packets.length, 2);
  assert.equal(a.chats.Equipo[0].delivery, 'delivered');
});

test('automatic retries stop, manual retry reuses the same id, disconnect cancels pending sends', () => {
  const [a, b] = pair();
  a.session.send('Ruta', 'Hola', 0);
  for (const now of [1000, 2000, 3000, 4000]) a.session.tick(now);
  assert.equal(a.packets.length, 3);
  assert.equal(a.chats.Ruta[0].delivery, 'failed');
  assert.ok(a.session.send('Ruta', 'Hola', 4100, a.chats.Ruta[0].seq));
  assert.equal(a.packets[3], a.packets[0]);
  for (const data of a.packets) b.session.receive(data);
  assert.equal(b.chats.Ruta.length, 1);
  a.session.receive(b.packets.at(-1));
  assert.equal(a.chats.Ruta.length, 1);
  assert.equal(a.chats.Ruta[0].delivery, 'delivered');
  a.session.send('General', 'Adiós', 5000);
  a.session.close();
  a.session.tick(6000);
  assert.equal(a.packets.length, 5);
  assert.equal(a.chats.General[0].delivery, 'failed');
});

test('foreign sessions, malformed packets, unsupported channels and blank messages are ignored', () => {
  const [a, b] = pair();
  a.session.send('General', 'Hola', 0);
  const data = a.packets[0];
  for (const invalid of ['{', 'T1:null', 'T1:{', data.replace(first, first.slice(0, 8)),
    data.replace(second, first), data.replace('General', 'Otro'), data.replace('Hola', '   '),
    data.replace('Hola', '😀'.repeat(300)), data.replace('"seq":1', '"seq":0')]) {
    b.session.receive(invalid);
  }
  assert.equal(b.packets.length, 0);
  assert.equal(b.chats, emptyChats);
  assert.equal(b.session.send('Otro', 'Hola', 1), false);
  assert.equal(b.session.send('Ruta', '  ', 1), false);
});

test('UTF-8 and JSON escaping fit the native datagram limit', () => {
  const [a, b] = pair();
  for (const body of ['á'.repeat(431), '😀'.repeat(215), '"'.repeat(431)]) {
    assert.ok(a.session.send('General', body, 0));
    const data = a.packets.shift();
    assert.ok(Buffer.byteLength(data) <= 1024);
    b.session.receive(data);
    assert.equal(b.chats.General.at(-1).body, body);
    assert.equal(a.session.send('General', body + '😀', 0), false);
  }
});

test('late confirmations update only the original session and message', () => {
  const [a, b] = pair();
  a.session.send('General', 'A', 0);
  b.session.receive(a.packets[0]);
  for (const now of [1000, 2000, 3000]) a.session.tick(now);
  assert.equal(a.chats.General[0].delivery, 'failed');
  const ack = b.packets[0];
  a.session.receive(ack.replace(second, second.slice(0, 8)));
  assert.equal(a.chats.General[0].delivery, 'failed');
  a.session.receive(ack);
  assert.equal(a.chats.General[0].delivery, 'delivered');
  assert.equal(a.session.send('General', 'A', 4000, 1), false);
});

test('each channel has a bounded history, including after a duplicate of an evicted message', () => {
  const [a, b] = pair();
  a.session.send('Equipo', 'Equipo', 0);
  for (let i = 0; i < 101; ++i) a.session.send('Ruta', String(i), i);
  for (const data of a.packets) b.session.receive(data);
  b.session.receive(a.packets[1]);
  for (const chats of [a.chats, b.chats]) {
    assert.equal(chats.Equipo.length, 1);
    assert.equal(chats.Ruta.length, 100);
    assert.equal(chats.Ruta[0].body, '1');
    assert.equal(chats.Ruta.at(-1).body, '100');
  }
});

test('group delivery waits for every recipient and acknowledges retries without duplicates', () => {
  function phone(id) {
    const device = { chats: emptyChats, packets: [] };
    device.session = new TextSession(id, '*', '', data => device.packets.push(data),
      chats => { device.chats = chats; });
    for (const other of ['a','b','c']) if (other !== id) device.session.member(other, other);
    return device;
  }
  const [a, b, c] = ['a','b','c'].map(phone);
  assert.ok(a.session.send('General', 'Hola', 0));
  b.session.receive(a.packets[0], 'a');
  b.session.receive(a.packets[0], 'a');
  assert.equal(b.chats.General.length, 1);
  assert.equal(b.packets.length, 2);
  for (const ack of b.packets) a.session.receive(ack, 'b');
  assert.equal(a.chats.General[0].delivery, 'sending');
  c.session.receive(a.packets[0], 'a');
  a.session.receive(c.packets[0], 'c');
  assert.equal(a.chats.General[0].delivery, 'delivered');
});

test('reconnect keeps history, clears old peers and never resends to a different group', () => {
  const packets = [];
  let history;
  const chat = new TextSession('old', '*', '', data => packets.push(data), chats => { history = chats; });
  chat.member('b', 'Bea');
  assert.ok(chat.send('General', 'Primero', 0));
  chat.reconnect('new');
  chat.tick(5000);
  assert.equal(packets.length, 1);
  assert.equal(history.General[0].delivery, 'failed');
  assert.equal(chat.send('General', 'Segundo', 5100), false);
  chat.member('c', 'Carlos');
  assert.ok(chat.send('General', 'Segundo', 5200));
  assert.equal(JSON.parse(packets[1].slice(3)).from, 'new');
  chat.receive('T1:{"from":"c","to":"new","seq":2,"channel":"General","ack":true}', 'c');
  assert.equal(history.General[1].delivery, 'delivered');
  assert.equal(history.General[0].body, 'Primero');
});

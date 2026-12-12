export const channels = ['General', 'Ruta', 'Equipo'] as const;
export type Channel = typeof channels[number];
type Delivery = 'sending' | 'delivered' | 'failed';
export type Message = {
  seq: number;
  body: string;
  author: string;
  delivery?: Delivery; // Only outgoing messages have a delivery state.
};
export type Chats = Record<Channel, Message[]>;
export const emptyChats: Chats = { General: [], Ruta: [], Equipo: [] };

const prefix = 'T1:';
const encoder = new TextEncoder();
const packetLimit = 1024;
const historyLimit = 100;
const attempts = 3;

export function isTextPacket(data: string) {
  return data.startsWith(prefix);
}

// Both native sockets limit the entire UTF-8 datagram, including JSON escapes.
// Reserve space for two UUIDs, the sequence number and the longest channel name.
export function fitsText(body: string) {
  return encoder.encode(JSON.stringify(body)).length <= packetLimit - 160;
}

type Pending = { channel: Channel; data: string; remaining: number; due: number };

export class TextSession {
  private readonly local: string;
  private readonly remote: string;
  private readonly alias: string;
  private readonly transmit: (data: string) => void;
  private readonly update: (chats: Chats) => void;
  private sequence = 0;
  private chats = emptyChats;
  private readonly pending = new Map<number, Pending>();
  private readonly received = new Set<number>();

  constructor(local: string, remote: string, alias: string,
              transmit: (data: string) => void, update: (chats: Chats) => void) {
    this.local = local;
    this.remote = remote;
    this.alias = alias;
    this.transmit = transmit;
    this.update = update;
  }

  private replace(channel: Channel, messages: Message[]) {
    this.chats = { ...this.chats, [channel]: messages };
    this.update(this.chats);
  }

  private append(channel: Channel, message: Message) {
    const history = this.chats[channel];
    if (history.length === historyLimit && history[0].delivery) this.pending.delete(history[0].seq);
    this.replace(channel, [...history, message].slice(-historyLimit));
  }

  private mark(channel: Channel, seq: number, delivery: Delivery) {
    this.replace(channel, this.chats[channel].map(message =>
      message.delivery && message.seq === seq ? { ...message, delivery } : message));
  }

  send(channel: Channel, body: string, now: number, retry?: number) {
    if (!channels.includes(channel) || !body.trim() || !fitsText(body)) return false;
    if (retry !== undefined && !this.chats[channel].some(message =>
      message.seq === retry && message.delivery === 'failed' && message.body === body)) return false;

    const seq = retry ?? ++this.sequence;
    const data = prefix + JSON.stringify({ from: this.local, to: this.remote, seq, channel, body });
    if (retry === undefined) this.append(channel, { seq, body, author: '', delivery: 'sending' });
    else this.mark(channel, seq, 'sending');
    this.pending.set(seq, { channel, data, remaining: attempts - 1, due: now + 1000 });
    this.transmit(data);
    return true;
  }

  receive(data: string) {
    if (!isTextPacket(data) || encoder.encode(data).length > packetLimit) return;
    let packet;
    try { packet = JSON.parse(data.slice(prefix.length)); } catch { return; }
    if (packet?.from !== this.remote || packet.to !== this.local ||
        !Number.isSafeInteger(packet.seq) || packet.seq <= 0 || !channels.includes(packet.channel)) return;

    const channel: Channel = packet.channel;
    const { seq, body, ack } = packet;
    if (ack === true && body === undefined) {
      // An ACK can arrive after the final timeout but before a manual retry.
      if (this.pending.get(seq)?.channel !== channel && !this.chats[channel].some(message =>
        message.seq === seq && message.delivery === 'failed')) return;
      this.pending.delete(seq);
      this.mark(channel, seq, 'delivered');
      return;
    }
    if (ack !== undefined || typeof body !== 'string' || !body.trim() || !fitsText(body)) return;
    if (!this.received.has(seq)) {
      this.received.add(seq);
      this.append(channel, { seq, body, author: this.alias });
    }
    // A lost ACK must not create another bubble when the sender retries.
    this.transmit(prefix + JSON.stringify({ from: this.local, to: this.remote, seq, channel, ack: true }));
  }

  tick(now: number) {
    for (const [seq, item] of this.pending) {
      if (now < item.due) continue;
      if (!item.remaining) {
        this.pending.delete(seq);
        this.mark(item.channel, seq, 'failed');
        continue;
      }
      item.remaining--;
      item.due = now + 1000;
      this.transmit(item.data);
    }
  }

  close() {
    for (const [seq, item] of this.pending) this.mark(item.channel, seq, 'failed');
    this.pending.clear();
  }
}

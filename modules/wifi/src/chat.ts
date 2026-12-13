export const channels = ['General', 'Ruta', 'Equipo'] as const;
export type Channel = typeof channels[number];
type Delivery = 'sending' | 'delivered' | 'failed';
export type Message = {
  seq: number;
  body: string;
  author: string;
  sender?: string;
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

type Pending = { waiting?: Set<string>; channel: Channel; data: string; remaining: number; due: number };

export class TextSession {
  private local: string;
  private readonly remote: string;
  private readonly alias: string;
  private readonly transmit: (data: string) => void;
  private readonly update: (chats: Chats) => void;
  private sequence = 0;
  private chats = emptyChats;
  private readonly pending = new Map<number, Pending>();
  private readonly received = new Set<string>();
  private readonly members = new Map<string, string>();

  constructor(local: string, remote: string, alias: string,
              transmit: (data: string) => void, update: (chats: Chats) => void) {
    this.local = local;
    this.remote = remote;
    this.alias = alias;
    this.transmit = transmit;
    this.update = update;
  }

  reconnect(local: string) {
    this.close();
    this.local = local;
    this.members.clear();
  }

  member(id: string, alias: string) {
    if (alias) this.members.set(id, alias);
    else this.members.delete(id);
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

    const waiting = this.remote === '*' ? new Set(this.members.keys()) : undefined;
    if (waiting?.size === 0) return false;
    const seq = retry ?? ++this.sequence;
    const data = prefix + JSON.stringify({ from: this.local, to: this.remote, seq, channel, body });
    if (retry === undefined) this.append(channel, { seq, body, author: '', delivery: 'sending' });
    else this.mark(channel, seq, 'sending');
    this.pending.set(seq, { waiting, channel, data, remaining: attempts - 1, due: now + 1000 });
    this.transmit(data);
    return true;
  }

  receive(data: string, source = this.remote) {
    if (!isTextPacket(data) || encoder.encode(data).length > packetLimit) return;
    let packet;
    try { packet = JSON.parse(data.slice(prefix.length)); } catch { return; }
    const group = this.remote === '*';
    const author = group ? this.members.get(source) : this.alias;
    if (!author || (!group && source !== this.remote)) return;
    if (packet?.from !== source || packet.to !== (group && packet.ack !== true ? '*' : this.local) ||
        !Number.isSafeInteger(packet.seq) || packet.seq <= 0 || !channels.includes(packet.channel)) return;

    const channel: Channel = packet.channel;
    const { seq, body, ack } = packet;
    if (ack === true && body === undefined) {
      if (group) {
        const item = this.pending.get(seq);
        if (!item || item.channel !== channel || !item.waiting?.delete(source) || item.waiting.size) return;
      }
      // An ACK can arrive after the final timeout but before a manual retry.
      if (this.pending.get(seq)?.channel !== channel && !this.chats[channel].some(message =>
        message.seq === seq && message.delivery === 'failed')) return;
      this.pending.delete(seq);
      this.mark(channel, seq, 'delivered');
      return;
    }
    if (ack !== undefined || typeof body !== 'string' || !body.trim() || !fitsText(body)) return;
    const identity = source + ':' + seq;
    if (!this.received.has(identity)) {
      this.received.add(identity);
      if (this.received.size > 4096) this.received.delete(this.received.values().next().value!);
      this.append(channel, group ? { seq, body, author, sender: source } : { seq, body, author });
    }
    // A lost ACK must not create another bubble when the sender retries.
    this.transmit(prefix + JSON.stringify({ from: this.local, to: source, seq, channel, ack: true }));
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

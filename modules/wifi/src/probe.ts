export const validAlias = (value: string) => value === value.trim() &&
  /^[\p{L}\p{M}\p{N} ._-]{1,28}$/u.test(value);

type Reply = { voiceChannel?: number; alias: string; id: string; rtt: number };
type Result = { response: string } | { link: Reply };

// Echo a per-session challenge. A received ping alone never proves that our
// packets reach the peer. Measuring the immediate pong needs no shared clock.
export class Probe {
  readonly nonce: string;
  private readonly alias: string;
  private sequence = 0;
  private remote = '';
  private received = 0;
  private acknowledged = 0;
  private lastReply: number;
  private readonly sent = new Map<number, number>();

  constructor(nonce: string, alias: string, now: number) {
    this.nonce = nonce;
    this.alias = alias;
    this.lastReply = now;
  }

  get peerId() {
    return this.remote;
  }

  ping(now: number) {
    const seq = ++this.sequence;
    this.sent.set(seq, now);
    this.sent.delete(seq - 8);
    return JSON.stringify({ v: 1, id: this.nonce, seq });
  }

  receive(data: string, now: number, voiceChannel?: number): Result | undefined {
    if (data.length > 1024 || this.expired(now)) return;
    let packet;
    try { packet = JSON.parse(data); } catch { return; }
    if (packet?.v !== 1 || typeof packet.id !== 'string' ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(packet.id) ||
        packet.id === this.nonce || (this.remote && packet.id !== this.remote) ||
        !Number.isSafeInteger(packet.seq) || packet.seq <= 0) return;

    if (packet.echo === undefined) {
      if (packet.seq <= this.received) return;
      this.received = packet.seq;
      return { response: JSON.stringify({
        v: 1, id: this.nonce, seq: packet.seq, echo: packet.id, alias: this.alias, voiceChannel,
      }) };
    }

    const sentAt = this.sent.get(packet.seq);
    if (packet.echo !== this.nonce || sentAt === undefined || packet.seq <= this.acknowledged ||
        typeof packet.alias !== 'string' || !validAlias(packet.alias)) return;
    this.remote = packet.id;
    this.acknowledged = packet.seq;
    this.lastReply = now;
    const link: Reply = { alias: packet.alias, id: this.remote.slice(0, 8), rtt: Math.round(now - sentAt) };
    if (Number.isInteger(packet.voiceChannel) && packet.voiceChannel >= 0 && packet.voiceChannel < 256) {
      link.voiceChannel = packet.voiceChannel;
    }
    return { link };
  }

  expired(now: number) {
    // Android can still be bringing up the other end of the Wi-Fi Aware path.
    const timeout = this.acknowledged === 0 ? 30000 : 8000;
    return now - this.lastReply >= timeout;
  }
}

import type { NativeModule } from 'expo';

export type Role = 'host' | 'join';
export type Peer = { id: string; name: string };
export type Transport = 'TCP' | 'UDP' | 'Híbrido';
export type Member = { id: string; alias: string; channel: number; hops: number };
export type Bridge = { state: string; message: string; peers: Peer[] };
export type WifiEvent =
  | { type: 'shutdown' }
  | { type: 'group'; host: boolean; id: string; mode: Transport; frequency: number }
  | { type: 'links'; wifi: number; bluetooth: number }
  | ({ type: 'member' } & Member)
  | ({ type: 'bridge' } & Bridge)
  | { type: 'groupText'; id: string; alias: string; data: string }
  | { type: 'receiving'; active: boolean; alias?: string }
  | { type: 'peers'; peers: Peer[] }
  | { type: 'status' | 'error' | 'closed' | 'voiceError'; message: string }
  | { type: 'code'; code: string }
  | { type: 'pin'; length: number }
  | { type: 'route'; frequency?: number; mode?: Transport; name: string; nonce: string }
  | { type: 'packet'; data: string };

export declare class WifiNative extends NativeModule<{
  onWifi: (event: WifiEvent & { session: number }) => void;
}> {
  savedAlias?(): Promise<string>;
  saveAlias?(alias: string): Promise<void>;
  startDirect?(session: number, role: Role | 'auto', mode: Transport, alias: string): Promise<void>;
  bridge?(command: string): Promise<void>;
  volume?(percent: number): Promise<void>;
  availability(): Promise<string>;
  start(session: number, role: Role, pairOnly: boolean): Promise<void>;
  select(id: string): Promise<void>;
  approve?(identifier: string): Promise<void>;
  submitPin?(pin: string): Promise<void>;
  send(data: string): Promise<void>;
  tuneVoice?(channel: number): Promise<void>;
  talk?(pressed: boolean): Promise<void>;
  disconnect(): Promise<void>;
}

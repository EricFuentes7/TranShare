import type { NativeModule } from 'expo';

export type Role = 'host' | 'join';
export type Peer = { id: string; name: string };
export type WifiEvent =
  | { type: 'peers'; peers: Peer[] }
  | { type: 'status' | 'error' | 'closed'; message: string }
  | { type: 'code'; code: string }
  | { type: 'pin'; length: number }
  | { type: 'route'; name: string; nonce: string }
  | { type: 'packet'; data: string };

export declare class WifiNative extends NativeModule<{
  onWifi: (event: WifiEvent & { session: number }) => void;
}> {
  availability(): Promise<string>;
  start(session: number, role: Role, pairOnly: boolean): Promise<void>;
  select(id: string): Promise<void>;
  submitPin?(pin: string): Promise<void>;
  send(data: string): Promise<void>;
  disconnect(): Promise<void>;
}

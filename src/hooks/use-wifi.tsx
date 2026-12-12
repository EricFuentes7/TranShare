import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';

import Wifi, { emptyChats, isTextPacket, Probe, TextSession,
  type Channel, type Peer, type Role, type WifiEvent } from '../../modules/wifi';

type Session = {
  id: number;
  role: Role;
  alias: string;
  probe?: Probe;
  chat?: TextSession;
  selected?: boolean;
  timer?: ReturnType<typeof setInterval>;
  deadline?: ReturnType<typeof setTimeout>;
};

type Link = { alias: string; id: string; rtt: number };
let nextId = 0;

async function requestPermissions() {
  if (Platform.OS !== 'android') return;
  const { NEARBY_WIFI_DEVICES, ACCESS_LOCAL_NETWORK } = PermissionsAndroid.PERMISSIONS;
  const permissions = Platform.Version >= 37 ? [NEARBY_WIFI_DEVICES, ACCESS_LOCAL_NETWORK] : [NEARBY_WIFI_DEVICES];
  const result = await PermissionsAndroid.requestMultiple(permissions);
  if (permissions.some(key => result[key] !== PermissionsAndroid.RESULTS.GRANTED)) {
    throw new Error('Permite el acceso a dispositivos cercanos y a la red local en Ajustes.');
  }
}

function clearSession(session: Session) {
  clearInterval(session.timer);
  clearTimeout(session.deadline);
}

function useConnection() {
  const active = useRef<Session | null>(null);
  const [name, setName] = useState('');
  const [chats, setChats] = useState(emptyChats);
  const [conversationId, setConversationId] = useState(0);
  const [role, setRole] = useState<Role>();
  const [link, setLink] = useState<Link>();
  const [peers, setPeers] = useState<Peer[]>([]);
  const [code, setCode] = useState('');
  const [pinLength, setPinLength] = useState<number>();
  const [error, setError] = useState(false);
  const [message, setMessage] = useState('Enciende el Wi-Fi en ambos móviles. No necesitas un router.');
  const [log, setLog] = useState<{ time: string; message: string }[]>([]);

  const note = useCallback((message: string) => {
    const time = new Date().toTimeString().slice(0, 8);
    setMessage(message);
    setLog(previous => [{ time, message }, ...previous].slice(0, 40));
  }, []);

  const stop = useCallback((message = 'Conexión cerrada.', failed = false) => {
    if (!active.current) return;
    clearSession(active.current);
    active.current.chat?.close();
    active.current = null;
    setRole(undefined);
    setLink(undefined);
    setCode('');
    setPinLength(undefined);
    setPeers([]);
    setError(failed);
    note(message);
    void Wifi?.disconnect().catch(() => note('No se pudo cerrar la conexión.'));
  }, [note]);

  const failure = useCallback((session: Session, reason: unknown) => {
    if (active.current === session) stop(reason instanceof Error ? reason.message : String(reason), true);
  }, [stop]);

  useEffect(() => {
    if (!Wifi) return;
    const native = Wifi;
    function handle(event: WifiEvent & { session: number }) {
      const session = active.current;
      if (!session || session.id !== event.session) return;
      const transmit = (data: string) => {
        native.send(data).catch(reason => failure(session, reason));
      };
      switch (event.type) {
        case 'status': note(event.message); break;
        case 'closed':
        case 'error': stop(event.message, event.type === 'error'); break;
        case 'peers':
          if (!session.selected && !session.probe) setPeers(event.peers);
          break;
        case 'code': setCode(event.code); break;
        case 'pin': setPinLength(event.length); break;
        case 'route': {
          if (session.probe) return;
          clearTimeout(session.deadline);
          setCode('');
          setPeers([]);
          note(`Comprobando UDP con ${event.name}…`);
          const probe = new Probe(event.nonce, session.alias, performance.now());
          session.probe = probe;
          const ping = () => {
            if (active.current !== session) return;
            const now = performance.now();
            if (probe.expired(now)) {
              stop(session.chat ? 'Se perdió la conexión.' : 'La ruta no respondió en ambos sentidos.', true);
              return;
            }
            transmit(probe.ping(now));
            session.chat?.tick(now);
          };
          session.timer = setInterval(ping, 1000);
          ping();
          break;
        }
        case 'packet': {
          const probe = session.probe;
          const now = performance.now();
          if (!probe || probe.expired(now)) return;
          if (isTextPacket(event.data)) {
            session.chat?.receive(event.data);
            return;
          }
          const result = probe.receive(event.data, now);
          if (!result) return;
          if ('response' in result) {
            transmit(result.response);
            return;
          }
          if (!session.chat) {
            session.chat = new TextSession(probe.nonce, probe.peerId, result.link.alias, transmit, setChats);
            setChats(emptyChats);
            setConversationId(session.id);
            const direction = session.role === 'host' ? 'Conexión entrante' : 'Conexión saliente';
            note(`${direction} · ${result.link.alias} · ${result.link.id}`);
          }
          setLink(result.link);
          break;
        }
      }
    }
    const subscription = native.addListener('onWifi', handle);
    return () => {
      subscription.remove();
      if (active.current) {
        clearSession(active.current);
        active.current = null;
        void native.disconnect().catch(() => {});
      }
    };
  }, [failure, note, stop]);

  async function start(role: Role, alias: string, pairOnly = false) {
    if (active.current || !Wifi) return;
    const session: Session = { id: ++nextId, alias, role };
    active.current = session;
    setName(alias);
    setRole(role);
    setError(false);
    note('Comprobando Wi-Fi Aware…');
    try {
      const unavailable = await Wifi.availability();
      if (unavailable) throw new Error(unavailable);
      if (active.current !== session) return;
      await requestPermissions();
      if (active.current !== session) return;
      session.deadline = setTimeout(() => {
        if (active.current === session) stop('Tiempo agotado. Comprueba el otro dispositivo y vuelve a intentarlo.', true);
      }, 120000);
      await Wifi.start(session.id, role, pairOnly);
    } catch (reason) { failure(session, reason); }
  }

  function select(peer: Peer) {
    const session = active.current;
    if (!session || session.selected) return;
    session.selected = true;
    note(`Seleccionado · ${peer.name}`);
    setPeers([]);
    Wifi?.select(peer.id).catch(reason => failure(session, reason));
  }

  function submit(pin: string) {
    const session = active.current;
    if (!session) return;
    setPinLength(undefined);
    note('Esperando confirmación del otro móvil…');
    Wifi?.submitPin?.(pin).catch(reason => failure(session, reason));
  }

  function send(channel: Channel, body: string, retry?: number) {
    const session = active.current;
    const now = performance.now();
    if (!session?.chat || session.id !== conversationId || session.probe?.expired(now)) return false;
    return session.chat.send(channel, body, now, retry);
  }

  return { available: !!Wifi, name, setName, chats, conversationId, send,
    role, link, peers, code, pinLength, error, message, log,
    clearLog: () => setLog([]), start, select, submit, stop };
}

const WifiContext = createContext<ReturnType<typeof useConnection> | null>(null);

export function WifiProvider({ children }: { children: ReactNode }) {
  const connection = useConnection();
  return <WifiContext.Provider value={connection}>{children}</WifiContext.Provider>;
}

export function useWifi() {
  const wifi = useContext(WifiContext);
  if (!wifi) throw new Error('WifiProvider missing');
  return wifi;
}

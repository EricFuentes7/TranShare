import { useCallback, useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';

import Wifi, { Probe, type Peer, type Role, type WifiEvent } from '../../modules/wifi';

type Session = {
  id: number;
  role: Role;
  alias: string;
  probe?: Probe;
  connected?: boolean;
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

export function useWifiDebug() {
  const active = useRef<Session | null>(null);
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

  const stop = useCallback((message = 'Canal cerrado.', failed = false) => {
    if (!active.current) return;
    clearSession(active.current);
    active.current = null;
    setRole(undefined);
    setLink(undefined);
    setCode('');
    setPinLength(undefined);
    setPeers([]);
    setError(failed);
    note(message);
    void Wifi?.disconnect().catch(() => note('No se pudo cerrar el canal.'));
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
              stop(session.connected ? 'Se perdió la conexión.' : 'La ruta no respondió en ambos sentidos.', true);
              return;
            }
            native.send(probe.ping(now)).catch(reason => failure(session, reason));
          };
          session.timer = setInterval(ping, 1000);
          ping();
          break;
        }
        case 'packet': {
          const result = session.probe?.receive(event.data, performance.now());
          if (!result) return;
          if ('response' in result) {
            native.send(result.response).catch(reason => failure(session, reason));
            return;
          }
          if (!session.connected) {
            session.connected = true;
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

  return { available: !!Wifi, role, link, peers, code, pinLength, error, message, log,
    clearLog: () => setLog([]), start, select, submit, stop };
}

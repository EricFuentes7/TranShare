import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';

import type { Bridge, Member, Transport } from '../../modules/wifi/src/Wifi.types';
import Wifi, { validAlias, emptyChats, isTextPacket, Probe, TextSession,
  type Channel, type Peer, type Role, type WifiEvent } from '../../modules/wifi';

type Session = {
  id: number;
  role: Role;
  alias: string;
  probe?: Probe;
  chat?: TextSession;
  selected?: boolean;
  joined?: boolean;
  reconnect?: (reason: string) => void;
  timer?: ReturnType<typeof setInterval>;
  deadline?: ReturnType<typeof setTimeout>;
};

type Link = { voiceChannel?: number; alias: string; id: string; rtt: number };
let nextId = 0;

async function requestPermissions(automatic: boolean) {
  if (Platform.OS !== 'android') return;
  const { NEARBY_WIFI_DEVICES, ACCESS_LOCAL_NETWORK } = PermissionsAndroid.PERMISSIONS;
  const permissions = Platform.Version >= 37 ? [NEARBY_WIFI_DEVICES, ACCESS_LOCAL_NETWORK] : [NEARBY_WIFI_DEVICES];
  const p = PermissionsAndroid.PERMISSIONS;
  const bluetooth = automatic ? [p.BLUETOOTH_CONNECT, p.BLUETOOTH_SCAN, p.BLUETOOTH_ADVERTISE] : [];
  const result = await PermissionsAndroid.requestMultiple([...permissions, ...bluetooth, p.POST_NOTIFICATIONS]);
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
  const [name, updateName] = useState('');
  const setName = useCallback((alias: string) => {
    updateName(alias);
    if (!validAlias(alias)) return;
    if (Platform.OS === 'web') {
      try { window.localStorage.setItem('transhare.profile.alias', alias); }
      catch { /* Storage can be disabled in private browsing. */ }
    } else {
      void Wifi?.saveAlias?.(alias).catch(() => {});
    }
  }, []);
  const [automatic, setAutomatic] = useState(!!Wifi?.startDirect);
  const [direct, setDirect] = useState(!!Wifi?.startDirect);
  const [transport, setTransport] = useState<Transport>('Híbrido');
  const [actualMode, setActualMode] = useState<Transport>();
  const [frequency, setFrequency] = useState(0);
  const [receiving, setReceiving] = useState(false);
  const [gain, setGain] = useState(100);
  const [speaker, setSpeaker] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [guests, setGuests] = useState(0);
  const [bridge, setBridge] = useState<Bridge>({ state: 'idle', message: '', peers: [] });
  const [chats, setChats] = useState(emptyChats);
  const [conversationId, setConversationId] = useState(0);
  const [role, setRole] = useState<Role>();
  const voiceChannel = useRef<number | undefined>(undefined);
  const [voiceError, setVoiceError] = useState('');
  const [link, setLink] = useState<Link>();
  const [peers, setPeers] = useState<Peer[]>([]);
  const [code, setCode] = useState('');
  const [pinLength, setPinLength] = useState<number>();
  const [error, setError] = useState(false);
  const [message, setMessage] = useState('Enciende el Wi-Fi en ambos móviles. No necesitas un router.');
  const [log, setLog] = useState<{ time: string; message: string }[]>([]);

  function volume(value: number) {
    setGain(value);
    void Wifi?.volume?.(value).catch(() => setVoiceError('No se pudo ajustar el volumen.'));
  }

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
    setActualMode(undefined);
    setFrequency(0);
    setReceiving(false);
    setSpeaker('');
    setGuests(0);
    setMembers([]);
    setBridge({ state: 'idle', message: '', peers: [] });
    setVoiceError('');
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
      if (event.type === 'shutdown') {
        stop('Desconectado desde Android.');
        return;
      }
      if (!session || session.id !== event.session) return;
      const transmit = (data: string) => {
        native.send(data).catch(reason => failure(session, reason));
      };
      switch (event.type) {
        case 'receiving':
          setReceiving(event.active);
          setSpeaker(event.active ? event.alias ?? '' : '');
          break;
        case 'bridge': setBridge(event); break;
        case 'links': setGuests(event.wifi); break;
        case 'group':
          clearTimeout(session.deadline);
          setPeers([]);
          setActualMode(event.mode);
          setFrequency(event.frequency);
          session.joined = true;
          session.role = event.host ? 'host' : 'join';
          setRole(session.role);
          if (session.chat) session.chat.reconnect(event.id);
          else {
            setConversationId(session.id);
            setChats(emptyChats);
            session.chat = new TextSession(event.id, '*', '', transmit, setChats);
          }
          session.timer = setInterval(() => session.chat?.tick(performance.now()), 500);
          setLink({ alias: 'Grupo', id: event.id, rtt: 0 });
          note(session.role === 'host' ? 'Grupo abierto. Acepta las invitaciones de Android.' : 'Te has unido al grupo.');
          break;
        case 'member':
          session.chat?.member(event.id, event.alias);
          setMembers(previous => {
            const others = previous.filter(person => person.id !== event.id);
            return event.alias ? [...others, event] : others;
          });
          break;
        case 'groupText': session.chat?.receive(event.data, event.id); break;
        case 'voiceError': setVoiceError(event.message); break;
        case 'status': note(event.message); break;
        case 'closed': stop(event.message); break;
        case 'error':
          if (session.reconnect) session.reconnect(event.message);
          else stop(event.message, true);
          break;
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
          setActualMode(event.mode ?? 'UDP');
          setFrequency(event.frequency ?? 0);
          note(`Comprobando ${event.mode ?? 'UDP'} con ${event.name}…`);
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
          const result = probe.receive(event.data, now, voiceChannel.current);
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

  async function start(role: Role | 'auto', alias: string, pairOnly = false) {
    if (active.current || !Wifi) return;
    const auto = role === 'auto';
    const session: Session = { id: ++nextId, alias, role: auto ? 'join' : role };
    active.current = session;
    setName(alias);
    setRole(session.role);
    if (direct) setAutomatic(auto);
    setError(false);
    note(direct ? 'Preparando Wi-Fi Direct…' : 'Comprobando Wi-Fi Aware…');
    try {
      const unavailable = direct ? '' : await Wifi.availability();
      if (unavailable) throw new Error(unavailable);
      if (active.current !== session) return;
      await requestPermissions(auto);
      if (active.current !== session) return;
      if (auto && Wifi.startDirect) {
        const native = Wifi;
        let failures = 0;
        const connect = async () => {
          if (active.current !== session) return;
          const id = session.id;
          session.deadline = setTimeout(() => {
            if (session.id === id) session.reconnect?.('Tiempo de conexión agotado.');
          }, 48000);
          try {
            await native.startDirect!(id, 'auto', transport, alias);
          } catch (reason) {
            if (session.id === id) failure(session, reason);
          }
        };
        session.reconnect = reason => {
          if (active.current !== session) return;
          if (reason.includes('Ya existe un grupo') || reason.includes('Activa Wi-Fi')) {
            stop(reason, true);
            return;
          }
          clearSession(session);
          if (session.joined) failures = 0;
          session.joined = false;
          session.chat?.close();
          session.id = ++nextId;
          setLink(undefined);
          setMembers([]);
          setGuests(0);
          setReceiving(false);
          setSpeaker('');
          setFrequency(0);
          setActualMode(undefined);
          setBridge({ state: 'idle', message: '', peers: [] });
          note(reason + ' Reconectando…');
          const delay = Math.min(30000, 2500 * 2 ** Math.min(failures++, 4));
          session.deadline = setTimeout(connect, delay + Math.random() * 1500);
        };
        await connect();
        return;
      }
      session.deadline = setTimeout(() => {
        if (active.current === session) stop('Tiempo agotado. Comprueba el otro dispositivo y vuelve a intentarlo.', true);
      }, 120000);
      if (direct && Wifi.startDirect) await Wifi.startDirect(session.id, role, transport, alias);
      else await Wifi.start(session.id, session.role, pairOnly);
    } catch (reason) { failure(session, reason); }
  }

  async function bridgeAction(command: string) {
    const session = active.current;
    if (!session || !Wifi?.bridge) return;
    try {
      if (command === 'offer' || command === 'scan') {
        const p = PermissionsAndroid.PERMISSIONS;
        const permissions = [p.BLUETOOTH_CONNECT, p.BLUETOOTH_SCAN, p.BLUETOOTH_ADVERTISE];
        const granted = await PermissionsAndroid.requestMultiple(permissions);
        if (permissions.some(key => granted[key] !== PermissionsAndroid.RESULTS.GRANTED)) {
          throw new Error('Permite los dispositivos cercanos para usar Bluetooth.');
        }
      }
      if (active.current === session) await Wifi.bridge(command);
    } catch (reason) {
      if (active.current === session) setBridge({ state: 'idle', message: String(reason), peers: [] });
    }
  }

  function select(peer: Peer) {
    const session = active.current;
    if (!session || session.selected) return;
    session.selected = true;
    note(`Seleccionado · ${peer.name}`);
    setPeers([]);
    Wifi?.select(peer.id).catch(reason => failure(session, reason));
  }

  function approve() {
    const session = active.current;
    if (!session || session.role !== 'host' || !code || !Wifi?.approve) return;
    setCode('');
    Wifi.approve(code).catch(reason => failure(session, reason));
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
    if (!session?.chat || !link || session.probe?.expired(now)) return false;
    return session.chat.send(channel, body, now, retry);
  }

  const tuneVoice = useCallback((channel?: number) => {
    if (!Wifi?.tuneVoice) return;
    voiceChannel.current = channel;
    setVoiceError('');
    void Wifi.tuneVoice(channel ?? -1).catch(() => setVoiceError('No se pudo activar el canal de voz.'));
  }, []);

  return { automatic, setAutomatic, members, guests, bridge, bridgeAction, speaker, direct, setDirect, transport, setTransport, actualMode, frequency, receiving, gain, volume,
    supportsDirect: !!Wifi?.startDirect, supportsVolume: !!Wifi?.volume,
    tuneVoice, voiceError, setVoiceError, available: !!Wifi, name, setName, chats, conversationId, send,
    role, link, peers, code, pinLength, error, message, log,
    clearLog: () => setLog([]), start, select, approve, submit, stop };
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

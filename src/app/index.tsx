import { router, useFocusEffect } from 'expo-router';
import { type ComponentRef, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Image, Keyboard, KeyboardAvoidingView, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInUp, FadeOut, FadeOutUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useWifi } from '@/hooks/use-wifi';
import Wifi, { channels, fitsText, validAlias } from '../../modules/wifi';

const supportsBlur = Platform.OS === 'web' || (Platform.OS === 'android' && Number(Platform.Version) >= 31);
const red = '#D71916';
const ink = '#161616';
const base = { fontFamily: 'Outfit', color: ink };

function Wordmark({ compact = false }) {
  return (
    <Image source={require('../../assets/images/transhare-dots.png')}
      accessibilityLabel="TranShare" accessible resizeMode="contain"
      style={compact ? s.brand : s.title} />
  );
}

const subscribeToHydration = () => () => { };

export default function ChatScreen() {
  const { conversationId } = useWifi();
  const [channel, setChannel] = useState(0);
  return <Chat key={conversationId} channel={channel} setChannel={setChannel} />;
}

function Chat({ channel, setChannel }: { channel: number; setChannel: (index: number) => void }) {
  const wifi = useWifi();
  // Mount the web input after hydration so autofill extensions can't alter the initial DOM.
  const showNameInput = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const scroll = useRef<ComponentRef<ScrollView>>(null);
  const [name, setName] = useState('');
  const editedName = useRef(false);
  useEffect(() => {
    if (wifi.name) return;
    let cancelled = false;
    async function restoreName() {
      const saved = Platform.OS === 'web'
        ? window.localStorage.getItem('transhare.profile.alias')
        : await Wifi?.savedAlias?.();
      if (!cancelled && !editedName.current && saved && validAlias(saved)) setName(saved);
    }
    void restoreName().catch(() => {});
    return () => { cancelled = true; };
  }, [wifi.name]);
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState(() => channels.map(() => ''));
  const selected = channels[channel];
  const draft = drafts[channel];
  const body = draft.trim();
  const tooLong = !fitsText(body);
  const canSend = !!wifi.link && (!wifi.direct || wifi.members.length > 0) && !!body && !tooLong;
  const validName = validAlias(name.trim());

  const [talking, setTalking] = useState(false);
  const press = useRef(0);
  const connected = !!wifi.link;
  const { tuneVoice, setVoiceError } = wifi;
  const voiceAvailable = !!Wifi?.talk;
  const group = wifi.direct && connected;
  const sameChannel = group ? wifi.members.some(person => person.channel === channel) : wifi.link?.voiceChannel === channel;
  const header = group ? `Grupo · ${wifi.members.length + 1} en línea` : wifi.link ? `Conectado con ${wifi.link.alias}`
    : wifi.role ? 'Conectando…' : 'Conectar móviles';
  const canTalk = sameChannel && !body && !open;

  const release = useCallback(() => {
    press.current++;
    setTalking(false);
    void Wifi?.talk?.(false).catch(() => setVoiceError('No se pudo detener el micrófono.'));
  }, [setVoiceError]);

  useEffect(() => {
    if (Platform.OS === 'android' && connected && voiceAvailable) tuneVoice(channel);
  }, [channel, connected, tuneVoice, voiceAvailable]);

  useFocusEffect(useCallback(() => {
    if (!connected || !voiceAvailable) return;
    if (Platform.OS !== 'android') tuneVoice(channel);
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') release();
    });
    return () => {
      listener.remove();
      release();
      if (Platform.OS !== 'android') tuneVoice();
    };
  }, [channel, connected, release, tuneVoice, voiceAvailable]));

  useEffect(() => {
    if (canTalk) return release;
  }, [canTalk, release]);

  async function talk() {
    if (!Wifi?.talk || !canTalk) return;
    const token = ++press.current;
    setVoiceError('');
    try {
      const mic = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
      const permitted = await PermissionsAndroid.check(mic);
      if (token !== press.current) return;
      if (!permitted) {
        const result = await PermissionsAndroid.request(mic);
        setVoiceError(result === PermissionsAndroid.RESULTS.GRANTED
          ? 'Micrófono listo. Vuelve a pulsar Hablar.'
          : 'Activa el permiso de micrófono para hablar.');
        return;
      }
      await Wifi.talk(true);
      if (token === press.current) setTalking(true);
    } catch {
      release();
      setVoiceError('No se pudo activar el micrófono.');
    }
  }

  function enter() {
    if (!validName) return;
    Keyboard.dismiss();
    if (wifi.direct && wifi.automatic) void wifi.start('auto', name.trim());
    else wifi.setName(name.trim());
  }

  function connect() {
    Keyboard.dismiss();
    setOpen(false);
    router.push('/wifi');
  }

  function edit(value: string) {
    setDrafts(previous => previous.map((text, i) => i === channel ? value : text));
  }

  function send() {
    if (canSend && wifi.send(selected, body)) edit('');
  }

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView style={s.page} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
        {!wifi.name ? (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.welcome}>
            <View style={s.titleFrame}>
              <Wordmark />
            </View>
            {showNameInput ? (
              <TextInput style={s.name} placeholderTextColor="#646462" placeholder="Nombre de usuario" value={name}
                accessibilityLabel="Nombre de usuario" maxLength={28} onChangeText={value => {
                  editedName.current = true;
                  setName(value);
                }}
                onSubmitEditing={enter} returnKeyType="go" autoCorrect={false} />
            ) : (
              <View style={s.namePlaceholder} />
            )}
            {!!name.trim() && !validName && (
              <Text style={s.warning}>Usa letras, números, espacios, puntos o guiones.</Text>
            )}
            {wifi.direct && (
              <>
                <Pressable accessibilityRole="switch" accessibilityState={{ checked: wifi.automatic }}
                  onPress={() => wifi.setAutomatic(!wifi.automatic)} style={s.auto}>
                  <Text style={s.autoLabel}>Malla automática</Text>
                  <Text style={[s.user, wifi.automatic && { color: red }]}>{wifi.automatic ? 'SÍ' : 'NO'}</Text>
                </Pressable>
                <Text style={s.autoHint}>{wifi.automatic
                  ? 'Los grupos cercanos pueden unirse y recibir tus mensajes y tu voz. Solo transmites al pulsar Hablar.'
                  : 'Elige el grupo y los puentes desde Wi-Fi Direct.'}</Text>
              </>
            )}
            <Pressable accessibilityRole="button" disabled={!validName} onPress={enter}
              style={[s.enter, !validName && { opacity: 0.5 }]}>
              <Text style={s.control}>Entrar</Text>
            </Pressable>
          </ScrollView>
        ) : (
          <Animated.View entering={FadeIn.duration(220)} style={s.chat}>
            <View style={s.header}>
              <Wordmark compact />
              <Text numberOfLines={1} style={s.user}>{wifi.name}</Text>
            </View>
            <View style={s.selector}>
              <Pressable accessibilityRole="button" onPress={connect} style={s.connection}>
                <Text accessibilityLiveRegion="polite" numberOfLines={1} style={[s.connectionText, wifi.receiving && s.speaking]}>
                  {wifi.receiving && wifi.link ? `${wifi.speaker || wifi.link.alias} está hablando` : header}
                </Text>
                <Text style={s.connectionLabel}>{wifi.direct ? (wifi.automatic && wifi.role ? 'Malla auto' : 'Wi-Fi Direct') : 'Wi-Fi Aware'} ›</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
                accessibilityLabel={`Canal ${selected}, cambiar canal`}
                onPress={() => {
                  Keyboard.dismiss();
                  setOpen(!open);
                }} style={[s.channel, open && s.activeChannel]}>
                <View style={s.channelName}>
                  <View style={s.dot} />
                  <Text style={[s.heading, open && s.white]}>Canal {selected}</Text>
                </View>
                <Animated.View style={[s.chevron, { borderColor: open ? 'white' : ink, transform: [{ rotate: open ? '225deg' : '45deg' }] }]} />
              </Pressable>
            </View>
            <View style={s.chat}>
              {open && (
                <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(170)} style={s.overlay}>
                  <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Cerrar canales" onPress={() => setOpen(false)} />
                  <Animated.View entering={FadeInUp.duration(180)} exiting={FadeOutUp.duration(150)} style={s.menu}>
                    {channels.map((label, index) => (
                      <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: channel === index }}
                        style={({ pressed }) => [s.option, channel === index && s.selected, pressed && s.pressed]}
                        onPress={() => { setChannel(index); setOpen(false); }}>
                        <Text style={s.optionText}>{label}</Text>
                        {channel === index && <View style={s.dot} />}
                      </Pressable>
                    ))}
                  </Animated.View>
                </Animated.View>
              )}
              <View aria-hidden={open} style={[s.conversation, open && supportsBlur && s.blurred]}>
                <ScrollView key={channel} ref={scroll} style={{ flex: 1 }} contentContainerStyle={s.history}
                  keyboardShouldPersistTaps="handled"
                  onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
                  onLayout={() => scroll.current?.scrollToEnd({ animated: false })}>
                  {!wifi.link && (
                    <Text style={s.day} accessibilityLiveRegion="polite">
                      {wifi.role || wifi.error ? wifi.message : wifi.available
                        ? 'Conecta otro móvil para enviar mensajes.'
                        : 'Necesitas la app nativa para conectar los móviles.'}
                    </Text>
                  )}
                  {wifi.link && !wifi.chats[selected].length && (
                    <Text style={s.day}>Aún no hay mensajes en {selected}.</Text>
                  )}
                  {wifi.chats[selected].map(message => (
                    <View key={`${message.delivery ? 'out' : message.sender ?? 'in'}-${message.seq}`}
                      style={[s.bubble, !!message.delivery && s.mine]}>
                      {!message.delivery && <Text style={s.author}>{message.author}</Text>}
                      <Text selectable style={[s.body, !!message.delivery && s.white]}>{message.body}</Text>
                      {message.delivery === 'failed' ? (
                        <Pressable accessibilityRole="button" disabled={!wifi.link} hitSlop={8}
                          onPress={() => wifi.send(selected, message.body, message.seq)}>
                          <Text style={s.delivery}>{wifi.link ? 'Sin confirmar · Reintentar' : 'Sin confirmar'}</Text>
                        </Pressable>
                      ) : message.delivery && (
                        <Text style={s.delivery}>{message.delivery === 'delivered' ? 'Entregado' : 'Enviando…'}</Text>
                      )}
                    </View>
                  ))}
                </ScrollView>
                <View style={s.footer}>
                  {!!wifi.voiceError && <Text style={s.warning}>{wifi.voiceError}</Text>}
                  {connected && voiceAvailable && !body && !sameChannel && (
                    <Text style={s.warning}>{group ? (wifi.members.length ? 'Nadie más en este canal' : 'Esperando participantes…') : wifi.link?.voiceChannel === undefined
                      ? 'Voz no disponible en el otro móvil'
                      : 'El otro móvil está en otro canal'}</Text>
                  )}
                  {tooLong && <Text style={s.warning}>El mensaje es demasiado largo. Acórtalo para enviarlo.</Text>}
                  <View style={s.row}>
                    <View style={[s.field, !body && voiceAvailable && s.voiceField]}>
                      <Text accessible={false} aria-hidden style={[s.input, s.measure]}>{draft + '\u200B'}</Text>
                      <TextInput key={channel} style={[s.input, s.editor]}
                        placeholder={talking ? 'Transmitiendo…' : wifi.link ? 'Mensaje' : 'Sin conexión'} accessibilityLabel="Mensaje"
                        placeholderTextColor="#646462" editable={!!wifi.link && !talking}
                        multiline value={draft} onChangeText={edit} onFocus={() => setOpen(false)} />
                    </View>
                    {!body && voiceAvailable ? (
                      <Pressable key="voice" accessibilityRole="button" accessibilityLabel="Hablar"
                        accessibilityHint="Mantén pulsado para transmitir en directo"
                        disabled={!canTalk} delayLongPress={180} onLongPress={talk} onPressOut={release}
                        style={({ pressed }) => [s.action, s.voiceAction, !sameChannel && s.disabled,
                          pressed && sameChannel && s.pressedVoice]}>
                        <Text style={s.control}>{talking ? 'En vivo' : 'Hablar'}</Text>
                      </Pressable>
                    ) : (
                      <Pressable key="send" accessibilityRole="button" accessibilityLabel="Enviar" disabled={!canSend}
                        hitSlop={4} style={[s.action, !canSend && s.disabled]} onPress={send}>
                        <View style={s.arrow}>
                          <View style={s.tip} />
                          <View style={s.stem} />
                        </View>
                      </Pressable>
                    )}
                  </View>
                </View>
              </View>
            </View>
          </Animated.View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });
const outline = { borderWidth: 1.25, borderColor: ink, borderRadius: 28 };

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F6F5F1' },
  page: { flex: 1, width: '100%', maxWidth: 680, alignSelf: 'center' },
  welcome: { flexGrow: 1, justifyContent: 'center', padding: 24, width: '100%', maxWidth: 420, alignSelf: 'center' },
  titleFrame: { alignSelf: 'center', width: '72%', maxWidth: 216, height: 36, marginBottom: 24 },
  title: { width: '100%', height: '100%' },
  name: { ...base, ...outline, fontSize: 17, paddingHorizontal: 20, minHeight: 54 },
  namePlaceholder: { ...outline, height: 54 },
  auto: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, marginTop: 8, paddingHorizontal: 6 },
  autoLabel: { ...base, fontSize: 16 },
  autoHint: { ...base, fontSize: 13, lineHeight: 18, color: '#585855', marginHorizontal: 6, marginBottom: 8 },
  enter: { backgroundColor: red, alignItems: 'center', justifyContent: 'center', minHeight: 54, borderRadius: 28, marginTop: 12 },
  control: { ...base, color: 'white', fontSize: 17 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20, gap: 16 },
  brand: { width: '48%', maxWidth: 180, height: 25 },
  user: { flexShrink: 1, color: '#50504F', fontFamily: mono, fontSize: 13 },
  selector: { paddingHorizontal: 16 },
  connection: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    minHeight: 44, marginTop: -12, marginBottom: 6, paddingHorizontal: 4 },
  connectionText: { ...base, fontSize: 16, flexShrink: 1 },
  speaking: { color: red, fontWeight: '700' },
  connectionLabel: { ...base, color: red, fontSize: 15 },
  warning: { ...base, color: red, fontSize: 14, marginVertical: 8, textAlign: 'center' },
  delivery: { ...base, color: 'white', fontSize: 13, alignSelf: 'flex-end' },
  channel: { ...outline, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 50, paddingHorizontal: 18, gap: 8 },
  channelName: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 },
  activeChannel: { backgroundColor: ink },
  heading: { color: ink, fontFamily: mono, fontSize: 17, flexShrink: 1 },
  chat: { flex: 1 },
  chevron: { width: 10, height: 10, borderRightWidth: 2, borderBottomWidth: 2, borderColor: ink, transitionProperty: 'transform', transitionDuration: 160 },
  conversation: { flex: 1, ...(Platform.OS === 'web' && { transitionProperty: 'filter' as const, transitionDuration: '170ms' as const }) },
  blurred: { filter: 'blur(4px)' },
  overlay: { ...StyleSheet.absoluteFill, zIndex: 5, backgroundColor: supportsBlur ? 'rgba(246,245,241,0.28)' : 'rgba(246,245,241,0.8)' },
  menu: { ...outline, marginHorizontal: 16, marginTop: 6, padding: 5, borderRadius: 24, backgroundColor: '#F6F5F1', boxShadow: '0 8px 18px rgba(0,0,0,0.10)' },
  selected: { backgroundColor: '#E6E5E1' },
  pressed: { backgroundColor: '#DAD9D6' },
  optionText: { color: ink, fontFamily: mono, fontSize: 16 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: red },
  option: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, minHeight: 46, borderRadius: 20 },
  history: { padding: 16, gap: 12 },
  day: { textAlign: 'center', color: '#595957', fontFamily: mono, fontSize: 12, alignSelf: 'center', marginVertical: 6 },
  bubble: { ...outline, borderRadius: 20, alignSelf: 'flex-start', maxWidth: '84%', paddingHorizontal: 15, paddingVertical: 10, gap: 3 },
  mine: { alignSelf: 'flex-end', backgroundColor: red, borderColor: red },
  author: { color: ink, fontFamily: mono, fontSize: 13 },
  body: { ...base, fontSize: 17, lineHeight: 23 },
  white: { color: 'white' },
  footer: { paddingHorizontal: 16, paddingVertical: 10 },
  row: { justifyContent: 'center' },
  field: { ...outline, borderRadius: 22, paddingHorizontal: 15, marginRight: 52, minHeight: 44, justifyContent: 'center' },
  input: { ...base, fontSize: 16, lineHeight: 20, padding: 0, textAlignVertical: 'top' },
  measure: { opacity: 0, minHeight: 20, maxHeight: 100, marginVertical: 11 },
  editor: { position: 'absolute', left: 15, right: 15, height: '100%', paddingVertical: 10, outlineWidth: 0 },
  action: { position: 'absolute', right: 0, bottom: 0, height: 44, width: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center', backgroundColor: red },
  voiceField: { marginRight: 100 },
  voiceAction: { width: 92 },
  pressedVoice: { backgroundColor: ink },
  disabled: { backgroundColor: '#838380' },
  arrow: { width: 18, height: 18, alignItems: 'center' },
  tip: { width: 12, height: 12, borderColor: 'white', borderTopWidth: 2, borderLeftWidth: 2, transform: [{ rotate: '45deg' }], top: 3 },
  stem: { position: 'absolute', top: 2, width: 2, height: 15, backgroundColor: 'white' },
});

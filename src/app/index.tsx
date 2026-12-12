import { type ComponentRef, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInUp, FadeOut, FadeOutUp, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

type Message = { author: string; body: string; mine?: boolean };
const channels = ['General', 'Ruta', 'Equipo'];
const initialChats: Message[][] = [
  [
    { author: 'Lucía', body: '¿Dónde nos vemos para salir?' },
    { author: 'Dani', body: 'En la entrada del parque, junto a la fuente.' },
    { author: 'Lucía', body: 'Perfecto, llego en cinco minutos' },
  ],
  [{ author: 'Dani', body: 'Seguimos el sendero del río.' }],
  [{ author: 'Lucía', body: '¿Se oye bien por aquí?' }],
];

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

function VoiceWave() {
  const pulse = useSharedValue(0);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(1, { duration: 380 }), -1, true);
  }, [pulse]);
  const outer = useAnimatedStyle(() => ({ transform: [{ scaleY: 0.4 + pulse.value * 0.6 }] }));
  const inner = useAnimatedStyle(() => ({ transform: [{ scaleY: 1 - pulse.value * 0.65 }] }));
  return (
    <View style={s.wave}>
      {[12, 19, 22, 16, 10].map((height, index) => (
        <Animated.View key={index} style={[s.bar, { height }, index % 2 ? inner : outer]} />
      ))}
    </View>
  );
}

const subscribeToHydration = () => () => { };

export default function ChatScreen() {
  // Mount the web input after hydration so autofill extensions can't alter the initial DOM.
  const showNameInput = useSyncExternalStore(subscribeToHydration, () => true, () => false);

  const scroll = useRef<ComponentRef<ScrollView>>(null);
  const [name, setName] = useState('');
  const [joined, setJoined] = useState(false);
  const [channel, setChannel] = useState(0);
  const [open, setOpen] = useState(false);
  const [chats, setChats] = useState(initialChats);
  const [drafts, setDrafts] = useState(() => channels.map(() => ''));
  const [holding, setHolding] = useState(false);
  const draft = drafts[channel];
  const canSend = !!draft.trim();

  function enter() {
    if (!name.trim()) return;
    Keyboard.dismiss();
    setName(name.trim());
    setJoined(true);
  }

  function edit(value: string) {
    setDrafts(previous => previous.map((text, i) => i === channel ? value : text));
  }

  function send() {
    if (!canSend) return;
    const message = { author: name, body: draft.trim(), mine: true };
    setChats(previous => previous.map((chat, i) => i === channel ? [...chat, message] : chat));
    edit('');
  }

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView style={s.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {!joined ? (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.welcome}>
            <Wordmark />
            {showNameInput ? (
              <TextInput style={s.name} placeholderTextColor="#646462" placeholder="Nombre de usuario" value={name}
                accessibilityLabel="Nombre de usuario" maxLength={24} onChangeText={setName}
                onSubmitEditing={enter} returnKeyType="go" autoCorrect={false} />
            ) : (
              <View style={s.namePlaceholder} />
            )}
            <Pressable accessibilityRole="button" disabled={!name.trim()} onPress={enter}
              style={[s.enter, !name.trim() && { opacity: 0.5 }]}>
              <Text style={s.control}>Entrar</Text>
            </Pressable>
          </ScrollView>
        ) : (
          <Animated.View entering={FadeIn.duration(220)} style={s.chat}>
            <View style={s.header}>
              <Wordmark compact />
              <Text numberOfLines={1} style={s.user}>{name}</Text>
            </View>
            <View style={s.selector}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
                accessibilityLabel={`Canal ${channels[channel]}, cambiar canal`}
                onPress={() => {
                  Keyboard.dismiss();
                  setOpen(!open);
                }} style={[s.channel, open && s.activeChannel]}>
                <View style={s.channelName}>
                  <View style={s.dot} />
                  <Text style={[s.heading, open && s.white]}>Canal {channels[channel]}</Text>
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
                  <Text style={s.day}>Hoy</Text>
                  {chats[channel].map((message, index) => (
                    <View key={index} style={[s.bubble, message.mine && s.mine]}>
                      {!message.mine && <Text style={s.author}>{message.author}</Text>}
                      <Text selectable style={[s.body, message.mine && s.white]}>{message.body}</Text>
                    </View>
                  ))}
                </ScrollView>
                <View style={s.footer}>
                  <View style={s.row}>
                    <Animated.View style={[s.field, { marginRight: canSend ? 0 : 94, paddingRight: canSend ? 50 : 14 }]}>
                      <View>
                        <Text accessible={false} aria-hidden style={[s.input, s.measure]}>{draft + '\u200B'}</Text>
                        <TextInput key={channel} style={[s.input, s.editor]}
                          placeholder="Mensaje" accessibilityLabel="Mensaje" placeholderTextColor="#646462"
                          multiline value={draft} onChangeText={edit} onFocus={() => setOpen(false)} />
                      </View>
                    </Animated.View>
                    <Animated.View style={[s.action, {
                      width: canSend ? 36 : 86, right: canSend ? 4 : 0,
                      height: canSend ? 36 : 44, bottom: canSend ? 4 : 0, backgroundColor: holding ? ink : red
                    }]}>
                      {canSend ? (
                        <Pressable key="send" accessibilityRole="button" accessibilityLabel="Enviar" style={s.button} onPress={send}>
                          <Animated.View entering={FadeIn.duration(150)} style={s.arrow}>
                            <View style={s.tip} />
                            <View style={s.stem} />
                          </Animated.View>
                        </Pressable>
                      ) : (
                        <Pressable key="voice" accessibilityRole="button" accessibilityLabel="Hablar"
                          accessibilityHint="Mantén pulsado para previsualizar la voz en directo"
                          style={s.button}
                          delayLongPress={250}
                          onLongPress={() => setHolding(true)}
                          onPressOut={() => setHolding(false)}>
                          {holding ? <VoiceWave /> : <Text style={s.control}>Hablar</Text>}
                        </Pressable>
                      )}
                    </Animated.View>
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
  title: { width: '83%', aspectRatio: 1060 / 140, alignSelf: 'center', marginBottom: 42 },
  name: { ...base, ...outline, fontSize: 17, paddingHorizontal: 20, minHeight: 54 },
  namePlaceholder: { ...outline, height: 54 },
  enter: { backgroundColor: red, alignItems: 'center', justifyContent: 'center', minHeight: 54, borderRadius: 28, marginTop: 12 },
  control: { ...base, color: 'white', fontSize: 17 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20, gap: 16 },
  brand: { width: '48%', maxWidth: 180, height: 25 },
  user: { flexShrink: 1, color: '#50504F', fontFamily: mono, fontSize: 13 },
  selector: { paddingHorizontal: 16 },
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
  day: { color: '#595957', fontFamily: mono, fontSize: 12, alignSelf: 'center', marginVertical: 6 },
  bubble: { ...outline, borderRadius: 20, alignSelf: 'flex-start', maxWidth: '84%', paddingHorizontal: 15, paddingVertical: 10, gap: 3 },
  mine: { alignSelf: 'flex-end', backgroundColor: red, borderColor: red },
  author: { color: ink, fontFamily: mono, fontSize: 13 },
  body: { ...base, fontSize: 17, lineHeight: 23 },
  white: { color: 'white' },
  footer: { paddingHorizontal: 16, paddingVertical: 10 },
  row: { justifyContent: 'center' },
  field: { ...outline, borderRadius: 22, paddingLeft: 15, minHeight: 44, justifyContent: 'center', transitionProperty: 'all', transitionDuration: 180 },
  input: { ...base, fontSize: 16, lineHeight: 20, padding: 0, textAlignVertical: 'top' },
  measure: { opacity: 0, minHeight: 20, maxHeight: 100, marginVertical: 11 },
  editor: { position: 'absolute', width: '100%', height: '100%', paddingVertical: 10, outlineWidth: 0 },
  action: { position: 'absolute', borderRadius: 22, transitionProperty: 'all', transitionDuration: 180 },
  button: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  arrow: { width: 18, height: 18, alignItems: 'center' },
  tip: { width: 12, height: 12, borderColor: 'white', borderTopWidth: 2, borderLeftWidth: 2, transform: [{ rotate: '45deg' }], top: 3 },
  stem: { position: 'absolute', top: 2, width: 2, height: 15, backgroundColor: 'white' },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bar: { width: 3, backgroundColor: 'white', borderRadius: 2 },
});

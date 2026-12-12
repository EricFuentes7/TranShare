import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useWifi } from '@/hooks/use-wifi';
import { validAlias } from '../../modules/wifi';

function Action({ children, onPress, secondary, disabled }: {
  children: ReactNode; onPress: () => void; secondary?: boolean; disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.action, secondary && s.secondary, (disabled || pressed) && s.dim]}>
      <Text style={[s.text, !secondary && s.white]}>{children}</Text>
    </Pressable>
  );
}

function Phone({ label, lit }: { label: string; lit: boolean }) {
  return (
    <View style={s.phoneColumn}>
      <View style={[s.phone, lit && s.livePhone]}><View style={s.homeBar} /></View>
      <Text style={[s.text, s.white, s.center]} numberOfLines={2}>{label}</Text>
    </View>
  );
}

function PinForm({ length, submit }: { length: number; submit: (pin: string) => void }) {
  const [pin, setPin] = useState('');
  return (
    <>
      <Text style={s.text}>{length ? 'Clave de 12 dígitos del otro Android' : 'PIN que muestra el iPhone'}</Text>
      <TextInput autoFocus accessibilityLabel="Clave del otro dispositivo" keyboardType="number-pad"
        secureTextEntry value={pin} maxLength={length || 16} style={s.input}
        onChangeText={value => setPin(value.replace(/\D/g, ''))} />
      <Action disabled={length ? pin.length !== length : pin.length < 4} onPress={() => submit(pin)}>
        Confirmar
      </Action>
    </>
  );
}

export default function WifiScreen() {
  const wifi = useWifi();
  const ios = Platform.OS === 'ios';
  const [name, setName] = useState(wifi.name || (ios ? 'iPhone' : Platform.OS === 'android' ? 'Android' : 'Web'));
  const alias = name.trim();
  const invalid = !validAlias(alias);
  const { link, role } = wifi;
  const backToChat = () => router.canGoBack() ? router.back() : router.replace('/');
  const hint = Platform.OS === 'web' ? 'Abre Transhare en un móvil con Wi-Fi Aware.'
    : 'Instala una compilación nativa de Transhare. Expo Go no incluye el módulo Wi-Fi.';
  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView style={s.screen} behavior={ios ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
          <View style={s.header}>
            <Pressable accessibilityRole="button" hitSlop={10}
              onPress={backToChat}>
              <Text style={s.accent}>‹  Chat</Text>
            </Pressable>
            <Text style={s.muted}>Conexión</Text>
          </View>
          <Text style={s.title}>Wi-Fi Aware</Text>
          <View style={s.diagram}>
            <View style={s.row}>
              <Phone label={alias || 'Tú'} lit />
              <View style={s.wire}>
                <Text style={[s.text, s.white]}>{link ? `${link.rtt} ms` : 'UDP'}</Text>
                <Text style={s.signal}>{link ? '←━━→' : '· · · · ·'}</Text>
              </View>
              <Phone label={link?.alias ?? 'Otro móvil'} lit={!!link} />
            </View>
            <Text style={[s.text, s.white, s.center]} accessibilityLiveRegion="polite">
              {link ? (role === 'host' ? 'Conectado a ti' : 'Te has conectado') + ' · ' + link.id
                : role ? (role === 'host' ? 'Modo anfitrión' : 'Modo invitado') : 'Sin conexión'}
            </Text>
          </View>
          <Text selectable accessibilityLiveRegion="polite" style={[s.text, wifi.error && s.error]}>
            {wifi.available ? wifi.message : hint}
          </Text>
          {link && (
            <>
              <Action onPress={backToChat}>Abrir chat</Action>
              <Text style={s.muted}>El alias lo elige el otro móvil. El identificador cambia en cada sesión.</Text>
            </>
          )}
          {wifi.available && !role && (
            <>
              <Text style={s.muted}>Tu nombre en el chat</Text>
              <TextInput style={s.input} accessibilityLabel="Tu alias" value={name} onChangeText={setName}
                autoCorrect={false} maxLength={28} returnKeyType="done" />
              {invalid && <Text style={s.error}>Usa letras, números, espacios, puntos o guiones.</Text>}
              <View style={s.row}>
                <Action disabled={invalid} onPress={() => wifi.start('host', alias)}>Crear sesión</Action>
                <Action secondary disabled={invalid} onPress={() => wifi.start('join', alias)}>Buscar sesión</Action>
              </View>
              {ios ? (
                <>
                  <Text style={s.subtitle}>Primera conexión</Text>
                  <Text style={s.muted}>Vincula los móviles una vez con el PIN de iOS. Después crea una sesión y búscala desde el otro móvil.</Text>
                  <Action secondary disabled={invalid} onPress={() => wifi.start('host', alias, true)}>Mostrar PIN de iOS</Action>
                  <Action secondary disabled={invalid} onPress={() => wifi.start('join', alias, true)}>Vincular con otro iPhone</Action>
                </>
              ) : (
                <Text style={s.muted}>Entre dos Android, crea una sesión y comparte la clave. Para probar con iPhone, muestra el PIN en iOS y busca desde aquí. La compatibilidad es experimental.</Text>
              )}
            </>
          )}
          {!!wifi.code && <Text style={s.code}>{wifi.code.match(/.{4}/g)?.join('  ')}</Text>}
          {wifi.pinLength !== undefined && <PinForm length={wifi.pinLength} submit={wifi.submit} />}
          {wifi.peers.map(peer => (
            <Action key={peer.id} onPress={() => wifi.select(peer)}>
              {peer.name} · {peer.id.slice(-4)}
            </Action>
          ))}
          {role && <Action secondary onPress={() => wifi.stop()}>{link ? 'Desconectar' : 'Cancelar'}</Action>}
          {!!wifi.log.length && (
            <>
              <View style={s.header}>
                <Text style={s.subtitle}>Registro</Text>
                <Pressable hitSlop={10} accessibilityRole="button" onPress={wifi.clearLog}>
                  <Text style={s.accent}>Limpiar</Text>
                </Pressable>
              </View>
              {wifi.log.map((entry, index) => (
                <View key={index} style={s.entry}>
                  <Text style={s.time}>{entry.time}</Text>
                  <Text selectable style={[s.text, s.event]}>{entry.message}</Text>
                </View>
              ))}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f4f3fc' },
  content: { alignSelf: 'center', width: '100%', maxWidth: 520, padding: 22, gap: 14, paddingBottom: 52 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40 },
  title: { fontFamily: 'Outfit', fontSize: 33, color: '#202026' },
  subtitle: { fontFamily: 'Outfit', fontSize: 21, color: '#202026' },
  text: { fontFamily: 'Outfit', color: '#202026', fontSize: 16, lineHeight: 22 },
  muted: { fontFamily: 'Outfit', color: '#605f70', fontSize: 15, lineHeight: 21 },
  accent: { fontFamily: 'Outfit', color: '#5642ca', fontSize: 17 },
  white: { color: '#fff' },
  center: { textAlign: 'center' },
  error: { color: '#aa2740' },
  diagram: { backgroundColor: '#1e1d24', borderRadius: 28, padding: 22, gap: 18 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  phoneColumn: { flex: 1, alignItems: 'center', gap: 9 },
  phone: { width: 36, height: 58, borderRadius: 10, borderWidth: 2, borderColor: '#aba8ba',
    justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 4 },
  livePhone: { backgroundColor: '#7062eb', borderColor: '#a99fff' },
  homeBar: { width: 14, height: 2, borderRadius: 2, backgroundColor: '#fff' },
  wire: { alignItems: 'center', paddingTop: 6 },
  signal: { color: '#b5acf9', fontSize: 20 },
  input: { paddingHorizontal: 16, backgroundColor: '#fff', borderRadius: 14, minHeight: 50,
    fontSize: 17, fontFamily: 'Outfit', color: '#202026' },
  code: { color: '#5642ca', textAlign: 'center', fontSize: 26, fontVariant: ['tabular-nums'] },
  action: { flexGrow: 1, minHeight: 50, paddingHorizontal: 14, paddingVertical: 12, alignItems: 'center',
    justifyContent: 'center', borderRadius: 16, backgroundColor: '#6050d7' },
  secondary: { backgroundColor: '#e4e0fa' },
  dim: { opacity: 0.48 },
  entry: { flexDirection: 'row', gap: 14 },
  time: { color: '#605f70', fontVariant: ['tabular-nums'], fontSize: 13, lineHeight: 22 },
  event: { flex: 1 },
});

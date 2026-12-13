import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useWifi } from '@/hooks/use-wifi';
import { channels, validAlias } from '../../modules/wifi';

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

function Picker<T extends string>({ label, value, options, choose }: {
  label: string; value: T; options: readonly T[]; choose: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={s.picker}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
        style={s.setting} onPress={() => setOpen(!open)}>
        <Text style={s.text}>{label}</Text>
        <Text style={s.accent}>{value} {open ? '⌃' : '⌄'}</Text>
      </Pressable>
      {open && options.map(option => (
        <Pressable key={option} accessibilityRole="button" accessibilityState={{ selected: option === value }}
          style={s.setting} onPress={() => { choose(option); setOpen(false); }}>
          <Text style={option === value ? s.accent : s.text}>{option}</Text>
          {value === option && <View style={s.dot} />}
        </Pressable>
      ))}
    </View>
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

function PinForm({ submit }: { submit: (pin: string) => void }) {
  const [pin, setPin] = useState('');
  return (
    <>
      <Text style={s.text}>PIN que muestra el iPhone</Text>
      <TextInput autoFocus accessibilityLabel="PIN del iPhone" keyboardType="number-pad"
        secureTextEntry value={pin} maxLength={16} style={s.input}
        onChangeText={value => setPin(value.replace(/\D/g, ''))} />
      <Action disabled={pin.length < 4} onPress={() => submit(pin)}>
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
          <Text style={s.title}>{wifi.direct ? 'Wi-Fi Direct' : 'Wi-Fi Aware'}</Text>
          {wifi.supportsDirect && !role && (
            <>
              <Picker label="Conexión" value={wifi.direct ? 'Wi-Fi Direct' : 'Wi-Fi Aware'}
                options={['Wi-Fi Direct', 'Wi-Fi Aware'] as const}
                choose={value => wifi.setDirect(value === 'Wi-Fi Direct')} />
              {wifi.direct && (
                <>
                  <Picker label="Transporte" value={wifi.transport}
                    options={['Híbrido', 'UDP', 'TCP'] as const} choose={wifi.setTransport} />
                  <Text style={s.muted}>El anfitrión elige el transporte. El modo híbrido usa TCP para mensajes y UDP para voz. Se priorizan los 2,4 GHz.</Text>
                </>
              )}
            </>
          )}
          {wifi.supportsVolume && (
            <View style={s.picker}>
              <View style={s.setting}>
                <Text style={s.text}>Volumen de voz</Text>
                <View style={s.volume}>
                  <Pressable accessibilityLabel="Bajar volumen" accessibilityRole="button" disabled={wifi.gain === 0}
                    onPress={() => wifi.volume(wifi.gain - 25)} style={s.step}><Text style={s.subtitle}>−</Text></Pressable>
                  <Text style={s.level}>{wifi.gain}%</Text>
                  <Pressable accessibilityLabel="Subir volumen" accessibilityRole="button" disabled={wifi.gain === 200}
                    onPress={() => wifi.volume(wifi.gain + 25)} style={s.step}><Text style={s.subtitle}>+</Text></Pressable>
                </View>
              </View>
            </View>
          )}
          {wifi.direct ? (
            <View style={s.diagram}>
              <Text style={[s.subtitle, s.white]}>
                {link ? `${wifi.members.length + 1} en el grupo` : 'Grupo Wi-Fi Direct'}
              </Text>
              <Text style={[s.text, s.white]}>
                {link && role === 'host' ? `${wifi.guests}/8 invitados directos`
                  : link ? 'Invitado' : 'Hasta 8 invitados según el móvil'}
                {wifi.actualMode ? ` · ${wifi.actualMode}` : ''}
                {wifi.frequency > 0 ? ` · ${wifi.frequency} MHz` : ''}
              </Text>
              {wifi.members.map(member => (
                <View style={s.header} key={member.id}>
                  <Text style={[s.text, s.white, { flexShrink: 1 }]}>{member.alias}</Text>
                  <Text style={[s.muted, s.white]}>
                    {channels[member.channel] ?? 'En ajustes'} · {member.hops === 1 ? 'Directo' : `${member.hops} saltos`}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
          <View style={s.diagram}>
            <View style={s.row}>
              <Phone label={alias || 'Tú'} lit />
              <View style={s.wire}>
                <Text style={[s.text, s.white]}>{link ? `${link.rtt} ms` : wifi.direct ? 'P2P' : 'UDP'}</Text>
                <Text style={s.signal}>{link ? '←━━→' : '· · · · ·'}</Text>
              </View>
              <Phone label={link?.alias ?? 'Otro móvil'} lit={!!link} />
            </View>
            <Text style={[s.text, s.white, s.center]} accessibilityLiveRegion="polite">
              {link ? (role === 'host' ? 'Conectado a ti' : 'Te has conectado') + ' · ' + link.id
                : role ? (role === 'host' ? 'Modo anfitrión' : 'Modo invitado') : 'Sin conexión'}
            </Text>
            {wifi.actualMode && <Text style={[s.white, s.center]}>
              {wifi.actualMode}{wifi.frequency > 0 ? ` · ${wifi.frequency} MHz` : ''}
            </Text>}
          </View>
          )}
          <Text selectable accessibilityLiveRegion="polite" style={[s.text, wifi.error && s.error]}>
            {wifi.available ? wifi.message : hint}
          </Text>
          {link && (
            <>
              <Action onPress={backToChat}>Abrir chat</Action>
              {Platform.OS === 'android' && (
                <Text style={s.muted}>Seguirás escuchando con la pantalla bloqueada. Para salir, pulsa Desconectar aquí o en la notificación de TranShare.</Text>
              )}
              {wifi.direct ? (
                <>
                  {wifi.automatic ? (
                    <>
                      <Text style={s.subtitle}>Malla automática</Text>
                      <Text style={s.text}>{wifi.bridge.message || 'Preparando Bluetooth LE…'}</Text>
                      <Text style={s.muted}>Los grupos cercanos comparten mensajes y voz. Para elegir los enlaces a mano, desconecta y selecciona el modo manual.</Text>
                    </>
                  ) : (
                  <>
                  <Text style={s.subtitle}>Puente Bluetooth LE</Text>
                  <Text style={s.muted}>Une dos grupos cercanos. Ofrece el puente en uno y búscalo desde el otro. Ambos compartirán voz y mensajes.</Text>
                  {!!wifi.bridge.message && <Text style={s.text}>{wifi.bridge.message}</Text>}
                  {wifi.bridge.state === 'idle' ? (
                    <View style={s.row}>
                      <Action secondary onPress={() => wifi.bridgeAction('offer')}>Ofrecer puente</Action>
                      <Action secondary onPress={() => wifi.bridgeAction('scan')}>Buscar puente</Action>
                    </View>
                  ) : (
                    <>
                      {wifi.bridge.peers.map(peer => (
                        <Action key={peer.id} onPress={() => wifi.bridgeAction(peer.id)}>{peer.name}</Action>
                      ))}
                      {wifi.bridge.state === 'incoming' && (
                        <Action onPress={() => wifi.bridgeAction('accept')}>Unir grupos</Action>
                      )}
                      <Action secondary onPress={() => wifi.bridgeAction('stop')}>
                        {wifi.bridge.state === 'connected' ? 'Cerrar puente' : 'Cancelar puente'}
                      </Action>
                    </>
                  )}
                  </>
                  )}
                </>
              ) : <Text style={s.muted}>El identificador cambia en cada sesión.</Text>}
            </>
          )}
          {wifi.available && !role && (
            <>
              <Text style={s.muted}>Tu nombre en el chat</Text>
              <TextInput style={s.input} accessibilityLabel="Tu alias" value={name} onChangeText={setName}
                autoCorrect={false} maxLength={28} returnKeyType="done" />
              {invalid && <Text style={s.error}>Usa letras, números, espacios, puntos o guiones.</Text>}
              {wifi.direct && (
                <Picker label="Malla" value={wifi.automatic ? 'Automática' : 'Manual'}
                  options={['Automática', 'Manual'] as const} choose={value => wifi.setAutomatic(value === 'Automática')} />
              )}
              {wifi.direct && wifi.automatic ? (
                <>
                  <Text style={s.muted}>Conecta y comparte mensajes y voz con grupos cercanos de TranShare.</Text>
                  <Action disabled={invalid} onPress={() => wifi.start('auto', alias)}>Conectar automáticamente</Action>
                </>
              ) : (
              <>
              <View style={s.row}>
                <Action disabled={invalid} onPress={() => wifi.start('host', alias)}>{wifi.direct ? 'Crear grupo' : 'Crear sesión'}</Action>
                <Action secondary disabled={invalid} onPress={() => wifi.start('join', alias)}>{wifi.direct ? 'Buscar grupo' : 'Buscar sesión'}</Action>
              </View>
              {ios ? (
                <>
                  <Text style={s.subtitle}>Primera conexión</Text>
                  <Text style={s.muted}>Vincula los móviles una vez con el PIN de iOS. Después crea una sesión y búscala desde el otro móvil.</Text>
                  <Action secondary disabled={invalid} onPress={() => wifi.start('host', alias, true)}>Mostrar PIN de iOS</Action>
                  <Action secondary disabled={invalid} onPress={() => wifi.start('join', alias, true)}>Vincular con otro iPhone</Action>
                </>
              ) : (
                <Text style={s.muted}>{wifi.direct ? 'Crea el grupo en un móvil. Los demás deben buscarlo y elegir el nombre del anfitrión. Acepta las invitaciones de Android.' : 'Crea una sesión en un móvil y selecciónala desde el otro. Acepta si los identificadores coinciden.'}</Text>
              )}
              </>
              )}
            </>
          )}
          {!!wifi.code && (
            <>
              <Text style={s.code}>{wifi.code}</Text>
              {role === 'host' && <Action onPress={wifi.approve}>Aceptar conexión</Action>}
            </>
          )}
          {wifi.pinLength !== undefined && <PinForm submit={wifi.submit} />}
          {wifi.peers.map(peer => (
            <Action key={peer.id} onPress={() => wifi.select(peer)}>
              {peer.name}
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
  picker: { borderWidth: 1, borderRadius: 22, borderColor: '#161616', overflow: 'hidden' },
  setting: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', paddingHorizontal: 15, minHeight: 48 },
  volume: { flexDirection: 'row', alignItems: 'center' },
  step: { height: 44, width: 40, alignItems: 'center', justifyContent: 'center' },
  level: { fontFamily: 'monospace', color: '#161616', textAlign: 'center', minWidth: 48 },
  dot: { height: 8, width: 8, borderRadius: 4, backgroundColor: '#D71916' },
  screen: { flex: 1, backgroundColor: '#F6F5F1' },
  content: { alignSelf: 'center', width: '100%', maxWidth: 520, padding: 22, gap: 14, paddingBottom: 52 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40 },
  title: { fontFamily: 'Outfit', fontSize: 33, color: '#202026' },
  subtitle: { fontFamily: 'Outfit', fontSize: 21, color: '#202026' },
  text: { fontFamily: 'Outfit', color: '#202026', fontSize: 16, lineHeight: 22 },
  muted: { fontFamily: 'Outfit', color: '#605f70', fontSize: 15, lineHeight: 21 },
  accent: { fontFamily: 'Outfit', color: '#C91C18', fontSize: 17 },
  white: { color: '#fff' },
  center: { textAlign: 'center' },
  error: { color: '#aa2740' },
  diagram: { backgroundColor: '#1e1d24', borderRadius: 28, padding: 22, gap: 18 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  phoneColumn: { flex: 1, alignItems: 'center', gap: 9 },
  phone: { width: 36, height: 58, borderRadius: 10, borderWidth: 2, borderColor: '#aba8ba',
    justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 4 },
  livePhone: { backgroundColor: '#D71916', borderColor: '#FF9290' },
  homeBar: { width: 14, height: 2, borderRadius: 2, backgroundColor: '#fff' },
  wire: { alignItems: 'center', paddingTop: 6 },
  signal: { color: '#FFFFFF', fontSize: 20 },
  input: { paddingHorizontal: 16, backgroundColor: '#fff', borderRadius: 14, minHeight: 50,
    fontSize: 17, fontFamily: 'Outfit', color: '#202026' },
  code: { color: '#C91C18', textAlign: 'center', fontSize: 26, fontVariant: ['tabular-nums'] },
  action: { flexGrow: 1, minHeight: 50, paddingHorizontal: 14, paddingVertical: 12, alignItems: 'center',
    justifyContent: 'center', borderRadius: 16, backgroundColor: '#D71916' },
  secondary: { backgroundColor: '#E6E5E1' },
  dim: { opacity: 0.48 },
  entry: { flexDirection: 'row', gap: 14 },
  time: { color: '#605f70', fontVariant: ['tabular-nums'], fontSize: 13, lineHeight: 22 },
  event: { flex: 1 },
});

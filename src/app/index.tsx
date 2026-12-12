import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { type ComponentRef, useRef, useState } from 'react';
import {
  KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const janice = { name: 'Janice King', color: '#ff657f', avatar: require('@/assets/images/janice.svg') };
const matthew = { name: 'Matthew White', color: '#6985ef' };

type GroupProps = {
  author?: { name: string; color: string; avatar?: number };
  messages: string[];
};

function MessageGroup({ author, messages }: GroupProps) {
  return (
    <View style={[styles.group, !author && styles.outgoing]}>
      {author && (
        <View style={[styles.avatar, { backgroundColor: author.color }]}>
          {author.avatar ? (
            <Image source={author.avatar} style={StyleSheet.absoluteFill} />
          ) : (
            <Text style={[styles.small, styles.white]}>{author.name[0]}</Text>
          )}
        </View>
      )}
      <View style={[styles.messages, !author && styles.alignRight]}>
        {messages.map((message, index) => (
          <View
            key={index}
            style={[
              styles.bubble,
              !author && styles.purple,
              index === messages.length - 1 && (author ? styles.leftTail : styles.rightTail),
            ]}>
            {author && index === 0 && (
              <Text style={[styles.small, { color: author.color }]}>{author.name}</Text>
            )}
            <Text style={[styles.text, !author && styles.white]}>{message}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export default function ChatScreen() {
  const scroll = useRef<ComponentRef<ScrollView>>(null);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState(['I wish to explore it all! 😎']);

  function send() {
    const message = draft.trim();
    if (!message) return;
    setMessages(previous => [...previous, message]);
    setDraft('');
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.container}>
        <View style={styles.panel}>
          <Link href="/wifi" style={styles.wifi}>Wi-Fi Aware  ›</Link>
          <ScrollView
            ref={scroll}
            contentContainerStyle={styles.history}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            onLayout={() => scroll.current?.scrollToEnd({ animated: false })}
            onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
            <Text style={[styles.small, styles.date]}>Jun 12, 20:38</Text>
            <MessageGroup messages={[
              'Hi, I’m planning a visit to Madrid. Any spots suggestions?',
              'Considering my trip this May ☀️',
            ]} />
            <MessageGroup author={janice} messages={[
              'Hola!',
              'You came to the right place. I know plenty of good spots in Madrid!',
              'Any specific interests you have?',
            ]} />
            <MessageGroup author={matthew} messages={['Muzeums, restaurants, etc.']} />
            <MessageGroup messages={messages} />
          </ScrollView>
          <View style={styles.composer}>
            <Image source={require('@/assets/images/folder-plus.svg')} style={styles.folder} />
            <TextInput
              style={styles.input}
              placeholder="Your message"
              placeholderTextColor="#a09eae"
              accessibilityLabel="Your message"
              value={draft}
              onChangeText={setDraft}
              onSubmitEditing={send}
              submitBehavior="submit"
              returnKeyType="send"
            />
            {!!draft.trim() && (
              <Pressable accessibilityRole="button" accessibilityLabel="Send" onPress={send}
                hitSlop={6} style={styles.send}>
                <Text style={styles.arrow}>↑</Text>
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f4f3fc' },
  container: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', padding: 14 },
  wifi: { paddingHorizontal: 20, paddingVertical: 14, alignSelf: 'flex-end', color: '#5642ca', fontFamily: 'Outfit', fontSize: 16 },
  panel: { flex: 1, borderRadius: 34, backgroundColor: '#fff', overflow: 'hidden' },
  history: {
    flexGrow: 1, justifyContent: 'flex-end', gap: 16,
    paddingHorizontal: '5%', paddingTop: 32, paddingBottom: 28,
  },
  date: { color: '#9192a7', textAlign: 'center', marginBottom: 16 },
  group: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingRight: '3%' },
  outgoing: { justifyContent: 'flex-end', paddingRight: 4, paddingLeft: '14%' },
  avatar: {
    width: 32, height: 32, borderRadius: 16, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
  },
  messages: { flexShrink: 1, alignItems: 'flex-start', gap: 4 },
  alignRight: { alignItems: 'flex-end' },
  bubble: {
    backgroundColor: '#f5f5f7', borderRadius: 16,
    paddingVertical: 16, paddingHorizontal: 20, gap: 4,
  },
  purple: { backgroundColor: '#7062eb' },
  leftTail: { borderBottomLeftRadius: 0 },
  rightTail: { borderBottomRightRadius: 0 },
  text: { fontFamily: 'Outfit', fontSize: 15.5, lineHeight: 20, color: '#202026' },
  small: { fontFamily: 'Outfit', fontSize: 12.5, lineHeight: 16 },
  white: { color: '#fff' },
  composer: {
    flexDirection: 'row', alignItems: 'center', gap: 16, marginHorizontal: 16,
    marginBottom: 16, paddingLeft: 20, paddingRight: 14, minHeight: 72,
    backgroundColor: '#1e1d24', borderRadius: 24, borderTopLeftRadius: 12,
    borderTopRightRadius: 12, boxShadow: '0 12px 36px rgba(100, 84, 220, 0.16)',
  },
  folder: { width: 23, height: 23 },
  input: { flex: 1, fontFamily: 'Outfit', fontSize: 15, color: '#fff', minHeight: 48 },
  send: {
    width: 36, height: 36, borderRadius: 18, backgroundColor: '#7062eb',
    justifyContent: 'center', alignItems: 'center',
  },
  arrow: { fontSize: 22, color: '#fff' },
});

import { Outfit_400Regular } from '@expo-google-fonts/outfit/400Regular';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { WifiProvider } from '@/hooks/use-wifi';

export default function RootLayout() {
  const [loaded, error] = useFonts({ Outfit: Outfit_400Regular });
  if (!loaded && !error) return null;

  return (
    <WifiProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }} />
    </WifiProvider>
  );
}

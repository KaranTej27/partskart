import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { AppProvider } from '@/components/app-provider';
import { colors } from '@/theme';

const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.canvas, card: colors.canvas, text: colors.ink, border: colors.line, primary: colors.ink } };

export default function RootLayout() {
  return (
    <ThemeProvider value={theme}>
      <AppProvider>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.canvas },
            headerShadowVisible: false,
            headerTintColor: colors.ink,
            headerTitleStyle: { fontWeight: '600' },
            headerBackButtonDisplayMode: 'minimal',
            contentStyle: { backgroundColor: colors.canvas },
          }}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="search" options={{ title: 'Find a part' }} />
          <Stack.Screen name="check/[id]" options={{ title: 'Availability' }} />
          <Stack.Screen name="order/[code]" options={{ title: 'Your order' }} />
          <Stack.Screen name="orders" options={{ title: 'Your orders' }} />
          <Stack.Screen name="profile" options={{ title: 'Your profile' }} />
          <Stack.Screen name="partner" options={{ title: 'Partner' }} />
          <Stack.Screen name="rider" options={{ title: 'Rider' }} />
          <Stack.Screen name="job/[token]" options={{ title: 'Delivery job' }} />
          <Stack.Screen name="server" options={{ title: 'Server', presentation: 'modal' }} />
        </Stack>
      </AppProvider>
    </ThemeProvider>
  );
}

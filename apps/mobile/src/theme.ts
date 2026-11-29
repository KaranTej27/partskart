/** The same black and white world as the website: ink on a pale canvas, hairlines, pill buttons. */

import { Platform } from 'react-native';

export const colors = {
  ink: '#0e0e0e',
  soft: '#595959',
  faint: '#8a8a8a',
  canvas: '#f3f3f3',
  surface: '#ffffff',
  line: 'rgba(14, 14, 14, 0.14)',
  lineStrong: 'rgba(14, 14, 14, 0.32)',
  wash: 'rgba(14, 14, 14, 0.05)',
  onInk: '#f3f3f3',
  onInkSoft: '#a6a6a6',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 8, md: 10, lg: 16, pill: 999 } as const;

export const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, Consolas, monospace' });

/** Screens stay phone-width even in the browser preview. */
export const maxWidth = 520;

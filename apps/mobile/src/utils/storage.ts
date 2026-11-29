/** Small key-value storage on the phone. The browser preview uses storage.web.ts instead. */

import Storage from 'expo-sqlite/kv-store';

export const storage = {
  get(key: string): string | null {
    try {
      return Storage.getItemSync(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      Storage.setItemSync(key, value);
    } catch {}
  },
};

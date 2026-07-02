import * as SecureStore from 'expo-secure-store';

const API_KEY_STORAGE_KEY = 'anthropic_api_key';

export async function loadApiKey(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(API_KEY_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function saveApiKey(key: string): Promise<void> {
  if (key) {
    await SecureStore.setItemAsync(API_KEY_STORAGE_KEY, key);
  } else {
    await SecureStore.deleteItemAsync(API_KEY_STORAGE_KEY);
  }
}

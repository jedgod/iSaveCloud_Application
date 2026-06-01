declare module 'react-native' {
  export const Alert: any;
  export const Pressable: any;
  export const StyleSheet: any;
  export const Text: any;
  export const TextInput: any;
  export const View: any;
  export const FlatList: any;
}

declare module 'expo-secure-store' {
  export function getItemAsync(key: string): Promise<string | null>;
  export function setItemAsync(key: string, value: string): Promise<void>;
  export function deleteItemAsync(key: string): Promise<void>;
}

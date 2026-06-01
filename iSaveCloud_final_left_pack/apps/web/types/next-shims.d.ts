declare module 'next/headers' {
  export function cookies(): {
    get(name: string): { value: string } | undefined;
  };
}

declare module 'next/navigation' {
  export function redirect(path: string): never;
}

type Factory<T> = () => T;

class DIContainer {
  private singletons = new Map<string, unknown>();

  registerSingleton<T>(key: string, factory: Factory<T>): T {
    if (!this.singletons.has(key)) {
      this.singletons.set(key, factory());
    }

    return this.singletons.get(key) as T;
  }

  resolve<T>(key: string): T {
    if (!this.singletons.has(key)) {
      throw new Error(`Dependency not found: ${key}`);
    }

    return this.singletons.get(key) as T;
  }
}

export const container = new DIContainer();

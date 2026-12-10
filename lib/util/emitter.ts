export class Emitter<T extends Record<string, any>> {
  private map = new Map<keyof T, Set<(payload: any) => void>>();
  on<K extends keyof T>(evt: K, cb: (p: T[K]) => void): () => void {
    let set = this.map.get(evt);
    if (!set) {
      set = new Set();
      this.map.set(evt, set);
    }
    set.add(cb);
    return () => set!.delete(cb);
  }
  emit<K extends keyof T>(evt: K, payload: T[K]): void {
    const set = this.map.get(evt);
    if (!set) return;
    for (const cb of Array.from(set)) {
      try {
        cb(payload);
      } catch {}
    }
  }
}

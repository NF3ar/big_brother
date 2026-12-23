export class Signal {
  private listeners = new Set<() => void>();
  subscribe(listener: () => void) { this.listeners.add(listener); }
  notify() { for (const listener of this.listeners) listener(); }
}

export function append<K, V>(map: Map<K, V[]>, key: K, item: V): void {
  const known = map.get(key);
  if (known) known.push(item);
  else map.set(key, [item]);
}

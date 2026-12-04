/**
 * Cache mémoire à durée de vie (TTL) pour la page publique : absorbe un pic
 * d'inscriptions sans solliciter la base à chaque affichage. Invalidé à chaque
 * modification de l'événement (programme, comité, validation…).
 */
const store = globalThis.__r6Cache || (globalThis.__r6Cache = new Map());

export async function cached(key, ttlMs, loader) {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.value;
  if (hit?.pending) return hit.pending;
  const pending = loader().then((value) => {
    store.set(key, { value, expires: Date.now() + ttlMs });
    return value;
  }).catch((err) => {
    store.delete(key);
    throw err;
  });
  store.set(key, { ...hit, pending, expires: 0 });
  return pending;
}

export function invalidate(prefix) {
  for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key);
}

export function invalidatePublic() {
  invalidate('public:');
}

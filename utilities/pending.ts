import { PENDING } from '../pages/types/dealer.types';

/** Dotted paths of every PENDING value inside a configuration object. */
export function findPending(value: unknown, path = ''): string[] {
  if (value === PENDING) return [path];
  if (Array.isArray(value)) return value.flatMap((v, i) => findPending(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => findPending(v, path ? `${path}.${k}` : k));
  }
  return [];
}

export function isPending(value: unknown): value is typeof PENDING {
  return value === PENDING;
}

/** Narrow a Configurable<T> to T, or fail with the exact config path that is missing. */
export function requireValue<T>(value: T | typeof PENDING, what: string): T {
  if (value === PENDING) throw new Error(`Configuration value "${what}" is PENDING (not supplied). Fill it in the suite config.`);
  return value;
}

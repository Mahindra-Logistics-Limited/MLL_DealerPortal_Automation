import { randomBytes } from 'node:crypto';
import { zonedParts } from './dateTimeUtils';

const pad = (n: number) => String(n).padStart(2, '0');

/** REF + yyyyMMddHHmmss (application timezone) + 6 random hex characters. Example: REF20261029141835A7F3C2 */
export function generateReferenceNumber(now: Date, timeZone: string, random: () => string = () => randomBytes(3).toString('hex').toUpperCase()): string {
  const p = zonedParts(now, timeZone);
  return `REF${p.year}${pad(p.month)}${pad(p.day)}${pad(p.hour)}${pad(p.minute)}${pad(p.second)}${random()}`;
}

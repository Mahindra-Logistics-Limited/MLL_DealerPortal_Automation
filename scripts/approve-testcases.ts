/**
 * Records the approval of test cases that a human has set to APPROVED in the workbook.
 *
 *   npm run approve -- --ids TC_INDENT_001,TC_VEHICLE_001 --by "Your Name"
 *   npm run approve -- --all-new --by "Your Name"     (only cases with no recorded approval)
 *
 * Changing an approved case afterwards (title, steps, expected ...) invalidates the approval;
 * review the change and run this command with --ids again.
 */
import * as path from 'node:path';
import { contentHash, loadLock, saveLock } from '../src/core/approvals';
import { readAllTestCases } from '../src/core/excel';

(async () => {
  const args = process.argv.slice(2);
  const arg = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
  const ids = arg('ids')?.split(',').map((s) => s.trim()).filter(Boolean) ?? [];
  const allNew = args.includes('--all-new');
  const by = arg('by') ?? process.env.USERNAME ?? process.env.USER ?? 'unknown';
  if (!ids.length && !allNew) {
    console.error('Use --ids ID1,ID2 or --all-new');
    process.exit(2);
  }

  const root = path.resolve(__dirname, '..');
  const lockFile = path.join(root, 'approvals', 'approval-lock.json');
  const records = await readAllTestCases(path.join(root, 'testcases'));
  const lock = loadLock(lockFile);

  const targets = allNew ? [...records.values()].filter((r) => !lock.approvals[r.id]).map((r) => r.id) : ids;
  let changed = 0;
  for (const id of targets) {
    const rec = records.get(id);
    if (!rec) { console.error(`${id}: not found in any workbook`); continue; }
    if (rec.status !== 'APPROVED') { if (!allNew) console.error(`${id}: Status is ${rec.status}; set it to APPROVED in the workbook first`); continue; }
    lock.approvals[id] = { hash: contentHash(rec), approvedAt: new Date().toISOString(), approvedBy: by, sourceFile: rec.sourceFile };
    console.log(`${id}: approval recorded by ${by}`);
    changed++;
  }
  const stale = [...records.values()].filter((r) => r.status === 'APPROVED' && lock.approvals[r.id] && lock.approvals[r.id].hash !== contentHash(r));
  stale.forEach((r) => console.warn(`${r.id}: content changed since approval; re-run with --ids ${r.id} after review`));
  saveLock(lockFile, lock);
  console.log(`${changed} approval(s) recorded.`);
})();

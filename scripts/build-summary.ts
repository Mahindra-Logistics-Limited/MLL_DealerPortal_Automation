/**
 * Rebuilds reports/dealer/summary.html from reports/dealer/results.json (the last run), without running the tests.
 *   npm run report:build            build only
 *   npm run report                  build, then open in the browser
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { toRow, type RunInfo } from '../utilities/report/summary';
import { writeReports } from '../utilities/report/write';

interface JsonStep { title: string; duration?: number; error?: unknown }
interface JsonResult { status: RunInfo['status']; duration: number; error?: { message?: string }; attachments?: { name: string; path?: string }[]; steps?: JsonStep[]; startTime?: string }
interface JsonTest { annotations?: { type: string; description?: string }[]; results: JsonResult[] }
interface JsonSpec { title: string; file: string; tests: JsonTest[] }
interface JsonSuite { specs?: JsonSpec[]; suites?: JsonSuite[] }

const root = path.resolve(__dirname, '..');
const resultsFile = path.join(root, 'reports', 'dealer', 'results.json');
if (!fs.existsSync(resultsFile)) {
  console.error('No reports/dealer/results.json yet. Run a test first (npm run test:inbound).');
  process.exit(1);
}
const json = JSON.parse(fs.readFileSync(resultsFile, 'utf8')) as { suites: JsonSuite[]; stats?: { startTime?: string; duration?: number }; config?: { projects?: { name: string }[] } };

const runs: RunInfo[] = [];
const walk = (s: JsonSuite) => {
  for (const spec of s.specs ?? []) {
    for (const t of spec.tests) {
      const r = t.results[t.results.length - 1]; // final attempt
      if (!r) continue;
      runs.push({
        title: spec.title,
        file: path.join(root, 'tests', spec.file),
        status: r.status,
        durationMs: r.duration,
        errorMessage: r.error?.message,
        annotations: t.annotations ?? [],
        attachments: r.attachments ?? [],
        steps: (r.steps ?? []).map((st) => ({ title: st.title, durationMs: st.duration ?? 0, failed: !!st.error })),
      });
    }
  }
  (s.suites ?? []).forEach(walk);
};
json.suites.forEach(walk);

const rows = runs.filter((r) => !/[\\/]smoke[\\/]|[\\/]standin[\\/]/i.test(r.file)).map(toRow);
const { summaryFile } = writeReports(rows, { startedAt: new Date(json.stats?.startTime ?? Date.now()), durationMs: json.stats?.duration ?? 0, browser: json.config?.projects?.[0]?.name }, path.join(root, 'reports', 'dealer'));
const out = path.join(root, 'reports', 'dealer', 'summary.html');
console.log(`Reports written for ${rows.length} test case(s). Summary: ${summaryFile}`);

if (process.argv.includes('--open')) {
  spawn('cmd', ['/c', 'start', '""', out], { stdio: 'ignore', detached: true }).unref();
}

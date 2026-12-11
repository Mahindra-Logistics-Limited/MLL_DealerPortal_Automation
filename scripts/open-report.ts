import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const latest = path.resolve(__dirname, '..', 'runs', 'latest.json');
if (!fs.existsSync(latest)) {
  console.error('No report yet. Run: npm run execute:configured:headless');
  process.exit(1);
}
const { html } = JSON.parse(fs.readFileSync(latest, 'utf8'));
console.log(`Opening ${html}`);
const opener = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', html]] : process.platform === 'darwin' ? ['open', [html]] : ['xdg-open', [html]];
spawn(opener[0] as string, opener[1] as string[], { detached: true, stdio: 'ignore' }).unref();

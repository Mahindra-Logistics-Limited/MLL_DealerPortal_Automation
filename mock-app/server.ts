/**
 * Tiny in-memory demo application (login, dashboard, indents, vehicle assignment) used to demonstrate
 * and verify the framework without a real application. Never used when APP_ENV is not "mock".
 */
import * as http from 'node:http';
import * as dotenv from 'dotenv';

dotenv.config({ path: '.env.demo' });

const PORT = Number(process.env.MOCK_PORT ?? new URL(process.env.BASE_URL ?? 'http://localhost:4300').port ?? 4300);
const USER = process.env.MOCK_USERNAME ?? 'qa.user';
const PASS = process.env.MOCK_PASSWORD ?? 'change-me';
const VEHICLES = ['MH12AB1234', 'MH14CD5678', 'KA01EF9012'];

interface Indent {
  id: string;
  customer: string;
  pickup: string;
  drop: string;
  status: string;
  vehicle: string;
}
const indents = new Map<string, Indent>();
const sessions = new Set<string>();
let counter = 1000;

const page = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><nav><a href="/dashboard">Home</a></nav>${body}</body></html>`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function readBody(req: http.IncomingMessage): Promise<URLSearchParams> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(new URLSearchParams(data)));
  });
}

const indentForm = (error = '') =>
  page(
    'Create Indent',
    `<h1>Create Indent</h1>${error ? `<p data-testid="form-error">${esc(error)}</p>` : ''}
<form method="post" action="/indents">
<label>Customer <input data-testid="indent-customer" name="customer"></label>
<label>Pickup <input data-testid="indent-pickup" name="pickup"></label>
<label>Drop <input data-testid="indent-drop" name="drop"></label>
<button data-testid="indent-submit" type="submit">Create</button></form>`,
  );

const indentView = (i: Indent) =>
  page(
    'Indent',
    `<h1>Indent <span data-testid="indent-id">${i.id}</span></h1>
<p>Customer: ${esc(i.customer)}</p><p>Status: <span data-testid="indent-status">${i.status}</span></p>
<p>Vehicle: <span data-testid="indent-vehicle">${i.vehicle || '-'}</span></p>
<a href="/indents/${i.id}/assign-vehicle">Assign vehicle</a>`,
  );

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const sid = /sid=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
  const authed = !!sid && sessions.has(sid);
  const send = (code: number, body: string, type = 'text/html', headers: Record<string, string> = {}) => {
    res.writeHead(code, { 'Content-Type': type, ...headers });
    res.end(body);
  };
  const redirect = (to: string, headers: Record<string, string> = {}) => {
    res.writeHead(303, { Location: to, ...headers });
    res.end();
  };

  if (url.pathname === '/health') return send(200, 'ok', 'text/plain');
  if (url.pathname === '/login' && req.method === 'GET') {
    return send(
      200,
      page(
        'Login',
        `<h1>Login</h1>${url.searchParams.get('error') ? '<p data-testid="login-error">Invalid username or password</p>' : ''}
<form method="post" action="/login"><input data-testid="username" name="username"><input data-testid="password" name="password" type="password">
<button data-testid="login-submit" type="submit">Sign in</button></form>`,
      ),
    );
  }
  if (url.pathname === '/login' && req.method === 'POST') {
    const b = await readBody(req);
    if (b.get('username') === USER && b.get('password') === PASS) {
      const id = Math.random().toString(36).slice(2);
      sessions.add(id);
      return redirect('/dashboard', { 'Set-Cookie': `sid=${id}; Path=/; HttpOnly` });
    }
    return redirect('/login?error=1');
  }
  if (!authed) return url.pathname.startsWith('/api/') ? send(401, '{}', 'application/json') : redirect('/login');

  if (url.pathname === '/dashboard') {
    return send(200, page('Dashboard', '<h1 data-testid="dashboard-heading">Dashboard</h1><a href="/indents/new">Create Indent</a>'));
  }
  if (url.pathname === '/indents/new') return send(200, indentForm());
  if (url.pathname === '/indents' && req.method === 'POST') {
    const b = await readBody(req);
    if (!b.get('customer')?.trim()) return send(200, indentForm('Customer is required'));
    const id = `IND-${++counter}`;
    indents.set(id, {
      id,
      customer: b.get('customer')!,
      pickup: b.get('pickup') ?? '',
      drop: b.get('drop') ?? '',
      status: 'CREATED',
      vehicle: '',
    });
    return redirect(`/indents/${id}`);
  }
  const api = /^\/api\/indents\/([^/]+)$/.exec(url.pathname);
  if (api) {
    const i = indents.get(decodeURIComponent(api[1]));
    return i ? send(200, JSON.stringify(i), 'application/json') : send(404, '{}', 'application/json');
  }
  const assign = /^\/indents\/([^/]+)\/assign-vehicle$/.exec(url.pathname);
  if (assign) {
    const i = indents.get(decodeURIComponent(assign[1]));
    if (!i) return send(404, page('Not found', '<h1>Indent not found</h1>'));
    if (req.method === 'POST') {
      const b = await readBody(req);
      i.vehicle = b.get('vehicle') ?? '';
      i.status = 'VEHICLE_ASSIGNED';
      return redirect(`/indents/${i.id}`);
    }
    return send(
      200,
      page(
        'Assign Vehicle',
        `<h1>Assign Vehicle to ${i.id}</h1><form method="post"><select data-testid="vehicle-select" name="vehicle">${VEHICLES.map((v) => `<option>${v}</option>`).join('')}</select>
<button data-testid="vehicle-submit" type="submit">Assign</button></form>`,
      ),
    );
  }
  const view = /^\/indents\/([^/]+)$/.exec(url.pathname);
  if (view) {
    const i = indents.get(decodeURIComponent(view[1]));
    return i ? send(200, indentView(i)) : send(404, page('Not found', '<h1>Indent not found</h1>'));
  }
  return send(404, page('Not found', '<h1>Not found</h1>'));
});

server.listen(PORT, '127.0.0.1', () => console.log(`Mock app listening on http://localhost:${PORT}`));

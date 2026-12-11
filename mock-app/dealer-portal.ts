/**
 * STAND-IN for the Dealer Portal, used only to self-test the framework mechanics (SSO login, three roles,
 * one indent verified by all roles, sequence, reports, evidence). Its HTML is invented to match the captions in
 * the scenario description; it says NOTHING about whether the real portal's DOM matches.
 *
 *   CUSTOMER_USERNAME=... (etc.) npx tsx mock-app/dealer-portal.ts      (port 4400)
 */
import * as http from 'node:http';
import { zonedParts } from '../utilities/dateTimeUtils';

const PORT = Number(process.env.STANDIN_PORT ?? 4400);
const TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';
const users: Record<string, string> = {};
for (const [r, u, p] of [
  ['customer', 'CUSTOMER_USERNAME', 'CUSTOMER_PASSWORD'],
  ['operationsManager', 'OPERATIONS_MANAGER_USERNAME', 'OPERATIONS_MANAGER_PASSWORD'],
]) users[`${process.env[u]}\u0000${process.env[p]}`] = r;

interface Indent { id: string; ref: string; type: string; movement: string; customer: string; service: string; vehicleType: string; count: string; returnable: string; dedicated: string; consignor: string; consignee: string; pickupDate: string; pickupTime: string; status: string; created: string }
const indents: Indent[] = [];
const sessions = new Map<string, string>();
const names = new Map<string, string>();
let nextId = 178400;
const pad = (n: number) => String(n).padStart(2, '0');

const loginPage = `<!doctype html><html><head><title>MLL - SSO</title></head><body><form id="loginform" action="/sso/token" method="POST">
<input id="login-username" name="username" type="text" placeholder="Username"><input id="login-password" name="password" type="password" placeholder="Password">
<div id="login-otp-div" style="display:none"><input id="login-otp" name="login_otp"></div><div id="session-otp-div" style="display:none"><input id="session-otp" name="session_otp"></div>
<button type="submit" id="login">Login</button></form></body></html>`;

const opt = (items: string[]) => items.map((i) => `<option>${i}</option>`).join('');
const portal = (view: 'home' | 'create' | 'list') => `<!doctype html><html><head><title>Dealer Portal</title></head><body>
<nav><a href="/portal">Indent</a> <a href="/indent/create">Create Indent</a> <a href="/indent/list">Indent List</a></nav>
<div style="float:right"><button id="um"></button><ul id="uml" hidden><li><a href="/logout">Logout</a></li></ul></div><div id="toast-area"></div>
<main>
${view === 'create' ? `<section id="step1"><h2>Create Indent</h2>
<label for="f-type">Type</label><select id="f-type"><option></option>${opt(['Vehicle', 'Container'])}</select>
<label for="f-move">Movement Type</label><select id="f-move"><option></option>${opt(['Inbound', 'Outbound'])}</select>
<label for="f-cust">Customer</label><select id="f-cust"><option></option>${opt(['AS NASIK PLANT (A003)', 'OTHER PLANT (B001)'])}</select>
<label for="f-svc">Service</label><select id="f-svc"><option></option>${opt(['FTL-Normal', 'FTL-Express'])}</select>
<label for="f-vt">Vehicle Type</label><select id="f-vt"><option></option>${opt(['Pickup_1.2MT_6FT', 'Truck_9MT'])}</select>
<label for="f-vc">Vehicle Count</label><input id="f-vc"><label for="f-ref">Reference Number</label><input id="f-ref">
<button id="next">Next</button></section>
<section id="step2" style="display:none"><fieldset><legend id="lg">Customer</legend><div id="fsbody" style="display:none">
<label for="f-cr">Consignor 1</label><select id="f-cr"><option></option>${opt(['AS NASIK PLANT (A003)', 'X PLANT (C1)'])}</select>
<label for="f-ce">Consignee 1</label><select id="f-ce"><option></option>${opt(['AS ZAHEERABAD PLANT (A005)', 'Y PLANT (C2)'])}</select></div></fieldset>
<label for="f-pd">Pickup Date</label><input id="f-pd"><label for="f-pt">Pickup Time</label><input id="f-pt"><button id="save">Save</button></section>` : ''}
<section id="listview" style="${view === 'list' ? '' : 'display:none'}"><label for="s-type">Select Search Type</label><select id="s-type"><option></option>${opt(['Indent Id', 'Reference Number'])}</select>
<input placeholder="Search here" id="s-box"><button id="apply">Apply</button>
<table><thead><tr><th>Indent ID</th><th>Indent Type</th><th>Created Date</th><th>Indent Status</th><th>Actions</th></tr></thead><tbody id="rows"></tbody></table></section>
</main><div id="dlg-host"></div>
<script>
const $=s=>document.querySelector(s); fetch('/api/me').then(r=>r.json()).then(m=>{$('#um').textContent=m.name;$('#um').onclick=()=>$('#uml').hidden=!$('#uml').hidden;}); const v=s=>$(s).value;
const row=(l,x)=>'<div><span>'+l+'</span> <span>'+x+'</span></div>';
function dialog(title,html,buttons){ $('#dlg-host').innerHTML='<div role="dialog" aria-label="'+title+'"><h3>'+title+'</h3>'+html+(buttons||'')+'</div>'; }
const mon=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function disp(d,t){const [dd,mm,yy]=d.split('/');return pad(dd)+'-'+mon[+mm-1]+'-'+yy+', '+t;} function pad(n){return String(n).padStart(2,'0');}
function details(i){return row('Indent ID',i.id)+row('Indent Type',i.type)+row('Movement Type',i.movement)+row('Reference Number',i.ref)+row('Customer',i.customer)+row('Service',i.service)+row('Vehicle Type',i.vehicleType)+row('Vehicle Count',i.count)+row('Returnable',i.returnable)+row('Dedicated',i.dedicated)+row('Consignor',i.consignor)+row('Consignee',i.consignee)+row('Pickup Date',disp(i.pickupDate,i.pickupTime));}
if($('#next')){ $('#next').onclick=()=>{$('#step2').style.display='';$('#lg').textContent=v('#f-cust');$('#lg').onclick=()=>$('#fsbody').style.display='';};
 $('#save').onclick=async()=>{const body={type:v('#f-type'),movement:v('#f-move'),customer:v('#f-cust'),service:v('#f-svc'),vehicleType:v('#f-vt'),count:v('#f-vc'),ref:v('#f-ref'),consignor:v('#f-cr'),consignee:v('#f-ce'),pickupDate:v('#f-pd'),pickupTime:v('#f-pt'),returnable:'No',dedicated:'No'};
  const i=await (await fetch('/api/indents',{method:'POST',body:JSON.stringify(body)})).json(); window.__id=i.id;
  dialog('Indent Preview',details({...i,type:i.type}),'<button id="sub">Submit</button>');
  $('#sub').onclick=async()=>{await fetch('/api/indents/'+i.id+'/submit',{method:'POST'});$('#dlg-host').innerHTML='';$('#toast-area').innerHTML='<div role="alert">Trip Created Successfully</div>';$('#step1').style.display='none';$('#step2').style.display='none';$('#listview').style.display='';};};}
$('#apply').onclick=async()=>{const q=v('#s-box').trim();const list=await (await fetch('/api/indents?by='+encodeURIComponent(v('#s-type'))+'&q='+encodeURIComponent(q))).json();
 $('#rows').innerHTML=list.map(i=>'<tr><td>'+i.id+'</td><td>'+i.type+'</td><td>'+i.created+'</td><td>'+i.status+'</td><td><button title="View LR Details" data-id="'+i.id+'">LR</button></td></tr>').join('');
 document.querySelectorAll('button[data-id]').forEach(b=>b.onclick=async()=>{const i=await (await fetch('/api/indents/'+b.dataset.id)).json();dialog('LR Details',details(i),'');});};
</script></body></html>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const sid = /sid=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
  const role = sid ? sessions.get(sid) : undefined;
  const send = (code: number, body: string, type = 'text/html', h: Record<string, string> = {}) => (res.writeHead(code, { 'Content-Type': type, ...h }), res.end(body));
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    if (url.pathname === '/sso/login') return send(200, loginPage);
    if (url.pathname === '/sso/token' && req.method === 'POST') {
      const f = new URLSearchParams(raw);
      const r = users[`${f.get('username')}\u0000${f.get('password')}`];
      if (!r) return send(200, loginPage);
      const id = Math.random().toString(36).slice(2);
      sessions.set(id, r);
      names.set(id, f.get('username') ?? '');
      return send(303, '', 'text/plain', { Location: '/portal', 'Set-Cookie': `sid=${id}; Path=/; HttpOnly` });
    }
    if (url.pathname === '/logout') { if (sid) sessions.delete(sid); return send(303, '', 'text/plain', { Location: '/sso/login', 'Set-Cookie': 'sid=; Path=/; Max-Age=0' }); }
    if (!role) return send(303, '', 'text/plain', { Location: '/sso/login' });
    if (url.pathname === '/api/me') return send(200, JSON.stringify({ name: names.get(sid!) }), 'application/json');
    if (url.pathname === '/portal') return send(200, portal('home'));
    if (url.pathname === '/indent/create') return send(role === 'customer' ? 200 : 403, role === 'customer' ? portal('create') : 'Forbidden');
    if (url.pathname === '/indent/list') return send(200, portal('list'));
    if (url.pathname === '/api/indents' && req.method === 'POST') {
      const b = JSON.parse(raw);
      const p = zonedParts(new Date(), TZ);
      const i: Indent = { id: String(++nextId), ref: b.ref, type: b.type, movement: b.movement, customer: b.customer, service: b.service, vehicleType: b.vehicleType, count: b.count, returnable: b.returnable, dedicated: b.dedicated, consignor: b.consignor, consignee: b.consignee, pickupDate: b.pickupDate, pickupTime: b.pickupTime, status: 'Draft', created: `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}` };
      indents.push(i);
      return send(200, JSON.stringify(i), 'application/json');
    }
    const sub = /^\/api\/indents\/(\d+)\/submit$/.exec(url.pathname);
    if (sub) { const i = indents.find((x) => x.id === sub[1]); if (i) i.status = process.env.STANDIN_BREAK === 'status' ? 'Pending' : 'Submitted'; return send(200, '{}', 'application/json'); }
    const one = /^\/api\/indents\/(\d+)$/.exec(url.pathname);
    if (one) return send(200, JSON.stringify(indents.find((x) => x.id === one[1]) ?? {}), 'application/json');
    if (url.pathname === '/api/indents') {
      const q = url.searchParams.get('q') ?? '';
      const by = url.searchParams.get('by');
      return send(200, JSON.stringify(indents.filter((i) => (by === 'Indent Id' ? i.id === q : i.ref === q))), 'application/json');
    }
    return send(404, 'not found');
  });
});
server.listen(PORT, '127.0.0.1', () => console.log(`Stand-in Dealer Portal on http://localhost:${PORT}`));

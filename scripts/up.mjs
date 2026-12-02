import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const api = join(root, 'apps', 'api');
const web = join(root, 'apps', 'web');
const mobile = join(root, 'apps', 'mobile');
const win = process.platform === 'win32';
const args = new Set(process.argv.slice(2));
const withApp = !args.has('--no-app');

const color = { db: 36, api: 35, web: 32, app: 33, up: 34 };
const tag = (name) => `\x1b[${color[name]}m${name.padEnd(3)} |\x1b[0m`;
const say = (msg) => console.log(`${tag('up')} ${msg}`);
const fail = (msg) => {
  console.error(`${tag('up')} \x1b[31m${msg}\x1b[0m`);
  process.exit(1);
};

function run(cmd, argv, cwd, label) {
  const r = spawnSync(cmd, argv, { cwd, stdio: 'inherit', shell: win && /\.cmd$/i.test(cmd) });
  if (r.status !== 0) fail(`${label} failed (exit ${r.status ?? r.error?.message}).`);
}

function portInUse(port) {
  return new Promise((resolve) => {
    const s = createConnection({ port, host: '127.0.0.1' });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });
}

function hashOf(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function lanAddress() {
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (!/wi-?fi|wlan/i.test(name)) continue;
    const v4 = list?.find((a) => a.family === 'IPv4' && !a.internal);
    if (v4) return v4.address;
  }
  return null;
}

function setupApi() {
  const python = join(api, '.venv', win ? 'Scripts/python.exe' : 'bin/python');
  const marker = join(api, '.venv', '.requirements.sha256');
  const want = hashOf(join(api, 'requirements.txt'));
  if (!existsSync(python)) {
    say('Creating the Python environment for the API (first run only)...');
    run(win ? 'python' : 'python3', ['-m', 'venv', '.venv'], api, 'Creating apps/api/.venv');
  }
  if (!existsSync(marker) || readFileSync(marker, 'utf8') !== want) {
    say('Installing the API packages...');
    run(python, ['-m', 'pip', 'install', '-q', '-r', 'requirements.txt'], api, 'pip install');
    writeFileSync(marker, want);
  }
  if (!existsSync(join(api, '.env'))) {
    copyFileSync(join(api, '.env.example'), join(api, '.env'));
    say('Made apps/api/.env from .env.example. Set PK_SEED_ADMIN_PASSWORD there for the admin login.');
  }
  return python;
}

function setupNode(dir, name) {
  if (existsSync(join(dir, 'node_modules'))) return;
  say(`Installing the ${name} packages (first run only)...`);
  run(win ? 'npm.cmd' : 'npm', ['install'], dir, `npm install in apps/${name}`);
}

const dockerUp = () => spawnSync('docker', ['info'], { stdio: 'ignore' });
const DOCKER_DESKTOP = [
  join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DockerDesktop', 'Docker Desktop.exe'),
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Docker', 'Docker', 'Docker Desktop.exe'),
].find((p) => existsSync(p));

async function startDb() {
  let info = dockerUp();
  if (info.error) fail('Docker is not installed. Install Docker Desktop and run this again.');
  if (info.status !== 0) {
    if (!win || !DOCKER_DESKTOP) fail('Docker is not running. Start Docker Desktop, then run this again.');
    say('Starting Docker Desktop (this can take a minute)...');
    spawn(DOCKER_DESKTOP, [], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 90 && info.status !== 0; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      info = dockerUp();
    }
    if (info.status !== 0) fail('Docker Desktop did not start within 3 minutes. Open it yourself, then run this again.');
  }
  say('Starting the database...');
  run('docker', ['compose', 'up', '-d', '--wait', 'db'], root, 'Starting the database');
}

const children = [];

function pipe(stream, name) {
  let rest = '';
  stream.on('data', (chunk) => {
    const lines = (rest + chunk).split(/\r?\n/);
    rest = lines.pop();
    for (const line of lines) console.log(`${tag(name)} ${line}`);
  });
}

function service(name, cmd, argv, cwd, env = {}) {
  const child = spawn(cmd, argv, {
    cwd,
    env: { ...process.env, FORCE_COLOR: '1', PYTHONUNBUFFERED: '1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  pipe(child.stdout, name);
  pipe(child.stderr, name);
  child.on('exit', (code) => {
    if (stopping) return;
    say(`\x1b[31m${name} stopped (exit ${code}). Stopping everything.\x1b[0m`);
    stop(1);
  });
  children.push(child);
}

function appWindow() {
  const child = spawn('cmd.exe', ['/c', 'start', '"Parts Kart app"', '/wait', 'cmd.exe', '/k', 'npm.cmd run start'], {
    cwd: mobile,
    detached: true,
    stdio: 'ignore',
    windowsVerbatimArguments: true,
  });
  child.unref();
  children.push(child);
}

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  say('Stopping the API, website and app. The database keeps running (docker compose stop db to stop it).');
  for (const c of children) {
    if (c.exitCode !== null || !c.pid) continue;
    if (win) spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
    else c.kill('SIGTERM');
  }
  process.exit(code);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

async function waitFor(url, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

for (const [port, what] of [[8000, 'API'], [3010, 'website']]) {
  if (await portInUse(port)) fail(`Port ${port} is in use: the ${what} is probably already running in another window. Close it first.`);
}

await startDb();
const python = setupApi();
setupNode(web, 'web');
if (withApp) setupNode(mobile, 'mobile');

service('api', python, ['-m', 'uvicorn', 'app.main:app', '--host', '0.0.0.0', '--port', '8000'], api);
service('web', process.execPath, [join(web, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--port', '3010'], web);

if (!(await waitFor('http://127.0.0.1:8000/api/health', 90))) {
  say('\x1b[31mThe API did not come up within 90 seconds. See the api lines above.\x1b[0m');
  stop(1);
}
await waitFor('http://127.0.0.1:3010/', 120);

if (withApp) {
  if (win) appWindow();
  else service('app', 'npm', ['run', 'start'], mobile);
}

const ip = lanAddress();
say('');
say('\x1b[1mParts Kart is running.\x1b[0m');
say('  Start here:   http://localhost:3010/demo');
say('  Admin:        http://localhost:3010/admin');
say('  API docs:     http://localhost:8000/api/docs');
if (ip) say(`  Phone server: ${ip}:3010 (same Wi-Fi)`);
if (withApp) say('  Android app:  scan the QR code in the "Parts Kart app" window with Expo Go');
say('Press Ctrl+C to stop.');

// Runs the app in a browser tab at http://localhost:8081, for a quick look without a phone.
// It does not open a browser window by itself; open the address yourself.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const win = process.platform === 'win32';
const child = spawn(win ? 'npx.cmd' : 'npx', ['expo', 'start', '--web', '--port', '8081'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: { ...process.env, BROWSER: 'none', CI: '1' },
  stdio: 'inherit',
  shell: win,
});
child.on('exit', (code) => process.exit(code ?? 0));

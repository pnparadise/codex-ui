'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');
const pty = require('node-pty');

const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3000);
const cwd = path.resolve(process.env.CODEX_CWD || require('node:os').homedir());
const command = process.env.CODEX_BIN || 'codex';
const assets = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/vendor/xterm.js', ['node_modules/@xterm/xterm/lib/xterm.js', 'text/javascript; charset=utf-8']],
  ['/vendor/xterm.css', ['node_modules/@xterm/xterm/css/xterm.css', 'text/css; charset=utf-8']],
  ['/vendor/addon-fit.js', ['node_modules/@xterm/addon-fit/lib/addon-fit.js', 'text/javascript; charset=utf-8']]
]);
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const asset = assets.get(pathname);
  if (!asset || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end('Not found');
    return;
  }
  fs.readFile(path.join(__dirname, asset[0]), (error, data) => {
    if (error) { res.writeHead(500).end('Failed to load asset'); return; }
    res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 * 1024 });
const dimension = (value, fallback) => Number.isInteger(value) && value >= 2 && value <= 500 ? value : fallback;

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  let child;
  let finished = false;
  const send = (message) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  };
  try {
    const requested = url.searchParams.get('cwd') || cwd;
    const expanded = requested === '~' ? require('node:os').homedir()
      : requested.startsWith('~/') ? path.join(require('node:os').homedir(), requested.slice(2)) : requested;
    const sessionCwd = fs.realpathSync(path.resolve(cwd, expanded));
    if (!fs.statSync(sessionCwd).isDirectory()) throw new Error('工作路径不是目录');
    child = pty.spawn(command, ['resume', '--last', '--cd', sessionCwd], {
      name: 'xterm-256color',
      cols: dimension(Number(url.searchParams.get('cols')), 80),
      rows: dimension(Number(url.searchParams.get('rows')), 30),
      cwd: sessionCwd,
      env: { ...process.env, PWD: sessionCwd, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
    });
    send({ type: 'ready', cwd: sessionCwd });
    console.log(`Codex PTY pid=${child.pid} cwd=${sessionCwd}`);
  } catch (error) {
    send({ type: 'error', message: `无法启动 Codex CLI: ${error.message}` });
    ws.close(1011, 'PTY spawn failed');
    return;
  }
  child.onData((data) => send({ type: 'output', data }));
  child.onExit(({ exitCode, signal }) => {
    finished = true;
    send({ type: 'exit', exitCode, signal });
    ws.close(1000, 'Process exited');
  });
  ws.on('message', (raw) => {
    if (finished) return;
    let message;
    try { message = JSON.parse(raw.toString()); } catch { return; }
    if (!message || typeof message !== 'object') return;
    try {
      if (message.type === 'input' && typeof message.data === 'string') child.write(message.data);
      if (message.type === 'resize') child.resize(dimension(message.cols, 80), dimension(message.rows, 30));
    } catch (error) {
      send({ type: 'error', message: error.message });
    }
  });
  const cleanup = () => {
    if (finished) return;
    finished = true;
    try { child.kill(); } catch { /* Process already exited. */ }
  };
  ws.on('close', cleanup);
  ws.on('error', cleanup);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
heartbeat.unref();
const shutdown = () => {
  clearInterval(heartbeat);
  for (const ws of wss.clients) ws.terminate();
  wss.close();
  server.close();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
server.listen(port, host, () => {
  console.log(`Codex Web PTY: http://${host}:${port}`);
  console.log(`Working directory: ${cwd}`);
});

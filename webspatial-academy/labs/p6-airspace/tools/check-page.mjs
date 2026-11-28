#!/usr/bin/env node
// check-page.mjs: headless Chrome + raw CDP (Node 24 built-in WebSocket/fetch, no npm deps).
// Usage: node check-page.mjs <url> [--shot out.png] [--ua "<user agent>"] [--wait ms]
//          [--width 1280] [--height 800] [--port 9333] [--eval "<js expr>"]...
// Prints JSON: console messages/errors, exceptions, failed requests, eval results, screenshot path.
// Exit code 1 if any console error / uncaught exception / failed load.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const argv = process.argv.slice(2);
const opts = { evals: [], shot: 'check-page.png', wait: 2500, width: 1280, height: 800, port: 9333, ua: null, url: null };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--eval') opts.evals.push(argv[++i]);
  else if (a === '--shot') opts.shot = argv[++i];
  else if (a === '--ua') opts.ua = argv[++i];
  else if (a === '--wait') opts.wait = +argv[++i];
  else if (a === '--width') opts.width = +argv[++i];
  else if (a === '--height') opts.height = +argv[++i];
  else if (a === '--port') opts.port = +argv[++i];
  else if (!opts.url) opts.url = a;
  else opts.evals.push(a); // bare extra args are eval expressions too
}
if (!opts.url) { console.error('usage: node check-page.mjs <url> [--eval expr]... [--shot out.png] [--ua ua] [--wait ms]'); process.exit(2); }

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = mkdtempSync(join(tmpdir(), 'check-page-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${opts.port}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars',
  `--window-size=${opts.width},${opts.height}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let chromeErr = ''; chrome.stderr.on('data', d => { chromeErr += d; });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const cleanup = () => { try { chrome.kill('SIGKILL'); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} };
const hardTimeout = setTimeout(() => { console.error('timeout; chrome stderr:\n' + chromeErr.slice(-2000)); cleanup(); process.exit(3); }, 60000);

let targets;
for (let i = 0; i < 100; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${opts.port}/json/list`)).json(); if (targets.some(t => t.type === 'page')) break; } catch {}
  await sleep(100);
}
const page = targets?.find(t => t.type === 'page');
if (!page) { console.error('no page target; chrome stderr:\n' + chromeErr.slice(-2000)); cleanup(); process.exit(3); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map(); const events = [];
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
  else if (m.method) events.push(m);
};
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });

await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable'); await send('Page.enable');
if (opts.ua) await send('Emulation.setUserAgentOverride', { userAgent: opts.ua });
await send('Emulation.setDeviceMetricsOverride', { width: opts.width, height: opts.height, deviceScaleFactor: 1, mobile: false });
const nav = await send('Page.navigate', { url: opts.url });
// wait for load event, then settle
for (let i = 0; i < 150 && !events.some(e => e.method === 'Page.loadEventFired'); i++) await sleep(100);
await sleep(opts.wait);

const fmtArg = a => a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value)) : (a.description ?? a.type);
const consoleMsgs = events.filter(e => e.method === 'Runtime.consoleAPICalled')
  .map(e => ({ type: e.params.type, text: e.params.args.map(fmtArg).join(' ') }));
const logEntries = events.filter(e => e.method === 'Log.entryAdded')
  .map(e => ({ level: e.params.entry.level, source: e.params.entry.source, text: e.params.entry.text, url: e.params.entry.url }));
const exceptions = events.filter(e => e.method === 'Runtime.exceptionThrown')
  .map(e => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text);
const failedRequests = events.filter(e => e.method === 'Network.loadingFailed')
  .map(e => ({ requestId: e.params.requestId, error: e.params.errorText, blocked: e.params.blockedReason, cors: e.params.corsErrorStatus?.corsError }));

const evals = {};
for (const expr of opts.evals) {
  try {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    evals[expr] = r.exceptionDetails ? { error: r.exceptionDetails.exception?.description ?? r.exceptionDetails.text } : r.result.value ?? r.result.description ?? r.result.type;
  } catch (err) { evals[expr] = { error: String(err) }; }
}

const shotPath = resolve(opts.shot);
const { data } = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(shotPath, Buffer.from(data, 'base64'));

const errors = [
  ...consoleMsgs.filter(m => m.type === 'error' || m.type === 'assert'),
  ...logEntries.filter(l => l.level === 'error'),
];
const out = { url: opts.url, navError: nav.errorText ?? null, userAgent: opts.ua ?? '(default headless)',
  consoleErrors: errors, exceptions, failedRequests, console: consoleMsgs, evals, screenshot: shotPath };
console.log(JSON.stringify(out, null, 2));
clearTimeout(hardTimeout); ws.close(); cleanup();
process.exit(nav.errorText || errors.length || exceptions.length ? 1 : 0);

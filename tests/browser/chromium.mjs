import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function waitFor(label, check) {
  let failure;
  for (const deadline = Date.now() + 20_000; Date.now() < deadline; ) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      failure = error;
    }
    await delay(60);
  }
  throw new Error('Timed out waiting for ' + label, { cause: failure });
}

export async function withChromium(origin, run) {
  const profile = await mkdtemp(join(tmpdir(), 't360-browser-'));
  const chrome = spawn(process.env.CHROME_BIN ?? 'google-chrome', [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking',
    '--no-first-run', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--window-size=1440,1000', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore' });
  const exited = new Promise((resolve) => {
    chrome.once('exit', resolve);
    chrome.once('error', resolve);
  });
  let socket;
  try {
    const port = await waitFor('Chromium debugger port', async () =>
      (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]);
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open');
    const pending = new Map();
    const errors = new Set();
    const events = new EventEmitter();
    let lastId = 0;
    socket.addEventListener('message', ({ data }) => {
      const response = JSON.parse(data);
      if (response.method === 'Runtime.exceptionThrown') {
        const details = response.params.exceptionDetails;
        errors.add(details.exception?.description ?? details.text);
      }
      if (response.method === 'Runtime.consoleAPICalled' && response.params.type === 'error') {
        errors.add(response.params.args.map((arg) => arg.description ?? arg.value).join(' '));
      }
      if (response.method) events.emit(response.method, response.params);
      const request = pending.get(response.id);
      if (!request) return;
      pending.delete(response.id);
      if (response.error) request.reject(new Error(response.error.message));
      else request.resolve(response.result);
    });
    socket.addEventListener('close', () => {
      for (const request of pending.values()) request.reject(new Error('Chromium disconnected'));
      pending.clear();
    });

    function cdp(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++lastId;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    await cdp('Runtime.enable');
    await cdp('Page.enable');

    async function page(fn, ...args) {
      const expression = '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')';
      const reply = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description);
      return reply.result.value;
    }
    const check = (label, fn, ...args) => waitFor(label, () => page(fn, ...args));
    const go = (path) => cdp('Page.navigate', { url: origin + path });
    const click = (scope, label) => check(label, (scope, label) => {
      const button = Array.from(document.querySelectorAll(scope + ' button')).find((item) =>
        !item.disabled && !item.closest('[hidden]') && item.textContent.trim() === label);
      if (!button) return false;
      button.click();
      return true;
    }, scope, label);

    const focus = (selector) => check(selector, (selector) => {
      const field = document.querySelector(selector);
      if (!field || field.disabled) return false;
      field.focus();
      return document.activeElement === field;
    }, selector);
    const text = (value) => cdp('Input.insertText', { text: value });

    async function press(key, code, virtualKey, modifiers = 0) {
      const params = { key, code, windowsVirtualKeyCode: virtualKey, modifiers };
      const down = key === 'Enter' ? { type: 'keyDown', text: '\r', unmodifiedText: '\r' } : { type: 'rawKeyDown' };
      await cdp('Input.dispatchKeyEvent', { ...down, ...params });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
    }

    await run({ cdp, page, check, go, click, focus, text, press, errors, events });
  } finally {
    socket?.close();
    chrome.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

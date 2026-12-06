import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const origin = new URL(process.argv[2] ?? 'http://localhost:8080').origin;
const inbox = new URL(process.argv[3] ?? 'http://localhost:8025').origin;
const modelPane = '.model-pane';
const sketchPane = '.sketch-pane';
const drivingFields = 'sketch-constraint-panel [aria-label="Sketch constraints"] label:has(input)';

async function waitFor(label, check) {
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

async function run() {
  const profile = await mkdtemp(join(tmpdir(), 't360-sketch-browser-'));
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
    const mode = (name) => check(name + ' mode', (name) =>
      document.querySelector('solid-workspace main')?.dataset.mode === name, name);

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
      await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...params });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
    }

    const auth = (route, payload) => page(async (route, payload) => {
      await fetch('/api/auth/config');
      const csrf = document.cookie.split('; ').find((cookie) => cookie.startsWith('XSRF-TOKEN='));
      if (!csrf) throw new Error('Missing development CSRF cookie');
      const response = await fetch('/api/auth/' + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrf.slice('XSRF-TOKEN='.length) },
        body: JSON.stringify(payload),
      });
      return response.status;
    }, route, payload);

    await go('/login');
    await check('sign-in page', () => !!document.querySelector('input[type="email"]'));
    const email = 'sketch-test-' + randomBytes(6).toString('hex') + '@example.com';
    const password = randomBytes(24).toString('base64url') + 'Aa9!';
    assert.equal(await auth('register', {
      email, password, confirm_password: password, first_name: 'Sketch', last_name: 'Regression',
    }), 202);
    const mailId = await waitFor('development verification email', async () => {
      const list = await (await fetch(inbox + '/api/v1/messages', { signal: AbortSignal.timeout(4000) })).json();
      return list.messages.find((message) => message.To?.some((to) => to.Address === email))?.ID;
    });
    const mail = await (await fetch(inbox + '/api/v1/message/' + mailId, { signal: AbortSignal.timeout(4000) })).json();
    const token = mail.Text.match(/[?&]token=([A-Za-z0-9_-]+)/)?.[1];
    assert.ok(token, 'The verification email contains a token');
    assert.equal(await auth('verify-email', { token }), 204);
    assert.equal(await auth('login', { email, password }), 200);

    await go('/projects');
    const projectName = 'Driven rectangle ' + randomBytes(4).toString('hex');
    await focus('#project-name');
    await text(projectName);
    await click('personal-projects', 'Create project');
    await click('personal-projects', 'Open CAD Workspace');
    await mode('model');
    await click(modelPane, 'Start 2D Sketch');
    await click('.sketch-plane-picker', 'XY Plane');
    await click(sketchPane, 'Rectangle');
    for (const coordinates of ['0,0', '40,30']) {
      await focus('#drawing-panel input[placeholder^="x,y"]');
      await text(coordinates);
      await click('#drawing-panel', 'Add exact point');
    }
    async function openConstraints() {
      await check('constraint panel', () => {
        const panel = document.querySelector('sketch-constraint-panel details');
        if (!panel) return false;
        panel.open = true;
        return true;
      });
    }
    await openConstraints();
    await click('sketch-constraint-panel', 'Drive rectangle width and height');
    const dimension = (name, expected) => check(name + ' ' + expected + ' mm', (selector, name, expected) => {
      const label = [...document.querySelectorAll(selector)].find((item) =>
        item.textContent.trim().startsWith('Driving ' + name));
      const field = label?.querySelector('input');
      return !!field && !field.disabled && field.valueAsNumber === expected;
    }, drivingFields, name, expected);
    await dimension('Width', 40);
    await dimension('Height', 30);
    await click(sketchPane, 'Finish Sketch');
    await mode('model');
    await click(modelPane, 'Extrude');
    await focus('input[name="depth"]');
    await text('10');
    await click('.feature-editor', 'Build feature');

    const volume = (expected) => check('kernel volume ' + expected + ' mm³', (expected) => {
      const property = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
        .find((label) => label.textContent.trim() === 'Volume');
      const value = property?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '');
      return !!value && Math.abs(Number(value) - expected) < 1e-5;
    }, expected);
    await volume(12_000);
    await click('.feature-editor', 'Close');
    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await openConstraints();
    await dimension('Width', 40);
    await click('sketch-constraint-panel', 'Width');
    await check('constraint button selects its geometry', () =>
      document.querySelector('t360-sketch-editor .status-values')?.textContent.includes('1 selected'));

    async function driveWidth(expected) {
      await page((selector) => {
        const label = [...document.querySelectorAll(selector)].find((item) =>
          item.textContent.trim().startsWith('Driving Width'));
        const field = label.querySelector('input');
        window.trustedWidthSelection = false;
        field.addEventListener('select', (event) => { window.trustedWidthSelection ||= event.isTrusted; });
        field.focus();
      }, drivingFields);
      await press('a', 'KeyA', 65, 2); // Ctrl+A uses the native text-selection path.
      await check('trusted numeric field select event', () => window.trustedWidthSelection);
      await text(String(expected));
      await press('Tab', 'Tab', 9);
      assert.deepEqual([...errors], [], 'Selecting a driving dimension must not raise a browser error');
      await dimension('Width', expected);
    }
    await driveWidth(50);
    await click(sketchPane, 'Finish Sketch');
    await mode('model');
    await volume(15_000);
    await check('50 × 30 × 10 mm solid geometry', () => {
      const label = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
        .find((item) => item.textContent.trim() === 'Extents');
      return label?.nextElementSibling?.textContent.replace(/\s+/g, ' ').trim() === '50 × 30 × 10 mm';
    });

    await click(modelPane, 'Tools');
    await click(modelPane, 'Save Project');
    await check('project save', () => document.querySelector('.workspace-notices')?.textContent.includes('Project saved.'));
    await go('/projects');
    await click('[aria-labelledby="project-list-heading"]', 'Open');
    await click('personal-projects', 'Open CAD Workspace');
    await mode('model');
    await volume(15_000);
    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await openConstraints();
    await dimension('Width', 50);
    await dimension('Height', 30);
    await driveWidth(60);
    await click(sketchPane, 'Cancel Sketch');
    await mode('model');
    await volume(15_000);
    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await openConstraints();
    await dimension('Width', 50);
    await click(sketchPane, 'Cancel Sketch');
    await mode('model');
    assert.deepEqual([...errors], [], 'The sketch workflow must be free of browser errors');
    console.log('Driven sketch browser regression passed: 40 × 30 → 50 × 30 mm, 12,000 → 15,000 mm³, save/reopen, and Cancel.');
  } finally {
    socket?.close();
    chrome.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

await run();

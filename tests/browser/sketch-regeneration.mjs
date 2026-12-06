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
    const projectStatus = (status) => check(status + ' project status', (status) =>
      document.querySelector('[aria-label="Project save status"]')?.textContent.trim() === status, status);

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

    async function desktopLayout(pane) {
      const layout = await check('desktop CAD layout', (pane) => {
        const header = document.querySelector('workbench-header header');
        const ribbon = document.querySelector(pane + ' t360-cad-ribbon');
        const viewport = document.querySelector('.viewport-area');
        const browser = document.querySelector('.browser-pane');
        const properties = document.querySelector('.properties-pane');
        if (!ribbon?.offsetHeight || !viewport?.offsetHeight) return false;
        return {
          chromeHeight: header.offsetHeight + ribbon.offsetHeight,
          viewportHeight: viewport.offsetHeight,
          windowHeight: innerHeight,
          viewportLeft: viewport.getBoundingClientRect().left,
          browserLeft: browser.getBoundingClientRect().left,
          propertiesLeft: properties.getBoundingClientRect().left,
          redundantLauncher: !!header.querySelector('.open-editor'),
        };
      }, pane);
      assert.ok(layout.chromeHeight >= 130 && layout.chromeHeight <= 160,
        `Expected 130–160px of CAD chrome for ${pane}, measured ${layout.chromeHeight}px`);
      assert.ok(layout.viewportHeight / layout.windowHeight > 0.7, 'The desktop viewport should fill the available height');
      assert.ok(layout.browserLeft < layout.viewportLeft && layout.viewportLeft < layout.propertiesLeft);
      assert.equal(layout.redundantLauncher, false);
      return layout;
    }

    async function createProject(name, action) {
      await click('workspace-nav', 'Projects');
      await focus('#project-name');
      await text(name);
      await click('personal-projects', action);
      await check(name + ' is open', (name) =>
        document.querySelector('#active-project-heading')?.textContent.trim() === name, name);
      await projectStatus('Saved');
      await click('personal-projects', 'Open CAD Workspace');
      await mode('model');
    }

    async function press(key, code, virtualKey, modifiers = 0) {
      const params = { key, code, windowsVirtualKeyCode: virtualKey, modifiers };
      const down = key === 'Enter' ? { type: 'keyDown', text: '\r', unmodifiedText: '\r' } : { type: 'rawKeyDown' };
      await cdp('Input.dispatchKeyEvent', { ...down, ...params });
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

    const email = 'sketch-test-' + randomBytes(6).toString('hex') + '@example.com';
    const password = randomBytes(24).toString('base64url') + 'Aa9!';
    const emailAcknowledgment = () => check('generic email acknowledgment', () =>
      document.querySelector('account-auth .account-status')?.textContent.includes('If the request is eligible'));
    async function emailToken(subject) {
      const id = await waitFor('development email ' + subject, async () => {
        const list = await (await fetch(inbox + '/api/v1/messages', { signal: AbortSignal.timeout(4000) })).json();
        return list.messages.find((message) => message.Subject === subject &&
          message.To?.some((to) => to.Address === email))?.ID;
      });
      const mail = await (await fetch(inbox + '/api/v1/message/' + id, { signal: AbortSignal.timeout(4000) })).json();
      const token = mail.Text.match(/[?&]token=([A-Za-z0-9_-]+)/)?.[1];
      assert.ok(token, 'The email contains a token');
      return token;
    }

    await go('/register');
    for (const [selector, value] of [
      ['#first-name', 'Sketch'], ['#last-name', 'Regression'], ['#auth-email', email],
      ['#auth-password', password], ['#auth-confirmation', password],
    ]) {
      await focus(selector);
      await text(value);
    }
    await click('account-auth', 'Create account');
    await emailAcknowledgment();
    assert.equal(await auth('verify-email', { token: await emailToken('Verify your email for T360') }), 204);

    await go('/forgot-password');
    await focus('#auth-email');
    await text(email);
    await click('account-auth', 'Send reset email');
    await emailAcknowledgment();
    await emailToken('Reset your password for T360');
    assert.equal(await auth('login', { email, password }), 200);

    await go('/cad');
    await mode('model');
    await projectStatus('No project open');
    for (const [destination, selector, title] of [
      ['Dashboard', 'workspace-pages', 'No drawing open'],
      ['Projects', 'personal-projects', 'No saved projects yet'],
      ['Dimensions & GD&T', 'annotation-workspace', 'No sketch geometry yet'],
      ['Reports', 'engineering-reports', 'No reports yet'],
    ]) {
      await click('workspace-nav', destination);
      await check(destination + ' empty state', (selector, title) =>
        [...document.querySelectorAll(selector + ' ui-state h3')].some((heading) => heading.textContent.trim() === title),
      selector, title);
    }
    await click('workspace-nav', 'CAD Workspace');
    await mode('model');
    const modelLayout = await desktopLayout(modelPane);
    await click(modelPane, 'Start 2D Sketch');
    await click('.sketch-plane-picker', 'XY Plane');
    const sketchLayout = await desktopLayout(sketchPane);
    assert.equal(sketchLayout.browserLeft, modelLayout.browserLeft);
    assert.equal(sketchLayout.propertiesLeft, modelLayout.propertiesLeft);
    await click(sketchPane, 'Line');
    await focus('.sketch-pane [data-menu="More shapes"]');
    await press('Enter', 'Enter', 13);
    await check('keyboard focus enters the shapes menu', () => {
      const active = document.activeElement;
      const menu = active?.closest('[role="menu"]');
      return menu && active.getAttribute('data-command') === 'polyline' &&
        menu.getAnimations().every((animation) => animation.playState !== 'running');
    });
    await press('ArrowDown', 'ArrowDown', 40);
    await check('arrow keys move between shapes', () =>
      document.activeElement?.getAttribute('data-command') === 'centerRectangle');
    await press('Escape', 'Escape', 27);
    await check('Escape restores focus to the shapes menu trigger', () =>
      document.activeElement?.getAttribute('data-menu') === 'More shapes' &&
      document.querySelector('.canvas')?.getAttribute('data-sketch-tool') === 'line');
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
    await check('friendly extrusion profile name', () =>
      document.querySelector('select[name="profile"] option:checked')?.textContent.trim() === 'Profile 1 · Geometry');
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
    await click('workspace-nav', 'Dashboard');
    await check('dashboard describes project storage', () =>
      document.querySelector('.dashboard')?.textContent.includes('Open and save private CAD projects in Projects.'));

    await createProject('Empty project', 'New empty project');
    await check('new project has no sketch or extrusion', () => {
      const tree = document.querySelector('t360-model-browser')?.textContent;
      return tree?.includes('No active sketch.') && tree.includes('No features yet.') &&
        !document.querySelector('[aria-label="Solid measurements"]');
    });
    await click('workspace-nav', 'Projects');
    await click('personal-projects', 'Open scratch workspace');
    await mode('model');
    await projectStatus('No project open');
    await volume(12_000);

    const projectName = 'Driven rectangle';
    await createProject(projectName, 'Create project from current draft');
    await volume(12_000);
    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await check('display control is available over the sketch', () => {
      const trigger = document.querySelector('t360-viewport-display summary');
      if (!trigger) return false;
      trigger.click();
      return true;
    });
    await check('opaque display default and transparency controls', () => {
      const option = document.querySelector('t360-viewport-display select');
      return option?.value === 'solid' && [...option.options].some((item) => item.value === 'muted');
    });
    await focus('t360-viewport-display summary');
    await press('Escape', 'Escape', 27);
    await openConstraints();
    await dimension('Width', 40);
    await click('sketch-constraint-panel', 'Width');
    await check('constraint button selects its geometry', () =>
      document.querySelector('.view-status .status-values')?.textContent.includes('1 selected'));
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 640, deviceScaleFactor: 1, mobile: false });
    await check('the properties pane scrolls independently at a shorter desktop height', () => {
      const pane = document.querySelector('.properties-pane');
      const viewport = document.querySelector('.viewport-area');
      if (innerHeight !== 640 || pane.scrollHeight <= pane.clientHeight) return false;
      const viewportTop = viewport.getBoundingClientRect().top;
      pane.scrollTop = pane.scrollHeight;
      const moved = pane.scrollTop > 0;
      pane.scrollTop = 0;
      return moved && viewport.getBoundingClientRect().top === viewportTop;
    });
    await cdp('Emulation.clearDeviceMetricsOverride');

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
    await projectStatus('Unsaved changes');
    await volume(15_000);
    await check('50 × 30 × 10 mm solid geometry', () => {
      const label = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
        .find((item) => item.textContent.trim() === 'Extents');
      return label?.nextElementSibling?.textContent.replace(/\s+/g, ' ').trim() === '50 × 30 × 10 mm';
    });

    await click(modelPane, 'View');
    await click(modelPane, 'Save Project');
    await projectStatus('Saved');
    await go('/projects');
    await projectStatus('No project open');
    await check('open the saved driven rectangle', (name) => {
      const entry = [...document.querySelectorAll('[aria-labelledby="project-list-heading"] li')]
        .find((row) => row.querySelector('strong')?.textContent.trim() === name);
      const button = entry?.querySelector('button');
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, projectName);
    await click('personal-projects', 'Open CAD Workspace');
    await mode('model');
    await projectStatus('Saved');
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
    await projectStatus('Saved');

    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await openConstraints();
    await driveWidth(55);
    await click(sketchPane, 'Finish Sketch');
    await mode('model');
    await volume(16_500);
    const newerRevision = await page(async (name) => {
      const url = '/api/v1/projects';
      const projects = await (await fetch(url)).json();
      const id = projects.find((project) => project.name === name)?.id;
      const current = await (await fetch(url + '/' + id)).json();
      const csrf = document.cookie.split('; ').find((cookie) => cookie.startsWith('XSRF-TOKEN='));
      const response = await fetch(url + '/' + id, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrf.slice('XSRF-TOKEN='.length) },
        body: JSON.stringify({
          revision: current.revision,
          name: current.name,
          description: 'Saved by another editor',
          project_data: current.project_data,
        }),
      });
      return response.status;
    }, projectName);
    assert.equal(newerRevision, 200);
    await click(modelPane, 'Save Project');
    await projectStatus('Revision conflict');
    await check('conflict explains how to keep the draft', () =>
      document.querySelector('.global-account-error')?.textContent.includes('Create a project from your draft'));
    await volume(16_500);
    await createProject('Conflict copy', 'Create project from current draft');
    await volume(16_500);

    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await check('small screens keep the viewport and sketch actions in bounds', () => {
      const pageWidth = document.documentElement.clientWidth;
      if (innerWidth !== 390 || document.documentElement.scrollWidth > pageWidth + 1) return false;
      const viewport = document.querySelector('.viewport-area').getBoundingClientRect();
      const actions = ['finish', 'cancel'].map((id) =>
        document.querySelector(`.ribbon-actions [data-command="${id}"]`)?.getBoundingClientRect());
      return viewport.width >= pageWidth - 2 && actions.every((rect) =>
        rect?.width > 0 && rect.left >= 0 && rect.right <= pageWidth);
    });
    await click(sketchPane, 'Cancel Sketch');
    await mode('model');

    assert.deepEqual([...errors], [], 'The CAD and project workflow must be free of browser errors');
    console.log(`Desktop header and ribbon measured ${modelLayout.chromeHeight}px in Model and ${sketchLayout.chromeHeight}px in Sketch.`);
    console.log('Browser regression passed for email, scratch project creation, driven geometry, save/reopen, Cancel and revision conflicts.');
  } finally {
    socket?.close();
    chrome.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

await run();

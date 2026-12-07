import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { waitFor, withChromium } from './chromium.mjs';

const [appUrl = 'http://localhost:8080', inboxUrl = 'http://localhost:8025', destination, phase = 'after'] =
  process.argv.slice(2);
assert.ok(destination, 'Supply an output directory for the viewport report and screenshots.');
assert.ok(['before', 'after'].includes(phase), 'Use before or after as the capture phase.');
const output = resolve(destination, phase);
await mkdir(output, { recursive: true });

const sizes = [
  [2560, 1440], [1920, 1080], [1440, 900], [1366, 768], [1280, 720],
  [1024, 768, true], [768, 1024, true], [430, 932, true], [390, 844, true], [360, 800, true],
];
const screenshots = new Set(['1920x1080', '1366x768', '768x1024', '390x844']);
const report = { phase, browser: '', measurements: [], interactions: [], extraScreenshots: [], issues: [] };
const desktop = [1440, 900];
const compactWidths = new Set([1024, 768, 430, 390, 360]);

await withChromium(new URL(appUrl).origin, async ({ cdp, page, check, go, click, focus, press, errors }) => {
  report.browser = (await cdp('Browser.getVersion')).product;
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

  async function settle() {
    await page(async () => {
      await document.fonts.ready;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
  }

  async function viewport([width, height, touch = false]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: touch });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
    await page(() => window.scrollTo(0, 0));
    await settle();
  }

  async function capture(label, width, height) {
    const name = `${label}-${width}x${height}.png`;
    const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const bytes = Buffer.from(shot.data, 'base64');
    await writeFile(join(output, name), bytes);
    return { file: name, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }

  async function ready(selector) {
    await check(selector, (selector) => !!document.querySelector(selector)?.getClientRects().length, selector);
  }

  async function audit(label, selector, { cad = false, path, screenshotAnchor } = {}) {
    if (path) await go(path);
    await ready(selector);
    for (const size of sizes) {
      const [width, height, touch = false] = size;
      await viewport(size);
      if (cad && phase === 'after') {
        await check(`${label} ${width}×${height} backing canvas`, () => {
          const canvas = document.querySelector('solid-viewport canvas');
          return canvas?.clientWidth > 0 && canvas.clientHeight > 0 &&
            Math.abs(canvas.width - canvas.clientWidth * devicePixelRatio) <= 2 &&
            Math.abs(canvas.height - canvas.clientHeight * devicePixelRatio) <= 2;
        });
      }
      const actual = await page(() => {
        const root = document.documentElement;
        const canvas = document.querySelector('solid-viewport canvas');
        const chrome = document.querySelector('.solid-workspace');
        const inspect = (element) => {
          const rect = element.getBoundingClientRect();
          return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
        };
        const inSameRow = (first, second) => {
          const start = document.querySelector(first)?.getBoundingClientRect();
          const end = document.querySelector(second)?.getBoundingClientRect();
          return !start?.height || !end?.height || Math.abs(start.top - end.top) <= 1;
        };
        const controls = [...document.querySelectorAll('button, a.ui-button, summary')].filter((item) =>
          item.getClientRects().length && getComputedStyle(item).visibility !== 'hidden' &&
          !item.closest('[inert], [hidden]'));
        return {
          width: innerWidth, height: innerHeight, clientWidth: root.clientWidth,
          visualWidth: Math.round(visualViewport.width * 100) / 100,
          visualHeight: Math.round(visualViewport.height * 100) / 100,
          scale: visualViewport.scale, dpr: devicePixelRatio, coarse: matchMedia('(pointer: coarse)').matches,
          pageOverflow: Math.max(0, root.scrollWidth - root.clientWidth),
          clippedControls: controls.filter((item) => item.scrollWidth > item.clientWidth + 1)
            .slice(0, 10).map((item) => (item.getAttribute('aria-label') || item.textContent).trim().slice(0, 80)),
          targets: controls.filter((item) => item.matches(
            'workspace-nav button, workbench-header .brand, workbench-header .app-menu > button,' +
            'workbench-header .app-menu > details > summary, workbench-header .account-menu > summary,' +
            '.mobile-toggle, .panel-actions button, .tab-list button, .ribbon-actions button, .viewport-controls button,' +
            'view-cube .actions button, view-cube .actions summary, t360-viewport-display > details > summary'))
            .map((item) => ({ name: (item.getAttribute('aria-label') || item.textContent).trim(), ...inspect(item) })),
          ...(canvas && chrome ? {
            canvas: { ...inspect(canvas), bufferWidth: canvas.width, bufferHeight: canvas.height },
            compactChrome: {
              accountBesideBrand: inSameRow('workbench-header .brand', 'workbench-header .account-menu > summary'),
              actionsBesideTabs: inSameRow('.ribbon-top .tab-list', '.ribbon-top .ribbon-actions'),
            },
            toolbarScroll: [...chrome.querySelectorAll('.ribbon-panel:not([hidden])')].map((item) =>
              Math.max(0, item.scrollWidth - item.clientWidth)),
            panels: [...chrome.querySelectorAll('.browser-pane, .properties-pane')].map((item) => ({
              ...inspect(item), scrollHeight: item.scrollHeight, overflow: getComputedStyle(item).overflowY,
            })),
          } : {}),
        };
      });
      let shot = null;
      if (cad || screenshots.has(`${width}x${height}`)) {
        if (screenshotAnchor) {
          await page((anchor) => document.querySelector(anchor)?.scrollIntoView({ block: 'start' }), screenshotAnchor);
          await settle();
        }
        shot = await capture(label, width, height);
      }
      report.measurements.push({ page: label, requested: { width, height, touch }, actual, screenshot: shot });
      const context = `${label} ${width}×${height}`;
      if (actual.pageOverflow > 1 || actual.width !== width || actual.height !== height)
        report.issues.push(`${context} rendered ${actual.width}×${actual.height} with ${actual.pageOverflow}px page overflow`);
      if (shot && (shot.width !== width || shot.height !== height))
        report.issues.push(`${context} screenshot measured ${shot.width}×${shot.height}`);
      if (touch && !actual.coarse) report.issues.push(`${context} did not expose a coarse pointer`);
      if (phase === 'after' && actual.clippedControls.length)
        report.issues.push(`${context} clipped controls ${actual.clippedControls.join(', ')}`);
      if (cad && (!actual.canvas || Math.abs(actual.canvas.bufferWidth - actual.canvas.width) > 2 ||
          Math.abs(actual.canvas.bufferHeight - actual.canvas.height) > 2))
        report.issues.push(`${context} canvas backing buffer did not match the rendered viewport`);
      if (cad && compactWidths.has(width) && actual.canvas && actual.canvas.width < actual.clientWidth - 2)
        report.issues.push(`${context} viewport loses ${actual.clientWidth - actual.canvas.width}px to layout chrome`);
      if (phase === 'after' && cad && width <= 430 && actual.compactChrome) {
        if (!actual.compactChrome.accountBesideBrand) report.issues.push(`${context} wrapped the account control`);
        if (!actual.compactChrome.actionsBesideTabs) report.issues.push(`${context} wrapped the primary ribbon actions`);
      }
      if (phase === 'after' && touch) {
        const small = actual.targets.filter((target) => target.width < 47 || target.height < 47);
        if (small.length) report.issues.push(`${context} undersized controls ${small.map((target) => target.name).join(', ')}`);
      }
    }
    console.log(`${label}: ${sizes.length} rendered viewport sizes`);
    await viewport(desktop);
  }

  const api = (method, path, body) => page(async (method, path, body) => {
    await fetch('/api/auth/config');
    const csrf = document.cookie.split('; ').find((cookie) => cookie.startsWith('XSRF-TOKEN='));
    const response = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrf.slice('XSRF-TOKEN='.length) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }, method, path, body);

  async function tap(selector) {
    const point = await check(selector + ' touch hit target', (selector) => {
      const control = document.querySelector(selector);
      const rect = control?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return false;
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      return control.contains(document.elementFromPoint(x, y)) ? { x, y } : false;
    }, selector);
    await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  async function projectDialog() {
    for (const size of sizes) {
      const [width, height] = size;
      await viewport(size);
      const trigger = await check('delete project trigger', () => {
        const button = document.querySelector('personal-projects .danger');
        if (!button || button.disabled) return false;
        button.focus();
        return document.activeElement === button;
      });
      assert.equal(trigger, true);
      await press('Enter', 'Enter', 13);
      await check('accessible confirmation with focus on Cancel', () => {
        const dialog = document.querySelector('[role="alertdialog"]');
        const rect = dialog?.getBoundingClientRect();
        return rect?.width && rect.left >= 8 && rect.top >= 8 && rect.right <= innerWidth - 8 &&
          rect.bottom <= innerHeight - 8 && dialog.contains(document.activeElement) &&
          document.activeElement.textContent.trim() === 'Cancel';
      });

      await press('Tab', 'Tab', 9);
      await check('Tab moves to Delete within the confirmation', () =>
        document.activeElement?.closest('[role="alertdialog"]') && document.activeElement.textContent.trim() === 'Delete');
      await press('Tab', 'Tab', 9);
      await check('Tab wraps to Cancel within the confirmation', () =>
        document.activeElement?.closest('[role="alertdialog"]') && document.activeElement.textContent.trim() === 'Cancel');
      if (screenshots.has(`${width}x${height}`)) {
        report.extraScreenshots.push(await capture('project-confirmation', width, height));
      }
      await press('Escape', 'Escape', 27);
      await check('confirmation closes and focus returns to Delete project', () =>
        !document.querySelector('[role="alertdialog"]') && document.activeElement?.matches('personal-projects .danger'));
    }
    report.interactions.push('Project confirmation stayed in bounds at all ten sizes, focused Cancel and returned focus to Delete on Escape.');
    await viewport(desktop);
  }

  async function cadDrawers() {
    for (const width of [1024, 768, 430, 390, 360]) {
      const size = sizes.find(([candidate]) => candidate === width);
      await viewport(size);
      await tap('[data-panel-trigger="browser"]');
      await check('browser drawer open with focus inside', () => {
        const drawer = document.querySelector('[data-cad-panel="browser"].mat-drawer-opened');
        const close = drawer?.querySelector('.panel-close');
        const rect = close?.getBoundingClientRect();
        return rect?.width && drawer.contains(document.activeElement) && drawer.getBoundingClientRect().left >= -1 &&
          close.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      });
      if (width === 390 || width === 768) {
        await settle();
        report.extraScreenshots.push(await capture('cad-browser-drawer', width, size[1]));
        const scrolled = await page(() => {
          const content = document.querySelector('.browser-pane');
          const viewport = document.querySelector('solid-viewport').getBoundingClientRect();
          const heading = content.querySelector('.pane-heading');
          const headingTop = heading.getBoundingClientRect().top;
          content.scrollTop = content.scrollHeight;
          const scrolled = content.scrollTop > 0 && heading.getBoundingClientRect().top === headingTop &&
            document.querySelector('solid-viewport').getBoundingClientRect().top === viewport.top;
          content.scrollTop = 0;
          return scrolled;
        });
        assert.equal(scrolled, true, 'The browser drawer should scroll independently of the viewport');
      }
      await press('Escape', 'Escape', 27);
      await check('browser drawer closed and trigger focused', () =>
        !document.querySelector('[data-cad-panel="browser"].mat-drawer-opened') &&
        document.activeElement?.matches('[data-panel-trigger="browser"]'));
      await tap('[data-panel-trigger="properties"]');
      await check('property drawer open with focus inside', () => {
        const drawer = document.querySelector('[data-cad-panel="properties"].mat-drawer-opened');
        return drawer?.contains(document.activeElement) && drawer.getBoundingClientRect().right <= innerWidth + 1;
      });
      await tap('[aria-label="Close Properties"]');
      await check('property drawer dismissed by touch', () =>
        !document.querySelector('[data-cad-panel="properties"].mat-drawer-opened'));
      assert.equal(await page(() => window.cadCanvas === document.querySelector('solid-viewport canvas')), true);
    }
    report.interactions.push('Both CAD drawers opened by touch at five compact sizes. The Browser scrolled independently on tablet and phone. Escape restored Browser focus, and a touch closed Properties.');
    await viewport(desktop);
  }

  try {
    await viewport(desktop);
    for (const [label, path, selector] of [
      ['landing', '/', 't360-landing h1'], ['sign-in', '/login', 'account-auth form'],
      ['register', '/register', '#first-name'], ['recovery', '/forgot-password', '#auth-email'],
      ['verify', '/verify-email', '#auth-email'],
      ['reset', '/reset-password#token=layout-preview-token', '#auth-password'],
      ['access-denied', '/access-denied', 'main h1'],
    ]) await audit(label, selector, { path });

    await go('/login');
    await ready('account-auth form');
    const email = `layout-${randomBytes(6).toString('hex')}@example.com`;
    const password = randomBytes(24).toString('base64url') + 'Aa9!';
    assert.equal((await api('POST', '/api/auth/register', {
      email, password, confirm_password: password, first_name: 'Morgan', last_name: 'Calder',
    })).status, 202);
    const inbox = new URL(inboxUrl).origin;
    const id = await waitFor('local verification email', async () => {
      const mail = await (await fetch(inbox + '/api/v1/messages', { signal: AbortSignal.timeout(4000) })).json();
      return mail.messages.find((item) => item.To?.some((to) => to.Address === email))?.ID;
    });
    const mail = await (await fetch(inbox + '/api/v1/message/' + id, { signal: AbortSignal.timeout(4000) })).json();
    const token = mail.Text.match(/[?&]token=([A-Za-z0-9_-]+)/)?.[1];
    assert.ok(token);
    assert.equal((await api('POST', '/api/auth/verify-email', { token })).status, 204);
    assert.equal((await api('POST', '/api/auth/login', { email, password })).status, 200);

    for (const [label, path, selector] of [
      ['dashboard', '/dashboard', '.dashboard'], ['profile', '/profile', 'account-profile h1'],
      ['account-settings', '/settings/account', 'account-settings form'],
      ['workspace-settings', '/settings', 'workspace-settings h1'],
      ['reports', '/reports', 'engineering-reports h1'],
      ['dimensions-empty', '/dimensions', 'annotation-workspace h1'],
    ]) await audit(label, selector, { path });

    await go('/tolerance');
    await ready('#manual-analysis-panel');
    await audit('tolerance-stack', '#manual-analysis-panel');
    await click('#manual-analysis-panel', 'Run analysis →');
    await audit('tolerance-results', '.result-grid', { screenshotAnchor: '.results-heading' });

    const projectName = 'Responsive bracket · Assembly layout verification and tolerance study';
    const project = await api('POST', '/api/v1/projects', {
      name: projectName,
      project_data: {
        drawing_name: 'Mounting plate',
        sketch: {
          drawing_id: 'layout-drawing', units: 'mm', edit_state: 'finished',
          entities: [
            { id: 'layout-profile', type: 'polyline', layer: 'Geometry', closed: true, points: [[0, 0], [40, 0], [40, 30], [0, 30]] },
            { id: 'layout-circle', type: 'circle', layer: 'Geometry', points: [[18, 14]], radius: 3 },
          ],
        },
        features: [{ id: 'layout-extrusion', kind: 'extrude', boundary_id: 'layout-profile', depth: 10 }],
      },
    });
    assert.equal(project.status, 201, JSON.stringify(project.body));
    await go('/projects');
    await click('[aria-labelledby="project-list-heading"]', 'Open');
    await audit('projects', '#active-project-heading');
    if (phase === 'after') await projectDialog();
    await click('personal-projects', 'Open CAD Workspace');
    await ready('solid-viewport canvas');
    await page(() => { window.cadCanvas = document.querySelector('solid-viewport canvas'); });
    await audit('cad-model', '[aria-label="Solid measurements"]', { cad: true });
    await click('.model-pane', 'Extrude');
    await audit('cad-feature', '.feature-editor', { cad: true });
    await click('.feature-editor', 'Close');
    await click('.model-pane', 'Edit Sketch');
    await audit('cad-sketch', '.sketch-pane t360-cad-ribbon', { cad: true });
    if (phase === 'after') await cadDrawers();
    assert.equal(await page(() => window.cadCanvas === document.querySelector('solid-viewport canvas')), true);
    report.interactions.push('The same WebGL canvas survived Model, feature configuration, Sketch and all viewport resizes.');
    await click('.sketch-pane', 'Cancel Sketch');
    await click('workspace-nav', 'Dimensions & GD&T');
    await audit('dimensions', 'annotation-workspace form');

    await click('annotation-workspace', 'Open Sketch');
    await click('.sketch-pane', 'Drawing');
    await click('.cdk-overlay-container', 'Analyze Tolerances');
    await audit('cad-analysis', 'cad-features table tbody tr');
    await page(() => {
      const row = document.querySelector('cad-features tbody tr');
      row.querySelector('input[type="checkbox"]').click();
      for (const field of row.querySelectorAll('input[aria-label$="tolerance"]')) {
        field.value = '0.1';
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await click('cad-features', 'Calculate tolerances →');
    await audit('cad-analysis-results', '.cad-results', { screenshotAnchor: '.cad-results' });
    await click('workspace-nav', 'Reports');
    await audit('reports-populated', 'engineering-reports section');
  } finally {
    report.browserErrors = [...errors];
    await writeFile(join(output, 'measurements.json'), JSON.stringify(report, null, 2) + '\n');
  }
});

console.log(`${report.measurements.length} rendered page/size combinations, ${report.issues.length} layout findings`);
if (phase === 'after') {
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.browserErrors, []);
}

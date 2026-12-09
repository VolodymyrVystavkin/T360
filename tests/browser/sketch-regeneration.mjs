import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor, withChromium } from './chromium.mjs';

const origin = new URL(process.argv[2] ?? 'http://localhost:8080').origin;
const inbox = new URL(process.argv[3] ?? 'http://localhost:8025').origin;
const modelPane = '.model-pane';
const sketchPane = '.sketch-pane';
const drivingFields = 'sketch-constraint-panel [aria-label="Sketch constraints"] label:has(input)';

await withChromium(origin, async ({ cdp, page, check, go, click, focus, text, press, errors, events }) => {
  const observedDxf = [];
  const modelResponses = [];
  let latestModelRequest;
  const dxfRoute = /^\/api\/v1\/drawings\/(?:import|export)-dxf$/;
  await cdp('Network.enable', { maxPostDataSize: 100_000 });
  events.on('Network.requestWillBeSent', ({ request }) => {
    const path = new URL(request.url).pathname;
    if (dxfRoute.test(path)) observedDxf.push(path);
    if (path === '/api/v1/solids/model' && request.postData) latestModelRequest = JSON.parse(request.postData);
  });
  events.on('Network.responseReceived', ({ requestId, response }) => {
    if (response.status === 200 && new URL(response.url).pathname === '/api/v1/solids/model')
      modelResponses.push(requestId);
  });
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + (() => {
      // Three.js dispatches this devtools event with the actual scene and renderer objects.
      window.cadObservations = [];
      window.__THREE_DEVTOOLS__ = new EventTarget();
      window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
        if (detail.isScene || detail.isWebGLRenderer) window.cadObservations.push(detail);
      });
    }).toString() + ')()',
  });
  const cadRoots = [
    'workbench-header', 'solid-workspace', 'solid-viewport', 'solid-viewport .canvas > canvas',
    'solid-viewport view-cube', '.browser-pane', '.properties-pane', '.view-status',
  ];
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const mode = (name) => check(name + ' mode', (name) =>
    document.querySelector('solid-workspace main')?.dataset.mode === name, name);
  const projectStatus = (status) => check(status + ' project status', (status) =>
    document.querySelector('[aria-label="Project save status"]')?.textContent.trim() === status, status);
  const emptyModel = (label, { projectName, orientation } = {}) => check(label, (projectName, orientation) => {
    const workspace = document.querySelector('solid-workspace');
    const browser = workspace?.querySelector('t360-model-browser');
    return workspace?.querySelector('main')?.dataset.mode === 'model' && browser &&
      !browser.querySelector('[data-sketch-id], ol li') &&
      !workspace.querySelector('.sketch-plane-picker, t360-sketch-editor, [aria-label="Solid measurements"]') &&
      (!projectName || browser.querySelector('.part-name')?.textContent.trim() === projectName) &&
      (!orientation || workspace.querySelector('.view-status')?.textContent.includes(orientation));
  }, projectName, orientation);

  async function rememberCadViewport() {
    await check('native CAD renderer and scene', (selectors) => {
      const nodes = selectors.map((selector) => document.querySelector(selector));
      if (!nodes.every(Boolean)) return false;
      const objects = window.cadObservations;
      const canvas = document.querySelector('solid-viewport .canvas > canvas');
      const renderer = objects.find((item) => item.isWebGLRenderer && item.domElement === canvas);
      const scene = objects.findLast((item) => item.isScene && item.getObjectByName('CAD sketches'));
      if (!renderer || !scene) return false;
      const proof = window.cadProof = { renderer, scene, nodes, count: objects.length };
      scene.onBeforeRender = (activeRenderer, activeScene, camera) => {
        proof.camera = camera;
        proof.renderedBy = activeRenderer;
        proof.renderedScene = activeScene;
      };
      return true;
    }, cadRoots);
  }

  async function sameCadViewport() {
    await check('same CAD scene, renderer and UI roots', (selectors) => {
      const proof = window.cadProof;
      return location.pathname === '/cad' && proof.count === window.cadObservations.length &&
        proof.renderedBy === proof.renderer && proof.renderedScene === proof.scene &&
        selectors.every((selector, index) => document.querySelector(selector) === proof.nodes[index]);
    }, cadRoots);
  }

  async function checkSketchPointers() {
    const sizes = [[1920, 1080], [1440, 900], [1280, 720], [768, 1024], [390, 844]];
    for (const [index, [width, height]] of sizes.entries()) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await page(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const world = [6 + index, -10 - index];
      let lastReadout;
      await waitFor('native sketch coordinates at ' + width + ' × ' + height, async () => {
        const projected = await page(([x, y], width, height) => {
          const { camera, renderer, scene } = window.cadProof;
          const canvas = renderer.domElement;
          const rect = canvas.getBoundingClientRect();
          if (!camera?.isOrthographicCamera || innerWidth !== width || innerHeight !== height ||
              canvas.clientWidth !== canvas.width || canvas.clientHeight !== canvas.height ||
              canvas.closest('[inert]')) return false;
          const ndc = scene.position.clone().set(x, y, 0).project(camera);
          const screenX = rect.x + (1 + ndc.x) * rect.width / 2;
          const screenY = rect.y + (1 - ndc.y) * rect.height / 2;
          if (document.elementFromPoint(screenX, screenY) !== canvas) return false;
          const tolerance = Math.abs(camera.right - camera.left) / (camera.zoom * rect.width) + 0.02;
          return { x: screenX, y: screenY, tolerance };
        }, world, width, height);
        if (!projected) return false;
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: projected.x, y: projected.y });
        lastReadout = await page(() => document.querySelector('.sketch-hud .canvas-bottom span')?.textContent);
        const point = lastReadout?.match(/X\s+([-.\d]+)\s+Y\s+([-.\d]+)/);
        return point && world.every((value, index) => Math.abs(value - Number(point[index + 1])) <= projected.tolerance);
      }).catch((error) => {
        throw new Error(error.message + '. Expected ' + world + ', read ' + lastReadout + '.', { cause: error });
      });
      await sameCadViewport();
    }
    await cdp('Emulation.clearDeviceMetricsOverride');
  }

  async function desktopLayout(pane) {
    const layout = await check('desktop CAD layout with docked panels', (pane) => {
      const header = document.querySelector('workbench-header header');
      const ribbon = document.querySelector(pane + ' t360-cad-ribbon');
      const viewport = document.querySelector('.viewport-area');
      const browser = document.querySelector('.browser-pane');
      const properties = document.querySelector('.properties-pane');
      if (!ribbon?.offsetHeight || !viewport?.offsetHeight) return false;
      const viewportLeft = viewport.getBoundingClientRect().left;
      const browserLeft = browser.getBoundingClientRect().left;
      const propertiesLeft = properties.getBoundingClientRect().left;
      if (!(browserLeft < viewportLeft && viewportLeft < propertiesLeft)) return false;
      return {
        chromeHeight: header.offsetHeight + ribbon.offsetHeight,
        viewportHeight: viewport.offsetHeight,
        windowHeight: innerHeight,
        browserLeft,
        propertiesLeft,
        redundantLauncher: !!header.querySelector('.open-editor'),
      };
    }, pane);
    assert.ok(layout.chromeHeight >= 130 && layout.chromeHeight <= 160,
      `Expected 130–160px of CAD chrome for ${pane}, measured ${layout.chromeHeight}px`);
    assert.ok(layout.viewportHeight / layout.windowHeight > 0.7, 'The desktop viewport should fill the available height');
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
  await rememberCadViewport();
  await check('select Top from the ViewCube', () => {
    const menu = document.querySelector('view-cube details');
    const views = menu?.querySelector('[aria-label="View orientation"]');
    if (!views) return false;
    menu.open = true;
    views.value = 'top';
    views.dispatchEvent(new Event('change', { bubbles: true }));
    menu.open = false;
    return true;
  });
  await emptyModel('Top changes only the model camera', { orientation: 'Top · Orthographic' });
  await projectStatus('No project open');
  await mode('model');
  await click(modelPane, 'Start 2D Sketch');
  await click('.sketch-plane-picker', 'XY Plane');
  const sketchLayout = await desktopLayout(sketchPane);
  assert.equal(sketchLayout.browserLeft, modelLayout.browserLeft);
  assert.equal(sketchLayout.propertiesLeft, modelLayout.propertiesLeft);
  await sameCadViewport();
  await checkSketchPointers();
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
  async function drawRectangle(width, height) {
    await click(sketchPane, 'Rectangle');
    for (const coordinates of ['0,0', width + ',' + height]) {
      await focus('#drawing-panel input[placeholder^="x,y"]');
      await text(coordinates);
      await click('#drawing-panel', 'Add exact point');
    }
  }
  await drawRectangle(40, 30);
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
  await check('Finish Sketch restores the Top model view', () =>
    document.querySelector('.view-status')?.textContent.includes('Top · Orthographic'));
  await click('view-cube', 'Home');
  await check('returns to the isometric orientation', () =>
    document.querySelector('.view-status')?.textContent.includes('Top Front Right'));

  async function buildExtrusion() {
    await click(modelPane, 'Extrude');
    await check('friendly extrusion profile name', () =>
      document.querySelector('select[name="profile"] option:checked')?.textContent.trim() === 'Profile 1 · Geometry');
    await focus('input[name="depth"]');
    await text('10');
    await click('.feature-editor', 'Build feature');
  }
  const volume = (expected) => check('kernel volume ' + expected + ' mm³', (expected) => {
    const property = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
      .find((label) => label.textContent.trim() === 'Volume');
    const value = property?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '');
    return !!value && Math.abs(Number(value) - expected) < 1e-5;
  }, expected);
  const exactVolume = (expected) => waitFor('raw kernel volume ' + expected + ' mm³', async () => {
    const requestId = modelResponses.at(-1);
    if (!requestId) return false;
    const { body, base64Encoded } = await cdp('Network.getResponseBody', { requestId });
    const model = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString() : body);
    const feature = model.features.find((item) => item.id === model.display_id);
    return Math.abs(feature?.volume - expected) < 1e-6;
  });
  await buildExtrusion();
  await volume(12_000);
  await exactVolume(12_000);
  await sameCadViewport();
  await click('.feature-editor', 'Close');
  await click('workspace-nav', 'Dashboard');
  await check('dashboard describes project storage', () =>
    document.querySelector('.dashboard')?.textContent.includes('Open and save private CAD projects in Projects.'));

  await createProject('Empty project', 'New empty project');
  await emptyModel('new project has no sketch or extrusion', { projectName: 'Empty project' });
  await click('workspace-nav', 'Projects');
  await click('personal-projects', 'Open scratch workspace');
  await mode('model');
  await projectStatus('No project open');
  await volume(12_000);

  await createProject('Driven rectangle draft copy', 'Create project from current draft');
  await volume(12_000);
  const projectName = 'Legacy driven rectangle';
  const legacy = await page(async (name, sketch, features) => {
    const token = document.cookie.split('; ').find((item) => item.startsWith('XSRF-TOKEN='));
    const response = await fetch('/api/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token.slice('XSRF-TOKEN='.length) },
      body: JSON.stringify({ name, project_data: { drawing_name: 'Legacy sketch', sketch, features } }),
    });
    return { status: response.status, payload: (await response.json()).project_data };
  }, projectName, latestModelRequest.sketches[0], latestModelRequest.features.map(({ recipe }) => recipe));
  assert.equal(legacy.status, 201);
  assert.equal(legacy.payload.schema_version, undefined, 'The starting project uses the original stored payload');
  await click('workspace-nav', 'Projects');
  await check('open legacy project without migration on read', (name) => {
    const row = [...document.querySelectorAll('[aria-labelledby="project-list-heading"] li')]
      .find((item) => item.querySelector('strong')?.textContent.trim() === name);
    const button = row?.querySelector('button');
    if (!button || button.disabled) return false;
    button.click();
    return true;
  }, projectName);
  await check('legacy project shown', (name) => document.querySelector('#active-project-heading')?.textContent.trim() === name,
    projectName);
  await click('personal-projects', 'Open CAD Workspace');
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
    await check('focus the rendered driving width field', async (selector) => {
      const label = [...document.querySelectorAll(selector)].find((item) =>
        item.textContent.trim().startsWith('Driving Width'));
      const field = label?.querySelector('input');
      if (!field?.getClientRects().length || field.disabled) return false;
      field.scrollIntoView({ block: 'nearest' });
      field.focus({ preventScroll: true });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (document.activeElement !== field || field.disabled || !field.isConnected) return false;
      window.trustedWidthSelection = false;
      field.addEventListener('select', (event) => {
        window.trustedWidthSelection = event.isTrusted && document.activeElement === field;
      }, { once: true });
      return true;
    }, drivingFields);
    await press('a', 'KeyA', 65, 2); // Ctrl+A uses the native text-selection path.
    await check('trusted numeric field select event', () => window.trustedWidthSelection);
    await text(String(expected));
    await check('driving width input contains the replacement value', (value) =>
      document.activeElement instanceof HTMLInputElement && document.activeElement.valueAsNumber === value,
    expected);
    await press('Tab', 'Tab', 9);
    assert.deepEqual([...errors], [], 'Selecting a driving dimension must not raise a browser error');
    await dimension('Width', expected);
  }
  await driveWidth(50);
  await click(sketchPane, 'Finish Sketch');
  await mode('model');
  await projectStatus('Unsaved changes');
  await volume(15_000);
  await exactVolume(15_000);
  const beforeSave = latestModelRequest;
  assert.equal(beforeSave.features[0].recipe.depth, 10);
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
  await exactVolume(15_000);
  assert.deepEqual(latestModelRequest.features, beforeSave.features, 'Reopen preserves the ordered feature recipe');
  assert.deepEqual(latestModelRequest.sketches[0].constraints, beforeSave.sketches[0].constraints, 'Reopen preserves driving references and values');
  assert.deepEqual(latestModelRequest.sketches[0].entities, beforeSave.sketches[0].entities, 'Reopen preserves entity identity and exact geometry');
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
    const current = await (await fetch(url + '/' + id + '?payload_version=2')).json();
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

  await cdp('Emulation.clearDeviceMetricsOverride');
  await createProject('100 × 60 mm rectangle', 'New empty project');
  await click(modelPane, 'Start 2D Sketch');
  await click('.sketch-plane-picker', 'XY Plane');
  await drawRectangle(100, 60);
  await openConstraints();
  await click('sketch-constraint-panel', 'Drive rectangle width and height');
  await dimension('Width', 100);
  await dimension('Height', 60);
  await click(sketchPane, 'Finish Sketch');
  await mode('model');
  await buildExtrusion();
  await volume(60_000);
  await exactVolume(60_000);
  await click('.feature-editor', 'Close');
  await click(modelPane, 'Edit Sketch');
  await mode('sketch');
  await openConstraints();
  await dimension('Width', 100);
  await driveWidth(120);
  await click(sketchPane, 'Finish Sketch');
  await mode('model');
  await volume(72_000);
  await exactVolume(72_000);
  await click(modelPane, 'Save Project');
  await projectStatus('Saved');
  assert.deepEqual(observedDxf, [], 'Native sketch, solve, extrusion and save must use native requests');

  const downloadDir = await mkdtemp(join(tmpdir(), 't360-dxf-export-'));
  try {
    await cdp('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await focus('.sketch-pane [data-menu="Drawing"]');
    await press('Enter', 'Enter', 13);
    await click('.cdk-overlay-container', 'Export DXF');
    await waitFor('supported DXF download', async () => {
      const file = (await readdir(downloadDir)).find((item) => item.endsWith('.dxf'));
      if (!file) return false;
      const contents = await readFile(join(downloadDir, file), 'utf8');
      return contents.includes('$INSUNITS') && contents.includes('LWPOLYLINE');
    });
    assert.deepEqual(observedDxf, ['/api/v1/drawings/export-dxf']);
    await click(sketchPane, 'Cancel Sketch');
    await mode('model');
    await volume(72_000);
  } finally {
    await rm(downloadDir, { recursive: true, force: true });
  }

  assert.deepEqual([...errors], [], 'The CAD and project workflow must be free of browser errors');
  console.log(`Desktop header and ribbon measured ${modelLayout.chromeHeight}px in Model and ${sketchLayout.chromeHeight}px in Sketch.`);
  console.log('Browser regression passed for email, scratch project creation, driven geometry, save/reopen, Cancel and revision conflicts.');
  console.log('Native viewport identity and five pointer sizes passed. Kernel volumes verified 12,000 → 15,000 and 60,000 → 72,000 mm³. Only the explicit DXF export invoked an interchange endpoint.');
});

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor, withChromium } from './chromium.mjs';

const origin = new URL(process.argv[2] ?? 'http://localhost:8080').origin;
const inbox = new URL(process.argv[3] ?? 'http://localhost:8025').origin;
const modelPane = '.model-pane';
const sketchPane = '.sketch-pane';
const tree = 't360-model-browser';
const constraints = 'sketch-constraint-panel';
const drivingFields = constraints + ' [aria-label="Sketch constraints"] label:has(input)';
const artifact = process.argv[4];

await withChromium(origin, async ({ page, cdp, check, go, click, focus, text, press, events, errors }) => {
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await cdp('Network.enable', { maxPostDataSize: 200_000 });
  const models = [], modelRequests = [], dxfRequests = [];
  let exportedSketch, stepRequest;
  events.on('Network.requestWillBeSent', ({ request }) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/v1/solids/model' && request.postData) modelRequests.push(JSON.parse(request.postData));
    if (path === '/api/v1/solids/export-step' && request.postData) stepRequest = JSON.parse(request.postData);
    if (/^\/api\/v1\/drawings\/(import|export)-dxf$/.test(path)) dxfRequests.push(path);
    if (path.endsWith('/export-dxf') && request.postData) exportedSketch = JSON.parse(request.postData);
  });
  events.on('Network.responseReceived', ({ requestId, response }) => {
    if (new URL(response.url).pathname === '/api/v1/solids/model') models.push({ requestId, status: response.status });
  });
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + (() => {
      window.observedCad = [];
      window.__THREE_DEVTOOLS__ = new EventTarget();
      window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
        if (detail.isScene || detail.isWebGLRenderer) window.observedCad.push(detail);
      });
    }).toString() + ')()',
  });

  const api = (path, method = 'GET', payload) => page(async (path, method, payload) => {
    const cookie = document.cookie.split('; ').find((value) => value.startsWith('XSRF-TOKEN='));
    const response = await fetch(path, {
      method,
      headers: cookie && method !== 'GET'
        ? { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': cookie.slice('XSRF-TOKEN='.length) }
        : undefined,
      body: payload === null ? undefined : JSON.stringify(payload),
    });
    return { status: response.status, value: response.status === 204 ? null : await response.json() };
  }, path, method, payload ?? null);
  await go('/register');
  await focus('#auth-email');
  assert.equal((await api('/api/auth/config')).status, 200);
  const email = 'multi-sketch-' + randomBytes(7).toString('hex') + '@example.com';
  const password = randomBytes(22).toString('base64url') + 'aB1!';
  for (const [selector, value] of [
    ['#first-name', 'Multi'], ['#last-name', 'Sketch'], ['#auth-email', email],
    ['#auth-password', password], ['#auth-confirmation', password],
  ]) {
    await focus(selector);
    await text(value);
  }
  await click('account-auth', 'Create account');
  const mailId = await waitFor('account verification email', async () => {
    const { messages } = await (await fetch(inbox + '/api/v1/messages')).json();
    return messages.find((mail) => mail.Subject === 'Verify your email for T360' &&
      mail.To?.some(({ Address }) => Address === email))?.ID;
  });
  const mail = await (await fetch(inbox + '/api/v1/message/' + mailId)).json();
  const token = mail.Text.match(/[?&]token=([A-Za-z0-9_-]+)/)?.[1];
  assert.ok(token);
  assert.equal((await api('/api/auth/verify-email', 'POST', { token })).status, 204);
  assert.equal((await api('/api/auth/login', 'POST', { email, password })).status, 200);

  const partName = 'Parametric mounting plate';
  const mode = (expected) => check(expected + ' mode at /cad', (expected) =>
    location.pathname === '/cad' && document.querySelector('solid-workspace main')?.dataset.mode === expected, expected);
  const savedStatus = () => check('saved project status', () =>
    document.querySelector('[aria-label="Project save status"]')?.textContent.trim() === 'Saved');
  await go('/projects');
  await focus('#project-name');
  await text(partName);
  await click('personal-projects', 'New empty project');
  await check('created part', (name) => document.querySelector('#active-project-heading')?.textContent.trim() === name, partName);
  await click('personal-projects', 'Open CAD Workspace');
  await mode('model');
  const projects = await api('/api/v1/projects');
  const projectId = projects.value.find(({ name }) => name === partName).id;

  await check('single native renderer and scene', () => {
    const viewport = document.querySelector('solid-viewport');
    const canvas = viewport?.querySelector('.canvas > canvas');
    const renderer = window.observedCad.find((item) => item.isWebGLRenderer && item.domElement === canvas);
    const scene = window.observedCad.find((item) => item.isScene && item.getObjectByName('Committed sketches'));
    if (!renderer || !scene) return false;
    window.cadProof = { viewport, canvas, renderer, scene, count: window.observedCad.length };
    scene.onBeforeRender = (activeRenderer, activeScene, camera) => {
      window.cadProof.last = { activeRenderer, activeScene, camera };
    };
    return true;
  });
  const viewportStable = () => check('same CAD canvas, renderer and scene', () => {
    const { viewport, canvas, renderer, scene, count, last } = window.cadProof;
    return window.observedCad.length === count && document.querySelector('solid-viewport') === viewport &&
      viewport.querySelector('.canvas > canvas') === canvas && last?.activeRenderer === renderer && last?.activeScene === scene;
  });

  async function start() {
    await click(modelPane, 'Start 2D Sketch');
    await click('.sketch-plane-picker', 'XY Plane');
    await mode('sketch');
    await check('orthographic sketch camera', () => window.cadProof.last?.camera.isOrthographicCamera);
    await viewportStable();
  }
  async function point(coordinates) {
    await focus('#drawing-panel input[placeholder^="x,y"]');
    await text(coordinates);
    await click('#drawing-panel', 'Add exact point');
  }
  async function expandConstraints() {
    await check('open constraints', (selector) => {
      const details = document.querySelector(selector + ' details');
      if (!details) return false;
      details.open = true;
      return true;
    }, constraints);
  }
  async function menu(pane, label, action) {
    await check(label + ' menu', (pane, label) => {
      const button = [...document.querySelectorAll(pane + ' [data-menu]')]
        .find((item) => item.getAttribute('data-menu') === label && !item.disabled && item.offsetWidth);
      if (!button) return false;
      button.click();
      return true;
    }, pane, label);
    await click('.cdk-overlay-container', action);
  }
  async function inputValue(scope, label, value, trusted = false) {
    await check('focus ' + label, async (scope, label) => {
      const field = [...document.querySelectorAll(scope + ' label:has(input)')]
        .find((item) => item.textContent.trim().startsWith(label))?.querySelector('input');
      if (!field?.getClientRects().length || field.disabled) return false;
      field.scrollIntoView({ block: 'nearest' });
      field.focus({ preventScroll: true });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (!field.isConnected || field.disabled || document.activeElement !== field) return false;
      window.trustedNumericSelection = false;
      field.addEventListener('select', (event) => {
        window.trustedNumericSelection = event.isTrusted && document.activeElement === field;
      }, { once: true });
      return true;
    }, scope, label);
    await press('a', 'KeyA', 65, 2);
    if (trusted) await check('trusted numeric selection for ' + label, () => window.trustedNumericSelection);
    await text(String(value));
    await check('replacement entered for ' + label, (value) => document.activeElement?.value === value, String(value));
    await press('Tab', 'Tab', 9);
  }
  async function dimension(name, expected) {
    await check(name + ' solved to ' + expected, (selector, name, expected) => {
      const field = [...document.querySelectorAll(selector)].find((item) =>
        item.textContent.trim().startsWith('Driving ' + name))?.querySelector('input');
      return field && !field.disabled && field.valueAsNumber === expected;
    }, drivingFields, name, expected);
  }
  async function rename(name) {
    await click(tree, 'Rename');
    await focus(tree + ' input[aria-label="Sketch name"]');
    await press('a', 'KeyA', 65, 2);
    await text(name);
    await click(tree, 'Apply name');
    await check(name + ' in the sketch browser', (selector, name) =>
      [...document.querySelectorAll(selector + ' button[data-sketch-id][aria-pressed="true"]')].some((row) =>
        row.textContent.trim() === name), tree, name);
  }
  const selectSketch = (name) => click(tree, name);
  async function edit(name) {
    await selectSketch(name);
    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await viewportStable();
  }
  async function finish() {
    await click(sketchPane, 'Finish Sketch');
    await mode('model');
    await viewportStable();
  }
  async function cancel() {
    await click(sketchPane, 'Cancel Sketch');
    await mode('model');
    await viewportStable();
  }
  async function wireResult(expectedStatus = 200) {
    return waitFor('kernel response ' + expectedStatus, async () => {
      const latest = models.at(-1);
      if (latest?.status !== expectedStatus) return false;
      const result = await cdp('Network.getResponseBody', { requestId: latest.requestId });
      return JSON.parse(result.base64Encoded ? Buffer.from(result.body, 'base64').toString() : result.body);
    });
  }
  const propertyVolume = (expected) => check('displayed volume ' + expected, (expected) => {
    const term = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
      .find((item) => item.textContent.trim() === 'Volume');
    const value = term?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '');
    return !!value && Math.abs(Number(value) - expected) < .00051;
  }, expected);
  async function volume(expected) {
    await propertyVolume(expected);
    const model = await wireResult();
    const body = model.features.find(({ id }) => id === model.display_id);
    assert.equal(model.schema_version, 2);
    assert.ok(Math.abs(body.volume - expected) <= Math.max(1e-5, expected * 1e-8), String(body.volume));
    return model;
  }

  await start();
  await click(sketchPane, 'Rectangle');
  await point('0,0');
  await point('100,60');
  await expandConstraints();
  await click(constraints, 'Drive rectangle width and height');
  await dimension('Width', 100);
  await dimension('Height', 60);
  await menu(sketchPane, 'Annotations', 'Auto Dimension · All');
  await finish();
  await rename('Base profile');
  await click(modelPane, 'Extrude');
  await focus('input[name="depth"]');
  await text('10');
  await click('.feature-editor', 'Build feature');
  const pad = await volume(60_000);
  await click('.feature-editor', 'Close');
  const baseId = modelRequests.at(-1).features[0].sketch_id;

  await start();
  assert.equal(await page(() => document.querySelector('t360-model-browser').textContent.includes('Base profile')), true);
  await click(sketchPane, 'Circle');
  await point('50,30');
  await inputValue('#drawing-panel', 'Exact radius', 10);
  await click('#drawing-panel', 'Create circle');
  await expandConstraints();
  await check('select driving diameter constraint', (scope) => {
    const select = document.querySelector(scope + ' select');
    const option = [...(select?.options ?? [])].find((item) => item.textContent.trim() === 'Diameter');
    if (!option) return false;
    select.value = option.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, constraints);
  await inputValue(constraints, 'Driving value', 20);
  await click(constraints, 'Apply constraint');
  await dimension('Diameter', 20);
  await finish();
  await rename('Hole profile');
  await propertyVolume(60_000);
  await menu(modelPane, 'Modify', 'Hole');
  await click('.feature-editor', 'Build feature');
  const hole = await volume(56_858.407346);
  await click('.feature-editor', 'Close');
  const holeId = hole.features.at(-1).sketch_id;
  assert.notEqual(baseId, holeId);
  assert.equal(hole.features[0].sketch_id, baseId);
  assert.deepEqual(hole.features.at(-1).parent_ids, [pad.display_id]);

  await edit('Base profile');
  await expandConstraints();
  await inputValue(constraints, 'Driving Width', 20, true);
  await dimension('Width', 20);
  await click(sketchPane, 'Finish Sketch');
  assert.equal((await wireResult(422)).detail.code, 'hole_misses_solid');
  await mode('sketch');
  await inputValue(constraints, 'Driving Width', 120, true);
  await dimension('Width', 120);
  await finish();
  const widened = await volume(68_858.407346);
  assert.equal(Math.round(widened.features[0].volume), 72_000);
  const widenedBase = modelRequests.at(-1).sketches.find(({ drawing_id }) => drawing_id === baseId);

  await edit('Hole profile');
  await expandConstraints();
  await click(constraints, 'Diameter');
  await click(constraints, 'Remove constraint');
  await check('unconstrained circle', (selector) => !document.querySelector(selector + ' li'), constraints + ' ul');
  await inputValue('.property-fields', 'X', 500);
  await click(sketchPane, 'Finish Sketch');
  const invalid = await wireResult(422);
  assert.equal(invalid.detail.code, 'hole_misses_solid');
  assert.equal(invalid.detail.sketch_id, holeId);
  assert.equal(invalid.detail.feature_id, hole.display_id);
  await mode('sketch');
  await check('actionable regeneration error', () =>
    document.querySelector('.sketch-pane [role="alert"]')?.textContent.includes('Through hole 2 (Hole profile)'));
  await cancel();
  await propertyVolume(68_858.407346);

  await edit('Hole profile');
  await expandConstraints();
  await dimension('Diameter', 20);
  await inputValue(constraints, 'Driving Diameter', 30, true);
  await dimension('Diameter', 30);
  await finish();
  const updated = await volume(64_931.416529);
  assert.deepEqual(updated.features.map(({ id, sketch_id }) => [id, sketch_id]),
    hole.features.map(({ id, sketch_id }) => [id, sketch_id]));
  assert.deepEqual(modelRequests.at(-1).sketches.find(({ drawing_id }) => drawing_id === baseId), widenedBase);

  const validBuilds = modelRequests.length;
  await start();
  await cancel();
  await start();
  await click(sketchPane, 'Line');
  await point('0,-10');
  await point('100,-10');
  await finish();
  await rename('Reference line');
  const sketchCount = (count) => check(count + ' committed sketch rows', (selector, count) =>
    document.querySelectorAll(selector + ' button[data-sketch-id]').length === count, tree, count);
  await sketchCount(3);
  await click(tree, 'Hide');
  await check('per-sketch visibility', () => window.cadProof.scene.getObjectByName('Committed sketches').children
    .filter(({ visible }) => visible).length === 2);
  await click(tree, 'Show');
  await click(tree, 'Duplicate');
  await sketchCount(4);
  await click(tree, 'Delete');
  await sketchCount(3);
  await edit('Hole profile');
  await expandConstraints();
  await inputValue(constraints, 'Driving Diameter', 40, true);
  await dimension('Diameter', 40);
  await cancel();
  await propertyVolume(64_931.416529);
  assert.equal(modelRequests.length, validBuilds, 'Unused sketches, selection, visibility and Cancel preserve the current solid');
  assert.deepEqual(dxfRequests, []);
  await viewportStable();
  await click(modelPane, 'Save Project');
  await savedStatus();
  if (artifact) {
    const screenshot = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(artifact, Buffer.from(screenshot.data, 'base64'));
  }
  const saved = await api('/api/v1/projects/' + projectId + '?payload_version=2');
  assert.equal(saved.status, 200);
  const document = saved.value.project_data.document;
  assert.deepEqual(document.sketches.map(({ name }) => name), ['Base profile', 'Hole profile', 'Reference line']);
  assert.deepEqual(document.features.map(({ sketch_id }) => sketch_id), [baseId, holeId]);
  assert.equal(document.active_sketch_id, holeId);
  assert.equal(document.units, 'mm');
  assert.ok(document.sketches[0].sketch.constraints.some(({ label, value }) => label === 'Width' && value === 120));
  assert.ok(document.sketches[0].sketch.annotations.length > 0);
  assert.ok(Math.abs(document.sketches[1].sketch.entities[0].radius - 15) < 1e-9);
  assert.deepEqual(document.sketches[1].sketch.entities[0].points, [[50, 30]]);
  await go('/projects');
  await click('personal-projects', 'Open');
  await check('reopened saved part', (name) => window.document.querySelector('#active-project-heading')?.textContent.trim() === name, partName);
  await click('personal-projects', 'Open CAD Workspace');
  await sketchCount(3);
  await savedStatus();
  const reopened = await volume(64_931.416529);
  assert.deepEqual(reopened.source_sketches, document.sketches.slice(0, 2).map(({ sketch }) => ({
    drawing_id: sketch.drawing_id, revision: sketch.revision,
  })));
  assert.deepEqual(modelRequests.at(-1).features, document.features);
  assert.deepEqual(modelRequests.at(-1).sketches, document.sketches.slice(0, 2).map(({ sketch }) => sketch));

  const downloads = await mkdtemp(join(tmpdir(), 't360-part-exchange-'));
  try {
    await cdp('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    async function downloaded(suffix) {
      return waitFor('download of ' + suffix, async () => {
        const name = (await readdir(downloads)).find((file) => file.endsWith(suffix));
        return name && join(downloads, name);
      });
    }
    async function upload(selector, file) {
      const { root } = await cdp('DOM.getDocument');
      const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector });
      assert.ok(nodeId, selector);
      await cdp('DOM.setFileInputFiles', { nodeId, files: [file] });
    }
    await click(modelPane, 'Tools');
    await menu(modelPane, 'DXF files', 'Export selected sketch as DXF');
    const dxf = await downloaded('.dxf');
    assert.equal(exportedSketch.drawing_id, holeId);
    assert.match(await readFile(dxf, 'utf8'), /\bCIRCLE\b/);
    await click(tree, 'Extrude 1 Base profile');
    await volume(72_000);
    await menu(modelPane, 'STEP files', 'Export STEP');
    const step = await downloaded('.step');
    assert.equal(stepRequest.display_id, pad.display_id);
    assert.match(await readFile(step, 'utf8'), /^ISO-10303-21;/);
    await upload('solid-workspace input[accept=".step,.stp"]', step);
    await check('STEP import represented as an inspection body', () =>
      window.document.querySelector('t360-model-browser')?.textContent.includes('Imported STEP solid'));
    await propertyVolume(72_000);
    await click(tree, 'Through hole 2 Hole profile');
    await volume(64_931.416529);

    await click('workspace-nav', 'Projects');
    await click('personal-projects', 'Export working part JSON');
    const native = await downloaded('.t360-part.json');
    assert.deepEqual(JSON.parse(await readFile(native, 'utf8')), saved.value.project_data);
    await upload('personal-projects input[accept=".json,application/json"]', native);
    await check('native part imported as a new project', () => window.document.querySelector('personal-projects .account-status')
      ?.textContent.includes('Part imported as a new project'));
    await click('personal-projects', 'Open CAD Workspace');
    await sketchCount(3);
    await volume(64_931.416529);

    const buildsBeforeDxf = modelRequests.length;
    await upload('solid-workspace input[accept=".dxf"]:not(t360-sketch-editor input)', dxf);
    await mode('select-sketch-plane');
    await click('.sketch-plane-picker', 'XY Plane');
    await mode('sketch');
    await click(sketchPane, 'Finish Sketch');
    await mode('model');
    await sketchCount(4);
    await propertyVolume(64_931.416529);
    assert.equal(modelRequests.length, buildsBeforeDxf, 'DXF import creates an independent unused sketch');
    assert.deepEqual(dxfRequests, ['/api/v1/drawings/export-dxf', '/api/v1/drawings/import-dxf']);
    const original = await api('/api/v1/projects/' + projectId + '?payload_version=2');
    assert.deepEqual(original.value, saved.value, 'Native import preserves the original project');
  } finally {
    await rm(downloads, { recursive: true, force: true });
  }

  assert.deepEqual([...errors], []);
  console.log('Multi-sketch Chromium workflow passed at 1440 × 900. One renderer and scene persisted through sketch and model modes.');
  console.log('Kernel volumes in mm³ verified 60,000 → 56,858.407346 → 68,858.407346 → 64,931.416529.');
  console.log('Verified failed regeneration, trusted dimension edits, Cancel, save/refresh/reopen, selected DXF, exact selected STEP and native part JSON.');
});

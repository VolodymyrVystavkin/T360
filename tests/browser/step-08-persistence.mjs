import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor, withChromium } from './chromium.mjs';
import { signInTestAccount, workspaceApi } from './workspace-session.mjs';

const origin = new URL(process.argv[2] ?? 'http://localhost:8080').origin;
const inbox = new URL(process.argv[3] ?? 'http://localhost:8025').origin;
const legacyBackend = process.argv[4] === 'legacy';
const legacy = JSON.parse(await readFile(new URL('../fixtures/step-07-legacy-project.json', import.meta.url), 'utf8'));
const { frames } = JSON.parse(await readFile(new URL('../fixtures/step-08-work-planes.json', import.meta.url), 'utf8'));
const name = 'Principal-plane persistence';
const projects = '/api/v1/projects';
const tree = 't360-model-browser';

function planeSketch(drawingId, plane, name, profile) {
  return {
    name, visible: true, sketch: {
      schema_version: 1, drawing_id: drawingId, revision: 1, plane, units: 'mm', edit_state: 'finished',
      entities: [
        { id: 'reference', type: 'line', layer: 'Geometry', points: [[1, -2], [9, 8]] },
        { id: 'profile', layer: 'Geometry', ...profile },
      ],
    },
  };
}

const projectData = {
  schema_version: 3,
  document: {
    schema_version: 2, document_id: 'step-08-persistence', name, revision: 1, units: 'mm',
    sketches: [
      { name: 'Base', visible: true, sketch: legacy.sketch },
      planeSketch('upright', 'XZ', 'Upright', {
        type: 'polyline', closed: true, points: [[0, 0], [100, 0], [100, 60], [0, 60]],
      }),
      planeSketch('side', 'YZ', 'Side', { type: 'circle', feature_role: 'boundary', points: [[20, 30]], radius: 10 }),
    ],
    active_sketch_id: 'upright', parameters: {},
    features: [
      { sketch_id: 'upright', recipe: { id: 'upright-pad', kind: 'extrude', boundary_id: 'profile', depth: 10 } },
      { sketch_id: 'side', recipe: { id: 'side-pad', kind: 'extrude', boundary_id: 'profile', depth: 15 } },
      ...legacy.features.map((recipe) => ({ sketch_id: legacy.sketch.drawing_id, recipe })),
    ],
  },
};

const temporary = await mkdtemp(join(tmpdir(), 't360-plane-persistence-'));
try {
  const input = join(temporary, 'import.json');
  await writeFile(input, JSON.stringify(projectData));
  await withChromium(origin, async (browser) => {
    const { cdp, check, page, go, click, press, text } = browser;
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await cdp('Network.enable');
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + (() => {
        window.renderedCad = new Map();
        window.__THREE_DEVTOOLS__ = new EventTarget();
        window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
          if (detail.isScene) {
            detail.onBeforeRender = (renderer, scene, camera) => window.renderedCad.set(scene, { renderer, camera });
          }
        });
      }).toString() + ')()',
    });
    await cdp('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: temporary });
    await go('/login');
    await check('account sign-in', () => !!document.querySelector('account-auth'));
    await signInTestAccount(browser, inbox, 'work-plane-persistence');
    const api = workspaceApi(page);
    const config = await api('/api/auth/config');
    assert.equal(config.status, 200);
    assert.equal(config.value.principal_work_planes, legacyBackend ? undefined : true);

    await go('/projects');
    const selector = 'personal-projects input[accept=".json,application/json"]';
    await check('project file input', (selector) => !!document.querySelector(selector), selector);
    const { root } = await cdp('DOM.getDocument');
    const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector });
    assert.ok(nodeId);
    const rejectedImports = [];
    browser.events.on('Network.responseReceived', ({ requestId, response }) => {
      if (new URL(response.url).pathname === projects && response.status >= 400) rejectedImports.push(requestId);
    });
    await cdp('DOM.setFileInputFiles', { nodeId, files: [input] });
    const open = async () => {
      try {
        await check('the version-3 project is open', (name) =>
          document.querySelector('#active-project-heading')?.textContent.trim() === name, name);
      } catch (error) {
        const id = rejectedImports.at(-1);
        const diagnostic = id ? (await cdp('Network.getResponseBody', { requestId: id })).body :
          await page(() => document.querySelector('personal-projects')?.innerText);
        throw new Error('Could not open the test part. ' + diagnostic, { cause: error });
      }
    };
    await open();
    const path = projects + '/' + (await api(projects)).value.find((project) => project.name === name).id;
    const capable = path + '?payload_version=3';
    const saveRequests = new Set();
    const saves = [];
    browser.events.on('Network.requestWillBeSent', ({ requestId, request }) => {
      if (request.method === 'PUT' && new URL(request.url).pathname === path) saveRequests.add(requestId);
    });
    browser.events.on('Network.responseReceived', ({ requestId, response }) => {
      if (saveRequests.has(requestId)) saves.push({ requestId, status: response.status });
    });
    const original = await api(capable);
    assert.equal(original.status, 200);
    assert.equal(original.value.project_data.schema_version, 3);
    assert.deepEqual(original.value.project_data.document.sketches.map(({ sketch }) => sketch.plane), ['XY', 'XZ', 'YZ']);

    await click('personal-projects', 'Open CAD Workspace');
    await check('the saved XZ sketch reflects the backend capability', (legacyBackend) => {
      const actions = document.querySelector('t360-model-browser [aria-label="Upright actions"]');
      const edit = [...(actions?.querySelectorAll('button') ?? [])].find((button) => button.textContent.trim() === 'Edit');
      const extrude = document.querySelector('.model-pane button[data-command="extrude"]');
      return edit?.disabled === legacyBackend && extrude?.disabled === legacyBackend;
    }, legacyBackend);
    await check('the original XY feature still builds', () => {
      const volume = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
        .find((term) => term.textContent.trim() === 'Volume');
      return Number(volume?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '')) === 12_000;
    });
    await check('capture the active model renderer, scene and camera', () => {
      const canvas = document.querySelector('solid-viewport .canvas > canvas');
      const active = [...window.renderedCad.entries()].find(([scene, { renderer }]) =>
        scene.getObjectByName('Principal work planes') && renderer.domElement === canvas);
      if (!canvas || !active) return false;
      const [scene, { renderer }] = active;
      window.planeProof = { canvas, scene, renderer };
      return true;
    });
    await check('committed XZ and YZ strokes use their saved frames', () => {
      const { scene } = window.planeProof;
      const { camera } = window.renderedCad.get(scene);
      const rebasedStarts = { upright: [-19, -15, -7], side: [-20, -14, -7] };
      return Object.entries(rebasedStarts).every(([id, expected]) => {
        const sketch = scene.getObjectByName('Sketch ' + id);
        const stroke = sketch?.children[0];
        if (!sketch?.visible || !stroke) return false;
        const start = stroke.localToWorld(camera.position.clone().fromBufferAttribute(stroke.geometry.getAttribute('instanceStart'), 0));
        return start.toArray().every((value, index) => Math.abs(value - expected[index]) < 1e-6);
      });
    });
    const pose = () => page(() => {
      const { camera } = window.renderedCad.get(window.planeProof.scene);
      return [camera.position.toArray(), camera.quaternion.toArray(), camera.up.toArray(), camera.zoom, camera.isOrthographicCamera ?? false];
    });
    const restoredPose = (expected) => waitFor('restore the model pose and projection', async () => {
      const actual = await pose();
      return actual[4] === expected[4] && Math.abs(actual[3] - expected[3]) < 1e-10 &&
        actual.slice(0, 3).every((vector, i) => vector.every((value, j) => Math.abs(value - expected[i][j]) < 1e-10));
    });
    const aligned = (plane, view, mode) => check(plane + ' camera frame', (frame, view, mode) => {
      const { canvas, renderer, scene } = window.planeProof;
      const active = window.renderedCad.get(scene);
      if (!active?.camera.isOrthographicCamera || active.renderer !== renderer ||
          document.querySelector('solid-viewport .canvas > canvas') !== canvas ||
          document.querySelector('solid-workspace main')?.dataset.mode !== mode) return false;
      const basis = [frame.u, frame.v, frame.normal];
      return basis.every((vector, index) => {
        const axis = active.camera.position.clone().set(0, 0, 0).setComponent(index, 1);
        return axis.applyQuaternion(active.camera.quaternion).toArray()
          .every((value, component) => Math.abs(value - vector[component]) < 1e-10);
      }) && (mode === 'sketch' || document.querySelector('.view-status p')?.textContent.includes(view));
    }, frames[plane], view, mode);
    const modelPose = await pose();
    const sketchRows = () => page(() => [...document.querySelectorAll('t360-model-browser button[data-sketch-id]')]
      .map((row) => [row.dataset.sketchId, row.getAttribute('aria-pressed')]));
    const originalRows = await sketchRows();
    assert.deepEqual(originalRows.filter(([, selected]) => selected === 'true'), [['upright', 'true']]);
    const planeMode = legacyBackend ? 'select-sketch-plane' : 'sketch';
    const canceled = async (expectedPose, mode) => {
      if (mode === 'sketch') {
        await check('cancel the staged sketch', () => {
          const cancel = document.querySelector('.sketch-pane [data-command="cancel"]');
          if (!cancel || cancel.disabled) return false;
          cancel.click();
          return true;
        });
      } else await click('.sketch-plane-picker', 'Cancel');
      await check('return to the original model view', () => document.querySelector('solid-workspace main')?.dataset.mode === 'model');
      await restoredPose(expectedPose);
      assert.deepEqual(await sketchRows(), originalRows, 'Cancel restores the original selected sketch row');
    };

    if (!legacyBackend) {
      await click(tree + ' [aria-label="Upright actions"]', 'Edit');
      await aligned('XZ', 'Front', 'sketch');
      await canceled(modelPose, 'sketch');
    }

    await click('.model-pane', 'Start 2D Sketch');
    await check('the modeling plane picker is open', () => !!document.querySelector('.sketch-plane-picker'));
    const offered = await page(() => [...document.querySelectorAll('.sketch-plane-picker button')]
      .map((button) => button.textContent.trim()));
    assert.deepEqual(offered, ['XY Plane', 'XZ Plane', 'YZ Plane', 'Cancel']);
    for (const [plane, view] of [['XZ', 'Front'], ['YZ', 'Right']]) {
      await click('.sketch-plane-picker', plane + ' Plane');
      await aligned(plane, view, planeMode);
      if (!legacyBackend) {
        await canceled(modelPose, planeMode);
        await click('.model-pane', 'Start 2D Sketch');
      }
    }
    await click('.sketch-plane-picker', 'XY Plane');
    await aligned('XY', 'Top', 'sketch');
    await canceled(modelPose, 'sketch');

    await check('open the Model Browser Origin', () => {
      const origin = document.querySelector('t360-model-browser details');
      if (!origin) return false;
      origin.open = true;
      return true;
    });
    await click(tree + ' details:first-of-type', 'YZ Plane');
    await aligned('YZ', 'Right', planeMode);
    await canceled(modelPose, planeMode);

    await check('choose the parallel front model view before starting the picker', () => {
      const select = document.querySelector('view-cube select[aria-label="View orientation"]');
      if (!select || select.closest('[hidden]')) return false;
      select.value = 'front';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    });
    await check('front model view', () => document.querySelector('.view-status p')?.textContent.includes('Front'));
    const frontPose = await pose();
    await click('.model-pane', 'Start 2D Sketch');
    await page(() => {
      const read = (event) => ({
        type: event.type, trusted: event.isTrusted, viewport: event.composedPath().includes(window.planeProof.canvas.parentElement),
        target: event.target?.tagName + '.' + event.target?.className,
        x: event.clientX, y: event.clientY,
      });
      window.meshPointerEvents = [];
      document.addEventListener('pointermove', (event) => { window.meshPointerMove = read(event); }, true);
      for (const type of ['pointerdown', 'pointerup']) {
        document.addEventListener(type, (event) => window.meshPointerEvents.push(read(event)), true);
      }
    });
    const moveToMesh = () => waitFor('move a trusted pointer onto the visible XZ mesh', async () => {
      const candidates = await page(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const { scene, canvas } = window.planeProof;
        const mesh = scene.getObjectByName('XZ work plane');
        if (!mesh?.parent.visible) return [];
        const { camera } = window.renderedCad.get(scene);
        const { left, top, width, height } = canvas.getBoundingClientRect();
        return [[0.5, 0.25], [0.8, 0.35], [0.6, 0.55]].flatMap(([u, v]) => {
          const clip = mesh.localToWorld(camera.position.clone().set(u, v, 0)).project(camera);
          if (Math.abs(clip.x) > 1 || Math.abs(clip.y) > 1) return [];
          const x = left + (clip.x + 1) * width / 2;
          const y = top + (1 - clip.y) * height / 2;
          return document.elementFromPoint(x, y) === canvas ? [{ x, y, left, top, width, height }] : [];
        });
      });
      for (const candidate of candidates) {
        const { x, y } = candidate;
        await page(() => { window.meshPointerMove = null; });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        const ready = await page((point) => {
          const event = window.meshPointerMove;
          const { canvas } = window.planeProof;
          const rect = canvas.getBoundingClientRect();
          return event?.trusted && event.viewport && Math.hypot(event.x - point.x, event.y - point.y) < 1 &&
            document.elementFromPoint(event.x, event.y) === canvas &&
            ['left', 'top', 'width', 'height'].every((key) => rect[key] === point[key]);
        }, candidate);
        if (ready) return { x, y };
      }
      throw new Error('XZ mesh pointer target: ' + JSON.stringify(await page(() => window.meshPointerMove)));
    });
    const attempts = [];
    const pointerEvents = ['pointerdown', 'pointerup'];
    for (let attempt = 0; attempt < 3; attempt++) {
      const point = await moveToMesh();
      await page(() => { window.meshPointerEvents = []; });
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...point });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...point });
      const events = await check('both trusted mesh click events arrived', () =>
        window.meshPointerEvents.length >= 2 && window.meshPointerEvents);
      attempts.push({ point, events });
      assert.deepEqual(events.map(({ type, trusted }) => [type, trusted]), pointerEvents.map((type) => [type, true]));
      assert.ok(events.every(({ x, y }) => Math.hypot(x - point.x, y - point.y) < 1));
      if (events.some(({ viewport }) => viewport)) break;
      assert.equal(await page(() => document.querySelector('solid-workspace main')?.dataset.mode === 'select-sketch-plane' &&
        !!document.querySelector('.sketch-plane-picker') && !document.querySelector('.sketch-plane-picker [aria-pressed="true"]')), true);
    }
    assert.deepEqual(attempts.at(-1).events.map(({ viewport }) => viewport), [true, true], JSON.stringify(attempts));
    try {
      await aligned('XZ', 'Front', planeMode);
    } catch (error) {
      const state = await page(() => ({
        picker: document.querySelector('.sketch-plane-picker')?.innerText,
        view: document.querySelector('.view-status')?.innerText,
        mode: document.querySelector('solid-workspace main')?.dataset.mode,
      }));
      throw new Error(`Trusted XZ mesh selection ${JSON.stringify({ attempts, state })}`, { cause: error });
    }
    if (attempts.length > 1) console.log(`Trusted XZ mesh click reached the viewport on attempt ${attempts.length}.`);
    await canceled(frontPose, planeMode);
    assert.equal(saveRequests.size, 0);
    assert.deepEqual((await api(capable)).value, original.value);

    await click(tree, 'Rename');
    const nameInput = tree + ' input[aria-label="Sketch name"]';
    await waitFor('replace the sketch name', async () => {
      const focused = await page(async (selector) => {
        const field = document.querySelector(selector);
        if (!field?.getClientRects().length || field.matches(':disabled')) return false;
        field.focus();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return document.activeElement === field;
      }, nameInput);
      if (!focused) return false;
      await press('a', 'KeyA', 65, 2);
      await text('Upright reference');
      return page((selector) => document.querySelector(selector)?.value === 'Upright reference', nameInput);
    });
    await click(tree, 'Apply name');
    await check('the new name is applied to the workspace', () =>
      document.querySelector('t360-model-browser')?.textContent.includes('Upright reference'));
    await click('.model-pane', 'Save Project');
    const { status, saved } = await waitFor('version-3 save response', async () => {
      const save = saves.at(-1);
      if (!save) return false;
      const { body } = await cdp('Network.getResponseBody', { requestId: save.requestId });
      return { status: save.status, saved: JSON.parse(body) };
    });
    assert.equal(status, 200, JSON.stringify(saved));
    assert.ok(saved.revision > original.value.revision);
    assert.equal(saved.project_data.schema_version, 3);
    assert.equal(saved.project_data.document.sketches[1].name, 'Upright reference');
    assert.deepEqual(saved.project_data.document.sketches.map(({ sketch }) => sketch),
      original.value.project_data.document.sketches.map(({ sketch }) => sketch));

    assert.equal((await api(path + '?payload_version=2')).status, 409);
    const unsupported = structuredClone(saved.project_data);
    unsupported.schema_version = 2;
    unsupported.document.sketches = unsupported.document.sketches.slice(0, 1);
    unsupported.document.features = unsupported.document.features.filter(({ sketch_id }) => sketch_id === legacy.sketch.drawing_id);
    unsupported.document.active_sketch_id = legacy.sketch.drawing_id;
    const rejected = await api(path, 'PUT', { name, revision: saved.revision, project_data: unsupported });
    assert.equal(rejected.status, 409);
    assert.equal(rejected.value.detail.code, 'project_payload_version_conflict');
    assert.deepEqual((await api(capable)).value, saved);

    await go('/projects');
    await click('personal-projects', 'Open');
    await open();
    await click('personal-projects', 'Export working part JSON');
    const downloaded = await waitFor('downloaded version-3 part file', async () => {
      const file = (await readdir(temporary)).find((file) => file.endsWith('.t360-part.json'));
      return file && join(temporary, file);
    });
    assert.deepEqual(JSON.parse(await readFile(downloaded, 'utf8')), saved.project_data);
    const models = [];
    browser.events.on('Network.responseReceived', ({ requestId, response }) => {
      if (new URL(response.url).pathname === '/api/v1/solids/model') models.push(requestId);
    });
    await click('personal-projects', 'Open CAD Workspace');
    for (const [ownerName, display, volume, minimum, maximum] of [
      ['Upright reference', 'upright-pad', 60_000, [0, -10, 0], [100, 0, 60]],
      ['Side', 'side-pad', 1500 * Math.PI, [0, 10, 20], [15, 30, 40]],
    ]) {
      await check('select the saved feature owned by ' + ownerName, (name) => {
        const row = [...document.querySelectorAll('t360-model-browser ol button')]
          .find((button) => button.querySelector('small')?.textContent.trim() === name);
        if (!row || row.disabled) return false;
        row.click();
        return true;
      }, ownerName);
      await check('exact volume in Properties for ' + display, (expected) => {
        const term = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
          .find((term) => term.textContent.trim() === 'Volume');
        return Math.abs(Number(term?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '')) - expected) <= 1e-5;
      }, volume);
      const model = await waitFor('world-space kernel response for ' + display, async () => {
        if (!models.length) return false;
        const { body } = await cdp('Network.getResponseBody', { requestId: models.at(-1) });
        const model = JSON.parse(body);
        return model.display_id === display && model;
      });
      const feature = model.features.find(({ id }) => id === display);
      assert.ok(Math.abs(feature.volume - volume) <= 1e-5);
      for (const [actual, expected] of [[feature.minimum, minimum], [feature.maximum, maximum]]) {
        assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) <= 1e-7));
      }
      assert.ok(model.faces.length && model.edges.length);
    }
    assert.deepEqual([...browser.errors], []);
    console.log(legacyBackend ? 'XZ and YZ remained camera previews while XY opened Sketch.' :
      'Principal plane buttons, Origin entries and trusted viewport picking entered Sketch in one scene and renderer.');
    console.log('Version-3 import, XY modeling, camera restoration, save, downgrade rejection, reopen and export passed.');
    console.log('Reopened XZ and YZ features returned the exact signed kernel bounds and displayed 60000 and 1500π mm³.');
  });
} finally {
  await rm(temporary, { recursive: true, force: true });
}

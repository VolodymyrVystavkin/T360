import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { waitFor, withChromium } from './chromium.mjs';
import { signInTestAccount, workspaceApi } from './workspace-session.mjs';

const origin = new URL(process.argv[2] ?? 'http://localhost:8080').origin;
const inbox = new URL(process.argv[3] ?? 'http://localhost:8025').origin;
const legacy = JSON.parse(await readFile(new URL('../fixtures/step-07-legacy-project.json', import.meta.url), 'utf8'));
const { frames } = JSON.parse(await readFile(new URL('../fixtures/step-08-work-planes.json', import.meta.url), 'utf8'));
const tree = 't360-model-browser';
const constraints = 'sketch-constraint-panel';
const sketchPane = '.sketch-pane';
const modelPane = '.model-pane';
const projectName = 'Three principal sketch frames';
const renderOrigin = [20, 15, 5]; // Center of the exact 40 × 30 × 10 mm XY fixture.

const close = (a, b, tolerance) => a.length === b.length && a.every((value, i) => Math.abs(value - b[i]) <= tolerance);

await withChromium(origin, async (browser) => {
  const { cdp, check, page, click, press, text, go, events } = browser;
  const resize = (width, height, deviceScaleFactor) =>
    cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  await resize(1440, 900, 1);
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + (() => {
      window.cadScenes = new Map();
      window.__THREE_DEVTOOLS__ = new EventTarget();
      window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
        if (detail.isScene) {
          detail.onBeforeRender = (renderer, scene, camera) => window.cadScenes.set(scene, { renderer, camera });
        }
      });
    }).toString() + ')()',
  });
  await cdp('Network.enable', { maxPostDataSize: 100_000 });
  const modelRequests = [];
  let lastSolve;
  events.on('Network.requestWillBeSent', ({ request, requestId }) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/v1/solids/model') modelRequests.push(request);
    if (path === '/api/v1/sketches/solve') lastSolve = { requestId, request };
  });
  events.on('Network.responseReceived', ({ requestId, response }) => {
    if (lastSolve?.requestId === requestId) lastSolve.status = response.status;
  });
  await go('/login');
  await check('login document', () => !!document.querySelector('account-auth'));
  await signInTestAccount(browser, inbox, 'plane-sketches');
  const api = workspaceApi(page);
  const seed = await api('/api/v1/projects', 'POST', { name: projectName, project_data: legacy });
  assert.equal(seed.status, 201, JSON.stringify(seed.value));
  const path = '/api/v1/projects/' + seed.value.id + '?payload_version=3';

  const mode = (expected) => check(expected + ' at /cad', (expected) =>
    location.pathname === '/cad' && document.querySelector('solid-workspace main')?.dataset.mode === expected, expected);
  const volume = () => check('the existing XY pad remains 12,000 mm³', () => {
    const term = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
      .find((item) => item.textContent.trim() === 'Volume');
    return Number(term?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '')) === 12_000;
  });
  const open = async () => {
    await go('/projects');
    await click('personal-projects', 'Open');
    await check('the fixture project is open', (name) =>
      document.querySelector('#active-project-heading')?.textContent.trim() === name, projectName);
    await click('personal-projects', 'Open CAD Workspace');
    await mode('model');
    await volume();
    await check('capture the current CAD viewport', () => {
      const canvas = document.querySelector('solid-viewport .canvas > canvas');
      const match = [...window.cadScenes.entries()].find(([scene, { renderer }]) =>
        scene.getObjectByName('Committed sketches') && renderer.domElement === canvas);
      if (!match) return false;
      const [scene, { renderer }] = match;
      window.cadProof = { canvas, scene, renderer };
      return true;
    });
  };
  await open();

  const pose = () => page(() => {
    const { camera } = window.cadScenes.get(window.cadProof.scene);
    return [...camera.position.toArray(), ...camera.quaternion.toArray(), camera.zoom, Number(camera.isOrthographicCamera ?? false)];
  });
  const anchored = (plane) => check(plane + ' camera basis on the original canvas', (frame) => {
    const { canvas, scene, renderer } = window.cadProof;
    const active = window.cadScenes.get(scene);
    return active?.camera.isOrthographicCamera && active.renderer === renderer &&
      document.querySelector('solid-viewport .canvas > canvas') === canvas &&
      [frame.u, frame.v, frame.normal].every((direction, index) => {
        const axis = active.camera.position.clone().set(0, 0, 0).setComponent(index, 1);
        return axis.applyQuaternion(active.camera.quaternion).toArray()
          .every((value, component) => Math.abs(value - direction[component]) < 1e-10);
      });
  }, frames[plane]);
  const scenePoint = (plane, [u, v]) =>
    frames[plane].u.map((value, i) => value * u + frames[plane].v[i] * v - renderOrigin[i]);
  const project = (plane, local) => page((world) => {
    const { canvas, scene } = window.cadProof;
    const { camera } = window.cadScenes.get(scene);
    const clip = camera.position.clone().fromArray(world).project(camera);
    const { left, top, width, height } = canvas.getBoundingClientRect();
    return { x: left + (clip.x + 1) * width / 2, y: top + (1 - clip.y) * height / 2,
      scale: height * camera.zoom / (camera.top - camera.bottom), width, height };
  }, scenePoint(plane, local));
  const canvasPoint = (plane, local, dx = 0, dy = 0) => waitFor(`${plane} canvas at ${local}`, async () => {
    const point = await project(plane, local);
    point.x += dx;
    point.y += dy;
    return await page(({ x, y }) => document.elementFromPoint(x, y) === window.cadProof.canvas, point) && point;
  });
  const cursor = (type, { x, y }, extra = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, ...extra });
  const snappedPoint = (plane, local, dx = 0, dy = 0) => waitFor(`${plane} snap at ${local}`, async () => {
    const point = await canvasPoint(plane, local, dx, dy);
    await cursor('mouseMoved', point);
    const snapped = await page((expected) => {
      const marks = window.cadProof.scene.getObjectByName('Sketch snap indicators');
      const position = marks.children[0]?.geometry.getAttribute('position');
      return position?.count === 1 && [position.getX(0), position.getY(0), position.getZ(0)]
        .every((value, i) => Math.abs(value - expected[i]) <= 1e-6);
    }, scenePoint(plane, local));
    return snapped && point;
  });
  const tap = async (point) => {
    await cursor('mousePressed', point, { button: 'left', buttons: 1, clickCount: 1 });
    await cursor('mouseReleased', point, { button: 'left', buttons: 0, clickCount: 1 });
  };
  const drag = async (point, dx, dy, button = 'left') => {
    const buttons = button === 'left' ? 1 : 4;
    const end = { x: point.x + dx, y: point.y + dy };
    await cursor('mousePressed', point, { button, buttons, clickCount: 1 });
    await cursor('mouseMoved', end, { button, buttons });
    await cursor('mouseReleased', end, { button, buttons: 0, clickCount: 1 });
  };
  const menu = async (name, action) => {
    await click(sketchPane, name);
    await click('.cdk-overlay-container', action);
  };
  const groupSize = (name, size) => check(name + ' contains ' + size + ' render objects', (name, size) =>
    window.cadProof.scene.getObjectByName(name)?.children.length === size, name, size);
  const expandConstraints = () => check('open the constraint controls', (selector) => {
    const details = document.querySelector(selector + ' details');
    if (!details) return false;
    details.open = true;
    return true;
  }, constraints);
  const driving = (name, expected) => check(name + ' constraint equals ' + expected, (selector, name, expected) => {
    const field = [...document.querySelectorAll(selector + ' label:has(input)')]
      .find((label) => label.textContent.trim().startsWith('Driving ' + name))?.querySelector('input');
    return field && !field.disabled && field.valueAsNumber === expected;
  }, constraints, name, expected);
  const enterValue = async (scope, label, value) => {
    await check('focus ' + label, async (scope, label) => {
      const field = [...document.querySelectorAll(scope + ' label:has(input)')]
        .find((labelElement) => labelElement.textContent.trim().startsWith(label))?.querySelector('input');
      if (!field?.getClientRects().length || field.disabled) return false;
      field.scrollIntoView({ block: 'nearest' });
      field.focus({ preventScroll: true });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return field.isConnected && !field.disabled && document.activeElement === field;
    }, scope, label);
    await press('a', 'KeyA', 65, 2);
    await text(String(value));
    await check(label + ' replacement', (value) => document.activeElement?.value === value, String(value));
    await press('Tab', 'Tab', 9);
  };

  const originalPose = await pose();
  const exactRequests = modelRequests.length;
  const records = [];
  for (const plane of ['XY', 'XZ', 'YZ']) {
    await resize(1440, 900, 1);
    await click(modelPane, 'Start 2D Sketch');
    await click('.sketch-plane-picker', plane + ' Plane');
    await mode('sketch');
    await anchored(plane);
    await check('the sketch status names ' + plane, (plane) =>
      document.querySelector('.status-values')?.textContent.includes(plane + ' · Editing'), plane);
    await menu('View', 'Fit');
    await click(sketchPane, 'Rectangle');
    await tap(await snappedPoint(plane, [0, 0]));
    const farCorner = await snappedPoint(plane, [40, 30]);
    await check('rectangle command preview exists', () =>
      window.cadProof.scene.getObjectByName('Sketch command previews')?.children.length > 1);
    await tap(farCorner);
    await click(sketchPane, 'Select');
    await tap(await canvasPoint(plane, [20, 0]));
    await groupSize('Sketch selections', 1);
    await expandConstraints();
    lastSolve = undefined;
    await click(constraints, 'Drive rectangle width and height');
    try {
      await driving('Width', 40);
      await driving('Height', 30);
    } catch (error) {
      const fields = await page((selector) => [...document.querySelectorAll(selector + ' label:has(input)')]
        .map((label) => ({ label: label.textContent.trim(), value: label.querySelector('input').value,
          disabled: label.querySelector('input').disabled })), constraints);
      const request = lastSolve?.request.postData && JSON.parse(lastSolve.request.postData);
      const selected = request?.sketch.entities.find(({ id }) => id === request.rectangle_id)?.points;
      const response = lastSolve?.status && await cdp('Network.getResponseBody', { requestId: lastSolve.requestId })
        .then(({ body }) => body, (failure) => failure.message);
      throw new Error(`${plane} rectangle driving constraints: ${JSON.stringify({
        selected, status: lastSolve?.status, response, fields,
      })}`, { cause: error });
    }
    await enterValue(constraints, 'Driving Width', 50);
    await driving('Width', 50);
    await driving('Height', 30);

    await click(sketchPane, 'Circle');
    await tap(await snappedPoint(plane, [20, 10]));
    await enterValue('#drawing-panel', 'Exact radius', 4);
    await click('#drawing-panel', 'Create circle');
    await click(sketchPane, 'Select');
    await menu('Annotations', 'Auto Dimension · All');
    await menu('View', 'Fit');
    const label = await check('projected editable dimension label', () => {
      for (const item of document.querySelectorAll('button[data-annotation]')) {
        const rect = item.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        if (document.elementFromPoint(x, y) === item) {
          return { id: item.dataset.annotation, x, y,
            anchor: [parseFloat(item.style.left), parseFloat(item.style.top)] };
        }
      }
      return false;
    });
    await tap(label);
    await check('dimension selected through its label', (id) =>
      [...document.querySelectorAll('button[data-annotation]')]
        .some((item) => item.dataset.annotation === id && item.classList.contains('boxed')), label.id);
    await drag(label, 24, -16);
    await check('annotation moved in the local view', (id, previous) => {
      const item = [...document.querySelectorAll('button[data-annotation]')].find((item) => item.dataset.annotation === id);
      return item && Math.abs(parseFloat(item.style.left) - previous[0] - 24) <= 1 &&
        Math.abs(parseFloat(item.style.top) - previous[1] + 16) <= 1;
    }, label.id, label.anchor);

    const localAnchor = [10, 10];
    const before = await canvasPoint(plane, localAnchor);
    await cursor('mouseWheel', before, { deltaX: 0, deltaY: -110 });
    const zoomed = await waitFor('zoom changed the sketch scale', async () => {
      const result = await project(plane, localAnchor);
      return result.scale > before.scale && result;
    });
    assert.ok(close([zoomed.x, zoomed.y], [before.x, before.y], 1), plane + ' zoom anchor');
    await drag(zoomed, -28, 18, 'middle');
    const panned = await project(plane, localAnchor);
    assert.ok(close([panned.x, panned.y], [before.x - 28, before.y + 18], 1), plane + ' pan');

    await resize(1280, 820, 1.25);
    await check('actual resized viewport', (width) => {
      const canvas = window.cadProof.canvas;
      return innerWidth === 1280 && innerHeight === 820 && canvas.getBoundingClientRect().width < width &&
        Math.abs(canvas.width - canvas.getBoundingClientRect().width * 1.25) < 2;
    }, before.width);
    await anchored(plane);
    await menu('View', 'Fit');
    await menu('More shapes', 'Construction');
    await click(sketchPane, 'Line');
    await tap(await snappedPoint(plane, [0, 0], 3, 2));
    const end = await canvasPoint(plane, [-5, -5]);
    await tap(end);
    await check('new construction geometry is selected', () =>
      window.cadProof.scene.getObjectByName('Sketch selections')?.children.some((child) => child.material.dashed));
    await menu('History', 'Undo');
    await groupSize('Sketch selections', 0);
    await groupSize('Construction geometry', 0);
    await menu('History', 'Redo');
    await groupSize('Construction geometry', 1);
    await menu('More shapes', 'Construction');

    await click(sketchPane, 'Finish Sketch');
    await mode('model');
    assert.ok(close(await pose(), originalPose, 1e-10), plane + ' restored model pose');
    const id = await check('committed sketch ID', (tree) =>
      document.querySelector(tree + ' button[data-sketch-id][aria-pressed="true"]')?.dataset.sketchId, tree);
    records.push({ id, plane, annotation: label.id, endpointTolerance: 1 / end.scale });
    await check('the Model ribbon offers extrusion for ' + plane, () =>
      document.querySelector('.model-pane button[data-command="extrude"]')?.disabled === false);
    await volume();
    console.log(plane + ' sketch authored and committed over the existing solid.');
  }
  assert.equal(modelRequests.length, exactRequests, 'Unused sketches do not replay the existing solid');
  await click(modelPane, 'Save Project');
  await check('saved project status', () => document.querySelector('[aria-label="Project save status"]')?.textContent.trim() === 'Saved');
  const saved = await api(path);
  assert.equal(saved.status, 200);
  assert.equal(saved.value.project_data.schema_version, 3);
  const part = saved.value.project_data.document;
  assert.equal(part.features.length, 1);
  assert.equal(part.features[0].recipe.id, 'legacy-extrusion');
  assert.equal(part.sketches.length, 4);
  for (const { id, plane, annotation, endpointTolerance } of records) {
    const { sketch } = part.sketches.find((row) => row.sketch.drawing_id === id);
    assert.equal(sketch.plane, plane);
    assert.equal(sketch.edit_state, 'finished');
    assert.deepEqual(sketch.constraints.filter(({ label }) => label).map(({ value }) => value), [50, 30]);
    const rectangle = sketch.entities.find((entity) => entity.closed && entity.type === 'polyline');
    assert.ok(close(rectangle.points.flat(), [0, 0, 50, 0, 50, 30, 0, 30], 1e-7), JSON.stringify(rectangle));
    const circle = sketch.entities.find((entity) => entity.type === 'circle');
    assert.ok(close(circle.points[0], [20, 10], 1e-7));
    assert.equal(circle.radius, 4);
    const line = sketch.entities.find((entity) => entity.type === 'line');
    assert.equal(line.construction, true);
    assert.ok(close(line.points[0], [0, 0], 1e-7), plane + ' exact endpoint snap');
    assert.ok(close(line.points[1], [-5, -5], endpointTolerance), plane + ' resized pointer coordinates');
    assert.equal(sketch.annotations.find(({ id }) => id === annotation).placement.manual, true);
  }

  await open();
  for (const { id, plane } of records) {
    await check('select reopened ' + plane + ' sketch by ID', (tree, id) => {
      const button = [...document.querySelectorAll(tree + ' button[data-sketch-id]')].find((item) => item.dataset.sketchId === id);
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, tree, id);
    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await anchored(plane);
    await expandConstraints();
    await driving('Width', 50);
    await driving('Height', 30);
    if (plane === 'YZ') {
      await enterValue(constraints, 'Driving Width', 58);
      await driving('Width', 58);
    }
    await click(sketchPane, 'Cancel Sketch');
    await mode('model');
  }
  await check('canceled edit leaves the project saved', () =>
    document.querySelector('[aria-label="Project save status"]')?.textContent.trim() === 'Saved');
  assert.deepEqual((await api(path)).value, saved.value);
  assert.deepEqual([...browser.errors], []);
  console.log('Trusted XY, XZ and YZ drawing, grid and endpoint snaps, local width edits, annotation drag, pan, zoom, fit and resize passed.');
  console.log('One CAD viewport, exact XY pad, plane identities, undo/redo, native save/reopen and cancellation passed.');
});

import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor } from './chromium.mjs';
import { signInTestAccount, workspaceApi } from './workspace-session.mjs';

const { frames } = JSON.parse(await readFile(new URL('../fixtures/step-08-work-planes.json', import.meta.url), 'utf8'));
const projectName = 'STEP-08 L-Bracket';
const projects = '/api/v1/projects';
const tree = 't360-model-browser';
const modelPane = '.model-pane';
const sketchPane = '.sketch-pane';
const editor = '.feature-editor';
const constraints = 'sketch-constraint-panel';
const baseName = 'Base plate';
const uprightName = 'Upright plate';
const referenceName = 'Side reference';
const near = (actual, expected, tolerance = 1e-5) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const nearPoints = (actual, expected) => {
  assert.equal(actual.length, expected.length);
  actual.forEach((coordinate, i) => near(coordinate, expected[i], 1e-7));
};
const rectangle = (height) => [[0, 0], [100, 0], [100, height], [0, height]];
const xyPad = [60_000, 15_200, [0, -60, 0], [100, 0, 10]];
const xzPad = [40_000, 10_800, [0, -10, 0], [100, 0, 40]];
const overlap = [10_000, 4_200, [0, -10, 0], [100, 0, 10]];
const bracket = (depth, height) => {
  const section = 10 * (depth + height - 10);
  return [100 * section, 2 * section + 200 * (depth + height),
    [0, -depth, 0], [100, 0, height]];
};

function measure(shape, [volume, area, minimum, maximum]) {
  assert.equal(shape.volumes, 1);
  near(shape.volume, volume);
  near(shape.surface_area, area);
  nearPoints(shape.minimum, minimum);
  nearPoints(shape.maximum, maximum);
}

export async function runBracket(browser, { requests, response, mode, volume, driving, drive }, inbox) {
  const { cdp, check, focus, page, press, text, go, events } = browser;
  const stepExports = [], dxfExports = [], dxfImports = [];
  events.on('Network.requestWillBeSent', ({ request }) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/v1/solids/export-step') stepExports.push(JSON.parse(request.postData));
    if (path === '/api/v1/drawings/export-dxf') dxfExports.push(JSON.parse(request.postData));
    if (path === '/api/v1/drawings/import-dxf') dxfImports.push(request);
  });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: '(' + (() => {
    window.bracketStepImports = [];
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url, ...args) {
      open.call(this, method, url, ...args);
      if (method !== 'POST' || new URL(url, location.href).pathname !== '/api/v1/solids/import-step') return;
      this.addEventListener('load', () => {
        if (this.status !== 200) return;
        // Read the kernel measurements before Chromium can evict the response mesh.
        const { unit, features } = typeof this.response === 'string' ? JSON.parse(this.response) : this.response;
        window.bracketStepImports.push({ unit, features });
      }, { once: true });
    };
  }).toString() + ')()',
  });
  const tap = async ({ x, y }) => {
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  };
  async function button(scope, label) {
    const point = await check(label + ' pointer target', (scope, label) => {
      const target = [...document.querySelectorAll(scope + ' button')].find((item) =>
        !item.matches(':disabled') && item.getClientRects().length && item.textContent.trim() === label);
      if (!target) return false;
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const { left, top, width, height } = target.getBoundingClientRect();
      const x = left + width / 2, y = top + height / 2;
      return target.contains(document.elementFromPoint(x, y)) && { x, y };
    }, scope, label);
    await tap(point);
  }
  async function menu(panel, label, action) {
    await button(panel, label);
    await button('.cdk-overlay-container', action);
  }
  async function select(name, label) {
    const selector = editor + ' select[name="' + name + '"]';
    const { index } = await check(label + ' option', (selector, label) => {
      const field = document.querySelector(selector);
      if (!field || field.matches(':disabled')) return false;
      const index = [...field.options].findIndex((option) => option.textContent.trim() === label);
      if (index < 0) return false;
      field.focus();
      return document.activeElement === field && { index };
    }, selector, label);
    await press('Home', 'Home', 36);
    for (let i = 0; i < index; i++) await press('ArrowDown', 'ArrowDown', 40);
    await check('selected ' + label, (selector, label) =>
      document.querySelector(selector)?.selectedOptions[0]?.textContent.trim() === label, selector, label);
  }
  const captureViewport = () => check('one CAD canvas, scene and renderer', () => {
    const canvas = document.querySelector('solid-viewport .canvas > canvas');
    const entry = [...window.cadScenes].find(([scene, { renderer }]) =>
      scene.getObjectByName('Committed sketches') && renderer.domElement === canvas);
    if (!entry || window.cadRenderers.size !== 1 || window.cadScenes.size !== 1) return false;
    window.bracketViewport = { canvas, scene: entry[0], renderer: entry[1].renderer };
    return true;
  });
  const sameViewport = () => check('CAD viewport identity remains stable', () => {
    const { canvas, scene, renderer } = window.bracketViewport;
    return window.cadRenderers.size === 1 && window.cadScenes.size === 1 &&
      document.querySelector('solid-viewport .canvas > canvas') === canvas &&
      window.cadScenes.get(scene)?.renderer === renderer;
  });
  const aligned = (plane) => check(plane + ' local camera axes', (plane, frame) => {
    const { scene } = window.bracketViewport;
    const camera = window.cadScenes.get(scene)?.camera;
    return camera?.isOrthographicCamera &&
      document.querySelector('.status-values')?.textContent.includes(plane + ' · Editing') &&
      [frame.u, frame.v, frame.normal].every((direction, axis) => camera.position.clone().set(0, 0, 0)
        .setComponent(axis, 1).applyQuaternion(camera.quaternion).toArray()
        .every((coordinate, i) => Math.abs(coordinate - direction[i]) <= 1e-10));
  }, plane, frames[plane]);
  async function start(plane) {
    await button(modelPane, 'Start 2D Sketch');
    await mode('select-sketch-plane');
    await sameViewport();
    await button('.sketch-plane-picker', plane + ' Plane');
    await mode('sketch');
    await aligned(plane);
    await sameViewport();
    await menu(sketchPane, 'View', 'Fit');
  }
  async function sketchOrigin(renderOrigin) {
    const point = await waitFor('projected sketch origin is on the CAD canvas', async () => page((renderOrigin) => {
      const { scene, canvas } = window.bracketViewport;
      const camera = window.cadScenes.get(scene).camera;
      const origin = camera.position.clone().fromArray(renderOrigin).negate().project(camera);
      const { left, top, width, height } = canvas.getBoundingClientRect();
      const x = left + (origin.x + 1) * width / 2, y = top + (1 - origin.y) * height / 2;
      return document.elementFromPoint(x, y) === canvas && { x, y };
    }, renderOrigin));
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await check('native snap at the local origin', (renderOrigin) => {
      const snap = window.bracketViewport.scene.getObjectByName('Sketch snap indicators').children[0];
      const position = snap?.geometry.getAttribute('position');
      return position?.count === 1 && [position.getX(0), position.getY(0), position.getZ(0)]
        .every((coordinate, i) => Math.abs(coordinate + renderOrigin[i]) <= 1e-7);
    }, renderOrigin);
    await tap(point);
  }
  async function exactPoint(x, y) {
    await focus('#drawing-panel input[placeholder^="x,y"]');
    await text(x + ',' + y);
    await button('#drawing-panel', 'Add exact point');
  }
  async function expandConstraints() {
    const open = await check('constraint panel', (constraints) => {
      const details = document.querySelector(constraints + ' details');
      return details && { open: details.open };
    }, constraints);
    if (!open.open) {
      // The constraint panel uses a native details control.
      await focus(constraints + ' summary');
      await press('Enter', 'Enter', 13);
    }
    await check('constraint controls expanded', (constraints) =>
      document.querySelector(constraints + ' details')?.open, constraints);
  }
  async function finish() {
    await button(sketchPane, 'Finish Sketch');
    await mode('model');
    await sameViewport();
  }
  async function rename(name) {
    await button(tree, 'Rename');
    await focus(tree + ' input[aria-label="Sketch name"]');
    await press('a', 'KeyA', 65, 2);
    await text(name);
    await button(tree, 'Apply name');
    return check(name + ' sketch identity', (tree, name) => {
      const row = document.querySelector(tree + ' button[data-sketch-id][aria-pressed="true"]');
      return row?.textContent.trim() === name && row.dataset.sketchId;
    }, tree, name);
  }
  async function drawRectangle(plane, name, height, renderOrigin) {
    await start(plane);
    await button(sketchPane, 'Rectangle');
    await sketchOrigin(renderOrigin);
    await exactPoint(100, height);
    await expandConstraints();
    await button(constraints, 'Drive rectangle width and height');
    await driving('Width', 100);
    await driving('Height', height);
    await finish();
    return rename(name);
  }
  async function edit(name, plane) {
    await button(tree, name);
    await button(modelPane, 'Edit Sketch');
    await mode('sketch');
    await aligned(plane);
    await sameViewport();
    await expandConstraints();
  }
  let nextModel = 0;
  async function kernel(expected) {
    const result = await response(nextModel++);
    assert.equal(result.value.schema_version, 2);
    assert.equal(result.value.unit, 'mm');
    assert.equal(result.value.display_id, result.request.display_id);
    measure(result.value.features.find(({ id }) => id === result.value.display_id), expected);
    await volume(expected[0]);
    await sameViewport();
    return result;
  }
  const orderedRecipes = [];
  const authoredConstraints = new Map();
  async function addFeature(operation, sketchId, recipe, expected) {
    await button(editor, 'Build feature');
    const { request, value } = await kernel(expected);
    const { display_id: id } = value;
    orderedRecipes.push({ sketch_id: sketchId, recipe: { id, kind: operation, ...recipe } });
    assert.deepEqual(request.features, orderedRecipes);
    assert.deepEqual(value.features.map((row) => [row.id, row.kind, row.sketch_id]),
      orderedRecipes.map((row) => [row.recipe.id, row.recipe.kind, row.sketch_id]));
    if (operation === 'extrude') {
      authoredConstraints.set(sketchId, request.sketches.find(({ drawing_id }) => drawing_id === sketchId).constraints);
    }
    await button(editor, 'Close');
    await mode('model');
    await sameViewport();
    return id;
  }
  async function extrude(sketchId, sketchName, expected) {
    await button(modelPane, 'Extrude');
    await mode('feature-configuration');
    await sameViewport();
    const boundary = await check('closed profile from ' + sketchName, (editor, sketchName) => {
      const form = document.querySelector(editor);
      return form?.textContent.includes('Source sketch · ' + sketchName) && form.querySelector('select[name="profile"]')?.value;
    }, editor, sketchName);
    await focus(editor + ' input[name="depth"]');
    await press('a', 'KeyA', 65, 2);
    await text('10');
    await press('Tab', 'Tab', 9);
    return addFeature('extrude', sketchId, { boundary_id: boundary, depth: 10, hole_ids: [] }, expected);
  }
  async function combine(operation, sketchId, base, tool, expected) {
    await menu(modelPane, 'Modify', 'Combine');
    await mode('feature-configuration');
    await sameViewport();
    await select('operation', operation);
    await select('base', 'Extrude 1');
    await select('tool', 'Extrude 2');
    return addFeature(operation.toLowerCase(), sketchId, { base_id: base, tool_id: tool }, expected);
  }
  const savedStatus = () => check('Saved project status', () =>
    document.querySelector('[aria-label="Project save status"]')?.textContent.trim() === 'Saved');
  const opened = () => check('active mechanical bracket project', (name) =>
    document.querySelector('#active-project-heading')?.textContent.trim() === name, projectName);
  const openCad = async () => {
    await button('personal-projects', 'Open CAD Workspace');
    await mode('model');
    await captureViewport();
  };
  const stableSolid = () => check('the committed solid mesh remains available', () => {
    const { scene, mesh } = window.bracketViewport;
    return scene.getObjectByName('Solid bodies').children[0] === mesh;
  });
  const rememberSolid = () => check('remember the committed solid mesh', () => {
    const viewport = window.bracketViewport;
    const mesh = viewport.scene.getObjectByName('Solid bodies').children[0];
    if (!mesh) return false;
    viewport.mesh = mesh;
    return true;
  });

  await go('/login');
  await check('login document', () => !!document.querySelector('account-auth'));
  await signInTestAccount(browser, inbox, 'mechanical-bracket');
  const api = workspaceApi(page);
  await go('/projects');
  await focus('#project-name');
  await text(projectName);
  await button('personal-projects', 'New empty project');
  await opened();
  const list = await api(projects);
  assert.equal(list.status, 200);
  const projectId = list.value.find(({ name }) => name === projectName).id;
  const projectPath = projects + '/' + projectId + '?payload_version=3';
  const readProject = async () => {
    const saved = await api(projectPath);
    assert.equal(saved.status, 200);
    return saved.value;
  };
  const save = async () => {
    await button(modelPane, 'Save Project');
    await savedStatus();
    return readProject();
  };
  const empty = await readProject();
  assert.equal(empty.project_data.sketch, null);
  assert.deepEqual(empty.project_data.features, []);
  await openCad();
  assert.equal(requests.size, 0);

  const xy = await drawRectangle('XY', baseName, -60, [0, 0, 0]);
  const base = await extrude(xy, baseName, xyPad);
  const xz = await drawRectangle('XZ', uprightName, 40, [50, -30, 5]);
  const upright = await extrude(xz, uprightName, xzPad);
  await combine('Intersect', xy, base, upright, overlap);
  const union = await combine('Union', xy, base, upright, bracket(60, 40));
  console.log('Empty project: XY 60,000 mm³, XZ 40,000 mm³, intersection 10,000 mm³, union 90,000 mm³ and 21,800 mm².');

  async function rebuild(name, plane, from, to, expected) {
    await edit(name, plane);
    await driving('Width', 100);
    await drive('Height', from, to);
    await finish();
    const { request, value } = await kernel(expected);
    assert.equal(value.display_id, union);
    assert.deepEqual(request.features, orderedRecipes);
    assert.deepEqual(request.sketches.map(({ drawing_id, plane }) => [drawing_id, plane]), [[xy, 'XY'], [xz, 'XZ']]);
    return request.sketches;
  }
  await rebuild(baseName, 'XY', -60, -80, bracket(80, 40));
  const workingSketches = await rebuild(uprightName, 'XZ', 40, 50, bracket(80, 50));
  await rememberSolid();

  await start('YZ');
  await button(sketchPane, 'Line');
  await sketchOrigin([50, -40, 25]);
  await exactPoint(20, 30);
  await finish();
  const yz = await rename(referenceName);
  assert.equal(new Set([xy, xz, yz]).size, 3);
  await stableSolid();
  await volume(120_000);
  assert.equal(requests.size, nextModel, 'The independent YZ sketch reuses the bracket preview');

  await edit(uprightName, 'XZ');
  await drive('Height', 50, 70);
  await button(sketchPane, 'Cancel Sketch');
  await mode('model');
  await stableSolid();
  await sameViewport();
  await volume(120_000);
  assert.equal(requests.size, nextModel, 'Cancel does not publish a new model request');
  assert.deepEqual(await readProject(), empty, 'Working edits leave the saved row unchanged until Save Project');

  const saved = await save();
  assert.equal(saved.project_data.schema_version, 3);
  const part = saved.project_data.document;
  assert.equal(part.units, 'mm');
  assert.deepEqual(part.features, orderedRecipes);
  assert.deepEqual(part.sketches.map(({ name, sketch }) => [name, sketch.drawing_id, sketch.plane]),
    [[baseName, xy, 'XY'], [uprightName, xz, 'XZ'], [referenceName, yz, 'YZ']]);
  for (const [index, height] of [-80, 50].entries()) {
    const native = part.sketches[index].sketch;
    const [outline] = native.entities;
    assert.equal(native.edit_state, 'finished');
    assert.equal(native.revision, workingSketches[index].revision);
    assert.equal(outline.id, orderedRecipes[index].recipe.boundary_id);
    assert.equal(outline.closed, true);
    nearPoints(outline.points.flat(), rectangle(height).flat());
    assert.deepEqual(native.constraints, workingSketches[index].constraints);
    assert.deepEqual(native.constraints.filter(({ label }) => label).map(({ label, value }) => [label, value]),
      [['Width', 100], ['Height', height]]);
    assert.deepEqual(native.constraints.map(({ id, kind, refs }) => ({ id, kind, refs })),
      authoredConstraints.get(native.drawing_id).map(({ id, kind, refs }) => ({ id, kind, refs })));
    assert.ok(native.constraints.every(({ refs }) => refs.every(({ entity_id }) => entity_id === outline.id)));
    assert.deepEqual(native.constraints.map(({ kind, refs }) => [kind, refs.map(({ vertex }) => vertex)]), [
      ['horizontal', [0, 1]], ['vertical', [1, 2]], ['horizontal', [2, 3]], ['vertical', [3, 0]],
      ['fixed', [0]], ['horizontal_distance', [0, 1]], ['vertical_distance', [0, 3]],
    ]);
    const fixed = native.constraints.find(({ kind }) => kind === 'fixed');
    assert.deepEqual(fixed.anchor, [0, 0]);
  }
  const [referenceLine] = part.sketches[2].sketch.entities;
  assert.equal(referenceLine.type, 'line');
  assert.deepEqual(referenceLine.points, [[0, 0], [20, 30]]);

  await go('/projects');
  await button('personal-projects', 'Open');
  await opened();
  await openCad();
  const reopened = await kernel(bracket(80, 50));
  assert.equal(reopened.value.display_id, union);
  assert.deepEqual(reopened.request.features, part.features);
  assert.deepEqual(reopened.request.sketches, part.sketches.slice(0, 2).map(({ sketch }) => sketch));
  const reopenedIds = await page((tree) =>
    [...document.querySelectorAll(tree + ' button[data-sketch-id]')].map((button) => button.dataset.sketchId), tree);
  assert.deepEqual(reopenedIds, [xy, xz, yz]);
  assert.deepEqual(await readProject(), saved);
  await savedStatus();
  await rebuild(uprightName, 'XZ', 50, 55, bracket(80, 55));
  const restored = await rebuild(uprightName, 'XZ', 55, 50, bracket(80, 50));
  assert.deepEqual(restored[1].constraints, workingSketches[1].constraints);
  console.log('Bracket edits reached 110,000 → 120,000 mm³. YZ, Cancel 70 mm and save/reopen preserved the bracket. A subsequent 55 mm edit and restoration passed.');

  const downloads = await mkdtemp(join(tmpdir(), 't360-bracket-exchange-'));
  try {
    await cdp('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    const downloaded = (suffix) => waitFor('download of ' + suffix, async () => {
      const name = (await readdir(downloads)).find((file) => file.endsWith(suffix));
      return name && join(downloads, name);
    });
    async function upload(selector, file) {
      const { root } = await cdp('DOM.getDocument');
      const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector });
      assert.ok(nodeId, selector);
      await cdp('DOM.setFileInputFiles', { nodeId, files: [file] });
    }

    await check('selected union in the model browser', (tree) =>
      document.querySelector(tree + ' [aria-current="true"]')?.textContent.includes('Union 4'), tree);
    await button(modelPane, 'Tools');
    await menu(modelPane, 'STEP files', 'Export STEP');
    const step = await downloaded('.step');
    assert.equal(stepExports.length, 1);
    assert.equal(stepExports[0].display_id, union);
    assert.deepEqual(stepExports[0].features, orderedRecipes);
    assert.match(await readFile(step, 'utf8'), /^ISO-10303-21;/);
    await upload(modelPane + ' input[accept=".step,.stp"]', step);
    await check('the STEP is an imported inspection body', () =>
      document.querySelector('t360-model-browser')?.textContent.includes('Imported STEP solid'));
    const imported = await check('exact STEP reimport', () =>
      window.bracketStepImports.length === 1 && window.bracketStepImports[0]);
    assert.equal(imported.unit, 'mm');
    assert.equal(imported.features.length, 1);
    assert.equal(imported.features[0].kind, 'step');
    measure(imported.features[0], bracket(80, 50));
    await volume(120_000);
    await sameViewport();
    await button(tree, 'Union 4 ' + baseName);
    await check('the native union is displayed again', () =>
      !document.querySelector('t360-model-browser')?.textContent.includes('Imported STEP solid'));
    assert.equal((await kernel(bracket(80, 50))).value.display_id, union);
    await rememberSolid();

    await button(tree, uprightName);
    await menu(modelPane, 'DXF files', 'Export selected sketch as DXF');
    const dxf = await downloaded('.dxf');
    assert.equal(dxfExports.length, 1);
    assert.equal(dxfExports[0].drawing_id, xz);
    assert.equal(dxfExports[0].plane, 'XZ');
    nearPoints(dxfExports[0].entities[0].points.flat(), rectangle(50).flat());
    assert.match(await readFile(dxf, 'utf8'), /\bLWPOLYLINE\b/);
    const builds = requests.size;
    await upload(modelPane + ' input[accept=".dxf"]', dxf);
    await mode('select-sketch-plane');
    await button('.sketch-plane-picker', 'YZ Plane');
    await mode('sketch');
    await aligned('YZ');
    await finish();
    await stableSolid();
    await volume(120_000);
    assert.equal(requests.size, builds, 'The DXF destination sketch reuses the native bracket preview');
    assert.equal(dxfImports.length, 1);
    const afterExchange = (await save()).project_data.document;
    assert.deepEqual(afterExchange.features, orderedRecipes);
    assert.equal(afterExchange.sketches.length, 4);
    const roundTrip = afterExchange.sketches.at(-1).sketch;
    assert.ok(![xy, xz, yz].includes(roundTrip.drawing_id));
    assert.equal(roundTrip.plane, 'YZ');
    assert.equal(roundTrip.units, 'mm');
    assert.equal(roundTrip.entities.length, 1);
    assert.equal(roundTrip.entities[0].closed, true);
    nearPoints(roundTrip.entities[0].points.flat(), rectangle(50).flat());
    assert.deepEqual(afterExchange.sketches.slice(0, 3).map(({ sketch }) => sketch.drawing_id), [xy, xz, yz]);
    assert.deepEqual(afterExchange.sketches[1].sketch.constraints, part.sketches[1].sketch.constraints);
    console.log('Selected exact STEP reimport: 120,000 mm³, 28,400 mm², bounds (0,−80,0) to (100,0,50). Selected XZ DXF reopened as independent YZ geometry.');
  } finally {
    await rm(downloads, { recursive: true, force: true });
  }
  assert.deepEqual([...browser.errors], []);
  console.log('One renderer, scene and canvas through CAD mode transitions. No Chromium runtime errors.');
}

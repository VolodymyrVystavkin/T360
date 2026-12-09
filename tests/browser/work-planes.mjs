import assert from 'node:assert/strict';
import { waitFor, withChromium } from './chromium.mjs';
import { runBracket } from './work-plane-bracket.mjs';
import { signInTestAccount, workspaceApi } from './workspace-session.mjs';

const origin = new URL(process.argv[2] ?? 'http://localhost:8080').origin;
const inbox = new URL(process.argv[3] ?? 'http://localhost:8025').origin;
const scenario = process.argv[4] ?? 'all';
assert.ok(['all', 'benchmark', 'seeded'].includes(scenario), 'Choose all, benchmark, or seeded.');
const modelPane = '.model-pane';
const sketchPane = '.sketch-pane';
const tree = 't360-model-browser';
const name = 'Principal-plane bracket regeneration';
const boreVolume = 900 * Math.PI;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1e-5, `${actual} != ${expected}`);
const bounds = (actual, expected) => {
  assert.equal(actual.length, expected.length);
  actual.forEach((point, index) => assert.ok(Math.abs(point - expected[index]) <= 1e-7,
    `${actual} != ${expected}`));
};

function sketch(drawingId, plane, name, entities, constraints = []) {
  return {
    name, visible: true, sketch: {
      schema_version: 1, drawing_id: drawingId, revision: 1, plane, units: 'mm', edit_state: 'finished',
      entities, constraints,
    },
  };
}

function rectangle(id, plane, name, height, label) {
  const refs = (...vertices) => vertices.map((vertex) => ({ entity_id: 'outline', vertex }));
  return sketch(id, plane, name, [{
    type: 'polyline', id: 'outline', layer: 'Geometry', closed: true,
    points: [[0, 0], [100, 0], [100, height], [0, height]],
  }], [
    ...['horizontal', 'vertical', 'horizontal', 'vertical'].map((kind, i) =>
      ({ id: 'side-' + i, kind, refs: refs(i, (i + 1) % 4) })),
    { id: 'anchor', kind: 'fixed', refs: refs(0), anchor: [0, 0] },
    { id: 'width', kind: 'horizontal_distance', refs: refs(0, 1), value: 100, label: 'Width' },
    { id: 'height', kind: 'vertical_distance', refs: refs(0, 3), value: height, label },
  ]);
}

const extrude = (sketch_id, id) => ({
  sketch_id, recipe: { id, kind: 'extrude', boundary_id: 'outline', depth: 10, hole_ids: [] },
});
const combine = (id, kind) => ({
  sketch_id: 'plate', recipe: { id, kind, base_id: 'base', tool_id: 'upright' },
});
const history = [
  extrude('plate', 'base'), extrude('wall', 'upright'), combine('overlap', 'intersect'), combine('bracket', 'union'),
];
const projectData = {
  schema_version: 3,
  document: {
    schema_version: 2, document_id: 'step-08-ordered-bracket', name, revision: 1, units: 'mm',
    // Saved sketch order is deliberately different from first use in the feature history.
    sketches: [
      sketch('drill', 'YZ', 'Side drill', [
        { type: 'circle', id: 'bore-circle', points: [[-30, 5]], radius: 3, layer: 'Geometry' },
      ]),
      rectangle('wall', 'XZ', 'Upright', 40, 'Height'),
      rectangle('plate', 'XY', 'Base', -60, 'Depth'),
      rectangle('unused', 'YZ', 'Reference sketch', 20, 'Height'),
    ],
    active_sketch_id: 'wall', features: history, parameters: {},
  },
};

async function runScenario(browser, run) {
  const { cdp, check, press, text, events } = browser;
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + (() => {
      window.cadScenes = new Map();
      window.cadRenderers = new Set();
      window.__THREE_DEVTOOLS__ = new EventTarget();
      window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
        if (detail.isWebGLRenderer) window.cadRenderers.add(detail);
        if (detail.isScene) {
          detail.onBeforeRender = (renderer, scene, camera) => window.cadScenes.set(scene, { renderer, camera });
        }
      });
    }).toString() + ')()',
  });
  await cdp('Network.enable', { maxPostDataSize: 200_000 });
  const requests = new Map();
  const responses = [];
  events.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (new URL(request.url).pathname === '/api/v1/solids/model' && request.postData) {
      requests.set(requestId, JSON.parse(request.postData));
    }
  });
  events.on('Network.responseReceived', ({ requestId, response }) => {
    if (requests.has(requestId)) responses.push({ requestId, status: response.status });
  });
  const response = (index, expectedStatus = 200) => waitFor(`model response ${index + 1}`, async () => {
    const wire = responses[index];
    if (!wire) return false;
    const { body, base64Encoded } = await cdp('Network.getResponseBody', { requestId: wire.requestId });
    return { status: wire.status, request: requests.get(wire.requestId),
      value: JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString() : body) };
  }).then((result) => {
    assert.equal(result.status, expectedStatus, JSON.stringify(result.value));
    return result;
  });
  const mode = (expected) => check(expected + ' at /cad', (expected) =>
    location.pathname === '/cad' && document.querySelector('solid-workspace main')?.dataset.mode === expected, expected);
  const volume = (expected) => check('displayed volume ' + expected, (expected) => {
    const field = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
      .find((term) => term.textContent.trim() === 'Volume');
    const value = field?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '');
    return !!value && Math.abs(Number(value) - expected) < .00051;
  }, expected);
  const model = async (index, display, expected, expectedHistory = history) => {
    const { request, value } = await response(index);
    assert.deepEqual(request.features, expectedHistory);
    assert.equal(request.display_id, display);
    assert.equal(value.display_id, display);
    assert.deepEqual(value.features.map(({ id, sketch_id }) => [id, sketch_id]),
      expectedHistory.map(({ recipe, sketch_id }) => [recipe.id, sketch_id]));
    assert.deepEqual(request.sketches.map(({ plane }) => plane), expectedHistory.length === history.length
      ? ['XY', 'XZ'] : ['XY', 'XZ', 'YZ']);
    close(value.features.find(({ id }) => id === display).volume, expected);
    await volume(expected);
    return value;
  };
  const fieldSelector = 'sketch-constraint-panel [aria-label="Sketch constraints"] label:has(input)';
  const driving = (label, value, focus = false) => check('driving ' + label + ' at ' + value, async (selector, label, value, focus) => {
    const field = [...document.querySelectorAll(selector)].find((item) =>
      item.textContent.trim().startsWith('Driving ' + label + ' ('))?.querySelector('input');
    if (field?.disabled || !field?.getClientRects().length || field.valueAsNumber !== value) return false;
    if (!focus) return true;
    field.scrollIntoView({ block: 'nearest' });
    field.focus({ preventScroll: true });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!field.isConnected || field.disabled || document.activeElement !== field) return false;
    window.trustedDimensionSelection = false;
    field.addEventListener('select', (event) => {
      window.trustedDimensionSelection = event.isTrusted && document.activeElement === field;
    }, { once: true });
    return true;
  }, fieldSelector, label, value, focus);
  async function drive(label, from, to) {
    await driving(label, from, true);
    await press('a', 'KeyA', 65, 2);
    await check('trusted driving dimension selection', () => window.trustedDimensionSelection);
    await text(String(to));
    await check('new driving value entered', (to) => document.activeElement?.value === String(to), to);
    await press('Tab', 'Tab', 9);
    await driving(label, to);
  }

  await run(browser, { requests, response, mode, volume, driving, drive, model });
}

async function runSeeded(browser, { requests, response, mode, volume, driving, drive, model }) {
  const { check, click, page, go } = browser;
  async function edit(title) {
    await click(tree, title);
    await click(modelPane, 'Edit Sketch');
    await mode('sketch');
    await check('expand constraints', () => {
      const details = document.querySelector('sketch-constraint-panel details');
      if (!details) return false;
      details.open = true;
      return true;
    });
  }
  async function finish() {
    await click(sketchPane, 'Finish Sketch');
    await mode('model');
  }

  await go('/login');
  await check('login document', () => !!document.querySelector('account-auth'));
  await signInTestAccount(browser, inbox, 'plane-regeneration');
  const api = workspaceApi(page);
  const created = await api('/api/v1/projects', 'POST', { name, project_data: projectData });
  assert.equal(created.status, 201, JSON.stringify(created.value));
  const projectPath = '/api/v1/projects/' + created.value.id + '?payload_version=3';
  await go('/projects');
  await click('personal-projects', 'Open');
  await check('the bracket project is open', (name) =>
    document.querySelector('#active-project-heading')?.textContent.trim() === name, name);
  await click('personal-projects', 'Open CAD Workspace');
  await mode('model');
  const initial = await model(0, 'bracket', 90_000);
  initial.features.forEach(({ volume }, i) => close(volume, [60_000, 40_000, 10_000, 90_000][i]));
  const bracket = initial.features.at(-1);
  close(bracket.surface_area, 21_800);
  assert.equal(bracket.volumes, 1);
  bounds(bracket.minimum, [0, -60, 0]);
  bounds(bracket.maximum, [100, 0, 40]);
  await check('XZ profile commands enabled in the Model ribbon', () =>
    document.querySelector('.model-pane [data-command="extrude"]')?.disabled === false);
  await click(tree, 'Intersect 3 Base');
  await model(1, 'overlap', 10_000);
  await click(tree, 'Union 4 Base');
  await model(2, 'bracket', 90_000);

  await edit('Base');
  await drive('Depth', -60, -80);
  await finish();
  const deepened = await model(3, 'bracket', 110_000);
  bounds(deepened.features.at(-1).minimum, [0, -80, 0]);
  await edit('Upright');
  await drive('Height', 40, 50);
  await finish();
  const taller = await model(4, 'bracket', 120_000);
  bounds(taller.features.at(-1).maximum, [100, 0, 50]);

  await click(tree, 'Side drill');
  await click(modelPane, 'Modify');
  await click('.cdk-overlay-container', 'Hole');
  await check('YZ sketch and the bracket are the hole sources', () => {
    const editor = document.querySelector('.feature-editor');
    return editor?.textContent.includes('Source sketch · Side drill') &&
      editor.querySelector('select[name="base"]')?.value === 'bracket';
  });
  await click('.feature-editor', 'Build feature');
  const hole = (await response(5)).value.features.at(-1).id;
  const drilledHistory = [...history, {
    sketch_id: 'drill', recipe: { id: hole, kind: 'hole', base_id: 'bracket', circle_id: 'bore-circle' },
  }];
  await model(5, hole, 120_000 - boreVolume, drilledHistory);
  await click('.feature-editor', 'Close');
  await click(modelPane, 'Save Project');
  const saved = () => check('saved project status', () =>
    document.querySelector('[aria-label="Project save status"]')?.textContent.trim() === 'Saved');
  await saved();
  const beforeFailure = (await api(projectPath)).value;
  assert.deepEqual(beforeFailure.project_data.document.features, drilledHistory);

  const keepMesh = () => check('capture the current solid mesh', () => {
    const canvas = document.querySelector('solid-viewport .canvas > canvas');
    const entry = [...window.cadScenes.entries()].find(([_, { renderer }]) => renderer.domElement === canvas);
    const mesh = entry?.[0].getObjectByName('Solid bodies')?.children[0];
    if (!mesh) return false;
    window.cadProof = { canvas, scene: entry[0], mesh };
    return true;
  });
  const sameMesh = () => check('the same solid mesh stays on the retained viewport', () => {
    const { scene, canvas, mesh } = window.cadProof;
    return document.querySelector('solid-viewport .canvas > canvas') === canvas &&
      scene.getObjectByName('Solid bodies')?.children[0] === mesh;
  });
  await keepMesh();
  async function fail(index, depth) {
    await edit('Base');
    await drive('Depth', -80, depth);
    await click(sketchPane, 'Finish Sketch');
    const { value } = await response(index, 422);
    assert.equal(value.detail.code, 'hole_misses_solid');
    assert.equal(value.detail.feature_id, hole);
    assert.equal(value.detail.sketch_id, 'drill');
    await mode('sketch');
    await check('the failed replay identifies the YZ feature and its sketch', () =>
      [...document.querySelectorAll('.sketch-pane [role="alert"]')].some((alert) =>
        alert.textContent.includes('Through hole 5 (Side drill)')));
    await driving('Depth', depth);
    await sameMesh();
    await volume(120_000 - boreVolume);
    assert.deepEqual((await api(projectPath)).value.project_data, beforeFailure.project_data);
  }
  await fail(6, -15);
  await click(sketchPane, 'Cancel Sketch');
  await mode('model');
  await sameMesh();
  await fail(7, -16);
  await drive('Depth', -16, -90);
  await finish();
  const correctedVolume = 130_000 - boreVolume;
  await model(8, hole, correctedVolume, drilledHistory);
  await keepMesh();

  const requestCount = requests.size;
  await edit('Reference sketch');
  await drive('Height', 20, 30);
  await finish();
  await click(tree, 'Hide');
  await click(tree, 'Show');
  await click(tree, 'Side drill');
  await volume(correctedVolume);
  await sameMesh();
  await click(modelPane, 'Save Project');
  await saved();
  assert.equal(requests.size, requestCount, 'the unused edit, visibility and sketch selection reuse the solid');
  const after = (await api(projectPath)).value.project_data.document;
  assert.deepEqual(after.features, drilledHistory);
  assert.deepEqual(after.sketches.map(({ sketch }) => [sketch.drawing_id, sketch.plane]),
    projectData.document.sketches.map(({ sketch }) => [sketch.drawing_id, sketch.plane]));
  assert.equal(after.sketches.find(({ sketch }) => sketch.drawing_id === 'plate').sketch.constraints.at(-1).value, -90);
  assert.equal(after.sketches.find(({ sketch }) => sketch.drawing_id === 'wall').sketch.constraints.at(-1).value, 50);
  assert.equal(after.sketches.find(({ sketch }) => sketch.drawing_id === 'unused').sketch.constraints.at(-1).value, 30);
  assert.deepEqual([...browser.errors], []);
  console.log('90,000 → 110,000 → 120,000 mm³, 10,000 mm³ intersection, exact YZ bore, failed Finish, Cancel, correction and unused-sketch mesh reuse passed.');
}

if (scenario !== 'seeded') await withChromium(origin, (browser) =>
  runScenario(browser, (session, cad) => runBracket(session, cad, inbox)));
if (scenario !== 'benchmark') await withChromium(origin, (browser) => runScenario(browser, runSeeded));

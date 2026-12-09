import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor, withChromium } from './chromium.mjs';
import { signInTestAccount, workspaceApi } from './workspace-session.mjs';

const origin = new URL(process.argv[2] ?? 'http://localhost:8080').origin;
const inbox = new URL(process.argv[3] ?? 'http://localhost:8025').origin;
const annotations = 'annotation-workspace';
const modelPane = '.model-pane';
const sketchPane = '.sketch-pane';
const tree = 't360-model-browser';
const projects = '/api/v1/projects';
const name = 'Principal-plane engineering';
const partName = 'Principal-plane engineering part';
const sheets = [
  { id: 'base', plane: 'XY', name: 'Base', height: -60, label: 'A' },
  { id: 'wall', plane: 'XZ', name: 'Upright', height: 40, label: 'B' },
  { id: 'side', plane: 'YZ', name: 'Side', height: 60, label: 'C' },
];
const terms = [['housing', 50, .20, 1], ['shaft', 30, .10, -1], ['spacer', 19.5, .05, -1]];
const requestedPlanes = sheets.map(({ id, plane, name, height }) => ({
  name, visible: true, sketch: {
    drawing_id: id, plane, schema_version: 1, revision: 1, edit_state: 'finished', units: 'mm',
    entities: [
      { id: 'outline', type: 'polyline', closed: true, layer: 'Geometry',
        points: [[0, 0], [100, 0], [100, height], [0, height]] },
      { id: 'gage', type: 'circle', layer: 'Geometry', points: [[30, 20]], radius: 10, feature_role: 'boundary' },
      ...terms.map(([id, length], index) => {
        const v = -5 - index * 4;
        return { id, type: 'line', layer: 'Geometry', points: [[0, v], [length, v]] };
      }),
    ],
    annotations: [{ id: 'diameter', type: 'diameter', refs: ['gage'], measured_value: 20, units: 'mm',
      updated_at: '2026-01-01T00:00:00Z', placement: { position: [51, 26], manual: true } }],
    constraints: [{ id: 'anchor', kind: 'fixed', refs: [{ entity_id: 'housing', vertex: 0 }], anchor: [0, -5] }],
  },
}));
const features = sheets.map(({ id }) => ({ sketch_id: id, recipe: {
  id: id + '-pad', kind: 'extrude', boundary_id: id === 'side' ? 'gage' : 'outline',
  depth: id === 'side' ? 15 : 10, hole_ids: [],
} }));
const fixture = { schema_version: 3, document: {
  schema_version: 2, document_id: 'step-08-engineering', name: partName, revision: 1, units: 'mm',
  sketches: requestedPlanes, active_sketch_id: 'side', features, parameters: {},
} };
const near = (actual, expected, tolerance = 1e-5) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

const downloads = await mkdtemp(join(tmpdir(), 't360-plane-engineering-'));
try {
  await withChromium(origin, async (browser) => {
    const { cdp, check, page, click, press, text, go, events } = browser;
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await cdp('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: '(' + (() => {
      window.cadScenes = new Map();
      window.__THREE_DEVTOOLS__ = new EventTarget();
      window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
        if (detail.isScene) {
          detail.onBeforeRender = (renderer, scene, camera) => window.cadScenes.set(scene, { renderer, camera });
        }
      });
      window.cadStepImports = [];
      const open = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (method, url, ...args) {
        open.call(this, method, url, ...args);
        if (method !== 'POST' || new URL(url, location.href).pathname !== '/api/v1/solids/import-step') return;
        this.addEventListener('load', () => {
          if (this.status !== 200) return;
          // Read the actual UI response before Chromium can evict its display mesh from the CDP cache.
          const { unit, features } = typeof this.response === 'string' ? JSON.parse(this.response) : this.response;
          window.cadStepImports.push({ unit, features });
        }, { once: true });
      };
    }).toString() + ')()' });
    await cdp('Network.enable', { maxPostDataSize: 200_000 });
    const modelRequests = [], extractionRequests = [], dxfRequests = [], stepExports = [], projectReads = [];
    events.on('Network.requestWillBeSent', ({ request }) => {
      const url = new URL(request.url);
      const path = url.pathname;
      if (path === '/api/v1/solids/model') modelRequests.push(request);
      if (path === '/api/v1/analysis/import-drawing' && request.postData) extractionRequests.push(JSON.parse(request.postData));
      if (path === '/api/v1/drawings/export-dxf' && request.postData) dxfRequests.push(JSON.parse(request.postData));
      if (path === '/api/v1/solids/export-step' && request.postData) stepExports.push(JSON.parse(request.postData));
      if (request.method === 'GET' && path.startsWith(projects + '/') && url.searchParams.get('payload_version') === '3') {
        projectReads.push(path);
      }
    });
    const mode = (value) => check('CAD mode ' + value, (value) =>
      location.pathname === '/cad' && document.querySelector('solid-workspace main')?.dataset.mode === value, value);
    const volume = (expected) => check('volume ' + expected, (expected) => {
      const term = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
        .find((item) => item.textContent.trim() === 'Volume');
      const value = term?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '');
      return !!value && Math.abs(Number(value) - expected) <= .00051;
    }, expected);
    const save = async () => {
      await click(modelPane, 'Save Project');
      await check('saved project', () =>
        document.querySelector('[aria-label="Project save status"]')?.textContent.trim() === 'Saved');
    };
    const openProject = async (name) => {
      await check('open project ' + name, (name) => {
        const row = [...document.querySelectorAll('[aria-labelledby="project-list-heading"] li')]
          .find((item) => item.querySelector('strong')?.textContent.trim() === name);
        const button = row?.querySelector('button');
        if (!button || button.disabled) return false;
        button.click();
        return true;
      }, name);
      await check('active project ' + name, (name) =>
        document.querySelector('#active-project-heading')?.textContent.trim() === name, name);
    };
    const select = (selector, key, fieldLabel = '') => check('select ' + key, (selector, key, fieldLabel) => {
      const field = [...document.querySelectorAll(selector)].find((item) =>
        !fieldLabel || item.closest('label')?.textContent.trim().startsWith(fieldLabel));
      const option = [...(field?.options ?? [])].find((item) => item.value === key || item.textContent.trim() === key);
      if (!option || field.matches(':disabled')) return false;
      field.value = option.value;
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, selector, key, fieldLabel);
    const type = async (field, value) => {
      const selector = annotations + ' input[name="' + field + '"]';
      await waitFor('enter ' + value + ' in ' + field, async () => {
        const focused = await page(async (selector) => {
          const input = document.querySelector(selector);
          if (!input?.getClientRects().length || input.matches(':disabled') || input.closest('[inert]')) return false;
          input.focus({ preventScroll: true });
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return input.isConnected && !input.matches(':disabled') && document.activeElement === input;
        }, selector);
        if (!focused) return false;
        await press('a', 'KeyA', 65, 2);
        await text(value);
        return page((selector, value) => document.activeElement?.matches(selector) &&
          document.activeElement.value === value, selector, value);
      });
      await press('Tab', 'Tab', 9);
    };
    const labels = () => page(() =>
      [...document.querySelectorAll('annotation-workspace [aria-label="Engineering annotations"] strong')]
        .map((item) => item.textContent.trim()));
    const expectRecords = (expected) => waitFor('annotation records ' + (expected.join(', ') || '(empty)'), async () => {
      assert.deepEqual(await labels(), expected);
      return true;
    });
    const addDatum = async (label) => {
      await select(annotations + ' select[name="source"]', 'gage');
      await type('datumLabel', label);
      await click(annotations, 'Add record');
      await expectRecords(['Datum ' + label]);
    };
    const newDownload = async (suffix, trigger) => {
      const prior = new Set(await readdir(downloads));
      await trigger();
      return waitFor('new ' + suffix + ' download', async () => {
        const file = (await readdir(downloads)).find((item) => item.endsWith(suffix) && !prior.has(item));
        return file && join(downloads, file);
      });
    };
    const upload = async (selector, file) => {
      await check('file input ' + selector, (selector) => !!document.querySelector(selector), selector);
      const { root } = await cdp('DOM.getDocument');
      const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector });
      assert.ok(nodeId, selector);
      await cdp('DOM.setFileInputFiles', { nodeId, files: [file] });
    };
    const toolsMenu = async (name, action) => {
      await check('open ' + name, (pane, name) => {
        const button = [...document.querySelectorAll(pane + ' [data-menu]')].find((item) =>
          item.getAttribute('data-menu') === name && !item.disabled && item.getClientRects().length);
        if (!button) return false;
        button.click();
        return true;
      }, modelPane, name);
      await click('.cdk-overlay-container', action);
    };

    await go('/login');
    await check('login form', () => !!document.querySelector('account-auth'));
    await signInTestAccount(browser, inbox, 'plane-engineering');
    const api = workspaceApi(page);
    const created = await api(projects, 'POST', { name, project_data: fixture });
    assert.equal(created.status, 201, JSON.stringify(created.value));
    const path = projects + '/' + created.value.id;
    const capable = path + '?payload_version=3';
    await go('/projects');
    await openProject(name);
    await click('personal-projects', 'Open CAD Workspace');
    await mode('model');
    await volume(1500 * Math.PI);
    const initial = (await api(capable)).value;
    const originals = new Map(initial.project_data.document.sketches.map(({ sketch }) => [sketch.drawing_id, sketch]));
    const studies = [];
    for (const { id, plane, name } of sheets) {
      await click(tree, name);
      await click(modelPane, 'Tools');
      await click(modelPane, 'Analyze Selected Sketch');
      await check('pinned ' + plane + ' CAD source', (name, plane) => {
        const label = document.querySelector('cad-features .provenance')?.textContent;
        return label?.includes(name) && label.includes(plane + ' plane');
      }, name, plane);
      const request = extractionRequests.at(-1);
      assert.equal(request.drawing_id, id);
      assert.equal(request.plane, plane);
      const sketch = originals.get(id);
      const extraction = await api('/api/v1/analysis/import-drawing', 'POST', sketch);
      assert.equal(extraction.status, 200);
      const byId = new Map(extraction.value.features.map((feature) => [feature.id, feature]));
      assert.equal(byId.get('gage:diameter').nominal, 20);
      const input = {
        sketch, revision: sketch.revision, units: 'mm', automatic_relationship: true, statistics: true,
        lower_spec: .30, upper_spec: .70, samples: 10_000, seed: 42,
        terms: terms.map(([id, , tolerance, coefficient]) => ({
          feature_id: id + ':length', signature: byId.get(id + ':length').signature, name: id,
          plus: tolerance, minus: tolerance, coefficient,
        })),
      };
      const source = { document_id: initial.project_data.document.document_id, sketch_id: id, sketch_revision: sketch.revision };
      const body = { name: plane + ' clearance', kind: 'cad_stack', project_revision: initial.revision, source, input };
      const study = await api(path + '/studies', 'POST', body);
      assert.equal(study.status, 201, JSON.stringify(study.value));
      const { nominal, worst_case, rss, monte_carlo } = study.value.result.result;
      near(nominal, .5);
      near(worst_case.lower, .15);
      near(worst_case.upper, .85);
      near(rss.half_width, Math.sqrt(.0525));
      assert.equal(monte_carlo.samples, 10_000);
      assert.equal(monte_carlo.seed, 42);
      assert.equal(monte_carlo.accepted_samples, 8653);
      assert.equal(monte_carlo.yield_percent, 86.53);
      assert.deepEqual(study.value.input.source, source);
      assert.equal(study.value.input.sketch.plane, plane);
      if (studies.length) assert.deepEqual(monte_carlo, studies[0].study.result.result.monte_carlo);
      studies.push({ body, study: study.value });
      await click('workspace-nav', 'CAD Workspace');
      await mode('model');
      await volume(1500 * Math.PI);
    }
    const builds = modelRequests.length;

    await click('workspace-nav', 'Dimensions & GD&T');
    for (const { id, plane, label } of sheets) {
      await select(annotations + ' header select', id);
      await check('annotation plane ' + plane, (plane) =>
        document.querySelector('annotation-workspace section h2')?.textContent.includes(plane + ' plane'), plane);
      await click(annotations, 'Edit annotations');
      await addDatum('Z');
      await click(annotations, 'Cancel annotation edits');
      await expectRecords([]);
      await click(annotations, 'Edit annotations');
      await addDatum(label);
      const datum = 'Datum ' + label;
      const frame = plane + ' frame · ' + label;
      const control = 'Position · 0.25 mm';
      await select(annotations + ' select[name="kind"]', 'datum_frame');
      await type('frameName', plane + ' frame');
      await select(annotations + ' form select', label, 'Primary datum');
      await click(annotations, 'Add record');
      await expectRecords([datum, frame]);
      await select(annotations + ' select[name="kind"]', 'feature_control');
      await select(annotations + ' select[name="source"]', 'gage');
      await type('tolerance', '0.25');
      await select(annotations + ' select[name="frameId"]', plane + ' frame');
      await click(annotations, 'Add record');
      await expectRecords([datum, frame, control]);
      await click(annotations, 'Apply annotations');
      await check(plane + ' annotation edits applied', () =>
        document.querySelectorAll('annotation-workspace [aria-label="Engineering annotations"] strong').length === 3 &&
        !document.querySelector('annotation-workspace [aria-label="Annotation edit"]'));
      await click(annotations, 'Edit annotations');
      await click(annotations + ' .record:first-child', 'Edit');
      await type('datumLabel', 'Z');
      await click(annotations, 'Update record');
      await expectRecords(['Datum Z', plane + ' frame · Z', control]);
      await click(annotations, 'Cancel annotation edits');
      await expectRecords([datum, frame, control]);
    }
    await click('workspace-nav', 'CAD Workspace');
    await mode('model');
    await volume(1500 * Math.PI);
    await waitFor('GD&T leaders attach to the exact feature on each world plane', async () => {
      const points = await page(() => {
        const canvas = document.querySelector('solid-viewport .canvas > canvas');
        const entry = [...window.cadScenes].find(([, { renderer }]) => renderer.domElement === canvas);
        const leaders = entry?.[0].getObjectByName('Engineering annotations');
        return leaders?.children.flatMap(({ geometry }) => {
          const position = geometry.getAttribute('instanceStart');
          // Restore world coordinates using the center of the selected YZ solid's expected bounds.
          return Array.from({ length: position.count }, (_, i) =>
            [position.getX(i) + 7.5, position.getY(i) + 30, position.getZ(i) + 20]);
        }) ?? [];
      });
      assert.equal(points.length, 6, JSON.stringify(points));
      for (const expected of [[40, 20, 0], [40, 0, 20], [0, 40, 20]]) {
        const matches = points.filter((point) => point.every((value, i) => Math.abs(value - expected[i]) <= 1e-6));
        assert.equal(matches.length, 2, `Expected two leaders at ${expected}. Observed ${JSON.stringify(points)}`);
      }
      return true;
    });
    // The viewport initially fits the YZ solid. Widen the view to include the other sketches' marks.
    const canvasCenter = await check('CAD viewport center', () => {
      const rect = document.querySelector('solid-viewport .canvas > canvas')?.getBoundingClientRect();
      return rect?.width && rect.height && { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', ...canvasCenter, deltaX: 0, deltaY: 1800 });
    await waitFor('projected GD&T labels for each world plane', async () => {
      const observed = await page(() => [...document.querySelectorAll('solid-viewport .sketch-label.engineering')]
        .map((label) => [...label.children].map((cell) => cell.textContent.trim())));
      for (const { label } of sheets) {
        assert.ok(observed.some((cells) => cells.length === 1 && cells[0] === label),
          `Missing datum ${label}. Observed ${JSON.stringify(observed)}`);
        assert.ok(observed.some((cells) => cells.length === 3 && cells[1] === '0.25' && cells[2] === label),
          `Missing position control for ${label}. Observed ${JSON.stringify(observed)}`);
      }
      return true;
    });
    assert.equal(modelRequests.length, builds, 'GD&T publication reuses the exact preview');
    await save();
    const annotated = (await api(capable)).value;
    for (const { id, label } of sheets) {
      const sketch = annotated.project_data.document.sketches.find(({ sketch }) => sketch.drawing_id === id).sketch;
      const [datum, frame, control] = sketch.gdt;
      assert.deepEqual(sketch.gdt.map(({ kind }) => kind), ['datum', 'datum_frame', 'feature_control']);
      assert.equal(datum.label, label);
      assert.equal(datum.entity_id, 'gage');
      assert.deepEqual(frame.datum_ids, [datum.id]);
      assert.equal(control.datum_frame_id, frame.id);
      assert.equal(sketch.revision, originals.get(id).revision + 1);
    }
    for (const { body, study } of studies) {
      assert.deepEqual((await api(path + '/studies/' + study.id)).value, study);
      const stale = await api(path + '/studies', 'POST', { ...body, project_revision: annotated.revision });
      assert.equal(stale.status, 409);
      assert.equal(stale.value.detail.code, 'drawing_changed');
    }

    await click(modelPane, 'Tools');
    for (const feature of [
      { name: 'Extrude 2 Upright', id: 'wall-pad', volume: 40_000, area: 10_800, min: [0, -10, 0], max: [100, 0, 40] },
      { name: 'Extrude 3 Side', id: 'side-pad', volume: 1500 * Math.PI, area: 500 * Math.PI, min: [0, 20, 10], max: [15, 40, 30] },
    ]) {
      await click(tree, feature.name);
      await volume(feature.volume);
      const step = await newDownload('.step', () => toolsMenu('STEP files', 'Export STEP'));
      assert.equal(stepExports.at(-1).display_id, feature.id);
      assert.match(await readFile(step, 'utf8'), /^ISO-10303-21;/);
      const expectedImports = (await page(() => window.cadStepImports.length)) + 1;
      await upload('solid-workspace input[accept=".step,.stp"]', step);
      await check('valid STEP is available as imported inspection body', () =>
        document.querySelector('t360-model-browser')?.textContent.includes('Imported STEP solid'));
      const response = await check('exact STEP result', (expectedCount) =>
        window.cadStepImports.length === expectedCount && window.cadStepImports.at(-1), expectedImports);
      assert.equal(response.unit, 'mm');
      const [shape] = response.features;
      near(shape.volume, feature.volume);
      near(shape.surface_area, feature.area);
      assert.equal(shape.volumes, 1);
      shape.minimum.forEach((coordinate, i) => near(coordinate, feature.min[i], 1e-7));
      shape.maximum.forEach((coordinate, i) => near(coordinate, feature.max[i], 1e-7));
      await rm(step);
    }

    await click(tree, 'Extrude 3 Side');
    await check('parametric shape restored', () =>
      !document.querySelector('t360-model-browser')?.textContent.includes('Imported STEP solid'));
    await click(tree, 'Upright');
    const dxf = await newDownload('.dxf', () => toolsMenu('DXF files', 'Export selected sketch as DXF'));
    assert.equal(dxfRequests.at(-1).plane, 'XZ');
    assert.equal(dxfRequests.at(-1).drawing_id, 'wall');
    const modelUpload = '.model-pane input[accept=".dxf"]';
    await upload(modelUpload, dxf);
    await mode('select-sketch-plane');
    await click('.sketch-plane-picker', 'Cancel');
    await mode('model');
    await upload(modelUpload, dxf);
    await mode('select-sketch-plane');
    await click('.sketch-plane-picker', 'YZ Plane');
    await mode('sketch');
    await check('imported geometry has YZ destination', () =>
      document.querySelector('.status-values')?.textContent.includes('YZ · Editing'));
    await click(sketchPane, 'Finish Sketch');
    await mode('model');
    const newId = await check('independent imported sketch selected', () =>
      document.querySelector('t360-model-browser [data-sketch-id][aria-pressed="true"]')?.dataset.sketchId);
    assert.ok(!originals.has(newId));

    await click(modelPane, 'Model');
    await click(modelPane, 'Start 2D Sketch');
    await click('.sketch-plane-picker', 'XZ Plane');
    await mode('sketch');
    await upload('t360-sketch-editor input[accept=".dxf"]', dxf);
    await check('editor import retains XZ and displays the local import message', () =>
      document.querySelector('.status-values')?.textContent.includes('XZ · Editing') &&
      document.querySelector('.status-message')?.textContent.includes('DXF imported'));
    await click(sketchPane, 'Cancel Sketch');
    await mode('model');
    await save();
    const saved = (await api(capable)).value;
    const part = saved.project_data.document;
    assert.equal(part.sketches.length, 4);
    assert.deepEqual(part.features, features);
    const wall = part.sketches.find(({ sketch }) => sketch.drawing_id === 'wall').sketch;
    const added = part.sketches.find(({ sketch }) => sketch.drawing_id === newId).sketch;
    assert.equal(added.plane, 'YZ');
    assert.equal(added.units, 'mm');
    assert.deepEqual(added.entities.map(({ id, points }) => [id, points]), wall.entities.map(({ id, points }) => [id, points]));
    assert.deepEqual(added.annotations[0].placement, wall.annotations[0].placement);
    await click('workspace-nav', 'Projects');
    const native = await newDownload('.t360-part.json', () => click('personal-projects', 'Export working part JSON'));
    assert.deepEqual(JSON.parse(await readFile(native, 'utf8')), saved.project_data);
    await upload('personal-projects input[accept=".json,application/json"]', native);
    await check('native part is imported as a separate project', () =>
      document.querySelector('personal-projects .account-status')?.textContent.includes('Part imported as a new project'));
    const copies = (await api(projects)).value.filter(({ id }) => id !== created.value.id);
    assert.equal(copies.length, 1);
    assert.equal(copies[0].name, partName);
    const snapshot = (await api(projects + '/' + copies[0].id + '?payload_version=3')).value;
    assert.deepEqual(snapshot.project_data, saved.project_data);
    assert.deepEqual((await api(capable)).value, saved);
    assert.deepEqual((await api(projects + '/' + copies[0].id + '/studies')).value, []);

    await go('/projects');
    await openProject(name);
    assert.equal(projectReads.at(-1), path);
    await click('workspace-nav', 'Dimensions & GD&T');
    for (const { id, label } of sheets) {
      await select(annotations + ' header select', id);
      assert.equal((await labels())[0], 'Datum ' + label);
    }
    assert.deepEqual([...browser.errors], []);
    const mc = studies[0].study.result.result.monte_carlo;
    console.log(`XY/XZ/YZ local CAD clearance 0.50 mm, worst-case [0.15, 0.85], RSS ±0.229129 and ${mc.yield_percent}% yield (${mc.accepted_samples}/${mc.samples}, seed ${mc.seed}, independent uniform, [0.30, 0.70] mm).`);
    console.log('Scoped study snapshots, GD&T Apply/Cancel/world placement, both DXF entry points, selected world STEP, native JSON and project reopen passed.');
  });
} finally {
  await rm(downloads, { recursive: true, force: true });
}

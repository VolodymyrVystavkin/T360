import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { waitFor, withChromium } from './chromium.mjs';
import { signInTestAccount, workspaceApi } from './workspace-session.mjs';

const origin = new URL(process.argv[2] ?? 'http://localhost:8080').origin;
const inbox = new URL(process.argv[3] ?? 'http://localhost:8025').origin;
const suite = process.argv[4] ?? 'both';
assert.ok(['both', 'gdt', 'legacy'].includes(suite));
const legacy = JSON.parse(await readFile(new URL('../fixtures/step-07-legacy-project.json', import.meta.url), 'utf8'));
const projects = '/api/v1/projects';
const annotations = 'annotation-workspace';
const modelPane = '.model-pane';
const sketchPane = '.sketch-pane';

async function authenticated(browser, label) {
  await browser.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await browser.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await browser.go('/login');
  await browser.check('account form', () => !!document.querySelector('account-auth'));
  await signInTestAccount(browser, inbox, label);
  return workspaceApi(browser.page);
}

async function openProject(browser, name) {
  await browser.check('open project ' + name, (name) => {
    const row = [...document.querySelectorAll('[aria-labelledby="project-list-heading"] li')]
      .find((item) => item.querySelector('strong')?.textContent.trim() === name);
    const open = row?.querySelector('button');
    if (!open || open.disabled) return false;
    open.click();
    return true;
  }, name);
  await browser.check('project is open', (name) => document.querySelector('#active-project-heading')?.textContent.trim() === name, name);
}

const cadMode = (browser, mode) => browser.check('CAD ' + mode, (mode) =>
  location.pathname === '/cad' && document.querySelector('solid-workspace main')?.dataset.mode === mode, mode);

async function openCad(browser) {
  await browser.click('personal-projects', 'Open CAD Workspace');
  await cadMode(browser, 'model');
}

const projectStatus = (browser, label) => browser.check(label + ' project status', (label) =>
  document.querySelector('[aria-label="Project save status"]')?.textContent.trim() === label, label);

function volume(browser, expected) {
  return browser.check('displayed solid volume ' + expected, (expected) => {
    const term = [...document.querySelectorAll('[aria-label="Solid measurements"] dt')]
      .find((item) => item.textContent.trim() === 'Volume');
    const value = term?.nextElementSibling?.textContent.replace(/[^0-9.]/g, '');
    return !!value && Math.abs(Number(value) - expected) < .00051;
  }, expected);
}

async function observeModel(browser) {
  const requests = [], responses = [];
  await browser.cdp('Network.enable', { maxPostDataSize: 100_000 });
  browser.events.on('Network.requestWillBeSent', ({ request }) => {
    if (new URL(request.url).pathname === '/api/v1/solids/model' && request.postData) requests.push(JSON.parse(request.postData));
  });
  browser.events.on('Network.responseReceived', ({ requestId, response }) => {
    if (new URL(response.url).pathname === '/api/v1/solids/model' && response.status === 200) responses.push(requestId);
  });
  async function exact(expected) {
    await volume(browser, expected);
    return waitFor('exact kernel volume ' + expected, async () => {
      if (!responses.length) return false;
      const { body, base64Encoded } = await browser.cdp('Network.getResponseBody', { requestId: responses.at(-1) });
      const result = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString() : body);
      const solid = result.features.find((record) => record.id === result.display_id);
      return Math.abs(solid?.volume - expected) <= Math.max(1e-5, expected * 1e-8) ? result : false;
    });
  }
  return { requests, exact };
}

async function select(browser, selector, label, fieldLabel = '') {
  await browser.check('select ' + label + (fieldLabel ? ' in ' + fieldLabel : ''), (selector, label, fieldLabel) => {
    const field = [...document.querySelectorAll(selector)].find((item) =>
      !fieldLabel || item.closest('label')?.textContent.trim().startsWith(fieldLabel));
    const option = [...(field?.options ?? [])].find((item) => item.textContent.trim() === label || item.value === label);
    if (field?.disabled || !option) return false;
    field.value = option.value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, selector, label, fieldLabel);
}

async function replaceInput(browser, selector, value) {
  await waitFor('enter ' + value + ' in ' + selector, async () => {
    const focused = await browser.page(async (selector) => {
      const field = document.querySelector(selector);
      if (!field?.getClientRects().length || field.matches(':disabled') || field.closest('[inert]')) return false;
      field.focus({ preventScroll: true });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return field.isConnected && !field.matches(':disabled') && document.activeElement === field;
    }, selector);
    if (!focused) return false;
    await browser.press('a', 'KeyA', 65, 2);
    await browser.text(String(value));
    return browser.page((selector, value) => document.activeElement?.matches(selector) &&
      document.activeElement.value === value, selector, String(value));
  });
  await browser.press('Tab', 'Tab', 9);
}

function records(browser, names) {
  return browser.check('visible annotation records ' + names.join(', '), (names) => {
    const labels = [...document.querySelectorAll('annotation-workspace [aria-label="Engineering annotations"] strong')]
      .map((item) => item.textContent.trim());
    return labels.length === names.length && names.every((name, index) => labels[index].startsWith(name));
  }, names);
}

async function recordAction(browser, record, action) {
  await browser.check(action + ' for ' + record, (record, action) => {
    const items = [...document.querySelectorAll('annotation-workspace .record')];
    const item = items.find((row) => row.querySelector('strong')?.textContent.trim().startsWith(record));
    const button = [...(item?.querySelectorAll('button') ?? [])].find((button) => button.textContent.trim() === action);
    if (!button || button.disabled) return false;
    button.click();
    return true;
  }, record, action);
}

const annotationSource = (browser, name) => select(browser, annotations + ' header select', name);

function studyBody(sketch, projectRevision, source) {
  return {
    project_revision: projectRevision, kind: 'geometry', name: 'Original gage diameter', ...(source ? { source } : {}),
    input: { sketch, recipe: { kind: 'diameter', entity_ids: ['gage-circle'] }, samples: 100,
      variations: [{ entity_id: 'gage-circle', parameter: 'diameter',
        distribution: { kind: 'uniform', minimum: -.1, maximum: .1 } }] },
  };
}

async function authorAnnotations(browser, label, frameName, designation) {
  const { click } = browser;
  await click(annotations, 'Edit annotations');
  await select(browser, annotations + ' select[name="source"]', 'gage-circle');
  await replaceInput(browser, annotations + ' input[name="datumLabel"]', label);
  await click(annotations, 'Add record');
  await records(browser, ['Datum ' + label]);

  await select(browser, annotations + ' select[name="kind"]', 'Datum reference frame');
  await replaceInput(browser, annotations + ' input[name="frameName"]', frameName);
  await select(browser, annotations + ' form select', label, 'Primary datum');
  await click(annotations, 'Add record');
  await records(browser, ['Datum ' + label, frameName]);

  await select(browser, annotations + ' select[name="kind"]', 'Feature control frame');
  await select(browser, annotations + ' select[name="source"]', 'gage-circle');
  await replaceInput(browser, annotations + ' input[name="tolerance"]', '0.25');
  await select(browser, annotations + ' select[name="zone"]', 'Diametrical');
  await select(browser, annotations + ' select[name="modifier"]', 'MMC');
  await select(browser, annotations + ' select[name="frameId"]', frameName);
  await click(annotations, 'Add record');
  await records(browser, ['Datum ' + label, frameName, 'Position']);

  await select(browser, annotations + ' select[name="kind"]', 'Dimension designation');
  await select(browser, annotations + ' select[name="annotationId"]', 'gage-diameter');
  await select(browser, annotations + ' select[name="designation"]', designation);
  await click(annotations, 'Add record');
  const names = ['Datum ' + label, frameName, 'Position', designation + ' dimension'];
  await records(browser, names);
  return names;
}

if (suite !== 'legacy') await withChromium(origin, async (browser) => {
  const api = await authenticated(browser, 'gdt-authoring');
  const model = await observeModel(browser);
  const name = 'Per-sketch engineering annotations';
  const base = { ...legacy.sketch, gdt: [] };
  const other = {
    ...base, drawing_id: 'inspection-gage', revision: 3,
    entities: [{ ...base.entities[1], radius: 4, points: [[22, 16]] }],
    constraints: [], annotations: [{ ...base.annotations[1], measured_value: 8 }],
  };
  const data = { schema_version: 2, document: {
    schema_version: 2, document_id: 'engineering-part', name, revision: 4, units: 'mm',
    active_sketch_id: base.drawing_id, parameters: {},
    sketches: [{ name: 'Base', visible: true, sketch: base }, { name: 'Second gage', visible: true, sketch: other }],
    features: legacy.features.map((recipe) => ({ recipe, sketch_id: base.drawing_id })),
  } };
  const created = await api(projects, 'POST', { name, project_data: data });
  assert.equal(created.status, 201, JSON.stringify(created.value));
  const path = projects + '/' + created.value.id;
  const initial = created.value.project_data.document;
  const source = { document_id: initial.document_id, sketch_id: base.drawing_id, sketch_revision: base.revision };
  const study = await api(path + '/studies', 'POST', studyBody(initial.sketches[0].sketch, created.value.revision, source));
  assert.equal(study.status, 201, JSON.stringify(study.value));
  await browser.go('/projects');
  await openProject(browser, name);
  await openCad(browser);
  await model.exact(12_000);
  await browser.click(modelPane, 'Tools');
  await browser.click(modelPane, 'Analyze Selected Sketch');
  await browser.check('analysis is linked to Base', () => document.querySelector('cad-features .provenance')?.textContent.includes('Base'));
  const previousBuilds = model.requests.length;

  await browser.click('workspace-nav', 'Dimensions & GD&T');
  await annotationSource(browser, 'Base');
  const firstSet = await authorAnnotations(browser, 'A', 'Base datums', 'Basic');
  await recordAction(browser, 'Datum A', 'Remove');
  await browser.check('dependent datum removal is rejected', () =>
    document.querySelector('annotation-workspace .error')?.textContent.includes('Datum frame references'));
  await records(browser, firstSet);
  await browser.click(annotations, 'Apply annotations');
  await projectStatus(browser, 'Unsaved changes');

  await annotationSource(browser, 'Second gage');
  await records(browser, []);
  const secondSet = await authorAnnotations(browser, 'B', 'Gage datums', 'Reference');
  await browser.click(annotations, 'Apply annotations');
  for (const [sketch, expected] of [['Base', firstSet], ['Second gage', secondSet], ['Base', firstSet]]) {
    await annotationSource(browser, sketch);
    await records(browser, expected);
  }

  await browser.click(annotations, 'Edit annotations');
  await recordAction(browser, 'Datum A', 'Edit');
  await replaceInput(browser, annotations + ' input[name="datumLabel"]', 'Z');
  await browser.click(annotations, 'Update record');
  await records(browser, ['Datum Z', ...firstSet.slice(1)]);
  await browser.click(annotations, 'Cancel annotation edits');
  await records(browser, firstSet);
  await browser.click(annotations, 'Edit annotations');
  await recordAction(browser, 'Datum A', 'Edit');
  await replaceInput(browser, annotations + ' input[name="datumLabel"]', 'C');
  await browser.click(annotations, 'Update record');
  const firstNames = ['Datum C', ...firstSet.slice(1)];
  await records(browser, firstNames);
  await select(browser, annotations + ' select[name="source"]', 'plate-outline');
  await replaceInput(browser, annotations + ' input[name="datumLabel"]', 'D');
  await browser.click(annotations, 'Add record');
  await records(browser, [...firstNames, 'Datum D']);
  await recordAction(browser, 'Datum D', 'Remove');
  await records(browser, firstNames);
  await browser.click(annotations, 'Apply annotations');

  await browser.click('workspace-nav', 'Tolerance Analysis');
  await browser.check('annotation revision makes the previous analysis source stale', () =>
    document.querySelector('cad-features [role="alert"]')?.textContent.includes('Drawing revision changed'));
  await browser.click('workspace-nav', 'CAD Workspace');
  await cadMode(browser, 'model');
  await volume(browser, 12_000);
  assert.equal(model.requests.length, previousBuilds, 'Annotation-only publication reuses the CAD preview across routes');
  await browser.click(modelPane, 'Save Project');
  await projectStatus(browser, 'Saved');

  const saved = await api(path + '?payload_version=2');
  const savedPart = saved.value.project_data.document;
  assert.deepEqual(savedPart.features, initial.features);
  for (const [index, [label, designation, turns]] of [['C', 'basic', 2], ['B', 'reference', 1]].entries()) {
    const old = initial.sketches[index].sketch;
    const { gdt, revision, ...unchanged } = savedPart.sketches[index].sketch;
    const { gdt: _oldGdt, revision: _oldRevision, ...original } = old;
    assert.deepEqual(unchanged, original);
    assert.equal(revision, old.revision + turns);
    assert.deepEqual(gdt.map(({ kind }) => kind), ['datum', 'datum_frame', 'feature_control', 'dimension_designation']);
    assert.equal(gdt[0].label, label);
    assert.equal(gdt[0].entity_id, 'gage-circle');
    assert.deepEqual(gdt[1].datum_ids, [gdt[0].id]);
    assert.equal(gdt[2].datum_frame_id, gdt[1].id);
    assert.equal(gdt[2].entity_id, 'gage-circle');
    assert.equal(gdt[2].modifier, 'MMC');
    assert.equal(gdt[3].annotation_id, 'gage-diameter');
    assert.equal(gdt[3].designation, designation);
  }
  assert.notEqual(savedPart.sketches[0].sketch.gdt[0].id, savedPart.sketches[1].sketch.gdt[0].id);
  const historical = await api(path + '/studies/' + study.value.id);
  assert.deepEqual(historical.value, study.value);
  const stale = await api(path + '/studies', 'POST', studyBody(initial.sketches[0].sketch, saved.value.revision, source));
  assert.equal(stale.status, 409);
  assert.equal(stale.value.detail.code, 'drawing_changed');

  await browser.go('/projects');
  await openProject(browser, name);
  await openCad(browser);
  const rebuilt = await model.exact(12_000);
  assert.deepEqual(rebuilt.source_sketches, [{ drawing_id: base.drawing_id, revision: base.revision + 2 }]);
  await browser.click('workspace-nav', 'Dimensions & GD&T');
  await annotationSource(browser, 'Second gage');
  await records(browser, secondSet);
  await annotationSource(browser, 'Base');
  await records(browser, firstNames);
  assert.deepEqual([...browser.errors], []);
  console.log('GD&T authoring passed for two finished sketches, including owned records, safe removal, Cancel, revision freshness, no redundant replay, and save/reopen.');
});

let legacyPath, legacyStudyPath;
if (suite !== 'gdt') {
  await withChromium(origin, async (browser) => {
    const api = await authenticated(browser, 'legacy-upgrade');
    const model = await observeModel(browser);
    const name = 'Legacy plate with historical study';
    const created = await api(projects, 'POST', { name, project_data: legacy });
    assert.equal(created.status, 201, JSON.stringify(created.value));
    assert.equal(created.value.project_data.schema_version, undefined);
    const original = created.value.project_data;
    const legacySketch = original.sketch;
    const path = legacyPath = projects + '/' + created.value.id;
    const capable = path + '?payload_version=2';
    const study = await api(path + '/studies', 'POST', studyBody(legacySketch, created.value.revision));
    assert.equal(study.status, 201, JSON.stringify(study.value));
    legacyStudyPath = path + '/studies/' + study.value.id;
    assert.equal(study.value.result.measurement.value, 6);
    const writes = [];
    browser.events.on('Network.requestWillBeSent', ({ request }) => {
      if (request.method === 'PUT' && new URL(request.url).pathname === path) writes.push(request.postData);
    });

    await browser.go('/projects');
    await openProject(browser, name);
    await browser.check('legacy study visible in Projects', () => !!document.querySelector('personal-projects button') &&
      document.querySelector('personal-projects').textContent.includes('Original gage diameter'));
    await openCad(browser);
    await model.exact(12_000);
    await browser.click('workspace-nav', 'Dimensions & GD&T');
    await records(browser, ['Datum A', 'Assembly', 'Position', 'Basic dimension']);
    assert.deepEqual((await api(path)).value, created.value);
    assert.deepEqual(writes, []);
    await browser.click('workspace-nav', 'CAD Workspace');
    await browser.click(modelPane, 'Save Project');
    const upgrade = await waitFor('explicit version-2 save of the legacy project', async () => {
      const result = await api(capable);
      return result.value.project_data?.schema_version === 2 && result.value;
    });
    await projectStatus(browser, 'Saved');
    assert.deepEqual(upgrade.project_data.document.sketches[0].sketch, legacySketch);
    assert.deepEqual(upgrade.project_data.document.features.map(({ recipe }) => recipe), original.features);

    await browser.click(modelPane, 'Start 2D Sketch');
    await browser.click('.sketch-plane-picker', 'XY Plane');
    await browser.click(sketchPane, 'Line');
    for (const point of ['0,-5', '20,-5']) {
      await browser.focus('#drawing-panel input[placeholder^="x,y"]');
      await browser.text(point);
      await browser.click('#drawing-panel', 'Add exact point');
    }
    await browser.click(sketchPane, 'Finish Sketch');
    await cadMode(browser, 'model');
    await browser.click(modelPane, 'Save Project');
    await projectStatus(browser, 'Saved');
    const both = (await api(capable)).value;
    const part = both.project_data.document;
    assert.deepEqual(part.sketches[0].sketch, legacySketch);
    assert.equal(part.sketches.length, 2);
    assert.deepEqual(part.sketches[1].sketch.entities[0].points, [[0, -5], [20, -5]]);

    await browser.go('/projects');
    await openProject(browser, name);
    await openCad(browser);
    await model.exact(12_000);
    await browser.check('second sketch survived reload', () =>
      document.querySelectorAll('t360-model-browser button.tree-row[aria-pressed]').length === 2);
    await browser.click('t360-model-browser', 'Legacy plate profile');
    await browser.click(modelPane, 'Edit Sketch');
    await cadMode(browser, 'sketch');
    await browser.check('open original driving constraints', () => {
      const details = document.querySelector('sketch-constraint-panel details');
      if (!details) return false;
      details.open = true;
      for (const [index, field] of [...details.querySelectorAll('li input')].entries()) {
        const label = field.closest('label');
        if (label?.textContent.trim().startsWith('Driving Width')) field.dataset['testDrivingWidth'] = index;
      }
      return !!details.querySelector('input[data-test-driving-width]');
    });
    await replaceInput(browser, 'sketch-constraint-panel input[data-test-driving-width]', 50);
    await browser.check('original driving width solved to 50', () =>
      [...document.querySelectorAll('sketch-constraint-panel li label')].some((label) =>
        label.textContent.trim().startsWith('Driving Width') && label.querySelector('input')?.valueAsNumber === 50));
    await browser.click(sketchPane, 'Finish Sketch');
    await cadMode(browser, 'model');
    await model.exact(15_000);
    await browser.click(modelPane, 'Save Project');
    await projectStatus(browser, 'Saved');
    const saved = (await api(capable)).value;
    const widened = saved.project_data.document.sketches[0].sketch;
    assert.equal(widened.drawing_id, legacySketch.drawing_id);
    assert.deepEqual(widened.gdt, legacySketch.gdt);
    assert.deepEqual(widened.constraints.map(({ id, refs }) => ({ id, refs })), legacySketch.constraints.map(({ id, refs }) => ({ id, refs })));
    assert.equal(Math.round(widened.annotations.find(({ id }) => id === 'plate-width').measured_value), 50);
    assert.deepEqual(saved.project_data.document.sketches[1], part.sketches[1]);
    assert.deepEqual(saved.project_data.document.features, part.features);
    assert.deepEqual((await api(legacyStudyPath)).value, study.value);
    const legacyWrite = await api(path, 'PUT', { name, revision: saved.revision, project_data: original });
    assert.equal(legacyWrite.status, 409);
    assert.equal(legacyWrite.value.detail.code, 'project_payload_version_conflict');
    const staleWrite = await api(path, 'PUT', { name, revision: both.revision, project_data: both.project_data });
    assert.equal(staleWrite.status, 409);
    assert.equal(staleWrite.value.detail.code, 'project_revision_conflict');
    assert.deepEqual((await api(capable)).value, saved);
    assert.deepEqual([...browser.errors], []);
  });
  await withChromium(origin, async (browser) => {
    const api = await authenticated(browser, 'legacy-isolation');
    assert.equal((await api(legacyPath + '?payload_version=2')).status, 404);
    assert.equal((await api(legacyStudyPath)).status, 404);
    assert.deepEqual((await api(projects)).value, []);
    assert.deepEqual([...browser.errors], []);
  });
  console.log('Legacy compatibility passed for non-rewriting open, original GD&T and study, explicit upgrade, two-sketch reopen, exact 12,000 → 15,000 mm³ replay, conflicts and account isolation.');
}

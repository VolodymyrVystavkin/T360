import assert from 'node:assert/strict';
import { waitFor, withChromium } from './chromium.mjs';
import { signInTestAccount } from './workspace-session.mjs';

const origin = new URL(process.argv[2] ?? 'http://localhost:8080').origin;
const inbox = new URL(process.argv[3] ?? 'http://localhost:8025').origin;
const baseline = process.argv[4] === 'baseline';
const missingAsset = '/chunk-KMWI33YQ.js';

await withChromium(origin, async (browser) => {
  const { cdp, page, check, go, click, focus, text, errors, events } = browser;
  await cdp('Network.enable');
  await cdp('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.pathname === '/dashboard')
      sessionStorage.dashboardDocumentLoads = Number(sessionStorage.dashboardDocumentLoads || 0) + 1;
  ` });
  await go('/login');
  await check('sign-in bundle', () => !!document.querySelector('account-auth'));
  await signInTestAccount(browser, inbox, 'lazy-load');

  const entry = await fetch(origin + '/dashboard');
  assert.equal(entry.status, 200);
  assert.match(entry.headers.get('content-type'), /^text\/html/);
  const html = await entry.text();
  const main = html.match(/<script src="(main-[A-Z0-9]+\.js)" type="module"/)?.[1];
  assert.ok(main, 'Angular production entry module');
  const module = await fetch(new URL(main, origin));
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type'), /(?:java|ecma)script/);
  const compiled = await module.text();
  const workbench = compiled.match(/import\("(\.\/chunk-[A-Z0-9]+\.js)"\)\.then\(\w+=>\w+\.Workbench\)/)?.[1];
  assert.ok(workbench, 'Find the workbench dynamic import in the production bundle');

  const missing = await fetch(origin + missingAsset);
  assert.equal(missing.status, baseline ? 200 : 404);
  if (baseline) {
    assert.equal(await missing.text(), html, 'Missing script received the SPA entry document');
  } else {
    assert.match(entry.headers.get('cache-control'), /\bno-cache\b/);
    assert.match(module.headers.get('cache-control'), /\bimmutable\b/);
    assert.match(missing.headers.get('cache-control'), /\bno-store\b/);
    assert.ok(!(await missing.text()).includes('<app-root>'), 'Missing script receives a file error');
  }

  const target = new URL(workbench, origin).href;
  let browserResponse;
  let intercepted;
  const continuationErrors = [];
  await cdp('Fetch.enable', { patterns: [{ urlPattern: target, resourceType: 'Script', requestStage: 'Request' }] });
  events.on('Fetch.requestPaused', ({ requestId, networkId }) => {
    intercepted = networkId;
    cdp('Fetch.continueRequest', { requestId, url: origin + missingAsset })
      .catch((error) => continuationErrors.push(error.message));
  });
  events.on('Network.responseReceived', ({ requestId, response }) => {
    if (requestId === intercepted) browserResponse = response;
  });
  await go('/dashboard');
  await check('retry is visible for the failed authenticated Dashboard import', () =>
    !!document.querySelector('.navigation-error button'));
  await waitFor('real missing module HTTP response in Chromium', () => browserResponse);
  assert.equal(browserResponse.status, baseline ? 200 : 404);
  assert.equal(browserResponse.mimeType, 'text/html');
  const dashboardResponse = browserResponse;
  assert.deepEqual(continuationErrors, []);
  assert.equal(await page(() => sessionStorage.dashboardDocumentLoads), '1');
  if (!baseline) {
    assert.match(await page(() => document.querySelector('.navigation-error').textContent), /unsaved/i);
  }

  await cdp('Fetch.disable');
  await click('.navigation-error', 'Try again');
  await check('authenticated Dashboard recovers', () => location.pathname === '/dashboard' &&
    !!document.querySelector('workspace-pages .dashboard') && !document.querySelector('.navigation-error'));
  assert.equal(await page(() => sessionStorage.dashboardDocumentLoads), '2');
  await click('workspace-nav', 'CAD Workspace');
  await check('native CAD lazy workspace', () => !!document.querySelector('solid-viewport canvas'));
  if (!baseline) {
    await click('.model-pane', 'Start 2D Sketch');
    await click('.sketch-plane-picker', 'XY Plane');
    await click('.sketch-pane', 'Line');
    for (const point of ['0,0', '10,0']) {
      await focus('#drawing-panel input[placeholder^="x,y"]');
      await text(point);
      await click('#drawing-panel', 'Add exact point');
    }
    await click('.sketch-pane', 'Finish Sketch');
    await check('committed scratch sketch in the active tab', () =>
      document.querySelector('t360-model-browser')?.textContent.includes('Sketch 1'));
  }
  await click('workspace-nav', 'Dimensions & GD&T');
  await check('GD&T lazy workspace', () => !!document.querySelector('annotation-workspace h1'));
  if (baseline) {
    await click('workspace-nav', 'Reports');
  } else {
    const workbenchCode = await (await fetch(target)).text();
    const reports = workbenchCode.match(/import\("(\.\/chunk-[A-Z0-9]+\.js)"\)\.then\(\w+=>\w+\.EngineeringReports\)/)?.[1];
    assert.ok(reports, 'Find the deferred Reports import');
    intercepted = undefined;
    browserResponse = undefined;
    await cdp('Fetch.enable', { patterns: [{ urlPattern: new URL(reports, origin).href,
      resourceType: 'Script', requestStage: 'Request' }] });
    const recoveryNotice = () => check('deferred Reports failure warns about unsaved work', () => {
      const message = document.querySelector('.workspace-content ui-state [role="alert"]')?.textContent;
      return message?.includes('Could not open engineering reports') && message.includes('clears unsaved work');
    });
    await click('workspace-nav', 'Reports');
    await recoveryNotice();
    await waitFor('deferred Reports missing asset response', () => browserResponse);
    assert.equal(browserResponse.status, 404);
    await click('workspace-nav', 'CAD Workspace');
    await check('scratch survives leaving the recovery message without reloading', () =>
      document.querySelector('t360-model-browser')?.textContent.includes('Sketch 1'));
    await click('workspace-nav', 'Reports');
    await recoveryNotice();
    await cdp('Fetch.disable');
    await click('.workspace-content ui-state', 'Try again');
  }
  await check('Reports lazy workspace', () => !!document.querySelector('engineering-reports h1'));
  await click('workspace-nav', 'Dashboard');
  await check('Dashboard navigation', () => !!document.querySelector('workspace-pages .dashboard'));
  assert.deepEqual([...errors].filter((error) => !/dynamically imported module/i.test(error)), []);

  assert.deepEqual(continuationErrors, []);
  const headers = Object.fromEntries(Object.entries(dashboardResponse.headers).map(([name, value]) => [name.toLowerCase(), value]));
  console.log(JSON.stringify({
    variant: baseline ? 'baseline' : 'fixed', entryCache: entry.headers.get('cache-control'),
    moduleCache: module.headers.get('cache-control'), missingStatus: dashboardResponse.status,
    missingType: dashboardResponse.mimeType, missingCache: headers['cache-control'] ?? null,
  }));
  console.log('Authenticated Dashboard Retry, CAD, GD&T and Reports navigation passed in Chromium.');
  if (!baseline) console.log('Deferred Reports recovery warned about draft loss and kept the scratch sketch until explicit Retry.');
});

// Uses the synthetic workspace fixture in doctor-directory.browser.mjs only.
import assert from 'node:assert/strict';
import fs from 'node:fs';

export async function runInteractionChecks({ page, base, checks, workspace, org }) {
  const output = 'Import/_interactions';
  fs.mkdirSync(output, { recursive: true });
  const screenshot = name => page.screenshot({ path: output + '/' + name + '.png' });
  const cursor = locator => locator.evaluate(node => getComputedStyle(node).cursor);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 1440, height: 900 });
  workspace.slowCompany = org.id;
  // Inspect the actual server fallback before hydration in a script-free context.
  const cold = await page.context().browser().newContext({
    javaScriptEnabled: false, viewport: { width: 1440, height: 900 },
    storageState: await page.context().storageState(),
  });
  await cold.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  try {
    const initial = await cold.newPage();
    await initial.goto(base + '/dashboard');
    await initial.locator('.nv-splash[data-ready="false"]').waitFor();
    await initial.waitForTimeout(250);
    await initial.screenshot({ path: output + '/abertura.png' });
  } finally { await cold.close(); }
  await page.goto(base + '/dashboard', { waitUntil: 'commit' });
  await page.locator('main .nv-placeholder').first().waitFor();
  await page.locator('.nv-splash').waitFor({ state: 'hidden' });
  await screenshot('carregamento');
  await page.locator('#finance-title').waitFor();
  workspace.slowCompany = '';
  assert.equal(await cursor(page.locator('main h1').first()), 'default');
  checks.push('slow hydration shows the logo, scoped dashboard loading keeps navigation available');

  await page.goto(base + '/escala?unitId=unit-1&sectorId=sector-1&date=2024-02-10&view=month');
  const day = page.getByRole('button', { name: /Ver plantões de .*10 de fevereiro/i }).first();
  const dialog = page.locator('dialog[data-day][open]');
  for (const width of [1440, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 860 });
    await page.emulateMedia({ reducedMotion: width === 360 ? 'reduce' : 'no-preference' });
    await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), width < 768);
    await day.focus();
    await day.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center' }));
    assert.equal(await cursor(day), 'pointer');
    await day.press('Enter');
    await dialog.waitFor();
    if (width === 360) assert.equal(await dialog.evaluate(el => el.getAnimations().length), 0);
    if (width === 1440) {
      const frames = await dialog.evaluate(el => el.getAnimations().map(a => a.effect.getKeyframes()[0].transform));
      assert.ok(frames.some(frame => frame?.includes('scale')));
    }
    await page.waitForTimeout(330);
    assert.match(await dialog.innerText(), /Cobertura total do dia/);
    assert.match(await dialog.innerText(), /Breno Victor/);
    assert.equal(await dialog.evaluate(el => el.contains(document.activeElement) && el.scrollWidth <= el.clientWidth + 1), true);
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'hidden');
    assert.equal(await fits(), true);
    const dimensions = await dialog.boundingBox();
    assert.ok(dimensions.height <= 860 * 0.9 + 2);
    if (width === 1440) assert.ok(dimensions.width >= 900 && dimensions.width <= 1100);
    assert.equal(await dialog.getByRole('meter').count(), 2);
    const history = dialog.getByRole('button', { name: 'Histórico administrativo dos plantões' });
    assert.equal(await history.getAttribute('aria-expanded'), 'false');
    await screenshot('dia-' + width);
    await history.click();
    assert.equal(await history.getAttribute('aria-expanded'), 'true');
    await dialog.getByRole('button', { name: /Ver histórico · Breno Victor/ }).waitFor();
    await history.click();
    assert.equal(await history.getAttribute('aria-expanded'), 'false');
    await dialog.getByRole('button', { name: 'Fechar detalhes' }).focus();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
    if (width === 390) {
      await day.evaluate(el => el.closest('[role="region"]').scrollLeft = 0);
      await dialog.getByRole('button', { name: 'Fechar detalhes' }).click();
    } else await page.keyboard.press('Escape');
    if (width === 1440) {
      const closing = await dialog.evaluate(el => el.getAnimations().some(animation =>
        animation.effect.getTiming().duration === 250 && animation.effect.getKeyframes().at(-1).transform?.includes('scale')));
      assert.ok(closing);
    }
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await day.evaluate(el => el === document.activeElement), true);
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'hidden');
  }
  checks.push('day modal, keyboard, focus return, scroll lock, reduced motion and responsive fit at 1440/768/390/360');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + '/perfil');
  await page.getByRole('tab', { name: 'Preferências' }).click();
  const density = page.getByRole('combobox', { name: 'Densidade visual' });
  const save = page.locator('#account-panel-preferencias .nv-action');
  assert.equal(await cursor(density), 'pointer');
  assert.equal(await cursor(save), 'not-allowed');
  await density.selectOption('compact');
  await save.evaluate(node => node.scrollIntoView({ block: 'center' }));
  const unobscured = () => save.evaluate(node => {
    const box = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  const size = () => save.evaluate(node => [node.offsetWidth, node.offsetHeight]);
  const baseline = await size();
  workspace.preferenceAttempts = 0;
  await save.click();
  await save.evaluate(node => node.click());
  assert.equal(await save.isDisabled(), true);
  assert.equal(await save.getAttribute('aria-busy'), 'true');
  assert.deepEqual(await size(), baseline);
  await page.waitForTimeout(260);
  await screenshot('processamento');
  await page.getByText('Não foi possível sincronizar as preferências.', { exact: true }).first().waitFor();
  assert.equal(workspace.preferenceAttempts, 1);
  assert.equal(await density.inputValue(), 'compact');
  assert.equal(await save.isEnabled(), true);
  assert.equal(await save.getAttribute('data-action'), null);
  assert.doesNotMatch(await page.locator('body').innerText(), /private synthetic error/);
  await page.waitForTimeout(220);
  assert.equal(await unobscured(), true);
  await screenshot('falha');
  await save.click();
  await save.getByText('Concluído!', { exact: true }).waitFor();
  assert.deepEqual(await size(), baseline);
  await page.waitForTimeout(240);
  assert.equal(await unobscured(), true);
  await screenshot('concluido');
  await page.locator('#account-panel-preferencias .nv-action:not([data-action])').waitFor();
  assert.equal(workspace.preferenceAttempts, 2);
  delete workspace.preferenceAttempts;
  checks.push('preference write blocks double click, preserves draft on 500, confirms only after retry, retains dimensions');
}

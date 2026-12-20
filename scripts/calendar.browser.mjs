import assert from 'node:assert/strict';

export async function checkCalendar(page, capture) {
  const picker = page.locator('.nv-calendar:not([inert])');
  const start = page.getByLabel('Data inicial do plantão',{exact:true});
  const end = page.getByLabel('Data final do plantão',{exact:true});
  const button = name => picker.getByRole('button',{name,exact:true});
  const input = (label) => page.getByLabel(label,{exact:true});
  const bounds = async () => {
    await picker.waitFor();
    await page.waitForTimeout(210);
    const box = await picker.boundingBox();
    const {width,height} = page.viewportSize();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1,JSON.stringify(box));
  };
  for (const [width,dark] of [[1440,false],[768,true],[360,true],[390,false]]) {
    await page.setViewportSize({width,height:844});
    await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),dark);
    await page.emulateMedia({reducedMotion: width===360?'reduce':'no-preference'});
    await start.fill('29022027');
    assert.equal(await start.evaluate(el=>el.validity.valid),false);
    await start.fill('27022028');
    assert.equal(await start.inputValue(),'27/02/2028');
    await end.fill('26022028');
    assert.equal(await end.evaluate(el=>el.validity.valid),false);
    await end.fill('03032028');
    // Replace an invalid draft with a complete range ending on the same stored date.
    await end.fill('31022028');
    assert.equal(await end.evaluate(el => el.validity.valid), false);
    await start.press('ArrowDown');
    await bounds();
    await button('27/02/2028').click();
    await button('03/03/2028').hover();
    assert.equal(await picker.locator('[data-in-range]').count(),4);
    await capture('period-'+width);
    await button('03/03/2028').click();
    await picker.waitFor({state:'hidden'});
    assert.equal(await end.inputValue(),'03/03/2028');
    assert.equal(await end.evaluate(el => el.validity.valid), true);
    await start.press('ArrowDown');
    await button('Próximo mês').click();
    await button('Março').click();
    await button('2028').click();
    await button('2029').click();
    await button('Janeiro').click();
    await button('12/01/2029').click();
    await button('15/01/2029').click();
    assert.equal(await start.inputValue(),'12/01/2029');
    assert.equal(await end.inputValue(),'15/01/2029');
    await start.press('ArrowDown');
    await button('Últimos 7 dias').click();
    assert.notEqual(await end.inputValue(),await start.inputValue());
    if (width===1440) await page.getByText('Horários e situações',{exact:true}).click();
    const clock = input('Início a partir de');
    await clock.fill('2415');
    assert.equal(await clock.evaluate(el=>el.validity.valid),false);
    await clock.fill('2359');
    assert.equal(await clock.inputValue(),'23:59');
    await clock.press('ArrowDown');
    await bounds();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(200);
    await capture('clock-'+width);
    await button('Aplicar 00:00').click();
    assert.equal(await clock.inputValue(),'00:00');
    await clock.press('ArrowDown');
    await button('Limpar').click();
    assert.equal(await clock.inputValue(),'');
    await start.press('ArrowDown');
    await page.keyboard.press('Escape');
    assert.ok(await start.evaluate(el=>document.activeElement===el));
    await page.mouse.click(3,200);
  }
  await page.setViewportSize({width:1440,height:1000});
}

// Browser scenarios for the local HTTP fixture in interactive-coverage.browser.mjs.
import assert from 'node:assert/strict';

export async function runAttendanceChecks({ page,context,pageUrl,org,unit,day,location,capture,fixture,checks }) {
  let externalReads=0;
  page.on('request',req=>{if (/tile\.openstreetmap\.org|photon\.komoot\.io/.test(req.url())) externalReads++;});
  const reads = name => fixture.calls.filter(call=>call===name).length;
  await page.goto(location);
  await page.getByRole('heading',{name:'Escala médica',exact:true}).waitFor();
  const dialog=page.locator('dialog[open]');
  assert.equal(reads('nv_attendance_post'),0);
  await page.getByRole('button',{name:/Edição bloqueada/}).click();
  await page.getByRole('button',{name:'Confirmar desbloqueio',exact:true}).click();
  await page.getByRole('button',{name:'Ver ficha',exact:true}).nth(1).click();
  await dialog.waitFor();
  await dialog.getByRole('tab',{name:'Visão geral'}).waitFor();
  const contact=dialog.getByRole('link',{name:'Enviar WhatsApp',exact:true});
  await contact.waitFor();
  assert.equal(await contact.getAttribute('href'),'https://wa.me/5511987654321');
  await context.grantPermissions(['clipboard-read','clipboard-write'],{ origin:pageUrl });
  await dialog.getByRole('button',{name:'Copiar telefone',exact:true}).click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'+55 (11) 98765-4321');
  await dialog.getByRole('button',{name:'Editar plantão',exact:true}).click();
  const toggle=dialog.getByRole('button',{name:'Cobertura',exact:true});
  if(await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const coverage=dialog.getByRole('region',{name:'Cobertura do posto',exact:true});
  const doctor=dialog.getByRole('combobox',{name:/^Médico/});
  await coverage.getByRole('button',{name:/Ana Ribeiro, 10:00–19:00/}).click();
  const clock=dialog.getByLabel('Início do médico',{exact:true});
  await clock.fill('11:00');
  await coverage.getByRole('button',{name:/Ana Ribeiro, 11:00–19:00/}).waitFor();
  assert.equal(reads('nv_attendance_post'),0);
  await dialog.getByRole('button',{name:'Check-in / Check-out',exact:true}).click();
  const side=dialog.getByRole('region',{name:'Check-in / Check-out',exact:true});
  await side.getByText('Presença completa',{exact:true}).waitFor();
  assert.equal(await side.getByText(/15 m da unidade/).isVisible(),true);
  await side.getByRole('button',{name:'Check-in',exact:true}).click();
  await side.getByRole('status').filter({hasText:'precisão de 12 m'}).waitFor();
  assert.equal(await dialog.count(),1);
  await page.getByText('Telefone copiado.',{exact:true}).waitFor({state:'hidden'});
  await capture('01-ficha-presenca');
  await dialog.getByRole('button',{name:'Voltar',exact:true}).click();
  assert.equal(await clock.inputValue(),'11:00');
  assert.equal(reads('nv_attendance_post'),1);
  await coverage.getByRole('button',{name:/Bruno Reis, 07:00–10:00/}).click();
  assert.equal(await doctor.inputValue(),'bruno');
  await dialog.locator('#shift-entry-form').getByText('Telefone de contato não cadastrado.',{exact:true}).waitFor();
  assert.equal(await contact.count(),0);
  await dialog.getByRole('button',{name:'Check-in / Check-out',exact:true}).click();
  await side.getByText('Nenhum registro de presença para este trecho.',{exact:true}).waitFor();

  await side.getByRole('button',{name:/Ana Ribeiro/}).click();
  await side.getByText('Presença completa',{exact:true}).waitFor();
  assert.equal(reads('nv_attendance_post'),2);
  assert.equal(externalReads,0);
  for (const viewport of [390,360]) {
    await page.setViewportSize({width:viewport,height:844});
    await page.evaluate(()=>document.documentElement.classList.add('dark'));
    await side.getByRole('img',{name:/Mapa de presença/}).scrollIntoViewIfNeeded();
    await capture(`02-presenca-mobile-escuro-${viewport}`);
    const geometry=await dialog.evaluate(el=>({ scroll:el.scrollWidth,visible:el.clientWidth }));
    assert.ok(geometry.scroll<=geometry.visible+1,`largura da ficha em ${viewport}px: ${JSON.stringify(geometry)}`);
  }
  await dialog.getByRole('button',{name:'Voltar',exact:true}).click();
  await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();
  await page.getByRole('button',{name:'Descartar e bloquear',exact:true}).click();
  await dialog.getByRole('button',{name:'Fechar detalhes',exact:true}).click();
  await dialog.waitFor({state:'detached'});
  checks.push('Ficha titular por segmento, mapa sem requisições externas, WhatsApp válido/vazio, cópia, rascunho preservado e painel mobile.');
  await page.setViewportSize({width:1440,height:1000});

  await page.route('**/api/cep?cep=12345678', route=>route.fulfill({json:{street:'Rua de homologação',district:'Centro',city:'São Paulo',state:'SP'}}));
  await page.route('**/api/units/geocode',route=>{
    const body=route.request().postDataJSON();
    assert.equal(body.unit,unit.id);
    assert.match(body.address,/Rua de homologação/);
    return route.fulfill({json:{latitude:-23.551,longitude:-46.631,numberMatches:true}});
  });
  await page.goto(`${pageUrl}/unidades/${unit.id}`);
  await page.getByText('Controle de presença',{exact:true}).waitFor();
  assert.equal(reads('nv_unit_attendance'),0);
  await page.getByText('Controle de presença',{exact:true}).click();
  await page.getByLabel('CEP',{exact:true}).fill('12345678');
  await page.getByRole('status').filter({hasText:'CEP localizado'}).waitFor();
  assert.equal(await page.getByLabel('Logradouro',{exact:true}).inputValue(),'Rua de homologação');
  await page.getByLabel('Número',{exact:true}).fill('12');
  await page.getByRole('button',{name:'Localizar endereço no mapa',exact:true}).click();
  await page.getByText('Confira o marcador antes de confirmar.',{exact:true}).waitFor();
  const map=page.getByRole('img',{name:/Mapa da unidade/});
  await map.click({position:{x:250,y:95}});
  const changedLatitude=await page.getByLabel('Latitude',{exact:true}).inputValue();
  assert.notEqual(Number(changedLatitude),-23.551);
  await page.getByLabel('Raio permitido (m)',{exact:true}).fill('180');
  await page.getByRole('button',{name:'Salvar configuração de presença',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Confirme a localização'}).waitFor();
  assert.equal(fixture.forms.length,0);
  await page.getByRole('button',{name:'Confirmar localização',exact:true}).click();
  await capture('03-unidade-geolocalizacao');
  await page.getByRole('button',{name:'Salvar configuração de presença',exact:true}).click();
  await page.getByText('Configuração de presença salva.',{exact:true}).waitFor();
  assert.equal(fixture.forms[0].radius_m,180);
  assert.equal(fixture.forms[0].location_confirmed,true);
  checks.push('ViaCEP e geocodificação simulados, marcador editável, raio e confirmação obrigatória.');

  await page.goto(`${pageUrl}/escala/presenca?org=${org.id}&from_day=${day}&through_day=${day}&unit=${unit.id}`);
  await page.getByRole('heading',{name:'Relatório de presença',exact:true}).waitFor();
  await page.getByRole('region',{name:'Resultados de presença',exact:true}).waitFor();
  assert.equal(await page.getByRole('combobox',{name:'Unidade',exact:true}).inputValue(),unit.id);
  assert.ok(await page.getByText(/Diferença de/).isVisible());
  for (const format of ['CSV','XLSX']) {
    const received=page.waitForEvent('download');
    await page.getByRole('button',{name:`Baixar ${format}`,exact:true}).click();
    assert.match((await received).suggestedFilename(),new RegExp(`\\.${format.toLowerCase()}$`));
  }
  await capture('04-relatorio-presenca');
  checks.push('Relatório com recorte e diferença de horas, exportações CSV e XLSX.');

  const reportReads=reads('nv_attendance_report');
  await page.goto(`${pageUrl}/dashboard`);
  await page.getByText('Presença nos plantões de hoje',{exact:true}).click();
  const onDuty=page.getByRole('link',{name:/Em plantão 1/});
  await onDuty.waitFor();
  assert.equal(reads('nv_attendance_report')-reportReads,1);
  assert.match(await onDuty.getAttribute('href'),/presence=on_duty/);
  await capture('05-dashboard-presenca');
  checks.push('Dashboard agrupa presença e mantém os filtros no link do relatório.');

  await page.addInitScript(()=>{
    const original=navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    navigator.geolocation.getCurrentPosition=(success,error,options)=>{
      if (window.testGpsError) { error({ code:window.testGpsError }); return; }
      original(success,error,options);
    };
  });
  await context.grantPermissions(['geolocation'],{origin:pageUrl});
  await context.setGeolocation({latitude:-23.55,longitude:-46.63,accuracy:12});
  await page.goto(`${pageUrl}/portal?empresa=${org.id}`);
  await page.getByRole('button',{name:/07:00–19:00.*Hospital de homologação/}).click();
  const portal=page.getByRole('dialog',{name:'Gerenciar plantão',exact:true});
  const checkIn=portal.getByRole('button',{name:'Declarar check-in',exact:true});
  for (const [code,text] of [[1,'foi recusada'],[2,'está indisponível']]) {
    await page.evaluate(value=>{window.testGpsError=value;},code);
    await checkIn.click();
    await portal.getByRole('alert').filter({hasText:text}).waitFor();
    assert.equal(fixture.records.length,0);
  }
  await page.evaluate(()=>{window.testGpsError=0;});
  await checkIn.click();
  await portal.getByRole('button',{name:'Declarar check-out',exact:true}).waitFor();
  assert.equal(fixture.records[0].accuracy_m,12);
  await portal.getByRole('button',{name:'Declarar check-out',exact:true}).click();
  await portal.getByText(/Declaração de check-out aguardando análise/).waitFor();
  assert.equal(fixture.records[1].kind,'check_out');
  await capture('06-portal-presenca');
  checks.push('Portal pede GPS em ações explícitas, trata permissão negada e GPS indisponível e permite nova tentativa.');
}

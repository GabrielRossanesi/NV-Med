// NVMED_OPERATIONS_BROWSER=1 node scripts/interactive-coverage.browser.mjs
import assert from 'node:assert/strict';

let shift, stage = 0, failed = false, empty = false, attempts = 0, reviewed = false;
const read = new Set();

export function respond({ name, args, send, response, unit, sector, org, doctors, today, summary, fixtureEvents }) {
  const reply = value => { send(value); return true; };
  const deny = () => { response.statusCode = 403; return reply({code:'42501',message:'Acesso restrito'}); };
  const own = { ...shift, assigned_to_me:true, upcoming:false, organization:org.name, unit:unit.name, sector:sector.name };
  const notice = { id:'confirm', message:'Confirme sua alocação', shift_id:own.id, date:today, start_time:'07:00', end_time:'13:00', unit:unit.name, sector:sector.name };
  if (name==='nv_portal_enrollments') return reply([{ doctor_id:'ana',name:doctors[0].name,organization_id:org.id,organization:org.name,
    status:'approved',crm:'1234',uf:'SP',specialties:['Cirurgia'] }]);
  if (name==='nv_portal_schedule') return reply([own,{...own,id:'cancel',status:'cancelled',start_time:'14:00',end_time:'18:00'},
    {...own,id:'changed',status:'confirmed',approval_source:'administrative',start_time:'19:00',end_time:'23:00'}]);
  if (name==='nv_doctor_banking') return reply({complete:false,details:{}});
  if (name==='nv_presence_summary') return reply(summary(own));
  if (name==='nv_notification_preferences') return reply({offers:true,reminders:true,documents:true});
  if (name==='nv_approve_shift') {
    attempts++;
    if (attempts===1 || args.target!==shift.id || args.revision!==0 || args.administrative!==false) return deny();
    shift.approval_source='doctor'; shift.status='confirmed';
    return reply(null);
  }
  if (name==='nv_action_inbox') {
    if (args.mark_read) read.add(args.mark_read);
    const items = (args.org ? (reviewed ? [] : [{...notice,id:'review',request_id:'request',doctor:doctors[1].name,shift_id:'b',message:'Revisar saída'}]) :
      [...(shift.status==='pending'?[notice]:[]),{...notice,id:'changed',shift_id:'changed',message:'Horário alterado',start_time:'19:00',end_time:'23:00'},
        {...notice,id:'cancelled',shift_id:'cancel',message:'Plantão cancelado',start_time:'14:00',end_time:'18:00'}])
      .map(item=>({...item,read_at:read.has(item.id)?'2026-12-21':null}));
    return reply({items,total:items.length,unread:items.filter(n=>!n.read_at).length});
  }
  if (name==='nv_review_presence') {
    if(args.target!=='request'||!args.approve||!args.note||reviewed) return deny();
    reviewed=true;
    return reply(null);
  }
  if (name==='nv_attendance_day') {
    if (failed || args.org!==org.id || args.unit_filter && args.unit_filter!==unit.id) return deny();
    const events=fixtureEvents.map(e=>({...e,at:today+e.at.slice(10)}));
    const row=(id,i,start,end,records,extra={})=>{
      const slot={id,date:today,start_time:start,end_time:end,unit_id:unit.id,sector_id:sector.id};
      const info={...summary(slot,records),...extra};
      if(!args.target) info.events=records.map(({kind,at,result})=>({kind,at,result}));
      return {...slot,doctor_name:doctors[i].name,doctor_id:doctors[i].id,unit_name:unit.name,sector_name:sector.name,info};
    };
    const rows=[
      row('a',0,'07:00','13:00',events.slice(0,stage),stage?{late:true}:{status:'late'}),
      row('b',1,'07:00','19:00',[events[0]],{status:'awaiting_review',requests:[{id:'request',source:'gps',kind:'check_out',status:'pending',at:events[1].at}]}),
      row('c',2,'06:00','12:00',events.map(({at,kind})=>({at,kind,result:'manual_approved'})),{status:'manual',manual:true}),
    ];
    if(reviewed) rows[1]=row('b',1,'07:00','19:00',events);
    else rows[1].reviews=[{id:'request',source:'gps',kind:'check_out',date:today,at:events[1].at,time:'19:00',doctor:doctors[1].name,unit:unit.name,reason:'Saída para revisão.'}];
    return reply({at:new Date().toISOString(),day:today,rows:empty?[]:rows.filter(r=>!args.target||args.target===r.id)});
  }
  if (name==='nv_operational_counts') return reply({today,enrollments:0,exchanges:0,applications:0,checkins_pending:1});
  return false;
}

export async function run({ page, pageUrl, capture, checks, slots, staff }) {
  shift=slots[0];
  const button = name=>page.getByRole('button',{name,exact:typeof name==='string'});
  const dialog = page.locator('dialog[open]').last();
  const close=async()=>{await page.keyboard.press('Escape'); await dialog.waitFor({state:'hidden'});};
  const shot=async(name,width,dark)=>{
    await page.setViewportSize({width,height:width===1440?1000:844});
    await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);
    await page.waitForTimeout(350);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll('dialog[open]')].every(d=>d.scrollWidth<=d.clientWidth+1)),name);
    await capture(name);
  };
  await page.addInitScript(()=>{const style = document.createElement('style');style.textContent='nextjs-portal { display:none }';document.addEventListener('DOMContentLoaded',()=>document.head.appendChild(style));});
  await page.route('**/api/workspace/overview?*',route=>route.fulfill({json:{documents:{issues:[],scheduledIssues:[]},finance:{nextDue:[],pending:0,overdue:0,onDelivery:0,paidThisMonth:0},issues:[]}}));
  const team = await page.context().newPage();
  await team.goto(pageUrl+'/dashboard');
  await team.getByRole('button',{name:'Aguardando (1)'}).click();
  await team.getByRole('region',{name:'Confirmações de plantões'}).getByText('Dra. Ana Ribeiro').waitFor();
  await page.bringToFront();
  await page.goto(pageUrl+'/portal');
  await page.getByText('Aguardando sua confirmação (1)').waitFor();
  await shot('portal',1440,false);
  await shot('portal-mobile',360,true);
  await button('3 notificações não lidas').click();
  await shot('central-mobile',390,true);
  await shot('central',1440,false);
  await button('Marcar como lida').first().click();
  await page.getByText('Marcar como lida').last().waitFor();
  await button('Ver plantão').last().click();
  await dialog.getByText('Cancelado',{exact:true}).waitFor();
  assert.equal(await button('Confirmar minha alocação').count(),0);
  await close();
  await button('2 notificações não lidas').click();
  await button('Ver plantão').nth(1).click();
  await dialog.getByText('19:00–23:00').waitFor();
  await dialog.getByText('Aprovado pelo administrativo').waitFor();
  assert.equal(await button('Confirmar minha alocação').count(),0);
  await close();
  await button('2 notificações não lidas').click();
  assert.equal(await dialog.getByText('Confirme sua alocação').count(),1);
  assert.equal(attempts,0);
  await button('Ver plantão').first().click();
  await button('Confirmar minha alocação').click();
  await dialog.getByRole('alert').first().waitFor();
  await button('Confirmar minha alocação').click();
  await dialog.getByText('Confirmado pelo médico').waitFor();
  assert.equal(attempts,2);
  await team.bringToFront();
  await team.evaluate(()=>window.dispatchEvent(new Event('online')));
  await team.getByRole('button',{name:'Aguardando (0)'}).waitFor();
  await team.getByRole('button',{name:'Aprovados (4)'}).click();
  await team.getByText('Confirmado pelo médico',{exact:true}).first().waitFor();
  await team.close();
  await page.bringToFront();
  await shot('confirmado',1440,false);
  await close();
  await button('2 notificações não lidas').click();
  assert.equal(await dialog.getByText('Confirme sua alocação').count(),0);
  checks.push('Leitura independente, cancelamento, falha e nova tentativa de confirmação, resolução');
  await page.goto(pageUrl+'/dashboard');
  await page.getByText('Confirmado pelo médico',{exact:true}).first().waitFor();
  for (const label of ['Aprovado pelo administrativo','Aprovado automaticamente','Aprovação legada sem origem registrada']) await page.getByText(label).first().waitFor();
  await page.getByText('Confirmações de plantões').evaluate(node=>node.scrollIntoView({block:'start'}));
  await shot('equipe',1440,false);
  checks.push('Origens de aprovação na equipe');
  await button('1 notificação não lida').first().click();
  await dialog.getByRole('link',{name:'Revisar presença'}).click();
  await dialog.getByText('Saída para revisão.').waitFor();
  await close();
  await page.waitForURL('**/escala/check-in');
  await page.getByText('Entrada em atraso').first().waitFor();
  await shot('presenca',1440,false);
  await shot('presenca-mobile',360,true);
  await button(/Dra. Clara Melo/).first().click();
  await dialog.getByText('Sem coordenadas registradas neste trecho.').waitFor();
  assert.equal(await dialog.getByRole('img',{name:/Mapa de presença/}).count(),0);
  await shot('manual-mobile',390,true);
  await close();
  await page.setViewportSize({width:1440,height:1000});
  const change=()=>page.evaluate(()=>window.dispatchEvent(new Event('online')));
  const group = name=>page.locator('section').filter({has:page.getByRole('heading',{name})});
  for (const [step,label] of [[1,/Em plantão/],[2,/Encerrados/]]) {
    stage=step; await change();
    await group(label).getByText('Dra. Ana Ribeiro').waitFor();
  }
  await button(/Dra. Ana Ribeiro/).first().click();
  await dialog.getByRole('img',{name:/Mapa de presença/}).waitFor();
  await shot('mapa',1440,true);
  await close();
  await button('1 notificação não lida').first().click();
  await button('Marcar como lida').first().click();
  await button('Marcar como lida').waitFor({state:'hidden'});
  assert.equal(reviewed,false);
  await dialog.getByRole('link',{name:'Revisar presença'}).click();
  await dialog.getByRole('textbox',{name:/Justificativa/}).fill('Conferência fictícia na unidade.');
  await button('Confirmar decisão').click();
  await button('Confirmar presença').click();
  await dialog.getByText(/Esta solicitação não está mais disponível/).waitFor();
  assert.equal(reviewed,true);
  await close();
  await page.waitForURL('**/escala/check-in');
  await button('Notificações').first().click();
  await dialog.getByText('Você ainda não tem notificações.').waitFor();
  await close();
  checks.push('Revisão por ID, manual sem mapa, atualização de entrada e saída, mapa GPS');
  empty=true;await change();await page.getByText(/Nenhum plantão com controle/).waitFor();
  await shot('vazio',390,false);
  failed=true;await change();await page.getByText(/Não foi possível consultar a presença/).waitFor();
  await shot('falha',360,true);
  failed=empty=false;await button('Tentar novamente').click();await page.getByText('Últimas movimentações').waitFor();
  await page.goto(pageUrl+'/escala/check-in?org=fixture-org&shift=outra-unidade');
  await dialog.getByText('Registro indisponível nesta empresa e data.').waitFor();
  assert.equal(await dialog.getByRole('img',{name:/Mapa de presença/}).count(),0);
  await page.goto(pageUrl+'/escala/check-in?org=outra&shift=privado');
  await page.getByText(/Selecione a empresa do registro/).waitFor();
  assert.equal(await page.getByText('Dra. Ana Ribeiro').count(),0);
  staff.role='Financeiro';
  await page.goto(pageUrl+'/escala/check-in');
  await page.getByText('Acesso Restrito').first().waitFor();
  assert.equal(await page.getByText('Dra. Ana Ribeiro').count(),0);
  checks.push('Vazio, falha, recuperação, empresa divergente, perfil sem aprovação');
}

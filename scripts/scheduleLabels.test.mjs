import assert from 'node:assert/strict';
import test from 'node:test';
import { allocationLabels, defaultViewNames, initialLabels, labelStyle, parseViewNames } from '../src/lib/scheduleLabels.ts';

test('schedule menu accepts four distinct company names without renaming employment or labels', () => {
  const names = { ...defaultViewNames, clt:'  Equipe   fixa ', pj:'Prestadores' };
  assert.deepEqual(parseViewNames(names),{...names,clt:'Equipe fixa'});
  assert.equal(defaultViewNames.clt,'CLT');
  assert.equal(initialLabels.labels[0].name,'CLT');
  for (const clt of ['  ',null,123,'geral',' Prefeitura ', 'A'.repeat(33),'Teste\nNome','A\u202eB']) {
    assert.equal(parseViewNames({...names,clt}),null);
  }
  for (const bad of [undefined,{},[],{...names,master:'Outra'}]) assert.equal(parseViewNames(bad),null);
});

const extra = { id:'extra', name:'Plantão extra', employment:null, color:'#009988', active:true, visible:true };
const outsourced = { ...extra, id:'third', name:'Terceirizado', employment:'pj', visible:false };
const tenant = { labels:[extra, ...initialLabels.labels, outsourced], assignments:{ afternoon:['extra'] }, choices:{} };
const names = (...args) => allocationLabels(...args).map(label => label.name);

test('default labels never infer outsourcing or contractual model from a doctor', () => {
  for (const contractModel of ['pj','scp','pf']) {
    const shifts = ['clt','concursado','pj',undefined].map(employmentType => ({ doctorId:'same', contractModel, employmentType }));
    assert.deepEqual(shifts.map(shift => names(initialLabels,'shift',shift.employmentType)),[['CLT'],['Prefeitura'],[],[]]);
  }
});

test('manual labels apply only to the segment, in catalog order, independently from visibility or employment', () => {
  assert.deepEqual(names(tenant,'morning','clt'),['CLT']);
  assert.deepEqual(names(tenant,'afternoon','concursado'),['Plantão extra','Prefeitura']);
  assert.deepEqual(names(tenant,'afternoon',undefined),['Plantão extra']);
  const muted = { ...tenant, choices:{extra:false,third:true} };
  assert.deepEqual(names(muted,'afternoon','pj'),['Terceirizado']);
  assert.deepEqual(names(muted,'afternoon','pj',false),['Plantão extra','Terceirizado']);
  assert.deepEqual(names(tenant,'afternoon','pj'),['Plantão extra']);
  assert.deepEqual(names({...tenant,labels:[{...extra,active:false}]},'afternoon'),[]);
  assert.deepEqual(names(initialLabels,'afternoon','pj'),[]);
});

test('custom label colors keep WCAG AA contrast on the opaque badge', () => {
  const luminance = rgb => rgb.match(/\d+/g).reduce((sum,n,i) => {
    const c = Number(n) / 255;
    return sum + [0.2126,0.7152,0.0722][i]*(c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
  },0);
  for (const color of ['#000000','#ffffff','#ff0000','#00ff00','#0000ff','#8150C8','#D88908']) {
    const style = labelStyle(color);
    assert.ok((luminance(style.backgroundColor)+0.05)/(luminance(style.color)+0.05) >= 4.5);
  }
});

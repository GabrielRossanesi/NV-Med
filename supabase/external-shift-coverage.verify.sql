BEGIN;
-- Run only on the disposable lab. Set up the legacy assignment before changing registration to pending.
DO $$ BEGIN
 IF session_user !~ '^nvmed_[0-9a-f]{32}$' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
   RAISE EXCEPTION 'Local lab only';
 END IF;
END $$;
INSERT INTO public.organizations(id,name,settings) VALUES
 ('ext71-org','Empresa fictícia','{"specialties":["Cirurgia"]}'),('other71test','Outra empresa','{}');
INSERT INTO auth.users(id,email) VALUES ('71000000-0000-4000-8000-000000000001','ext71@example.invalid');
INSERT INTO public.user_accounts(id,auth_user_id,name,email,type,organization_id,role)
VALUES ('extstaff71','71000000-0000-4000-8000-000000000001','Equipe','ext71@example.invalid','tenant_user','ext71-org','Diretor');
INSERT INTO public.units(id,organization_id,name,type) VALUES ('ext71-unit','ext71-org','Hospital','hospital');
INSERT INTO public.sectors(id,organization_id,unit_id,name,specialties,primary_specialty)
VALUES ('ext71-sector','ext71-org','ext71-unit','Cirurgia geral',ARRAY['Cirurgia'],'Cirurgia');
INSERT INTO public.doctors(id,organization_id,name,crm,crm_uf,specialty,linked_units,status) VALUES
 ('ana71','ext71-org','Ana Ribeiro','71001','SP','Cirurgia',ARRAY['ext71-unit'],'active'),
 ('bruno71','ext71-org','Bruno Reis','71002','SP','Cirurgia',ARRAY['ext71-unit'],'pending'),
 ('clara71','ext71-org','Clara Melo','71003','SP','Cirurgia',ARRAY['ext71-unit'],'active'),
 ('externo71','other71test','Outro Médico','71004','SP','Cirurgia','{}','pending');
INSERT INTO public.doctor_banking(doctor_id,organization_id,pix_key_type,pix_key)
VALUES ('clara71','ext71-org','email','extclara71@example.invalid');
SET LOCAL request.jwt.claims='{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$ DECLARE client uuid; contract uuid; BEGIN
 client:=public.nv_save_billing_client('ext71-org',NULL,'Cliente fictício');
 contract:=public.nv_save_billing_client('ext71-org',NULL,'Contrato de teste',client);
 PERFORM public.nv_save_billing_rate('ext71-org',NULL,jsonb_build_object('contract_id',contract,
  'valid_from',current_date-10,'revenue_rate',150,'medical_rate',100,'unit_id','ext71-unit'),'Tarifa de teste');
END $$;
INSERT INTO public.shifts(id,organization_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,employment_type,employer_name,notes)
VALUES ('overnight71','ext71-org','ext71-unit','ext71-sector','Cirurgia',greatest('2026-12-23'::date,current_date+1),'19:00','07:00','onsite','open','pj','Empresa original','Preservar');
INSERT INTO public.import_assignment_authorizations(shift_id,doctor_id,organization_id,unit_id,sector_id,specialty,
 date,start_time,end_time,employment_type,employer_name,source_sha256,identity_basis,authorization_note)
SELECT id,'ana71',organization_id,unit_id,sector_id,specialty,date,start_time,end_time,employment_type,employer_name,
 repeat('b',64),'synthetic','Importação de teste' FROM public.shifts WHERE id='overnight71';
UPDATE public.shifts SET doctor_id='ana71',status='pending' WHERE id='overnight71';
UPDATE public.doctors SET status='pending' WHERE id='ana71';
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM public.shift_billing WHERE shift_id='overnight71') THEN RAISE EXCEPTION 'Missing PJ estimate'; END IF;
END $$;
INSERT INTO public.doctors(id,organization_id,name,crm,crm_uf,specialty,linked_units,status) VALUES
 ('inactive71','ext71-org','Médico Inativo','71005','SP','Cirurgia',ARRAY['ext71-unit'],'inactive'),
 ('unlinked71','ext71-org','Fora da unidade','71006','SP','Cirurgia','{}','pending');
INSERT INTO public.organization_payment_terms(organization_id,payment_day,month_offset,short_month,business_adjustment)
VALUES ('ext71-org',1,1,'last_day','none');
SET LOCAL ROLE authenticated;
DO $test$
DECLARE original jsonb; request jsonb; saved jsonb; ids jsonb; doctor text; spec jsonb;
BEGIN
 SELECT to_jsonb(s) INTO STRICT original FROM public.nv_staff_shifts s WHERE id='overnight71';
 request := original || jsonb_build_object('employment_type','concursado','employer_name',NULL,
   'notes','Stale draft','employment_review',jsonb_build_object('revision',original->'approval_revision',
   'employment_type','pj','employer_name','Empresa original'));
 ids := public.nv_eligible_shift_doctors(request);
 IF NOT (ids ?& ARRAY['ana71','bruno71','clara71']) OR ids ?| ARRAY['externo71','inactive71','unlinked71']
   OR public.nv_eligible_shift_doctors(original) ? 'ana71' THEN RAISE EXCEPTION 'Eligibility scope %',ids; END IF;
 saved := public.nv_save_operational_shifts(jsonb_build_array(request))->0;
 IF saved->>'employment_type' IS DISTINCT FROM 'concursado'
   OR (original - ARRAY['employment_type','employer_name','settlement','payment_due_date'])
     IS DISTINCT FROM (saved - ARRAY['employment_type','employer_name','settlement','payment_due_date']) THEN
   RAISE EXCEPTION 'Unexpected shift mutation % %',original,saved;
 END IF;
 BEGIN
   PERFORM public.nv_save_operational_shifts(jsonb_build_array(request));
   RAISE EXCEPTION 'Stale review accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN
   PERFORM public.nv_eligible_shift_doctors(request||'{"organization_id":"other71test"}');
   RAISE EXCEPTION 'Cross-tenant read';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 FOREACH doctor IN ARRAY ARRAY['externo71','inactive71','unlinked71'] LOOP
   BEGIN
     PERFORM public.nv_save_operational_shifts(jsonb_build_array(saved||jsonb_build_object('doctor_id',doctor)));
     RAISE EXCEPTION 'Invalid assignment %',doctor;
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END LOOP;
 BEGIN
   PERFORM public.nv_save_operational_shifts(jsonb_build_array(saved||jsonb_build_object(
     'id','overlap71','date',(saved->>'date')::date+1,'start_time','01:00','end_time','08:00')));
   RAISE EXCEPTION 'Overnight conflict missed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%sobreposto%' THEN RAISE; END IF; END;
 spec:=saved||jsonb_build_object('id','clt71','doctor_id','bruno71','employment_type','clt','date',current_date+4);
 PERFORM public.nv_save_operational_shifts(jsonb_build_array(spec));
 PERFORM public.nv_save_operational_shifts(jsonb_build_array(spec||'{"id":"city71","doctor_id":"clara71","employment_type":"concursado"}'));
 IF jsonb_array_length(public.nv_billing_period_work('ext71-org',date_trunc('month',current_date+4)::date)->'shifts')<>0
 THEN RAISE EXCEPTION 'Non-billable coverage in billing queue'; END IF;
 BEGIN
   PERFORM public.nv_assess_shift_billing('city71',60,60,60,'Tentativa de cobrança');
   RAISE EXCEPTION 'External assessment accepted';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%cobrança%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.nv_save_operational_shifts(jsonb_build_array(spec||'{"id":"city71","doctor_id":"clara71","employment_type":"pj","employer_name":"PJ",
    "agreement":{"mode":"manual","amount_cents":90000,"frequency":"on_delivery","override_reason":"Contrato demonstrativo."}}'));
   RAISE EXCEPTION 'Uncredentialed change to PJ';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%credenciamento%' THEN RAISE; END IF; END;
END $test$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.doctors WHERE id IN ('ana71','bruno71') AND status<>'pending')
   OR EXISTS(SELECT FROM public.doctor_enrollments WHERE organization_id='ext71-org')
   OR EXISTS(SELECT FROM public.doctor_banking WHERE doctor_id IN ('ana71','bruno71'))
   OR EXISTS(SELECT FROM public.shifts WHERE organization_id='ext71-org' AND (payment_agreement IS NOT NULL
       OR payment_amount IS NOT NULL OR payment_status='paid' OR paid_at IS NOT NULL OR approval_source<>'pending'))
   OR EXISTS(SELECT FROM public.shift_payment_movements WHERE shift_id IN ('overnight71','clt71','city71'))
   OR EXISTS(SELECT FROM public.shift_billing WHERE shift_id IN ('overnight71','clt71','city71'))
   OR EXISTS(SELECT FROM public.shifts s WHERE s.id='city71' AND nv_master_private.auto_approval_assignment_allowed(s))
   OR NOT EXISTS(SELECT FROM public.import_assignment_authorizations WHERE shift_id='overnight71' AND employment_type='pj')
   OR has_function_privilege('authenticated','nv_master_private.external_coverage_allowed(text,public.shifts)','EXECUTE')
 THEN RAISE EXCEPTION 'External coverage side effect'; END IF;
END $$;
-- A revoked import cannot authorize the same pending reference, and configured
-- critical documents still prevent external assignments on both read and write.
UPDATE public.import_assignment_authorizations SET revoked_at=now() WHERE shift_id='overnight71';
SET LOCAL ROLE authenticated;
DO $$ DECLARE spec jsonb; BEGIN
 SELECT to_jsonb(s)||'{"employment_type":"clt"}' INTO STRICT spec FROM public.nv_staff_shifts s WHERE id='overnight71';
 IF public.nv_eligible_shift_doctors(spec) ? 'ana71' THEN RAISE EXCEPTION 'Revoked assignment listed'; END IF;
 BEGIN
  PERFORM public.nv_save_operational_shifts(jsonb_build_array(spec));
  RAISE EXCEPTION 'Revoked import accepted';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%especialidade%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE public.organizations SET settings=settings||'{"documentGovernance":{"blockSchedulingOnCritical":true},
  "requiredDocuments":[{"type":"crm","name":"CRM","required":true,"blocking":true}]}'::jsonb WHERE id='ext71-org';
SET LOCAL ROLE authenticated;
DO $$ DECLARE spec jsonb; BEGIN
 SELECT to_jsonb(s)||'{"employment_type":"concursado"}' INTO STRICT spec FROM public.nv_staff_shifts s WHERE id='clt71';
 IF public.nv_eligible_shift_doctors(spec) ? 'bruno71' THEN RAISE EXCEPTION 'Document block ignored'; END IF;
 BEGIN
  PERFORM public.nv_save_operational_shifts(jsonb_build_array(spec));
  RAISE EXCEPTION 'Document block on change ignored';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%documental%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE public.organizations SET settings=settings-'documentGovernance'-'requiredDocuments' WHERE id='ext71-org';

-- The same person can separately qualify for a PJ allocation.
INSERT INTO auth.users(id,email) VALUES ('71000000-0000-4000-8000-000000000002','extclara71@example.invalid');
INSERT INTO public.doctor_enrollments(doctor_id,organization_id,auth_user_id,birth_date,pix_key,
 submitted_name,submitted_phone,requested_specialties,approved_specialties,status)
VALUES ('clara71','ext71-org','71000000-0000-4000-8000-000000000002','1985-01-01','extclara71@example.invalid',
 'Clara Melo','11999990000',ARRAY['Cirurgia'],ARRAY['Cirurgia'],'approved');
INSERT INTO public.shifts(id,organization_id,doctor_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,
 employment_type,employer_name,payment_frequency,payment_amount)
VALUES ('paid71','ext71-org','clara71','ext71-unit','ext71-sector','Cirurgia',current_date-4,
 '19:00','07:00','onsite','pending','pj','PJ','on_delivery',1200);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE item jsonb; spec jsonb; plan jsonb; result jsonb; previous jsonb; rev integer; payment jsonb;
BEGIN
 SELECT to_jsonb(s) INTO STRICT spec FROM public.nv_staff_shifts s WHERE id='city71';
 item:=spec||jsonb_build_object('id','extra71','date',current_date+6,'employment_type','pj','employer_name','PJ',
   'agreement','{"mode":"manual","amount_cents":90000,"frequency":"on_delivery","override_reason":"Contrato demonstrativo."}'::jsonb);
 IF NOT (public.nv_eligible_shift_doctors(item) ? 'clara71') THEN RAISE EXCEPTION 'Eligible PJ missing'; END IF;
 result:=public.nv_save_operational_shifts(jsonb_build_array(item))->0;
 IF result->>'employment_type' IS DISTINCT FROM 'pj' OR (result->>'payment_amount')::numeric IS DISTINCT FROM 900
   OR NOT EXISTS(SELECT FROM public.nv_staff_shifts WHERE id='city71' AND doctor_id='clara71'
     AND employment_type='concursado' AND payment_agreement IS NULL) THEN RAISE EXCEPTION 'Mixed employment failed'; END IF;
 BEGIN
   PERFORM public.nv_save_operational_shifts(jsonb_build_array(result||jsonb_build_object('employment_type','clt',
    'employment_review',jsonb_build_object('revision',result->'approval_revision','employment_type','pj','employer_name','PJ'))));
   RAISE EXCEPTION 'Agreement closed without review';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%acordo financeiro%' THEN RAISE; END IF; END;

 plan:=jsonb_build_object('date',current_date+8,'start_time','19:00','end_time','07:00','capacity',1);
 PERFORM public.nv_save_fractional_coverage(spec||jsonb_build_object('id','split71','date',current_date+8,
   'end_time','01:00','employment_type','clt'),plan,NULL);
 SELECT to_jsonb(s) INTO STRICT item FROM public.nv_staff_shifts s WHERE id='split71';
 PERFORM public.nv_approve_shift('split71',(item->>'approval_revision')::integer,true,'Confirmação sintética');
 SELECT to_jsonb(s) INTO STRICT item FROM public.nv_staff_shifts s WHERE id='split71';
 SELECT to_jsonb(s)-'coverage_post' INTO STRICT previous FROM public.nv_staff_shifts s
 WHERE coverage_post->>'id'='split71' AND status='open';
 rev:=(item#>>'{coverage_post,revision}')::integer;
 PERFORM public.nv_save_fractional_coverage(item||'{"employment_type":"concursado"}',NULL,rev);
 IF NOT EXISTS(SELECT FROM public.nv_staff_shifts s WHERE id='split71' AND employment_type='concursado'
    AND approval_source='administrative' AND approval_revision=(item->>'approval_revision')::integer AND status='confirmed')
   OR NOT EXISTS(SELECT FROM public.nv_staff_shifts s WHERE s.id=previous->>'id' AND to_jsonb(s)-'coverage_post'=previous)
 THEN RAISE EXCEPTION 'Confirmation or adjacent segment changed'; END IF;
 BEGIN
   PERFORM public.nv_save_fractional_coverage(item,NULL,rev);
   RAISE EXCEPTION 'Stale coverage revision';
 EXCEPTION WHEN serialization_failure THEN NULL; END;

 PERFORM public.nv_approve_shift('paid71',0,true,'Aprovação fictícia');
 SELECT settlement INTO payment FROM public.nv_staff_shifts WHERE id='paid71';
 PERFORM public.nv_settle_shifts(jsonb_build_array(jsonb_build_object('target','paid71','id',gen_random_uuid(),
  'version',payment->>'version','amount',1200,'method','pix','paid_on',current_date-1)));
 SELECT to_jsonb(s) INTO STRICT item FROM public.nv_staff_shifts s WHERE id='paid71';
 BEGIN
  PERFORM public.nv_save_operational_shifts(jsonb_build_array(item||'{"employment_type":"concursado","retro_reason":"Teste sintético"}'));
  RAISE EXCEPTION 'Paid conversion';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%pagamento%' THEN RAISE; END IF; END;
 IF NOT EXISTS(SELECT FROM public.nv_staff_shifts WHERE id='paid71' AND payment_status='paid' AND employment_type='pj')
 THEN RAISE EXCEPTION 'Payment lost'; END IF;
END $test$;
RESET ROLE;
SET LOCAL request.jwt.claims='{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $$ DECLARE inbox jsonb; BEGIN
 inbox:=public.nv_action_inbox(NULL,NULL,50);
 IF EXISTS(SELECT FROM jsonb_array_elements(inbox->'items') n WHERE n->>'shift_id' IN ('city71','split71')
   AND n->>'kind'='confirmation') THEN RAISE EXCEPTION 'Unexpected confirmation'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.portal_notifications WHERE notice_shift IN ('city71','split71') AND notice_kind='confirmation')
   OR NOT EXISTS(SELECT FROM public.portal_notifications WHERE notice_shift='extra71' AND notice_kind='confirmation')
   OR NOT EXISTS(SELECT FROM public.master_schedule_audit WHERE shift_id='split71' AND action='shift_approved')
 THEN RAISE EXCEPTION 'Notifications or confirmation history'; END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;

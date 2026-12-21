-- Synthetic verification of cash settlement and reversal.
BEGIN;
INSERT INTO auth.users(id,email) VALUES
 ('66000000-0000-4000-8000-000000000001','settle-admin@example.invalid'),
 ('66000000-0000-4000-8000-000000000002','settle-doctor@example.invalid'),
 ('66000000-0000-4000-8000-000000000004','settle-scheduler@example.invalid'),
 ('66000000-0000-4000-8000-000000000003','settle-other@example.invalid');
INSERT INTO public.organizations(id,name,settings) VALUES
 ('settle-org','Empresa sintética','{"specialties":["Cirurgia"]}'),
 ('settle-other','Outra empresa','{"specialties":["Cirurgia"]}');
INSERT INTO public.user_accounts(id,auth_user_id,name,email,type,organization_id,role) VALUES
 ('settle-admin','66000000-0000-4000-8000-000000000001','Direção','settle-admin@example.invalid','tenant_user','settle-org','Diretor'),
 ('settle-scheduler','66000000-0000-4000-8000-000000000004','Escalista','settle-scheduler@example.invalid','tenant_user','settle-org','Escalista'),
 ('settle-other-user','66000000-0000-4000-8000-000000000003','Outra direção','settle-other@example.invalid','tenant_user','settle-other','Diretor');
INSERT INTO public.units(id,organization_id,name,type,time_zone)
VALUES ('settle-unit','settle-org','Hospital','hospital','America/Manaus');
INSERT INTO public.sectors(id,organization_id,unit_id,name,specialties,primary_specialty)
VALUES ('settle-sector','settle-org','settle-unit','Cirurgia',ARRAY['Cirurgia'],'Cirurgia');
INSERT INTO public.doctors(id,organization_id,name,crm,crm_uf,specialty,linked_units)
VALUES ('settle-doctor','settle-org','Médico com acesso','660101','AM','Cirurgia',ARRAY['settle-unit']),
 ('settle-offline','settle-org','Médico sem acesso','660102','AM','Cirurgia',ARRAY['settle-unit']);
INSERT INTO public.doctor_enrollments(doctor_id,organization_id,auth_user_id,birth_date,pix_key,
  submitted_name,submitted_phone,requested_specialties,approved_specialties,status)
VALUES ('settle-doctor','settle-org','66000000-0000-4000-8000-000000000002','1985-01-01','test@example.invalid',
 'Médico com acesso','11999990000',ARRAY['Cirurgia'],ARRAY['Cirurgia'],'approved'),
 ('settle-offline','settle-org',NULL,'1985-01-02','offline@example.invalid',
 'Médico sem acesso','11999990001',ARRAY['Cirurgia'],ARRAY['Cirurgia'],'approved');

INSERT INTO public.doctor_banking(doctor_id,organization_id,pix_key,pix_key_type)
SELECT id,organization_id,id||'@example.invalid','email' FROM public.doctors WHERE organization_id='settle-org';
INSERT INTO public.organization_payment_terms(organization_id,payment_day,month_offset,short_month,business_adjustment)
VALUES('settle-org',1,1,'last_day','none');
SELECT set_config('request.jwt.claims','{"sub":"66000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
INSERT INTO public.shifts(id,organization_id,doctor_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,
 employment_type,employer_name,payment_frequency,payment_amount)
SELECT 'monthly-'||n,'settle-org','settle-offline','settle-unit','settle-sector','Cirurgia',
 (date_trunc('month',current_date)-interval '2 months')::date+n,'19:00','07:00','onsite','pending','pj','PJ','monthly',1200
FROM generate_series(1,3) n;
INSERT INTO public.shifts(id,organization_id,doctor_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,
 employment_type,employer_name,payment_frequency,payment_amount)
VALUES ('ended-cash','settle-org','settle-offline','settle-unit','settle-sector','Cirurgia',current_date-4,
 '19:00','07:00','onsite','pending','pj','PJ','on_delivery',1200);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"66000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $$ DECLARE first jsonb; second jsonb; result jsonb; plan jsonb; BEGIN
 first:=jsonb_build_object('id','mixed-first','organization_id','settle-org','doctor_id','settle-offline',
   'unit_id','settle-unit','sector_id','settle-sector','specialty','Cirurgia','date',current_date+9,
   'start_time','19:00','end_time','01:00','type','onsite','status','pending','employment_type','pj','employer_name','PJ',
   'agreement','{"mode":"manual","amount_cents":60000,"frequency":"on_delivery","override_reason":"Trecho inicial."}'::jsonb);
 second:=first||jsonb_build_object('id','mixed-second','doctor_id','settle-doctor','date',current_date+10,
   'start_time','01:00','end_time','07:00',
   'agreement','{"mode":"manual","amount_cents":60000,"frequency":"monthly","override_reason":"Trecho final."}'::jsonb);
 plan:=jsonb_build_object('date',current_date+9,'start_time','19:00','end_time','07:00','capacity',1);
 result:=public.nv_save_coverage_draft(first,jsonb_build_array(first,second),plan);
 IF jsonb_array_length(result)<>2 OR result#>>'{0,payment_frequency}' IS DISTINCT FROM 'on_delivery'
    OR result#>>'{1,payment_frequency}' IS DISTINCT FROM 'monthly'
    OR result#>>'{0,settlement,state}' IS DISTINCT FROM 'pending'
    OR result#>>'{1,settlement,state}' IS DISTINCT FROM 'pending'
    OR (result#>>'{0,settlement,balance}')::numeric+(result#>>'{1,settlement,balance}')::numeric<>1200
 THEN RAISE EXCEPTION 'FAIL mixed overnight allocation'; END IF;
END $$;
DO $$ DECLARE spec jsonb; item jsonb; BEGIN
 spec := jsonb_build_object('id','settlement-fixture','organization_id','settle-org','doctor_id','settle-offline',
   'unit_id','settle-unit','sector_id','settle-sector','specialty','Cirurgia','date',current_date+4,
   'start_time','07:00','end_time','19:00','type','onsite','status','pending','employment_type','pj','employer_name','PJ',
   'agreement','{"mode":"manual","amount_cents":90000,"frequency":"on_delivery","override_reason":"Contrato demonstrativo."}'::jsonb);
 item:=public.nv_save_operational_shifts(jsonb_build_array(spec))->0;
 IF item#>>'{settlement,state}' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'FAIL future'; END IF;
 BEGIN
   PERFORM public.nv_authorize_shift_advance('settlement-fixture',item#>>'{settlement,version}','Exceção');
   RAISE EXCEPTION 'FAIL default grant';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE public.user_accounts SET additional_permissions='{"financeiro.shift_advance":"allow","financeiro.shift_batch":"allow"}' WHERE id='settle-admin';
SET LOCAL ROLE authenticated;
DO $$ DECLARE info jsonb; pay jsonb; BEGIN
 SELECT settlement INTO info FROM public.nv_staff_shifts WHERE id='settlement-fixture';
 PERFORM public.nv_authorize_shift_advance('settlement-fixture',info->>'version','Adiantamento aprovado');
 SELECT settlement INTO info FROM public.nv_staff_shifts WHERE id='settlement-fixture';
 IF info->>'state' IS DISTINCT FROM 'scheduled' THEN RAISE EXCEPTION 'FAIL advance %',info; END IF;
 pay:=jsonb_build_object('target','settlement-fixture','version',info->>'version','amount',400,'method','pix','paid_on',current_date-1,'id',gen_random_uuid());
 PERFORM public.nv_settle_shifts(jsonb_build_array(pay));
 PERFORM public.nv_settle_shifts(jsonb_build_array(pay));
 SELECT settlement INTO info FROM public.nv_staff_shifts WHERE id='settlement-fixture';
 IF info->>'state' IS DISTINCT FROM 'partial' OR (info->>'balance')::numeric<>500 THEN RAISE EXCEPTION 'FAIL partial %',info; END IF;
 BEGIN
  PERFORM public.nv_settle_shifts(jsonb_build_array(pay||jsonb_build_object('id',gen_random_uuid())));
  RAISE EXCEPTION 'FAIL stale';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.nv_settle_shifts(jsonb_build_array(pay||jsonb_build_object('id',gen_random_uuid(),'version',info->>'version','amount',501)));
  RAISE EXCEPTION 'FAIL overpayment';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM public.nv_settle_shifts(jsonb_build_array(pay||jsonb_build_object('id',gen_random_uuid(),'version',info->>'version','amount',500)));
 IF (SELECT settlement->>'state' FROM public.nv_staff_shifts WHERE id='settlement-fixture') IS DISTINCT FROM 'paid' THEN RAISE EXCEPTION 'FAIL paid'; END IF;
 BEGIN
  PERFORM public.nv_settle_shifts(jsonb_build_array(jsonb_build_object('target','settlement-fixture',
    'reverse_id',pay->>'id','id',gen_random_uuid(),'paid_on',current_date-1,'note','   ')));
  RAISE EXCEPTION 'FAIL reversal without reason';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM public.nv_settle_shifts(jsonb_build_array(jsonb_build_object('target','settlement-fixture','reverse_id',pay->>'id','id',gen_random_uuid(),'paid_on',current_date-1,'note','Teste de estorno')));
 IF (SELECT settlement->>'state' FROM public.nv_staff_shifts WHERE id='settlement-fixture') IS DISTINCT FROM 'partial' THEN RAISE EXCEPTION 'FAIL reversal'; END IF;
 IF NOT EXISTS (SELECT FROM jsonb_array_elements(public.nv_shift_payment_history('settlement-fixture')) h
   WHERE h->>'actor_id'='66000000-0000-4000-8000-000000000001' AND (h->>'changed_at')::timestamptz IS NOT NULL
     AND (h#>>'{previous,paid_amount}')::numeric=900 AND (h#>>'{next,paid_amount}')::numeric=500) THEN
   RAISE EXCEPTION 'FAIL reversal audit trail';
 END IF;
END $$;
DO $$ DECLARE payments jsonb; info jsonb; result jsonb; BEGIN
 IF (SELECT settlement->>'state' FROM public.nv_staff_shifts WHERE id='ended-cash') IS DISTINCT FROM 'pending' THEN
  RAISE EXCEPTION 'FAIL release without approval';
 END IF;
 PERFORM public.nv_approve_shift('ended-cash',0,true,'Confirmado pela unidade');
 SELECT settlement INTO info FROM public.nv_staff_shifts WHERE id='ended-cash';
 IF info->>'state' IS DISTINCT FROM 'overdue' THEN RAISE EXCEPTION 'FAIL end %',info; END IF;
 PERFORM public.nv_settle_shifts(jsonb_build_array(jsonb_build_object('target','ended-cash','id',gen_random_uuid(),
  'version',info->>'version','amount',1200,'method','pix','paid_on',current_date-1)));
 BEGIN
  SELECT to_jsonb(s) INTO result FROM public.nv_staff_shifts s WHERE id='ended-cash';
  PERFORM public.nv_save_operational_shifts(jsonb_build_array(result||'{"end_time":"06:00","retro_reason":"Teste de alteração."}'));
  RAISE EXCEPTION 'FAIL paid edit';
 EXCEPTION WHEN invalid_parameter_value OR insufficient_privilege THEN NULL; END;
 PERFORM public.nv_approve_shift('monthly-'||n,0,true,'Conferido pela unidade') FROM generate_series(1,3) n;
 SELECT jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'target',id,'amount',1200,'method','pix',
    'paid_on',current_date-1,'version',settlement->>'version') ORDER BY id)
 INTO payments FROM public.nv_staff_shifts WHERE id IN ('monthly-1','monthly-2') AND (settlement->>'released')::boolean;
 IF jsonb_array_length(payments) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'FAIL release monthly'; END IF;
 BEGIN
  PERFORM public.nv_settle_shifts(jsonb_set(payments,'{1,amount}','1201'));
  RAISE EXCEPTION 'FAIL batch overdraft';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF public.nv_shift_payment_movements('monthly-1') <> '[]' THEN RAISE EXCEPTION 'FAIL batch rollback'; END IF;
 PERFORM public.nv_settle_shifts(payments);
 PERFORM public.nv_settle_shifts(payments);
 IF (SELECT count(*) FROM public.nv_staff_shifts WHERE id IN ('monthly-1','monthly-2') AND settlement->>'state'='paid')<>2 THEN
  RAISE EXCEPTION 'FAIL monthly payments'; END IF;
 result:=public.nv_report_filtered_shifts('settle-org',current_date-100,current_date+7,'{"frequency":"monthly","payment":"paid"}',true);
 IF jsonb_array_length(result->'rows') IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'FAIL report consistency'; END IF;
END $$;
DO $$ DECLARE actor text; BEGIN
 FOREACH actor IN ARRAY ARRAY['66000000-0000-4000-8000-000000000002','66000000-0000-4000-8000-000000000003'] LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  IF EXISTS(SELECT FROM public.nv_staff_shifts WHERE id='settlement-fixture') OR public.nv_shift_payment_movements('settlement-fixture')<>'[]' THEN RAISE EXCEPTION 'FAIL scope'; END IF;
  BEGIN
   PERFORM public.nv_settle_shifts('[{"target":"settlement-fixture"}]');
   RAISE EXCEPTION 'FAIL access';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
END $$;
-- An active scheduler can see this shift, but cannot read or change its payments.
DO $$ BEGIN
 PERFORM set_config('request.jwt.claims','{"sub":"66000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
 IF NOT EXISTS (SELECT FROM public.nv_staff_shifts WHERE id='settlement-fixture' AND settlement IS NULL
     AND payment_amount IS NULL AND payment_frequency IS NULL AND payment_status IS NULL AND paid_amount IS NULL)
   OR public.nv_shift_payment_movements('settlement-fixture')<>'[]' THEN RAISE EXCEPTION 'FAIL finance mask'; END IF;
 BEGIN
  PERFORM public.nv_shift_payment_history('settlement-fixture');
  RAISE EXCEPTION 'FAIL scheduler payment history';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.nv_settle_shifts('[{"target":"settlement-fixture","amount":10,"method":"pix"}]');
  RAISE EXCEPTION 'FAIL scheduler payment';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.nv_settle_shifts('[{"target":"settlement-fixture","reverse_id":"66000000-0000-4000-8000-000000000010"}]');
  RAISE EXCEPTION 'FAIL scheduler reversal';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
-- The disposable cluster retains one unused approved assignment for the parallel test.
COMMIT;

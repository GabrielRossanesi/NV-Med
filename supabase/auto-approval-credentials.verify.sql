-- Regression for a queue headed by more blocked imports than one batch.
BEGIN;
DO $$ BEGIN
  IF session_user !~ '^nvmed_[0-9a-f]{32}$' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
    RAISE EXCEPTION 'Run only in the disposable PostgreSQL lab';
  END IF;
  IF has_function_privilege('authenticated','nv_master_private.auto_approval_assignment_allowed(public.shifts)','EXECUTE')
     OR has_function_privilege('service_role','nv_master_private.auto_approve_expired_shifts(text,timestamptz)','EXECUTE')
     OR has_function_privilege('anon','public.nv_auto_approve_expired_shifts()','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected auto-approval grants';
  END IF;
END $$;

INSERT INTO public.organizations(id,name,settings)
VALUES ('qa69','Teste de prazo','{"specialties":["Cirurgia"]}');
INSERT INTO auth.users(id,email) VALUES ('69000000-0000-4000-8000-000000000001','qa69@example.invalid');
INSERT INTO public.user_accounts(id,auth_user_id,name,email,type,organization_id,role)
VALUES ('qa69-admin','69000000-0000-4000-8000-000000000001','Equipe','qa69@example.invalid','tenant_user','qa69','Diretor');
INSERT INTO public.units(id,organization_id,name,type,time_zone) VALUES ('qa69-unit','qa69','Unidade','hospital','America/Sao_Paulo');
INSERT INTO public.sectors(id,organization_id,unit_id,name,specialties,primary_specialty)
VALUES ('qa69-sector','qa69','qa69-unit','Cirurgia',ARRAY['Cirurgia'],'Cirurgia');
INSERT INTO public.doctors(id,organization_id,name,crm,crm_uf,specialty,linked_units)
SELECT 'qa69-'||n,'qa69',CASE n WHEN 1 THEN 'Médico Teste Um' ELSE 'Médico Teste Dois' END,
 (69000+n)::text,'SP','Cirurgia',ARRAY['qa69-unit']
FROM generate_series(1,2) n;
INSERT INTO public.doctor_banking(doctor_id,organization_id,pix_key_type,pix_key)
SELECT 'qa69-'||n,'qa69','email','qa69-'||n||'@example.invalid' FROM generate_series(1,2) n;
INSERT INTO public.doctor_enrollments(doctor_id,organization_id,birth_date,pix_key,submitted_name,submitted_phone,
 requested_specialties,approved_specialties,status)
VALUES ('qa69-2','qa69','1985-01-02','qa69-2@example.invalid','Médico Teste Dois','11999990000',
 ARRAY['Cirurgia'],ARRAY['Cirurgia'],'approved');

-- 201 provisional imports, one regularized import and one ordinary assignment.
INSERT INTO public.shifts(id,organization_id,doctor_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,employment_type)
SELECT 'qa69-post-'||n,'qa69',CASE WHEN n<=2 THEN 'qa69-2' END,'qa69-unit','qa69-sector','Cirurgia',
 current_date-n-2,'07:00','19:00','onsite',CASE WHEN n<=2 THEN 'pending' ELSE 'open' END,'clt'
FROM generate_series(1,203) n;
INSERT INTO public.import_assignment_authorizations(shift_id,doctor_id,organization_id,unit_id,sector_id,specialty,
 date,start_time,end_time,employment_type,source_sha256,identity_basis,authorization_note)
SELECT id,coalesce(doctor_id,'qa69-1'),organization_id,unit_id,sector_id,specialty,date,start_time,end_time,
 employment_type,repeat('a',64),'synthetic','Autorização de teste'
FROM public.shifts WHERE organization_id='qa69' AND id<>'qa69-post-1';
SET LOCAL request.jwt.claims='{"sub":"69000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT public.nv_save_operational_shifts(jsonb_agg(to_jsonb(s)||'{"doctor_id":"qa69-1","status":"pending","retro_reason":"Importação fictícia"}'))
FROM public.shifts s WHERE organization_id='qa69' AND status='open';
SET LOCAL request.jwt.claims='{}';
UPDATE public.import_assignment_authorizations SET revoked_at=now() WHERE shift_id='qa69-post-3';

DO $$ DECLARE changed integer; cutoff timestamptz := now()-interval '210 days'; BEGIN
  BEGIN
    UPDATE public.shifts SET status='confirmed' WHERE id='qa69-post-4';
    RAISE EXCEPTION 'Provisional assignment bypassed the trigger';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF nv_master_private.auto_approve_expired_shifts('qa69',NULL)<>0
    OR nv_master_private.auto_approve_expired_shifts('qa69',now())<>0 THEN RAISE EXCEPTION 'Cutoff ignored'; END IF;
  changed:=nv_master_private.auto_approve_expired_shifts('qa69',cutoff);
  IF changed<>2 OR (SELECT count(*) FROM public.shifts WHERE organization_id='qa69' AND status='pending'
      AND doctor_id='qa69-1' AND approval_source='pending')<>201
    OR (SELECT count(*) FROM public.master_schedule_audit WHERE organization_id='qa69' AND action='shift_approved'
      AND origin='automatic' AND actor_id IS NULL AND shift_id IN ('qa69-post-1','qa69-post-2'))<>2
    OR EXISTS(SELECT FROM public.doctor_enrollments WHERE doctor_id='qa69-1')
    OR EXISTS(SELECT FROM nv_master_private.shift_approval_context WHERE transaction_id=txid_current()) THEN
    RAISE EXCEPTION 'Incorrect mixed batch (% approved)',changed;
  END IF;
  IF nv_master_private.auto_approve_expired_shifts('qa69',cutoff)<>0 THEN RAISE EXCEPTION 'Repeated approval'; END IF;
END $$;

-- A regular enrollment, never the import exception, unlocks the remaining work.
INSERT INTO public.doctor_enrollments(doctor_id,organization_id,birth_date,pix_key,submitted_name,submitted_phone,
 requested_specialties,approved_specialties,status)
VALUES ('qa69-1','qa69','1985-01-01','qa69-1@example.invalid','Médico Teste Um','11999990001',
 ARRAY['Cirurgia'],ARRAY['Cirurgia'],'approved');
DO $$ DECLARE cutoff timestamptz := now()-interval '210 days'; BEGIN
  IF nv_master_private.auto_approve_expired_shifts('qa69',cutoff)<>200 THEN RAISE EXCEPTION 'Batch limit'; END IF;
  IF nv_master_private.auto_approve_expired_shifts('qa69',cutoff)<>1 THEN RAISE EXCEPTION 'Last eligible shift'; END IF;
  IF nv_master_private.auto_approve_expired_shifts('qa69',cutoff)<>0
     OR (SELECT count(*) FROM public.master_schedule_audit WHERE organization_id='qa69' AND action='shift_approved')<>203
     OR EXISTS(SELECT FROM public.shifts WHERE organization_id='qa69' AND
       (approval_source<>'automatic' OR status<>'confirmed' OR payment_amount IS NOT NULL)) THEN
    RAISE EXCEPTION 'Reevaluation after credentialing';
  END IF;
END $$;
ROLLBACK;

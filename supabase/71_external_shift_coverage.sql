-- After 70. No data backfill. External coverage uses the existing tenant-local
-- doctor id and unit scope. Neither labels nor the doctor's contract determine it.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION nv_master_private.external_coverage_allowed(doctor text, item public.shifts)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT item.employment_type IN ('clt','concursado') AND EXISTS (
   SELECT FROM public.doctors d
   JOIN public.organizations o ON o.id=d.organization_id AND o.status='active'
   JOIN public.units u ON u.organization_id=o.id AND u.id=item.unit_id AND u.status='active'
   LEFT JOIN public.sectors s ON s.organization_id=o.id AND s.unit_id=u.id AND s.id=item.sector_id
   WHERE d.id=doctor AND d.organization_id=item.organization_id AND d.status IN ('pending','active')
     AND u.id=ANY(d.linked_units) AND d.specialty=item.specialty
     AND (s.status='active' OR (item.sector_id IS NULL AND item.coverage_mode='adhoc'))
     AND public.nv_shift_specialty_allowed(o.id,u.id,item.sector_id,item.specialty)
     AND NOT EXISTS (SELECT FROM public.import_assignment_authorizations a
       WHERE a.shift_id=item.id AND a.doctor_id=d.id AND a.revoked_at IS NOT NULL)
 );
$$;
REVOKE ALL ON FUNCTION nv_master_private.external_coverage_allowed(text,public.shifts)
 FROM PUBLIC,anon,authenticated,service_role;

-- The portal assignment trigger below validates unit, scope, documents and conflicts.
CREATE OR REPLACE FUNCTION public.nv_validate_shift() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE starts timestamptz; ends timestamptz; canonical_sector text;
BEGIN
 SELECT sec.name INTO canonical_sector FROM public.sectors sec
 WHERE sec.id=NEW.sector_id AND sec.unit_id=NEW.unit_id AND sec.organization_id=NEW.organization_id;
 IF canonical_sector IS NULL AND NOT (NEW.sector_id IS NULL AND NEW.coverage_mode='adhoc') THEN RAISE EXCEPTION 'Selecione um setor válido desta unidade.'; END IF;
 NEW.sector := canonical_sector;
 IF NEW.specialty IS NOT NULL THEN NEW.specialty := nullif(trim(NEW.specialty),''); END IF;
 IF NEW.doctor_id IS NULL THEN
   NEW.status := CASE WHEN NEW.status='cancelled' THEN 'cancelled' ELSE 'open' END;
 ELSE
   IF NEW.status='open' THEN NEW.status := 'pending'; END IF;
   IF NEW.employment_type IS NULL AND (TG_OP = 'INSERT' OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id OR OLD.employment_type IS NOT NULL) THEN RAISE EXCEPTION 'Informe o vínculo de trabalho.'; END IF;
   IF NEW.employment_type='pj' AND coalesce(length(trim(NEW.employer_name)),0)=0 THEN RAISE EXCEPTION 'Informe a empresa PJ.'; END IF;
   IF NOT EXISTS(SELECT FROM public.doctors d WHERE d.id=NEW.doctor_id AND d.organization_id=NEW.organization_id
      AND (d.status='active' OR (d.status='pending' AND NEW.employment_type IN ('clt','concursado')
        AND NEW.status IN ('pending','cancelled')))) THEN
     RAISE EXCEPTION 'Confira o cadastro do médico nesta empresa e o vínculo do plantão.' USING ERRCODE='22023';
   END IF;
 END IF;
 IF length(NEW.employer_name)>150 THEN RAISE EXCEPTION 'Nome do empregador muito longo.'; END IF;
 IF NEW.start_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR NEW.end_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR (NEW.start_time=NEW.end_time AND NEW.coverage_post_id IS NULL) THEN RAISE EXCEPTION 'Informe horários válidos e diferentes.'; END IF;
 IF TG_OP='UPDATE' AND NEW.organization_id<>OLD.organization_id THEN RAISE EXCEPTION 'Não é permitido transferir registros entre empresas.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.units WHERE id=NEW.unit_id AND organization_id=NEW.organization_id AND status='active') THEN RAISE EXCEPTION 'Selecione uma unidade ativa da mesma empresa.'; END IF;
 IF NEW.doctor_id IS NOT NULL AND NEW.status<>'cancelled' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(NEW.organization_id || ':' || NEW.doctor_id,0));
   starts := public.nv_shift_starts(NEW);
   ends := public.nv_shift_ends(NEW);
   IF EXISTS(SELECT 1 FROM public.shifts s WHERE s.doctor_id=NEW.doctor_id AND s.id<>NEW.id AND s.status<>'cancelled' AND s.organization_id=NEW.organization_id AND
     public.nv_shift_starts(s) < ends AND public.nv_shift_ends(s) > starts) THEN
     RAISE EXCEPTION 'Este médico já está escalado em um horário sobreposto.';
   END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.nv_validate_portal_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; external boolean; unchanged boolean;
BEGIN
 IF NEW.doctor_id IS NULL OR NEW.status='cancelled' THEN RETURN NEW; END IF;
 external := coalesce(NEW.employment_type IN ('clt','concursado'),false);
 unchanged := TG_OP='UPDATE' AND OLD.status<>'cancelled' AND
   (NEW.doctor_id,NEW.date,NEW.start_time,NEW.end_time,NEW.unit_id,NEW.sector_id,NEW.specialty,NEW.employment_type)
   IS NOT DISTINCT FROM
   (OLD.doctor_id,OLD.date,OLD.start_time,OLD.end_time,OLD.unit_id,OLD.sector_id,OLD.specialty,OLD.employment_type);

 -- Preserve existing assignments on unrelated edits. Never reuse this shortcut
 -- on conversion to PJ or on confirmation of an uncredentialed external doctor.
 IF unchanged AND NOT (external AND OLD.status='pending' AND NEW.status IN ('confirmed','completed'))
   AND NOT EXISTS(SELECT FROM public.import_assignment_authorizations a WHERE a.shift_id=NEW.id AND a.doctor_id=NEW.doctor_id)
   THEN RETURN NEW; END IF;

 IF NOT public.nv_credentialed_for_shift(NEW.doctor_id,NEW) THEN
   IF external THEN
     IF NEW.status<>'pending' OR NOT nv_master_private.external_coverage_allowed(NEW.doctor_id,NEW) THEN
       RAISE EXCEPTION 'Confira o cadastro, a unidade e a especialidade do médico. A confirmação exige credenciamento.' USING ERRCODE='22023';
     END IF;
   ELSIF public.nv_import_assignment_matches(NEW)
     AND (TG_OP='INSERT' OR OLD.doctor_id IS NULL OR OLD.employment_type IS NOT DISTINCT FROM NEW.employment_type) THEN
     IF NEW.status<>'pending' THEN
       RAISE EXCEPTION 'Vínculo provisório: conclua o cadastro e o credenciamento antes de confirmar o plantão.' USING ERRCODE='22023';
     END IF;
   ELSE
     RAISE EXCEPTION 'O plantão terceirizado exige credenciamento válido para a unidade e a especialidade.' USING ERRCODE='22023';
   END IF;
 END IF;
 IF NOT public.nv_shift_documents_clear(NEW.doctor_id,NEW)THEN
  RAISE EXCEPTION 'Médico sem credenciamento válido ou com bloqueio documental para esta unidade e especialidade.' USING ERRCODE='22023';
 END IF;
 SELECT auth_user_id INTO actor FROM public.doctor_enrollments WHERE doctor_id=NEW.doctor_id AND organization_id=NEW.organization_id;
 IF actor IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('nv-physician:'||actor::text,0));
  IF public.nv_portal_conflict(actor,NEW)THEN
   RAISE EXCEPTION 'Este médico já está escalado em um horário sobreposto.' USING ERRCODE='22023';
  END IF;
 END IF;
 RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.nv_eligible_shift_doctors(candidate jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.shifts;
BEGIN
  item := jsonb_populate_record(NULL::public.shifts,candidate);
  IF NOT public.nv_org_access(item.organization_id) OR NOT public.nv_can_action(item.organization_id,'escala','view') THEN
    RAISE EXCEPTION 'Consulta indisponível para este acesso.' USING ERRCODE='42501';
  END IF;
  IF item.date IS NULL OR item.start_time IS NULL OR item.end_time IS NULL
    OR item.start_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR item.end_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    OR item.start_time=item.end_time THEN RETURN '[]'::jsonb; END IF;
  RETURN (SELECT coalesce(jsonb_agg(d.id),'[]') FROM public.doctors d
    LEFT JOIN public.doctor_enrollments e ON e.doctor_id=d.id AND e.organization_id=d.organization_id
    WHERE d.organization_id=item.organization_id AND (public.nv_credentialed_for_shift(d.id,item)
        OR nv_master_private.external_coverage_allowed(d.id,item))
      AND NOT nv_master_private.unavailable(item.organization_id,d.id,item)
      AND public.nv_shift_documents_clear(d.id,item)
      AND (e.auth_user_id IS NULL OR NOT public.nv_portal_conflict(e.auth_user_id,item))
      AND NOT EXISTS (SELECT FROM public.shifts other WHERE other.doctor_id=d.id AND other.organization_id=item.organization_id
        AND other.id IS DISTINCT FROM item.id AND other.status<>'cancelled'
        AND public.nv_shift_starts(other)<public.nv_shift_ends(item) AND public.nv_shift_ends(other)>public.nv_shift_starts(item)));
END;
$$;

-- External coverage alone must not qualify the assignment for automatic approval.
CREATE OR REPLACE FUNCTION nv_master_private.auto_approval_assignment_allowed(s public.shifts)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN s.employment_type IN ('clt','concursado') OR EXISTS (
    SELECT FROM public.import_assignment_authorizations a
    WHERE a.shift_id = s.id AND a.doctor_id = s.doctor_id
  ) THEN
    public.nv_credentialed_for_shift(s.doctor_id, s) IS TRUE
    AND public.nv_shift_documents_clear(s.doctor_id, s) IS TRUE
    AND NOT EXISTS (
      SELECT FROM public.doctor_enrollments e
      WHERE e.doctor_id = s.doctor_id AND e.organization_id = s.organization_id
        AND e.auth_user_id IS NOT NULL AND public.nv_portal_conflict(e.auth_user_id, s)
    )
  ELSE true END;
$$;

-- A coverage-only assignment must not produce or revive confirmation requests.
CREATE OR REPLACE FUNCTION public.nv_notify_shift_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := public.nv_session_actor(); reason text; category text;
BEGIN
  IF TG_OP <> 'DELETE' AND NEW.coverage_post_id IS NULL AND NEW.status = 'open' AND NEW.specialty IS NOT NULL AND public.nv_shift_starts(NEW) > now()
    AND (TG_OP = 'INSERT' OR OLD.status <> 'open') THEN
    INSERT INTO public.portal_notifications(recipient_id, event_key, message)
    SELECT e.auth_user_id, 'vacancy:' || NEW.id || ':' || NEW.updated_at::text,
      'Uma vaga de plantão foi publicada em uma das suas unidades.'
    FROM public.doctor_enrollments e WHERE e.organization_id = NEW.organization_id AND e.status = 'approved'
      AND e.auth_user_id IS DISTINCT FROM actor AND public.nv_credentialed_for_shift(e.doctor_id, NEW)
    ON CONFLICT DO NOTHING;
  END IF;

  -- If the allocation no longer exists, keep only its former slot. Never link to its successor.
  IF TG_OP <> 'INSERT' AND OLD.doctor_id IS NOT NULL AND OLD.status <> 'cancelled'
    AND (TG_OP = 'DELETE' OR OLD.doctor_id IS DISTINCT FROM NEW.doctor_id) THEN
    INSERT INTO public.portal_notifications(recipient_id,event_key,message,notice_kind,notice_org,notice_doctor,former_day)
    SELECT e.auth_user_id,'removed:'||OLD.id||':'||OLD.approval_revision,
      concat('Alocação cancelada em ',u.name,' em ',to_char(OLD.date,'DD/MM/YYYY'),' das ',OLD.start_time,' às ',OLD.end_time,'.'),
      'removed',OLD.organization_id,OLD.doctor_id,OLD.date
    FROM public.doctor_enrollments e JOIN public.units u ON u.organization_id=e.organization_id AND u.id=OLD.unit_id
    WHERE e.organization_id=OLD.organization_id AND e.doctor_id=OLD.doctor_id AND e.status='approved'
      AND e.auth_user_id IS NOT NULL AND e.auth_user_id IS DISTINCT FROM actor
    ON CONFLICT DO NOTHING;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.doctor_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.doctor_id=NEW.doctor_id THEN
    IF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
      category:='cancel'; reason:='Plantão cancelado';
    ELSIF NEW.status<>'cancelled' THEN
      reason:=concat_ws(' e ',
        CASE WHEN NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN 'Unidade alterada' END,
        CASE WHEN (NEW.date,NEW.start_time,NEW.end_time) IS DISTINCT FROM (OLD.date,OLD.start_time,OLD.end_time)
          THEN 'Data ou horário alterado' END);
      IF reason<>'' THEN category:='change'; END IF;
    END IF;
  END IF;
  IF category IS NULL AND coalesce(NEW.employment_type,'pj')='pj' AND NEW.status='pending' AND nv_master_private.approval_state(NEW)='pending'
    AND (TG_OP='INSERT' OR NEW.approval_revision<>OLD.approval_revision OR OLD.status<>'pending') THEN
    category:='confirmation'; reason:='Confirme sua alocação';
  END IF;
  IF category IS NOT NULL THEN
    INSERT INTO public.portal_notifications(recipient_id,event_key,message,notice_kind,notice_org,notice_shift,notice_doctor,notice_revision)
    SELECT e.auth_user_id,'allocation:'||NEW.id||':'||NEW.approval_revision,reason,
      CASE WHEN e.auth_user_id=actor THEN 'silent' ELSE category END,
      NEW.organization_id,NEW.id,NEW.doctor_id,NEW.approval_revision
    FROM public.doctor_enrollments e WHERE e.organization_id=NEW.organization_id AND e.doctor_id=NEW.doctor_id
      AND e.status='approved' AND e.auth_user_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.nv_action_inbox(org text DEFAULT NULL, mark_read uuid DEFAULT NULL, take_count integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=public.nv_session_actor(); review_allowed boolean:=false;
BEGIN
  IF actor IS NULL THEN RETURN '{"items":[],"unread":0,"total":0}'::jsonb; END IF;
  IF org IS NOT NULL THEN
    review_allowed:=public.nv_org_access(org) AND public.nv_coordinator(org)
      AND EXISTS (SELECT FROM public.organizations o WHERE o.id=org AND o.status='active');
  END IF;
  PERFORM public.nv_refresh_portal_notices(actor);
  IF org IS NULL THEN
    INSERT INTO public.portal_notifications(recipient_id,event_key,message,notice_kind,notice_org,notice_shift,notice_doctor,notice_revision)
    SELECT actor,'allocation:'||s.id||':'||s.approval_revision,'Confirme sua alocação','confirmation',
      s.organization_id,s.id,s.doctor_id,s.approval_revision
    FROM public.doctor_enrollments e JOIN public.shifts s ON (s.organization_id,s.doctor_id)=(e.organization_id,e.doctor_id)
    WHERE e.auth_user_id=actor AND e.status='approved' AND coalesce(s.employment_type,'pj')='pj' AND s.status='pending'
      AND nv_master_private.approval_state(s)='pending' AND public.nv_owns_doctor(s.organization_id,s.doctor_id)
    ON CONFLICT DO NOTHING;
  ELSIF review_allowed THEN
    INSERT INTO public.portal_notifications(recipient_id,event_key,message,created_at,notice_kind,notice_org,notice_shift,notice_doctor,notice_request)
    SELECT actor,'review:'||r.id,CASE WHEN r.kind='check_in' THEN 'Revisar entrada' ELSE 'Revisar saída' END,
      r.created_at,'review',org,s.id,s.doctor_id,r.id
    FROM public.attendance_exceptions r JOIN public.shifts s ON s.id=r.shift_id AND s.doctor_id=r.doctor_id
    JOIN public.units u ON u.id=s.unit_id AND u.organization_id=s.organization_id
    WHERE s.organization_id=org AND r.status='pending' AND s.status<>'cancelled'
      AND r.requested_by IS DISTINCT FROM actor
      AND NOT EXISTS (SELECT FROM public.doctor_enrollments e WHERE e.doctor_id=r.doctor_id AND e.auth_user_id=actor)
    ON CONFLICT DO NOTHING;
  END IF;
  IF mark_read IS NOT NULL THEN
    UPDATE public.portal_notifications n SET read_at=now()
    WHERE n.id=mark_read AND n.recipient_id=actor AND n.read_at IS NULL AND
      (n.notice_kind IS NULL OR (n.notice_kind='review' AND review_allowed AND n.notice_org=org)
       OR (org IS NULL AND public.nv_owns_doctor(n.notice_org,n.notice_doctor)));
  END IF;
  RETURN (
    WITH visible AS MATERIALIZED (
      SELECT n.id,n.created_at,n.read_at,n.notice_kind AS kind,
        CASE WHEN n.notice_kind='change' AND coalesce(s.employment_type,'pj')='pj' AND s.status='pending' AND nv_master_private.approval_state(s)='pending'
          THEN n.message||'. Confirme sua alocação' ELSE n.message END AS message,
        s.id AS shift_id,s.date,n.former_day,s.start_time,s.end_time,u.name AS unit,s.sector,
        n.notice_request AS request_id,CASE WHEN n.notice_kind='review' THEN d.name END AS doctor
      FROM public.portal_notifications n
      LEFT JOIN public.shifts s ON s.id=n.notice_shift AND s.organization_id=n.notice_org AND s.doctor_id=n.notice_doctor
      LEFT JOIN public.units u ON u.id=s.unit_id AND u.organization_id=n.notice_org
      LEFT JOIN public.doctors d ON d.id=s.doctor_id AND d.organization_id=n.notice_org
      WHERE n.recipient_id=actor AND (
        (n.notice_kind IS NULL AND (n.event_key NOT LIKE 'reminder:%' OR EXISTS (
          SELECT FROM public.shifts sh WHERE sh.status='confirmed' AND public.nv_owns_doctor(sh.organization_id,sh.doctor_id)
            AND sh.date BETWEEN current_date-2 AND current_date+2 AND public.nv_shift_starts(sh)>now()
            AND n.event_key='reminder:'||sh.id||':'||sh.date||':'||sh.start_time
            AND NOT EXISTS (SELECT FROM public.master_schedule_audit a WHERE a.shift_id=sh.id
              AND a.action='shift_approved' AND a.actor_id=actor
              AND a.created_at>=public.nv_shift_starts(sh)-interval '24 hours'))))
        OR (org IS NULL AND n.notice_kind IN ('confirmation','change','cancel','removed')
          AND public.nv_owns_doctor(n.notice_org,n.notice_doctor)
          AND EXISTS (SELECT FROM public.doctor_enrollments e WHERE e.organization_id=n.notice_org
            AND e.doctor_id=n.notice_doctor AND e.auth_user_id=actor AND e.status='approved')
          AND (n.notice_kind='removed' OR (u.id IS NOT NULL AND s.approval_revision=n.notice_revision
            AND CASE n.notice_kind WHEN 'confirmation' THEN coalesce(s.employment_type,'pj')='pj' AND s.status='pending' AND nv_master_private.approval_state(s)='pending'
              WHEN 'cancel' THEN s.status='cancelled' ELSE s.status<>'cancelled' END)))
        OR (n.notice_kind='review' AND review_allowed AND n.notice_org=org AND u.id IS NOT NULL AND s.status<>'cancelled'
          AND EXISTS (SELECT FROM public.attendance_exceptions r WHERE r.id=n.notice_request AND r.shift_id=s.id
            AND r.doctor_id=s.doctor_id AND r.status='pending' AND r.requested_by IS DISTINCT FROM actor)
          AND NOT EXISTS (SELECT FROM public.doctor_enrollments e WHERE e.doctor_id=s.doctor_id AND e.auth_user_id=actor))
      )
    )
    SELECT jsonb_build_object('unread',count(*) FILTER (WHERE read_at IS NULL),'total',count(*),
      'items',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id),'[]'::jsonb)
        FROM (SELECT * FROM visible ORDER BY created_at DESC,id LIMIT greatest(1,coalesce(take_count,50))) v))
    FROM visible
  );
END $$;

-- The billing lock and protection for assessed/invoiced shifts still run BEFORE
-- writing. Discard only unassessed estimates on conversion, never invoice history.
CREATE OR REPLACE FUNCTION nv_master_private.snapshot_shift_billing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rule public.billing_rates;
BEGIN
 IF NEW.status='cancelled' THEN RETURN NULL; END IF;
 IF NEW.employment_type IN ('clt','concursado') THEN
  IF TG_OP='UPDATE' AND NEW.employment_type IS DISTINCT FROM OLD.employment_type THEN
   DELETE FROM public.shift_billing b WHERE b.shift_id=NEW.id AND b.assessed_at IS NULL;
  END IF;
  RETURN NULL;
 END IF;
 IF TG_OP='UPDATE' AND coalesce(OLD.employment_type,'pj')='pj' THEN
  IF (OLD.date,OLD.start_time,OLD.end_time,OLD.unit_id,OLD.sector_id,OLD.specialty,OLD.type) IS NOT DISTINCT FROM
    (NEW.date,NEW.start_time,NEW.end_time,NEW.unit_id,NEW.sector_id,NEW.specialty,NEW.type) THEN RETURN NULL; END IF;
  IF NOT EXISTS(SELECT FROM public.shift_billing b WHERE b.shift_id=OLD.id) THEN RETURN NULL; END IF;
 END IF;
 rule := nv_master_private.resolve_billing_rate(NEW);
 IF rule.id IS NOT NULL THEN
  PERFORM nv_master_private.store_billing_snapshot(NEW,rule);
 ELSIF TG_OP='UPDATE' THEN
  DELETE FROM public.shift_billing b WHERE b.shift_id=NEW.id;
 END IF;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.nv_assess_shift_billing(target text, worked integer, payable integer, billable integer,
  reason text, rate_id uuid DEFAULT NULL, revenue_override numeric DEFAULT NULL, medical_override numeric DEFAULT NULL,
  reset_assessment boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item public.shifts; prior public.shift_billing; result public.shift_billing; rule public.billing_rates;
BEGIN
 SELECT * INTO item FROM public.shifts s WHERE s.id=target FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Plantão indisponível.' USING ERRCODE='42501'; END IF;
 PERFORM nv_master_private.require_billing(item.organization_id,'billing_manage');
 PERFORM nv_master_private.lock_billing_month(item.organization_id,nv_master_private.billing_month(item.date),true);
 reason := btrim(reason);
 IF coalesce(length(reason),0) NOT BETWEEN 3 AND 1000 THEN
  RAISE EXCEPTION 'Informe a justificativa da apuração.' USING ERRCODE='22023';
 END IF;
 IF item.employment_type IN ('clt','concursado') AND reset_assessment IS NOT TRUE THEN
  RAISE EXCEPTION 'Plantões CLT e Prefeitura são apenas para cobertura e não geram cobrança.' USING ERRCODE='22023';
 END IF;
 IF item.doctor_id IS NULL OR item.status='cancelled' OR public.nv_shift_ends(item)>statement_timestamp()
   OR EXISTS(SELECT FROM public.billing_invoice_lines l WHERE l.shift_id=target) THEN
  RAISE EXCEPTION 'A apuração exige um plantão encerrado, alocado e disponível para faturar.' USING ERRCODE='22023';
 END IF;
 SELECT * INTO prior FROM public.shift_billing b WHERE b.shift_id=target;
 IF reset_assessment THEN
  UPDATE public.shift_billing SET worked_minutes=NULL,payable_minutes=NULL,billable_minutes=NULL,assessed_at=NULL WHERE shift_id=target RETURNING * INTO result;
 ELSE
  IF (worked BETWEEN 0 AND 2880 AND payable BETWEEN 0 AND 2880 AND billable BETWEEN 0 AND 2880) IS NOT TRUE THEN
   RAISE EXCEPTION 'Informe os minutos realizados, remuneráveis e faturáveis.' USING ERRCODE='22023';
  END IF;
  IF prior.shift_id IS NULL THEN
   SELECT * INTO rule FROM public.billing_rates r WHERE r.id=rate_id AND r.organization_id=item.organization_id;
   IF NOT FOUND OR rule.id IS DISTINCT FROM (nv_master_private.resolve_billing_rate(item)).id THEN
    RAISE EXCEPTION 'Confirme a regra contratual vigente para regularizar o plantão.' USING ERRCODE='22023';
   END IF;
   PERFORM nv_master_private.store_billing_snapshot(item,rule);
  END IF;
  IF revenue_override IS NOT NULL OR medical_override IS NOT NULL THEN
   PERFORM nv_master_private.require_billing(item.organization_id,'rates_edit');
   IF coalesce(revenue_override,0) NOT BETWEEN 0 AND 99999999.9999
     OR coalesce(medical_override,0) NOT BETWEEN 0 AND 99999999.9999 THEN
    RAISE EXCEPTION 'Confira os valores excepcionais por hora.' USING ERRCODE='22023';
   END IF;
  END IF;
  UPDATE public.shift_billing SET worked_minutes=worked,payable_minutes=payable,billable_minutes=billable,
   assessed_at=clock_timestamp(),revenue_rate=coalesce(revenue_override,revenue_rate),medical_rate=coalesce(medical_override,medical_rate)
  WHERE shift_id=target RETURNING * INTO result;
 END IF;
 IF result.shift_id IS NOT NULL THEN
  PERFORM nv_master_private.billing_log(item.organization_id,'shift',target,CASE WHEN reset_assessment THEN 'reopened' ELSE 'assessed' END,
    CASE WHEN prior.shift_id IS NOT NULL THEN to_jsonb(prior) END,to_jsonb(result),reason);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.nv_consolidate_billing(org text, month date, shift_ids text[], due_on date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item record; invoice public.billing_invoices; tally integer:=0;
BEGIN
 PERFORM nv_master_private.require_billing(org,'billing_manage');
 IF month IS NULL OR extract(day FROM month)<>1 OR due_on IS NULL OR due_on<month OR due_on>month+interval '2 years'
   OR coalesce(cardinality(shift_ids),0) NOT BETWEEN 1 AND 5000 THEN
  RAISE EXCEPTION 'Confira a competência, os plantões e o vencimento.' USING ERRCODE='22023';
 END IF;
 PERFORM nv_master_private.lock_billing_month(org,month,true);
 INSERT INTO public.billing_periods(organization_id,month) VALUES(org,month) ON CONFLICT DO NOTHING;
 FOR item IN SELECT s.id,s.unit_id,s.sector_id,b.contract_id,b.billable_minutes,b.payable_minutes,b.revenue_rate,b.medical_rate
   FROM public.shifts s JOIN public.shift_billing b ON b.shift_id=s.id
   WHERE s.organization_id=org AND coalesce(s.employment_type,'pj')='pj' AND s.id=ANY(shift_ids) AND s.status<>'cancelled' AND s.doctor_id IS NOT NULL
     AND s.date>=month AND s.date<month+interval '1 month' AND b.assessed_at IS NOT NULL
   ORDER BY s.id
 LOOP
  SELECT i.* INTO invoice FROM public.billing_invoices i WHERE i.organization_id=org AND i.month=nv_consolidate_billing.month
    AND (i.contract_id,i.unit_id,i.sector_id) IS NOT DISTINCT FROM (item.contract_id,item.unit_id,item.sector_id);
  IF FOUND THEN
   IF invoice.issued_on IS NOT NULL OR invoice.due_on<>due_on THEN
    RAISE EXCEPTION 'O grupo já foi faturado ou tem outro vencimento.' USING ERRCODE='22023';
   END IF;
  ELSE
   INSERT INTO public.billing_invoices(organization_id,month,contract_id,unit_id,sector_id,due_on)
   VALUES(org,month,item.contract_id,item.unit_id,item.sector_id,due_on) RETURNING * INTO invoice;
  END IF;
  INSERT INTO public.billing_invoice_lines(shift_id,invoice_id,billable_minutes,payable_minutes,revenue,medical_cost)
  VALUES(item.id,invoice.id,item.billable_minutes,item.payable_minutes,
    nv_master_private.hour_value(item.billable_minutes,item.revenue_rate),nv_master_private.hour_value(item.payable_minutes,item.medical_rate));
  PERFORM nv_master_private.billing_log(org,'invoice',invoice.id::text,'shift_consolidated',NULL,jsonb_build_object('shift_id',item.id),NULL);
  tally:=tally+1;
 END LOOP;
 IF tally<>cardinality(shift_ids) THEN
  RAISE EXCEPTION 'Há plantões fora da competência ou sem apuração.' USING ERRCODE='22023';
 END IF;
 RETURN tally;
EXCEPTION WHEN unique_violation THEN
 RAISE EXCEPTION 'Um dos plantões já foi consolidado.' USING ERRCODE='22023';
END $$;

CREATE OR REPLACE FUNCTION public.nv_close_billing_period(org text, month date, reopening boolean, reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE previous public.billing_periods; result public.billing_periods;
BEGIN
 PERFORM nv_master_private.require_billing(org,CASE WHEN reopening THEN 'period_reopen' ELSE 'period_close' END);
 reason:=btrim(reason);
 IF month IS NULL OR extract(day FROM month)<>1 OR reopening IS NULL OR coalesce(length(reason),0) NOT BETWEEN 3 AND 1000 THEN
  RAISE EXCEPTION 'Informe uma competência e a justificativa.' USING ERRCODE='22023';
 END IF;
 IF NOT reopening AND month>=nv_master_private.billing_month((statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date) THEN
  RAISE EXCEPTION 'A competência precisa ter terminado para ser fechada.' USING ERRCODE='22023';
 END IF;
 PERFORM nv_master_private.lock_billing_month(org,month,false);
 SELECT * INTO previous FROM public.billing_periods p WHERE p.organization_id=org AND p.month=nv_close_billing_period.month FOR UPDATE;
 IF reopening AND previous.closed_at IS NULL THEN RAISE EXCEPTION 'Esta competência está aberta.' USING ERRCODE='22023'; END IF;
 IF NOT reopening AND previous.closed_at IS NOT NULL THEN RETURN; END IF;
 IF NOT reopening AND EXISTS(SELECT FROM public.shifts s LEFT JOIN public.billing_invoice_lines l ON l.shift_id=s.id
   LEFT JOIN public.billing_invoices i ON i.id=l.invoice_id
   WHERE s.organization_id=org AND s.date>=nv_close_billing_period.month AND s.date<nv_close_billing_period.month+interval '1 month'
    AND s.doctor_id IS NOT NULL AND s.status<>'cancelled' AND (coalesce(s.employment_type,'pj')='pj' OR l.shift_id IS NOT NULL) AND i.issued_on IS NULL) THEN
  RAISE EXCEPTION 'Há plantões alocados sem faturamento emitido nesta competência.' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.billing_periods(organization_id,month,closed_at) VALUES(org,month,CASE WHEN NOT reopening THEN clock_timestamp() END)
 ON CONFLICT ON CONSTRAINT billing_periods_pkey DO UPDATE SET closed_at=EXCLUDED.closed_at RETURNING * INTO result;
 PERFORM nv_master_private.billing_log(org,'period',month::text,CASE WHEN reopening THEN 'reopened' ELSE 'closed' END,to_jsonb(previous),to_jsonb(result),reason);
END $$;

CREATE OR REPLACE FUNCTION public.nv_billing_period_work(org text, month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM nv_master_private.require_billing(org,'billing_view');
 IF month IS NULL OR extract(day FROM month)<>1 THEN RAISE EXCEPTION 'Confira a competência.' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object(
  'closed_at',(SELECT p.closed_at FROM public.billing_periods p WHERE p.organization_id=org AND p.month=nv_billing_period_work.month),
  'invoices',(SELECT coalesce(jsonb_agg(to_jsonb(i)||to_jsonb(t) ORDER BY i.due_on,i.id),'[]')
    FROM public.billing_invoices i CROSS JOIN LATERAL nv_master_private.invoice_totals(i.id) t
    WHERE i.organization_id=org AND i.month=nv_billing_period_work.month),
  'shifts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'date',s.date,'start_time',s.start_time,'end_time',s.end_time,
    'unit_id',s.unit_id,'sector_id',s.sector_id,'specialty',s.specialty,'doctor',d.name,'doctor_id',s.doctor_id,
    'ended',public.nv_shift_ends(s)<=statement_timestamp(),'contract_id',b.contract_id,
    'planned_minutes',coalesce(b.planned_minutes,nv_master_private.shift_planned_minutes(s)),'worked_minutes',b.worked_minutes,
    'payable_minutes',b.payable_minutes,'billable_minutes',b.billable_minutes,'assessed_at',b.assessed_at,'invoice_id',l.invoice_id,
    'expected_revenue',nv_master_private.hour_value(b.planned_minutes,b.revenue_rate),
    'assessed_revenue',nv_master_private.hour_value(b.billable_minutes,b.revenue_rate),
    'medical_cost',nv_master_private.hour_value(b.payable_minutes,b.medical_rate),
    'suggested_rate',CASE WHEN b.shift_id IS NULL AND public.nv_can_action(org,'financeiro','rates_view') THEN (nv_master_private.resolve_billing_rate(s)).id END)
    ORDER BY s.date,s.start_time,s.id),'[]') FROM public.shifts s
   JOIN public.doctors d ON d.id=s.doctor_id LEFT JOIN public.shift_billing b ON b.shift_id=s.id
   LEFT JOIN public.billing_invoice_lines l ON l.shift_id=s.id
   WHERE (coalesce(s.employment_type,'pj')='pj' OR b.assessed_at IS NOT NULL OR l.shift_id IS NOT NULL)
     AND s.organization_id=org AND s.status<>'cancelled' AND s.date>=month AND s.date<month+interval '1 month'));
END $$;

-- The single-segment employment editor must not replay stale form data.
CREATE OR REPLACE FUNCTION public.nv_save_operational_shifts(records jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE entry jsonb; expected jsonb; prior public.shifts;
BEGIN
 IF EXISTS(SELECT FROM jsonb_array_elements(records) r WHERE nullif(r->'cash_payment','null') IS NOT NULL) THEN
   RAISE EXCEPTION 'Confirme o pagamento na ficha após a liberação.' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(records)=1 AND (records->0) ? 'employment_review' THEN
   entry := records->0;
   expected := entry->'employment_review';
   SELECT * INTO prior FROM public.shifts s
   WHERE s.id=entry->>'id' AND s.organization_id=entry->>'organization_id'
     AND public.nv_org_access(s.organization_id) AND public.nv_can_action(s.organization_id,'escala','edit')
   FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Plantão indisponível.' USING ERRCODE='42501'; END IF;
   IF prior.approval_revision IS DISTINCT FROM (expected->>'revision')::integer
     OR prior.employment_type IS DISTINCT FROM expected->>'employment_type'
     OR prior.employer_name IS DISTINCT FROM expected->>'employer_name'
     OR prior.doctor_id IS DISTINCT FROM entry->>'doctor_id'
     OR prior.status IS DISTINCT FROM entry->>'status'
     OR prior.date IS DISTINCT FROM (entry->>'date')::date
     OR prior.start_time IS DISTINCT FROM entry->>'start_time' OR prior.end_time IS DISTINCT FROM entry->>'end_time'
     OR prior.unit_id IS DISTINCT FROM entry->>'unit_id' OR prior.sector_id IS DISTINCT FROM entry->>'sector_id'
     OR prior.specialty IS DISTINCT FROM entry->>'specialty' THEN
     RAISE EXCEPTION 'O plantão mudou. Reabra a ficha antes de alterar o vínculo.' USING ERRCODE='40001';
   END IF;
   IF prior.employment_type='pj' AND entry->>'employment_type' IN ('clt','concursado')
     AND NOT public.nv_shift_has_settlement(prior)
     AND (prior.payment_agreement IS NOT NULL OR coalesce(prior.payment_amount,0)<>0 OR prior.payment_note IS NOT NULL)
     AND (expected->>'close_agreement' IS DISTINCT FROM 'true'
       OR expected->>'agreement_at' IS DISTINCT FROM prior.payment_agreement->>'changed_at') THEN
     RAISE EXCEPTION 'Há um acordo financeiro neste plantão. Revise o acordo antes de mudar o vínculo.' USING ERRCODE='22023';
   END IF;
   records := jsonb_build_array(entry || jsonb_build_object('notes',prior.notes,'type',prior.type,
     'coverage_mode',prior.coverage_mode,'coverage_reason',prior.coverage_reason));
 END IF;
 RETURN public.nv_save_operational_shifts_with_reason(records);
END $$;

CREATE OR REPLACE FUNCTION nv_master_private.sync_coverage_shift()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.coverage_post_id IS NULL THEN RETURN NULL; END IF;
  IF NEW.status='open' AND NEW.doctor_id IS NULL AND (TG_OP='INSERT' OR OLD.doctor_id IS NOT NULL) THEN
    INSERT INTO public.master_coverage_publication(shift_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  IF EXISTS (SELECT FROM nv_master_private.coverage_write c
    WHERE c.transaction_id=txid_current() AND c.shift_id=NEW.id AND c.generated) THEN
    INSERT INTO public.master_schedule_audit(organization_id,entity_id,shift_id,action,actor_id,unit_id,sector_id,shift_date,origin,previous,next)
    VALUES(NEW.organization_id,NEW.coverage_post_id,NEW.id,
      CASE WHEN TG_OP='INSERT' THEN 'coverage_gap_created' ELSE 'coverage_gap_retired' END,
      public.nv_session_actor(),NEW.unit_id,NEW.sector_id,NEW.date,'database',
      CASE WHEN TG_OP='UPDATE' THEN nv_master_private.schedule_snapshot('shift',to_jsonb(OLD)) END,
      nv_master_private.schedule_snapshot('shift',to_jsonb(NEW)));
  ELSIF (TG_OP='INSERT' OR (NEW.coverage_post_id,NEW.doctor_id,NEW.status='cancelled',NEW.date,NEW.start_time,NEW.end_time)
      IS DISTINCT FROM (OLD.coverage_post_id,OLD.doctor_id,OLD.status='cancelled',OLD.date,OLD.start_time,OLD.end_time))
    AND NOT EXISTS (SELECT FROM nv_master_private.coverage_batch b
      WHERE b.transaction_id=txid_current() AND b.post_id=NEW.coverage_post_id) THEN
    PERFORM nv_master_private.reconcile_coverage(NEW.coverage_post_id);
  ELSIF TG_OP='UPDATE' AND (NEW.employment_type,NEW.employer_name) IS DISTINCT FROM (OLD.employment_type,OLD.employer_name)
    AND NOT EXISTS (SELECT FROM nv_master_private.coverage_batch b
      WHERE b.transaction_id=txid_current() AND b.post_id=NEW.coverage_post_id) THEN
    -- Invalidate stale editors without regenerating the adjacent intervals.
    UPDATE public.shift_coverage_posts SET revision=revision+1 WHERE id=NEW.coverage_post_id;
  END IF;
  RETURN NULL;
END $$;

COMMIT;

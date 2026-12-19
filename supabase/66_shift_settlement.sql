-- One obligation per PJ assignment. Keep the historical 'paid' flag as a
-- write lock for any net payment, including partial ones.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.nv_permission_actions()
RETURNS TABLE(module text,action text) LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT * FROM public.nv_permission_actions_before_billing()
 UNION ALL SELECT 'financeiro',unnest(ARRAY['rates_view','rates_edit','billing_view','billing_manage',
  'receipt','adjustment','period_close','period_reopen','export','shift_terms','shift_confirm',
  'shift_advance','shift_batch','shift_reverse','shift_adjust']);
$$;
ALTER FUNCTION public.nv_role_action(text,text,text,text) RENAME TO nv_role_before_settlement;
CREATE FUNCTION public.nv_role_action(account_type text,account_role text,module text,action text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN module='financeiro' AND action IN ('shift_advance','shift_batch') THEN false
 WHEN module='financeiro' AND action IN ('shift_confirm','shift_terms') THEN
   public.nv_role_before_settlement(account_type,account_role,module,'edit')
 WHEN module='financeiro' AND action IN ('shift_reverse','shift_adjust') THEN
   public.nv_role_before_settlement(account_type,account_role,module,'edit')
   AND public.nv_role_before_settlement(account_type,account_role,'configuracoes','edit')
 ELSE public.nv_role_before_settlement(account_type,account_role,module,action) END;
$$;
REVOKE ALL ON FUNCTION public.nv_role_action(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE INDEX nv_shift_competence ON public.shifts(organization_id,doctor_id,payment_frequency,date)
 WHERE employment_type='pj' AND status<>'cancelled';
CREATE INDEX nv_shift_advance_history ON public.shift_payment_history(shift_id,id DESC)
 WHERE next ? 'advance';
CREATE INDEX nv_shift_checkout_review ON public.attendance_exceptions(shift_id,doctor_id)
 WHERE kind='check_out' AND source='gps' AND status IN ('pending','rejected');

-- Authorization belongs to the exact allocation and terms, not to a reusable post.
CREATE FUNCTION nv_master_private.advance_key(s public.shifts) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT md5(jsonb_build_array(s.organization_id,s.id,s.doctor_id,s.unit_id,s.sector_id,s.date,
   s.start_time,s.end_time,s.approval_revision,s.payment_frequency,s.payment_amount,s.payment_agreement)::text);
$$;

CREATE FUNCTION nv_master_private.settlement(s public.shifts) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date;
  ended boolean := public.nv_shift_ends(s)<=statement_timestamp();
  approved boolean := nv_master_private.approval_state(s)<>'pending';
  net numeric := coalesce(s.paid_amount,CASE WHEN s.payment_status='paid' AND s.paid_at IS NOT NULL THEN s.payment_amount END,0);
  due numeric := greatest(s.payment_amount-net,0);
  advance boolean;
  review boolean;
  blocked boolean;
  released boolean;
  state text;
  receipt boolean;
  ledger numeric;
  last_entry timestamptz;
BEGIN
 IF s.employment_type IS DISTINCT FROM 'pj' OR s.doctor_id IS NULL THEN RETURN NULL; END IF;
 SELECT sum(m.amount),max(m.created_at),bool_or(m.receipt_path IS NOT NULL) INTO ledger,last_entry,receipt
 FROM public.shift_payment_movements m WHERE m.shift_id=s.id;
 review := (s.payment_status='paid' AND (net<=0 OR s.paid_at IS NULL))
    OR net>coalesce(s.payment_amount,0) OR (ledger IS NOT NULL AND ledger<>net)
    OR (s.payment_status IS DISTINCT FROM 'paid' AND (net<>0 OR s.paid_at IS NOT NULL));
 advance := EXISTS(SELECT FROM public.shift_payment_history h WHERE h.shift_id=s.id
   AND h.organization_id=s.organization_id AND h.next ? 'advance' AND h.next->>'advance'=nv_master_private.advance_key(s));
 blocked := EXISTS(SELECT FROM public.attendance_exceptions e WHERE e.shift_id=s.id AND e.doctor_id=s.doctor_id
    AND e.kind='check_out' AND e.source='gps' AND e.status IN ('pending','rejected'))
   AND NOT EXISTS(SELECT FROM public.shift_attendance a WHERE a.shift_id=s.id AND a.doctor_id=s.doctor_id
    AND a.kind='check_out' AND a.result IN ('gps_confirmed','manual_approved'));
 released := coalesce(NOT review AND NOT blocked AND s.status<>'cancelled' AND due>0 AND
    ((advance AND s.payment_frequency='on_delivery') OR (approved AND ended AND
     (s.payment_frequency='on_delivery' OR s.payment_due_date<=today))),false);
 state := CASE WHEN s.status='cancelled' THEN 'cancelled'
    WHEN review THEN 'pending' WHEN net>0 AND due=0 THEN 'paid'
    WHEN net>0 THEN 'partial' WHEN NOT released THEN 'pending'
    WHEN s.payment_due_date<today THEN 'overdue' ELSE 'scheduled' END;
 RETURN jsonb_build_object('state',state,'released',released,'balance',due,'paid',net,
    'advance',advance,'receipt',coalesce(receipt,false),'review',review,
    'late',coalesce(released AND s.payment_due_date<today,false),
    'canAdvance',coalesce(NOT ended AND NOT advance AND NOT blocked AND NOT review AND due>0
      AND s.payment_frequency='on_delivery' AND s.status<>'cancelled',false),
    'reason',CASE WHEN review THEN 'Revisar histórico financeiro' WHEN s.payment_amount IS NULL THEN 'Sem valor definido'
      WHEN due=0 OR released OR s.status='cancelled' THEN NULL WHEN blocked THEN 'Presença em análise'
      WHEN NOT ended THEN 'Aguarda término do horário' WHEN NOT approved THEN 'Aguarda aprovação'
      WHEN s.payment_due_date IS NULL THEN 'Configure o vencimento' ELSE 'Aguarda vencimento' END,
    'version',md5(jsonb_build_array(nv_master_private.advance_key(s),s.status,s.payment_due_date,
      net,extract(epoch FROM last_entry),advance)::text));
END $$;
REVOKE ALL ON FUNCTION nv_master_private.advance_key(public.shifts),nv_master_private.settlement(public.shifts)
 FROM PUBLIC,anon,authenticated,service_role;
-- Private schema is not exposed. The security-barrier view masks the projection.
GRANT EXECUTE ON FUNCTION nv_master_private.settlement(public.shifts) TO authenticated;
CREATE OR REPLACE FUNCTION public.nv_payment_state(shift public.shifts) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT nv_master_private.settlement(shift)->>'state';
$$;
REVOKE ALL ON FUNCTION public.nv_payment_state(public.shifts) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.nv_authorize_shift_advance(target text, expected text, reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.shifts; info jsonb; snapshot jsonb;
BEGIN
 SELECT * INTO s FROM public.shifts WHERE id=target AND public.nv_can_action(organization_id,'financeiro','shift_advance') FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.user_accounts u WHERE u.auth_user_id=public.nv_session_actor()
    AND u.status='active' AND u.organization_id=s.organization_id AND u.role IN ('Diretor','Coordenador de Escalas')) THEN
   RAISE EXCEPTION 'Sem permissão para antecipar.' USING ERRCODE='42501';
 END IF;
 info := nv_master_private.settlement(s);
 IF (info->>'canAdvance')::boolean IS NOT TRUE OR expected IS DISTINCT FROM info->>'version'
    OR coalesce(length(btrim(reason)),0) NOT BETWEEN 3 AND 1000 THEN
   RAISE EXCEPTION 'Confira a justificativa e a disponibilidade para antecipação.' USING ERRCODE='22023';
 END IF;
 snapshot := public.nv_payment_snapshot(s);
 INSERT INTO public.shift_payment_history(organization_id,shift_id,actor_id,previous,next)
 VALUES(s.organization_id,s.id,public.nv_session_actor(),snapshot,snapshot ||
   jsonb_build_object('advance',nv_master_private.advance_key(s),'reason',btrim(reason),'doctor_id',s.doctor_id));
END $$;

-- Only this entry point can invoke the original movement writer. The same
-- locked rows and version checks are used for single and monthly settlements.
REVOKE ALL ON FUNCTION public.nv_save_shift_payment(text,numeric,text,text,numeric,date,text),
 public.nv_update_shift_payment(text,text),public.nv_register_shift_payment(text,uuid,numeric,date,text,text,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.nv_save_operational_shifts(records jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM jsonb_array_elements(records) r WHERE nullif(r->'cash_payment','null') IS NOT NULL) THEN
   RAISE EXCEPTION 'Confirme o pagamento na ficha após a liberação.' USING ERRCODE='22023';
 END IF;
 RETURN public.nv_save_operational_shifts_with_reason(records);
END $$;

CREATE FUNCTION public.nv_settle_shifts(entries jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE entry jsonb; s public.shifts; info jsonb; org text; doctor text; competence date;
 req uuid; reversal uuid; batch boolean; result jsonb := '[]'; updated jsonb;
BEGIN
 IF jsonb_typeof(entries) IS DISTINCT FROM 'array' OR jsonb_array_length(entries) NOT BETWEEN 1 AND 100
   OR (SELECT count(DISTINCT value->>'target') FROM jsonb_array_elements(entries))<>jsonb_array_length(entries) THEN
   RAISE EXCEPTION 'Selecione de 1 a 100 plantões distintos.' USING ERRCODE='22023';
 END IF;
 batch := jsonb_array_length(entries)>1;
 FOR entry IN SELECT value FROM jsonb_array_elements(entries) ORDER BY value->>'target' LOOP
   req := (entry->>'id')::uuid;
   reversal := (entry->>'reverse_id')::uuid;
   SELECT * INTO s FROM public.shifts WHERE id=entry->>'target' AND public.nv_can_finance(organization_id) FOR UPDATE;
   IF NOT FOUND OR NOT public.nv_can_action(s.organization_id,'financeiro',
       CASE WHEN reversal IS NULL THEN 'shift_confirm' ELSE 'shift_reverse' END)
     OR (batch AND (reversal IS NOT NULL OR NOT public.nv_can_action(s.organization_id,'financeiro','shift_batch'))) THEN
     RAISE EXCEPTION 'Pagamento indisponível.' USING ERRCODE='42501';
   END IF;
   IF org IS NULL THEN org:=s.organization_id; doctor:=s.doctor_id; competence:=date_trunc('month',s.date); END IF;
   IF batch AND (s.organization_id,s.doctor_id,s.payment_frequency,date_trunc('month',s.date)::date)
      IS DISTINCT FROM (org,doctor,'monthly'::text,competence) THEN
     RAISE EXCEPTION 'Confira o médico e a competência do lote.' USING ERRCODE='22023';
   END IF;
   IF reversal IS NULL AND NOT EXISTS(SELECT FROM public.shift_payment_movements m WHERE m.id=req AND m.shift_id=s.id) THEN
     info:=nv_master_private.settlement(s);
     IF (info->>'released')::boolean IS NOT TRUE OR info->>'version' IS DISTINCT FROM entry->>'version' THEN
       RAISE EXCEPTION 'Saldo alterado ou pagamento indisponível. Atualize a ficha.' USING ERRCODE='22023';
     END IF;
   END IF;
   updated:=public.nv_register_shift_payment(s.id,req,(entry->>'amount')::numeric,(entry->>'paid_on')::date,
     entry->>'method',entry->>'note',entry->>'receipt',reversal);
   result:=result||jsonb_build_array(updated);
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.nv_authorize_shift_advance(text,text,text),public.nv_settle_shifts(jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.nv_authorize_shift_advance(text,text,text),public.nv_settle_shifts(jsonb) TO authenticated;

-- Defense in depth for all other writers (including older clients).
CREATE FUNCTION nv_master_private.guard_settlement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF public.nv_shift_has_settlement(NEW) THEN RAISE EXCEPTION 'Registre a baixa após criar o plantão.'; END IF;
 ELSE
   IF (NEW.payment_status,NEW.paid_amount,NEW.paid_at) IS DISTINCT FROM (OLD.payment_status,OLD.paid_amount,OLD.paid_at)
      AND NOT EXISTS(SELECT FROM nv_master_private.payment_movement_context WHERE transaction_id=txid_current() AND shift_id=OLD.id)
      AND NOT (OLD.payment_status='paid' AND NEW.payment_status='paid' AND OLD.paid_at IS NOT DISTINCT FROM NEW.paid_at
        AND NEW.paid_amount=coalesce(OLD.paid_amount,OLD.payment_amount) AND NEW.payment_agreement->>'kind'='paid_adjustment') IS TRUE THEN
      RAISE EXCEPTION 'Use uma movimentação financeira.' USING ERRCODE='42501';
   END IF;
   IF public.nv_shift_has_settlement(OLD) AND NEW.payment_amount IS DISTINCT FROM OLD.payment_amount
      AND (NOT public.nv_can_action(OLD.organization_id,'financeiro','shift_adjust')
        OR NEW.payment_amount<coalesce(OLD.paid_amount,OLD.payment_amount)) THEN
      RAISE EXCEPTION 'Confira o acesso de ajuste e estorne o excedente antes de reduzir o valor.' USING ERRCODE='42501';
   END IF;
 END IF;
 IF auth.uid() IS NOT NULL AND NEW.payment_agreement IS DISTINCT FROM OLD.payment_agreement
    AND NEW.payment_agreement IS NOT NULL AND NEW.payment_frequency IS DISTINCT FROM OLD.payment_frequency
    AND public.nv_can_finance(NEW.organization_id)
    AND NOT public.nv_can_action(NEW.organization_id,'financeiro','shift_terms') THEN
    RAISE EXCEPTION 'Sem permissão para alterar a modalidade.' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION nv_master_private.guard_settlement() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_nv_guard_settlement BEFORE INSERT OR UPDATE ON public.shifts
 FOR EACH ROW EXECUTE FUNCTION nv_master_private.guard_settlement();
CREATE TRIGGER nv_staff_advance AFTER INSERT ON public.shift_payment_history
 FOR EACH ROW WHEN (NEW.next ? 'advance') EXECUTE FUNCTION nv_master_private.notify_staff_change('schedule');

CREATE OR REPLACE VIEW public.nv_staff_shifts WITH (security_barrier = true) AS
WITH organization_access AS MATERIALIZED (
  SELECT o.id,public.nv_can_action(o.id,'escala','view') AS can_view_schedule,
    public.nv_can_read_finance(o.id) AS can_read_finance FROM public.organizations o
)
SELECT s.id,s.organization_id,s.doctor_id,s.unit_id,s.sector_id,s.sector,s.specialty,s.date,
  s.start_time,s.end_time,s.type,s.status,s.notes,s.employment_type,s.employer_name,s.coverage_mode,s.coverage_reason,
  CASE WHEN access.can_read_finance THEN s.payment_amount END payment_amount,
  CASE WHEN access.can_read_finance THEN s.payment_frequency END payment_frequency,
  CASE WHEN access.can_read_finance THEN s.payment_status END payment_status,
  CASE WHEN access.can_read_finance THEN s.paid_at END paid_at,
  CASE WHEN access.can_read_finance THEN s.paid_amount END paid_amount,
  CASE WHEN access.can_read_finance THEN s.payment_due_date END payment_due_date,
  CASE WHEN access.can_read_finance THEN s.payment_note END payment_note,
  CASE WHEN access.can_read_finance THEN s.payment_agreement END payment_agreement,
  nv_master_private.approval_state(s) approval_source,s.approval_revision,public.nv_shift_ends(s) approval_ended_at,
  CASE WHEN post.id IS NOT NULL THEN jsonb_build_object(
    'id',post.id,'date',post.operational_date,'startTime',post.start_time,'endTime',post.end_time,
    'startsAt',post.starts_at,'endsAt',post.ends_at,'timeZone',post.time_zone,'capacity',post.capacity,'revision',post.revision,
    'segmentStartsAt',public.nv_shift_starts(s),'segmentEndsAt',public.nv_shift_ends(s),
    'segmentDate',s.date,'segmentStartTime',s.start_time,'segmentEndTime',s.end_time,
    'published',coalesce(publication.enabled,true),'cancelled',post.cancelled_at IS NOT NULL) END AS coverage_post,
  s.shift_time_zone,public.nv_shift_starts(s) approval_started_at,
  CASE WHEN s.status='open' AND s.doctor_id IS NULL THEN
    coalesce(publication.enabled,true) AND s.payment_status IS DISTINCT FROM 'paid' AND post.cancelled_at IS NULL
  END vacancy_eligible,
  CASE WHEN access.can_read_finance THEN nv_master_private.settlement(s) END AS settlement
FROM public.shifts s JOIN organization_access access ON access.id = s.organization_id
LEFT JOIN public.shift_coverage_posts post ON post.id=s.coverage_post_id AND post.organization_id=s.organization_id
LEFT JOIN public.master_coverage_publication publication ON publication.shift_id=s.id
WHERE access.can_view_schedule OR access.can_read_finance;

CREATE OR REPLACE FUNCTION public.nv_report_filtered_shifts(org text, from_date date, to_date date, filters jsonb, financial_only boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  finance boolean := public.nv_can_read_finance(org);
  attendance boolean := public.nv_coordinator(org);
  company text;
  wanted_unit text := filters->>'unit';
  wanted_sector text := filters->>'sector';
  wanted_doctor text := filters->>'doctor';
  wanted_specialty text := filters->>'specialty';
  wanted_state text := filters->>'state';
  wanted_presence text := filters->>'presence';
  wanted_payment text := filters->>'payment';
  wanted_frequency text := filters->>'frequency';
  wanted_period text := filters->>'period';
  wanted_employment text := filters->>'employment';
  wanted_shift text := filters->>'shift_id';
  start_hour time;
  end_hour time;
  due_from date;
  due_to date;
  paid_from date;
  paid_to date;
BEGIN
  SELECT name INTO company FROM public.organizations WHERE id = org;
  IF company IS NULL OR (CASE WHEN financial_only THEN finance ELSE public.nv_can_report(org) END) IS NOT TRUE
    OR (NOT finance AND filters ?| ARRAY['payment','frequency','due_from','due_to','paid_from','paid_to'])
    OR (NOT attendance AND wanted_presence IS NOT NULL) THEN
    RAISE EXCEPTION 'Relatório indisponível para este acesso ou filtro.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(filters) IS DISTINCT FROM 'object' OR from_date IS NULL OR to_date IS NULL OR from_date > to_date
    OR (NOT financial_only AND to_date - from_date > 365)
    OR EXISTS (SELECT 1 FROM jsonb_each_text(filters) entry WHERE length(entry.value) > 150)
    OR (wanted_state IS NOT NULL AND wanted_state NOT IN ('active','open','uncovered','unavailable','exchange','confirmed','pending','completed','cancelled'))
    OR (wanted_presence IS NOT NULL AND wanted_presence NOT IN ('pending','checked_in','checked_out'))
    OR (wanted_payment IS NOT NULL AND wanted_payment NOT IN ('pending','scheduled','overdue','unpaid','paid','partial','cancelled','unassigned'))
    OR (wanted_frequency IS NOT NULL AND wanted_frequency NOT IN ('monthly','on_delivery'))
    OR (wanted_employment IS NOT NULL AND wanted_employment NOT IN ('pj','clt','concursado','undefined'))
    OR (wanted_period IS NOT NULL AND wanted_period NOT IN ('day','night'))
    OR EXISTS (SELECT 1 FROM jsonb_each_text(filters) entry WHERE
      (entry.key IN ('start_hour','end_hour') AND entry.value !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
      OR (entry.key IN ('due_from','due_to','paid_from','paid_to') AND entry.value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')) THEN
    RAISE EXCEPTION 'Confira o período e os filtros do relatório.' USING ERRCODE = '22023';
  END IF;
  start_hour := (filters->>'start_hour')::time;
  end_hour := (filters->>'end_hour')::time;
  due_from := (filters->>'due_from')::date;
  due_to := (filters->>'due_to')::date;
  paid_from := (filters->>'paid_from')::date;
  paid_to := (filters->>'paid_to')::date;
  IF due_from > due_to OR paid_from > paid_to THEN
    RAISE EXCEPTION 'Confira a ordem das datas de vencimento e pagamento.' USING ERRCODE = '22023';
  END IF;

  RETURN (
    SELECT jsonb_build_object('organization',company,'finance',finance,'attendance',attendance,
      'rows',coalesce(jsonb_agg(item ORDER BY item->>'date',item->>'start_time',item->>'id'),'[]'::jsonb))
    FROM (
      SELECT jsonb_build_object('id',s.id,'organization',company,'unit',u.name,'unit_id',u.id,'sector',s.sector,
        'doctor',d.name,'doctor_id',d.id,'employment',s.employment_type,'specialty',s.specialty,'date',s.date,'coverage_post_id',s.coverage_post_id,'coverage_date',post.operational_date,
        'segment_minutes',CASE WHEN s.coverage_post_id IS NOT NULL THEN nv_master_private.shift_planned_minutes(s) END,'start_time',s.start_time,'end_time',s.end_time,
        'period',stats.period,'status',stats.state,'presence',CASE WHEN attendance THEN stats.presence END,
        'check_in',CASE WHEN attendance THEN ci.recorded_at END,'check_out',CASE WHEN attendance THEN co.recorded_at END)
        || CASE WHEN finance AND s.employment_type = 'pj' AND (s.doctor_id IS NOT NULL OR s.payment_agreement IS NOT NULL) THEN jsonb_build_object(
          'released',projection.info->'released','advance',projection.info->'advance','review',projection.info->'review',
          'payment',stats.payment,'frequency',s.payment_frequency,'agreed',s.payment_amount,'due',CASE WHEN s.doctor_id IS NOT NULL THEN s.payment_due_date END,
          'paid_on',stats.paid_on,'paid_amount',CASE WHEN s.payment_status = 'paid' THEN (projection.info->>'paid')::numeric END,
          'balance',CASE WHEN s.doctor_id IS NULL OR s.payment_amount IS NULL THEN NULL WHEN s.status = 'cancelled' THEN 0 ELSE (projection.info->>'balance')::numeric END,
          'crm',concat_ws('-',d.crm,d.crm_uf),'employer',s.employer_name)
          ELSE '{}'::jsonb END item
      FROM public.shifts s LEFT JOIN public.shift_coverage_posts post ON post.id=s.coverage_post_id JOIN public.units u ON u.id = s.unit_id AND u.organization_id = s.organization_id
      LEFT JOIN public.sectors sc ON sc.id = s.sector_id AND sc.unit_id = u.id AND sc.organization_id = s.organization_id
      LEFT JOIN public.doctors d ON d.id = s.doctor_id AND d.organization_id = s.organization_id
      LEFT JOIN public.shift_opportunities op ON op.shift_id = s.id AND op.status = 'open' AND op.kind = 'exchange' AND public.nv_shift_starts(s) > now()
      LEFT JOIN public.shift_attendance ci ON ci.shift_id = s.id AND ci.kind = 'check_in'
      LEFT JOIN public.shift_attendance co ON co.shift_id = s.id AND co.kind = 'check_out'
      CROSS JOIN LATERAL (SELECT CASE WHEN finance THEN nv_master_private.settlement(s) END info OFFSET 0) projection
      CROSS JOIN LATERAL (SELECT CASE WHEN s.start_time >= '18:00' OR s.start_time < '06:00' THEN 'night' ELSE 'day' END inferred) clock
      CROSS JOIN LATERAL (SELECT CASE
        WHEN s.status='open' AND s.doctor_id IS NULL THEN nv_master_private.vacancy_state(s)
        WHEN op.id IS NULL THEN s.status ELSE 'exchange' END state,
        CASE WHEN co.recorded_at IS NOT NULL THEN 'checked_out' WHEN ci.recorded_at IS NOT NULL THEN 'checked_in'
          WHEN s.type = 'onsite' AND s.status = 'confirmed' AND s.doctor_id IS NOT NULL THEN 'pending' END presence,
        CASE WHEN finance AND s.employment_type = 'pj' AND s.payment_amount IS NOT NULL THEN
          CASE WHEN s.doctor_id IS NULL AND s.status <> 'cancelled' THEN 'unassigned' ELSE projection.info->>'state' END END payment,
        CASE WHEN finance AND s.employment_type = 'pj' THEN (s.paid_at AT TIME ZONE 'America/Sao_Paulo')::date END paid_on,
        coalesce((SELECT p->>'kind' FROM jsonb_array_elements(sc.coverage_periods) p
            WHERE p->>'startTime'=s.start_time AND p->>'endTime'=s.end_time LIMIT 1),
          (SELECT p->>'kind' FROM jsonb_array_elements(sc.coverage_periods) p WHERE p->>'kind'=clock.inferred LIMIT 1),
          sc.coverage_periods->0->>'kind',clock.inferred) period) stats
      WHERE s.organization_id = org AND (CASE WHEN financial_only THEN s.date ELSE coalesce(post.operational_date,s.date) END) BETWEEN from_date AND to_date
        AND (NOT financial_only OR (s.employment_type = 'pj' AND (s.doctor_id IS NOT NULL OR s.payment_agreement IS NOT NULL) AND (s.status <> 'cancelled' OR wanted_payment = 'cancelled')))
        AND (wanted_unit IS NULL OR s.unit_id = wanted_unit) AND (wanted_sector IS NULL OR s.sector_id = wanted_sector)
        AND (wanted_doctor IS NULL OR s.doctor_id = wanted_doctor) AND (wanted_specialty IS NULL OR s.specialty = wanted_specialty)
        AND (wanted_employment IS NULL OR coalesce(s.employment_type,'undefined') = wanted_employment)
        AND (wanted_shift IS NULL OR s.id = wanted_shift)
        AND (wanted_state IS NULL OR stats.state = wanted_state OR (wanted_state='active' AND stats.state <> 'cancelled'))
        AND (wanted_presence IS NULL OR stats.presence = wanted_presence)
        AND (wanted_payment IS NULL OR ((s.doctor_id IS NOT NULL OR s.payment_agreement IS NOT NULL) AND (stats.payment = wanted_payment
          OR (wanted_payment='unpaid' AND stats.payment IN ('pending','scheduled','overdue','partial')))))
        AND (wanted_frequency IS NULL OR (s.employment_type = 'pj' AND (s.doctor_id IS NOT NULL OR s.payment_agreement IS NOT NULL) AND s.payment_frequency = wanted_frequency))
        AND (wanted_period IS NULL OR stats.period = wanted_period)
        AND (due_from IS NULL OR (s.employment_type = 'pj' AND s.doctor_id IS NOT NULL AND s.payment_due_date >= due_from))
        AND (due_to IS NULL OR (s.doctor_id IS NOT NULL AND s.payment_due_date <= due_to))
        AND (paid_from IS NULL OR stats.paid_on >= paid_from) AND (paid_to IS NULL OR stats.paid_on <= paid_to)
        AND public.nv_report_hour_match(s.start_time::time,s.end_time::time,start_hour,end_hour)
      ORDER BY s.date,s.start_time,s.id LIMIT 10001
    ) report
  );
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
  RAISE EXCEPTION 'Confira as datas e os horários do relatório.' USING ERRCODE = '22023';
END;
$$;

NOTIFY pgrst,'reload schema';
COMMIT;

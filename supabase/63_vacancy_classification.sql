-- Derived read models only. Never rewrite historical shifts, applications or payments.
BEGIN;

-- Match src/lib/vacancy.ts. Call only for unassigned, non-cancelled shifts.
CREATE OR REPLACE FUNCTION nv_master_private.vacancy_state(s public.shifts)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN s.status <> 'open' OR s.doctor_id IS NOT NULL THEN NULL
    WHEN public.nv_shift_starts(s) <= now() THEN 'uncovered'
    WHEN public.nv_shift_starts(s) > now() AND s.payment_status IS DISTINCT FROM 'paid'
      AND NOT EXISTS (SELECT FROM public.master_coverage_publication p WHERE p.shift_id = s.id AND NOT p.enabled)
      THEN 'open'
    ELSE 'unavailable'
  END;
$$;
REVOKE ALL ON FUNCTION nv_master_private.vacancy_state(public.shifts) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.nv_schedule_available_vacancies(org text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM nv_master_private.require_access(org,'view');
 RETURN (SELECT coalesce(jsonb_agg(s.id ORDER BY s.id),'[]'::jsonb) FROM public.shifts s
  WHERE s.organization_id=org AND s.status='open' AND s.doctor_id IS NULL
   AND nv_master_private.vacancy_state(s) = 'open');
END $$;

-- Keep the existing scope of nv_staff_shifts. Finance and CSV consumers also
-- need eligibility when they cannot call the schedule-only RPC.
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
  END vacancy_eligible
FROM public.shifts s JOIN organization_access access ON access.id = s.organization_id
LEFT JOIN public.shift_coverage_posts post ON post.id=s.coverage_post_id AND post.organization_id=s.organization_id
LEFT JOIN public.master_coverage_publication publication ON publication.shift_id=s.id
WHERE access.can_view_schedule OR access.can_read_finance;

CREATE OR REPLACE FUNCTION public.nv_portal_schedule(from_date date, to_date date, mine boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(
    item || jsonb_build_object(
      'starts_at',public.nv_shift_starts(s),
      'status',CASE WHEN item->>'status' = 'open' THEN nv_master_private.vacancy_state(s) ELSE item->>'status' END,
      'duration_minutes',nv_master_private.shift_planned_minutes(s)) || CASE WHEN item->>'assigned_to_me' = 'true' THEN jsonb_build_object(
      'approval_source',nv_master_private.approval_state(s),'approval_revision',s.approval_revision)
      ELSE '{}'::jsonb END ORDER BY s.date,s.start_time,s.id),'[]')
  FROM jsonb_array_elements(public.nv_master_portal_schedule_base(from_date,to_date,mine)) item
  JOIN public.shifts s ON s.id = item->>'id'
  WHERE mine IS TRUE OR NOT EXISTS(SELECT FROM public.master_coverage_publication p WHERE p.shift_id = s.id AND NOT p.enabled);
$$;

-- Classify before the state filter and the 10,001-row overflow guard.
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
          'payment',stats.payment,'frequency',s.payment_frequency,'agreed',s.payment_amount,'due',CASE WHEN s.doctor_id IS NOT NULL THEN s.payment_due_date END,
          'paid_on',stats.paid_on,'paid_amount',CASE WHEN s.payment_status = 'paid' THEN coalesce(s.paid_amount,s.payment_amount) END,
          'balance',CASE WHEN s.doctor_id IS NULL OR s.payment_amount IS NULL THEN NULL WHEN s.status = 'cancelled' THEN 0 ELSE greatest(s.payment_amount - coalesce(s.paid_amount,CASE WHEN s.payment_status='paid' THEN s.payment_amount END,0),0) END,
          'crm',concat_ws('-',d.crm,d.crm_uf),'employer',s.employer_name)
          ELSE '{}'::jsonb END item
      FROM public.shifts s LEFT JOIN public.shift_coverage_posts post ON post.id=s.coverage_post_id JOIN public.units u ON u.id = s.unit_id AND u.organization_id = s.organization_id
      LEFT JOIN public.sectors sc ON sc.id = s.sector_id AND sc.unit_id = u.id AND sc.organization_id = s.organization_id
      LEFT JOIN public.doctors d ON d.id = s.doctor_id AND d.organization_id = s.organization_id
      LEFT JOIN public.shift_opportunities op ON op.shift_id = s.id AND op.status = 'open' AND op.kind = 'exchange' AND public.nv_shift_starts(s) > now()
      LEFT JOIN public.shift_attendance ci ON ci.shift_id = s.id AND ci.kind = 'check_in'
      LEFT JOIN public.shift_attendance co ON co.shift_id = s.id AND co.kind = 'check_out'
      CROSS JOIN LATERAL (SELECT CASE WHEN s.start_time >= '18:00' OR s.start_time < '06:00' THEN 'night' ELSE 'day' END inferred) clock
      CROSS JOIN LATERAL (SELECT CASE
        WHEN s.status='open' AND s.doctor_id IS NULL THEN nv_master_private.vacancy_state(s)
        WHEN op.id IS NULL THEN s.status ELSE 'exchange' END state,
        CASE WHEN co.recorded_at IS NOT NULL THEN 'checked_out' WHEN ci.recorded_at IS NOT NULL THEN 'checked_in'
          WHEN s.type = 'onsite' AND s.status = 'confirmed' AND s.doctor_id IS NOT NULL THEN 'pending' END presence,
        CASE WHEN finance AND s.employment_type = 'pj' AND s.payment_amount IS NOT NULL THEN
          CASE WHEN s.doctor_id IS NULL AND s.status <> 'cancelled' THEN 'unassigned' ELSE public.nv_payment_state(s) END END payment,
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

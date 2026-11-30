-- Hourly pricing. Keep legacy rule amounts and all allocation/payment rows intact.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.organization_shift_rates
  ADD COLUMN hourly_cents bigint CHECK (hourly_cents BETWEEN 1 AND 9999999999),
  DROP CONSTRAINT organization_shift_rates_duration_minutes_check,
  ADD CONSTRAINT organization_shift_rates_duration_minutes_check CHECK (duration_minutes BETWEEN 1 AND 1440),
  DROP CONSTRAINT nv_post_rate_shape;
ALTER TABLE public.organization_shift_rates ADD CONSTRAINT nv_post_rate_shape CHECK (
  (NOT post_default AND (amount_cents IS NOT NULL OR hourly_cents IS NOT NULL) AND payment_frequency IS NULL AND financial_notes IS NULL)
  OR (post_default AND sector_id IS NOT NULL AND unit_id IS NOT NULL AND specialty IS NULL
    AND duration_minutes IS NULL AND shift_type IS NULL
    AND (turn IS NULL OR ((amount_cents IS NOT NULL OR hourly_cents IS NOT NULL) AND payment_frequency IS NULL AND financial_notes IS NULL)))
);

-- The unique scope constraint and lexicographic priority prevent two matching
-- rules of equal priority. Keep unconvertible rows available for review.
UPDATE public.organization_shift_rates
SET hourly_cents = amount_cents * 60 / duration_minutes
WHERE duration_minutes BETWEEN 1 AND 1440 AND amount_cents > 0
  AND mod(amount_cents * 60, nullif(duration_minutes, 0)) = 0
  AND amount_cents * 60 / nullif(duration_minutes, 0) BETWEEN 1 AND 9999999999;

CREATE TABLE nv_master_private.shift_rate_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id text NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  rule_id uuid NOT NULL,
  actor uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  previous jsonb,
  next jsonb
);
ALTER TABLE nv_master_private.shift_rate_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON nv_master_private.shift_rate_history FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION nv_master_private.audit_shift_rate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NULL; END IF;
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT FROM public.organizations o WHERE o.id=OLD.organization_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO nv_master_private.shift_rate_history(organization_id,rule_id,actor,previous,next)
  VALUES (coalesce(NEW.organization_id,OLD.organization_id),coalesce(NEW.id,OLD.id),public.nv_session_actor(),
    CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END,CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END);
  RETURN NULL;
END $$;
CREATE TRIGGER nv_audit_shift_rate AFTER INSERT OR UPDATE OR DELETE ON public.organization_shift_rates
FOR EACH ROW EXECUTE FUNCTION nv_master_private.audit_shift_rate();

CREATE FUNCTION nv_master_private.pricing_shift_context(item public.shifts, previous public.shifts)
RETURNS public.shifts LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
  IF previous.id IS NOT NULL AND previous.unit_id=item.unit_id THEN
    item.shift_time_zone := previous.shift_time_zone;
    item.coverage_post_id := previous.coverage_post_id;
  ELSE
    SELECT u.time_zone INTO item.shift_time_zone FROM public.units u
      WHERE u.id=item.unit_id AND u.organization_id=item.organization_id;
  END IF;
  SELECT coalesce(x.post_id,item.coverage_post_id),coalesce(p.time_zone,item.shift_time_zone)
    INTO item.coverage_post_id,item.shift_time_zone
    FROM (SELECT 1) anchor LEFT JOIN nv_master_private.coverage_write x
      ON x.transaction_id=txid_current_if_assigned() AND x.shift_id=item.id
    LEFT JOIN public.shift_coverage_posts p ON p.id=x.post_id AND p.organization_id=item.organization_id;
  RETURN item;
END $$;

CREATE FUNCTION nv_master_private.pricing_minutes(item public.shifts)
RETURNS numeric LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
  starts timestamptz;
  ends timestamptz;
BEGIN
  IF item.date IS NULL OR item.shift_time_zone IS NULL OR item.start_time IS NULL OR item.end_time IS NULL
    OR (item.start_time=item.end_time AND item.coverage_post_id IS NULL) THEN RETURN NULL; END IF;
  starts := nv_master_private.coverage_time(item.date,item.start_time,item.shift_time_zone);
  ends := nv_master_private.coverage_time(item.date,item.end_time,item.shift_time_zone,item.end_time<=item.start_time);
  IF ends <= starts THEN RETURN NULL; END IF;
  RETURN extract(epoch FROM ends-starts) / 60;
END $$;

CREATE FUNCTION nv_master_private.rate_snapshot(rule public.organization_shift_rates)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE WHEN rule.id IS NOT NULL THEN to_jsonb(rule) -
    ARRAY['organization_id','active','post_default','payment_frequency','financial_notes'] END;
$$;

CREATE FUNCTION nv_master_private.priced_terms(mode text, rate jsonb, minutes numeric, standard bigint, agreed numeric, origin text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT jsonb_build_object('mode',mode,'rate',rate,'duration_minutes',minutes,
    'hourly_rate_cents',(rate->>'hourly_cents')::bigint,'standard_amount_cents',standard,
    'override_amount_cents',CASE WHEN mode='override' THEN (agreed*100)::bigint END,
    'final_amount_cents',(agreed*100)::bigint,'origin',origin);
$$;


CREATE OR REPLACE FUNCTION public.nv_save_shift_rate(org text, target uuid, rule jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item public.organization_shift_rates%ROWTYPE;
  saved public.organization_shift_rates%ROWTYPE;
  cents text := rule->>'hourly_cents';
BEGIN
  IF NOT public.nv_can_finance(org) OR NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = org) THEN
    RAISE EXCEPTION 'Valores de plantões indisponíveis.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(rule) IS DISTINCT FROM 'object' OR cents IS NULL OR cents !~ '^[0-9]{1,10}$' OR cents::numeric <= 0
    OR jsonb_typeof(rule->'active') IS DISTINCT FROM 'boolean'
    OR (rule->>'duration_minutes' IS NOT NULL AND rule->>'duration_minutes' !~ '^[0-9]{1,4}$') THEN
    RAISE EXCEPTION 'Confira o valor, a duração e a situação da regra.' USING ERRCODE = '22023';
  END IF;
  item := jsonb_populate_record(NULL::public.organization_shift_rates, rule);
  item.specialty := nullif(btrim(item.specialty), '');
  IF (item.unit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.units WHERE id = item.unit_id AND organization_id = org))
    OR (item.sector_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sectors
      WHERE id = item.sector_id AND organization_id = org AND unit_id = item.unit_id)) THEN
    RAISE EXCEPTION 'Selecione uma unidade e um posto válidos da empresa.' USING ERRCODE = '22023';
  END IF;
  IF target IS NULL THEN
    INSERT INTO public.organization_shift_rates(organization_id, unit_id, sector_id, specialty, duration_minutes, shift_type, turn, hourly_cents, active)
    VALUES (org, item.unit_id, item.sector_id, item.specialty, item.duration_minutes, item.shift_type, item.turn, cents::bigint, item.active)
    RETURNING * INTO saved;
  ELSE
    UPDATE public.organization_shift_rates SET unit_id = item.unit_id, sector_id = item.sector_id, specialty = item.specialty,
      duration_minutes = item.duration_minutes, shift_type = item.shift_type, turn = item.turn, hourly_cents = cents::bigint, active = item.active
    WHERE id = target AND organization_id = org AND NOT post_default RETURNING * INTO saved;
    IF NOT FOUND THEN RAISE EXCEPTION 'Regra indisponível.' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN to_jsonb(saved);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Já existe uma regra para este recorte. Edite a regra cadastrada.' USING ERRCODE = '22023';
WHEN integrity_constraint_violation OR data_exception THEN
  RAISE EXCEPTION 'Confira os campos do valor padrão.' USING ERRCODE = '22023';
END;
$$;

CREATE OR REPLACE FUNCTION public.nv_save_sector_with_finance(sector jsonb, creating boolean, defaults jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item public.sectors;
  rule_key text;
  amount text;
  notes text := nullif(btrim(defaults->>'notes'),'');
  frequency text := defaults->>'frequency';
  turn_name text;
BEGIN
  IF jsonb_typeof(sector) IS DISTINCT FROM 'object' OR jsonb_typeof(defaults) IS DISTINCT FROM 'object' OR creating IS NULL
    OR defaults->>'pricing' IS DISTINCT FROM 'hourly'
    OR coalesce(length(notes),0) > 1000 OR (frequency IS NOT NULL AND frequency NOT IN ('on_delivery','monthly')) THEN
    RAISE EXCEPTION 'Confira a configuração financeira do setor.' USING ERRCODE = '22023';
  END IF;
  item := jsonb_populate_record(NULL::public.sectors,sector);
  IF item.id IS NULL OR length(item.id) > 100 OR NOT public.nv_org_access(item.organization_id)
    OR NOT public.nv_can_action(item.organization_id,'unidades',CASE WHEN creating THEN 'create' ELSE 'edit' END)
    OR NOT public.nv_can_finance(item.organization_id)
    OR NOT EXISTS (SELECT FROM public.units u WHERE u.id=item.unit_id AND u.organization_id=item.organization_id) THEN
    RAISE EXCEPTION 'Configuração financeira do setor indisponível.' USING ERRCODE = '42501';
  END IF;
  IF creating THEN
    INSERT INTO public.sectors(id,organization_id,unit_id,name,description,specialties,primary_specialty,status,
      default_start_time,default_end_time,required_doctors,coverage_periods)
    VALUES (item.id,item.organization_id,item.unit_id,item.name,item.description,item.specialties,item.primary_specialty,item.status,
      item.default_start_time,item.default_end_time,item.required_doctors,item.coverage_periods);
  ELSE
    UPDATE public.sectors s SET name=item.name,description=item.description,specialties=item.specialties,primary_specialty=item.primary_specialty,status=item.status,
      default_start_time=item.default_start_time,default_end_time=item.default_end_time,
      required_doctors=item.required_doctors,coverage_periods=item.coverage_periods
    WHERE s.id=item.id AND s.organization_id=item.organization_id AND s.unit_id=item.unit_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Setor indisponível.' USING ERRCODE = '42501'; END IF;
  END IF;
  FOREACH rule_key IN ARRAY ARRAY['amount_cents','day_cents','night_cents'] LOOP
    turn_name := CASE rule_key WHEN 'day_cents' THEN 'day' WHEN 'night_cents' THEN 'night' END;
    amount := defaults->>rule_key;
    IF amount IS NOT NULL AND (amount !~ '^[0-9]{1,12}$' OR (turn_name IS NOT NULL AND NOT EXISTS
      (SELECT FROM jsonb_array_elements(item.coverage_periods) p WHERE p->>'kind'=turn_name))) THEN
      RAISE EXCEPTION 'Confira os valores e os turnos da referência financeira.' USING ERRCODE = '22023';
    END IF;
    IF amount IS NOT NULL AND (amount::numeric NOT BETWEEN 1 AND 9999999999) THEN
      RAISE EXCEPTION 'Confira o valor por hora do posto.' USING ERRCODE='22023';
    END IF;
    IF amount IS NULL AND (turn_name IS NOT NULL OR (frequency IS NULL AND notes IS NULL)) THEN
      UPDATE public.organization_shift_rates r SET active=false,
        payment_frequency=NULL,financial_notes=NULL
        WHERE r.organization_id=item.organization_id AND r.unit_id=item.unit_id AND r.sector_id=item.id
          AND r.post_default AND r.turn IS NOT DISTINCT FROM turn_name AND r.active
          AND (r.hourly_cents IS NOT NULL OR r.amount_cents IS NULL);
    ELSE
      INSERT INTO public.organization_shift_rates(organization_id,unit_id,sector_id,turn,hourly_cents,post_default,payment_frequency,financial_notes)
      VALUES (item.organization_id,item.unit_id,item.id,turn_name,amount::bigint,true,
        CASE WHEN turn_name IS NULL THEN frequency END,CASE WHEN turn_name IS NULL THEN notes END)
      ON CONFLICT ON CONSTRAINT nv_shift_rate_scope DO UPDATE SET
        hourly_cents=EXCLUDED.hourly_cents,payment_frequency=EXCLUDED.payment_frequency,financial_notes=EXCLUDED.financial_notes,active=true;
    END IF;
  END LOOP;
  RETURN item.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.nv_resolve_shift_rate(shift public.shifts)
RETURNS public.organization_shift_rates LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  winner public.organization_shift_rates;
  minutes numeric := nv_master_private.pricing_minutes(shift);
BEGIN
  IF minutes IS NULL THEN RETURN NULL; END IF;
  WITH context AS (
    SELECT
      CASE WHEN shift.start_time::time >= time '18:00' OR shift.start_time::time < time '06:00' THEN 'night' ELSE 'day' END AS inferred,
      coalesce(nullif(shift.specialty, ''), (SELECT d.specialty FROM public.doctors d
        WHERE d.id = shift.doctor_id AND d.organization_id = shift.organization_id)) AS specialty
  )
  SELECT r.* INTO winner FROM public.organization_shift_rates r CROSS JOIN context c
  WHERE r.organization_id = shift.organization_id AND r.active AND r.hourly_cents IS NOT NULL
    AND (r.unit_id IS NULL OR r.unit_id = shift.unit_id)
    AND (r.sector_id IS NULL OR r.sector_id = shift.sector_id)
    AND (r.specialty IS NULL OR r.specialty = c.specialty)
    AND (r.duration_minutes IS NULL OR r.duration_minutes = minutes)
    AND (r.shift_type IS NULL OR r.shift_type = shift.type)
    AND (r.turn IS NULL OR r.turn = coalesce(
      (SELECT p.value->>'kind' FROM public.sectors s
        CROSS JOIN LATERAL jsonb_array_elements(s.coverage_periods) WITH ORDINALITY AS p(value, position)
        WHERE s.id = shift.sector_id AND s.organization_id = shift.organization_id
        ORDER BY (p.value->>'startTime' = shift.start_time AND p.value->>'endTime' = shift.end_time) DESC,
          (p.value->>'kind' = c.inferred) DESC, p.position LIMIT 1), c.inferred))
  ORDER BY (r.sector_id IS NOT NULL) DESC, (r.unit_id IS NOT NULL) DESC, (r.specialty IS NOT NULL) DESC,
    (r.turn IS NOT NULL) DESC, (r.duration_minutes IS NOT NULL) DESC, (r.shift_type IS NOT NULL) DESC, r.post_default ASC
  LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  winner.amount_cents := round(winner.hourly_cents * minutes / 60);
  RETURN winner;
END;
$$;

CREATE OR REPLACE FUNCTION public.nv_apply_shift_agreement(item public.shifts, selection jsonb, require_reason boolean, adjustment boolean)
RETURNS public.shifts LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  rule public.organization_shift_rates;
  mode text := selection->>'mode';
  frequency text := selection->>'frequency';
  reason text := nullif(btrim(selection->>'reason'),'');
  override_reason text := nullif(btrim(selection->>'override_reason'),'');
  cents text := selection->>'amount_cents';
  saved public.shifts;
  snapshot jsonb := item.payment_agreement->'rate';
  minutes numeric := nv_master_private.pricing_minutes(item);
  standard bigint;
  origin text;
BEGIN
  IF item.employment_type IS DISTINCT FROM 'pj' OR jsonb_typeof(selection) IS DISTINCT FROM 'object'
    OR (mode IN ('keep','default','manual','override','recorded','unconfigured') AND frequency IN ('on_delivery','monthly')) IS NOT TRUE
    OR coalesce(length(reason),0)>1000 OR coalesce(length(override_reason),0)>1000
    OR (require_reason AND coalesce(length(reason),0)<3) THEN
    RAISE EXCEPTION 'Confira a modalidade e informe o motivo da alteração financeira.' USING ERRCODE='22023';
  END IF;
  IF require_reason AND ((selection->>'expected_amount_cents') IS DISTINCT FROM ((item.payment_amount*100)::bigint)::text
    OR (selection->>'expected_frequency') IS DISTINCT FROM item.payment_frequency
    OR (selection->>'expected_changed_at') IS DISTINCT FROM (item.payment_agreement->>'changed_at')) THEN
    RAISE EXCEPTION 'O acordo financeiro mudou. Reabra a ficha antes de salvar.' USING ERRCODE='PT409';
  END IF;
  IF require_reason AND NOT adjustment THEN
    SELECT * INTO saved FROM public.shifts WHERE id=item.id AND organization_id=item.organization_id;
    IF saved.id IS NOT NULL AND (public.nv_shift_has_settlement(saved) OR saved.status IN ('cancelled','completed')
      OR nv_master_private.approval_state(saved) IN ('doctor','legacy')) THEN
      RAISE EXCEPTION 'O acordo financeiro deste plantão está protegido.' USING ERRCODE='22023';
    END IF;
    IF (mode='default' OR selection->'use_current_rate'='true'::jsonb) AND
      (selection->'use_current_rate' IS DISTINCT FROM 'true'::jsonb
        OR (saved.id IS NOT NULL AND public.nv_shift_starts(saved)<=statement_timestamp())
        OR public.nv_shift_starts(item)<=statement_timestamp()) THEN
      RAISE EXCEPTION 'A atualização para a regra vigente exige confirmação em um plantão futuro editável.' USING ERRCODE='22023';
    END IF;
  END IF;
  IF mode='keep' THEN
    item.payment_agreement := coalesce(item.payment_agreement,jsonb_build_object('mode','manual','rate',null))
      || jsonb_build_object('reason',reason,'actor',public.nv_session_actor(),'changed_at',clock_timestamp(),'kind','agreement');
    item.payment_frequency := frequency;
    RETURN item;
  END IF;

  IF mode='recorded' OR (mode='override' AND require_reason AND NOT adjustment AND selection->'use_current_rate' IS DISTINCT FROM 'true'::jsonb) THEN
    standard := coalesce(round((snapshot->>'hourly_cents')::bigint * minutes / 60)::bigint,
      (item.payment_agreement->>'standard_amount_cents')::bigint,(snapshot->>'amount_cents')::bigint);
    origin := 'recorded';
  ELSE
    rule := public.nv_resolve_shift_rate(item);
    IF (selection->>'rate_id') IS DISTINCT FROM rule.id::text
      OR (selection->>'rate_cents') IS DISTINCT FROM rule.amount_cents::text
      OR (rule.hourly_cents IS NOT NULL AND (selection->>'rate_hourly_cents') IS DISTINCT FROM rule.hourly_cents::text
          AND selection->>'rate_hourly_cents' IS NOT NULL) THEN
      RAISE EXCEPTION 'O valor padrão mudou. Reabra o plantão para conferir a referência.' USING ERRCODE='PT409';
    END IF;
    snapshot := nv_master_private.rate_snapshot(rule);
    standard := rule.amount_cents;
    origin := CASE WHEN rule.id IS NOT NULL THEN 'hourly_rule' ELSE 'manual' END;
  END IF;

  IF mode IN ('default','recorded') THEN
    IF standard IS NULL THEN
      RAISE EXCEPTION 'Valor padrão não configurado.' USING ERRCODE='22023';
    END IF;
    item.payment_amount := standard / 100.0;
    mode := 'default';
  ELSIF mode='unconfigured' THEN
    IF rule.id IS NOT NULL OR adjustment THEN
      RAISE EXCEPTION 'Confira o valor padrão da alocação.' USING ERRCODE='22023';
    END IF;
    item.payment_amount := NULL;
    origin := 'unconfigured';
  ELSE
    IF cents IS NULL OR cents !~ '^[0-9]{1,12}$' OR (mode='manual' AND rule.id IS NOT NULL) THEN
      RAISE EXCEPTION 'Informe um valor em reais ou selecione valor diferenciado.' USING ERRCODE='22023';
    END IF;
    IF mode='override' AND coalesce(length(override_reason),0)<3 THEN
      RAISE EXCEPTION 'Informe a justificativa do valor diferenciado.' USING ERRCODE='22023';
    END IF;
    IF cents::bigint=0 AND (selection->'zero_confirmed' IS DISTINCT FROM 'true'::jsonb
      OR coalesce(length(coalesce(override_reason,reason)),0)<3) THEN
      RAISE EXCEPTION 'Confirme o valor zerado e informe a justificativa.' USING ERRCODE='22023';
    END IF;
    item.payment_amount := cents::numeric/100;
  END IF;
  IF item.payment_amount>9999999999.99 THEN
    RAISE EXCEPTION 'O valor previsto excede o limite permitido.' USING ERRCODE='22023';
  END IF;
  item.payment_frequency := frequency;
  item.payment_agreement := nv_master_private.priced_terms(mode,snapshot,minutes,standard,item.payment_amount,origin)
    || jsonb_build_object('override_reason',CASE WHEN mode='override' THEN override_reason END,
      'reason',reason,'actor',public.nv_session_actor(),'changed_at',clock_timestamp(),
      'kind',CASE WHEN adjustment THEN 'paid_adjustment' ELSE 'agreement' END);
  RETURN item;
END $$;

CREATE FUNCTION nv_master_private.resize_priced_agreement(item public.shifts, previous public.shifts)
RETURNS public.shifts LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  minutes numeric;
  old_minutes numeric;
  standard bigint;
  mode text := previous.payment_agreement->>'mode';
  rate jsonb := previous.payment_agreement->'rate';
  hourly bigint := (rate->>'hourly_cents')::bigint;
  negotiated bigint := CASE WHEN previous.payment_agreement->>'origin' IS NULL
    OR previous.payment_agreement->>'origin'='negotiated_hourly' THEN (previous.payment_agreement->>'hourly_rate_cents')::bigint END;
  origin text := previous.payment_agreement->>'origin';
BEGIN
  IF previous.id IS NULL OR item.doctor_id IS NULL OR item.status='cancelled' OR previous.doctor_id IS DISTINCT FROM item.doctor_id
    OR previous.employment_type IS DISTINCT FROM item.employment_type OR previous.payment_agreement IS NULL
    OR (previous.date,previous.start_time,previous.end_time,previous.unit_id)
      IS NOT DISTINCT FROM (item.date,item.start_time,item.end_time,item.unit_id)
    OR public.nv_shift_has_settlement(previous) OR previous.status IN ('cancelled','completed')
    OR nv_master_private.approval_state(previous) IN ('doctor','legacy')
    OR public.nv_shift_ends(previous)<=statement_timestamp() THEN RETURN item; END IF;
  minutes := nv_master_private.pricing_minutes(item);
  old_minutes := nv_master_private.pricing_minutes(previous);
  IF minutes IS NULL OR minutes IS NOT DISTINCT FROM old_minutes THEN RETURN item; END IF;
  IF hourly IS NULL AND negotiated IS NULL AND previous.payment_agreement->>'duration_minutes' IS NULL THEN RETURN item; END IF;
  IF public.nv_can_finance(item.organization_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'A alteração do acordo PJ exige permissão financeira.' USING ERRCODE='42501';
  END IF;
  standard := coalesce(round(hourly * minutes / 60)::bigint,(previous.payment_agreement->>'standard_amount_cents')::bigint);
  IF negotiated IS NOT NULL THEN
    item.payment_amount := round(negotiated * minutes / 60) / 100.0;
    origin := 'negotiated_hourly';
  ELSIF mode='default' AND hourly IS NOT NULL THEN
    item.payment_amount := standard/100.0;
  END IF;
  IF item.payment_amount>9999999999.99 THEN
    RAISE EXCEPTION 'O valor previsto excede o limite permitido.' USING ERRCODE='22023';
  END IF;
  item.payment_agreement := item.payment_agreement ||
    nv_master_private.priced_terms(mode,rate,minutes,standard,item.payment_amount,origin)
    || jsonb_build_object('hourly_rate_cents',coalesce(negotiated,hourly))
    || jsonb_build_object('actor',public.nv_session_actor(),'changed_at',clock_timestamp(),'reason','Alteração da duração da alocação.');
  RETURN item;
END $$;


CREATE OR REPLACE FUNCTION public.nv_prepare_shift_employment(item public.shifts, previous public.shifts, selection jsonb)
RETURNS public.shifts LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  existing boolean := previous.id IS NOT NULL;
  contract_changed boolean := previous.employment_type IS DISTINCT FROM item.employment_type;
  assignee_changed boolean := previous.doctor_id IS DISTINCT FROM item.doctor_id;
  new_agreement boolean := NOT existing OR contract_changed OR (assignee_changed AND item.doctor_id IS NOT NULL);
BEGIN
  IF item.employment_type IS NULL AND (NOT existing OR contract_changed OR (assignee_changed AND item.doctor_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'Confirme a modalidade de contratação do plantão.' USING ERRCODE = '22023';
  END IF;
  IF existing AND (contract_changed OR assignee_changed) AND public.nv_shift_has_settlement(previous) THEN
    RAISE EXCEPTION 'Regularize o pagamento registrado antes de alterar a contratação ou o responsável.' USING ERRCODE = '22023';
  END IF;

  item := nv_master_private.pricing_shift_context(item, previous);
  item.payment_amount := previous.payment_amount;
  item.payment_frequency := coalesce(previous.payment_frequency,'on_delivery');
  item.payment_agreement := previous.payment_agreement;
  item.payment_status := coalesce(previous.payment_status,'pending');
  item.paid_at := previous.paid_at;
  item.paid_amount := previous.paid_amount;
  item.payment_note := previous.payment_note;

  IF item.employment_type IS DISTINCT FROM 'pj' THEN
    IF selection IS NOT NULL THEN
      RAISE EXCEPTION 'Somente plantões PJ possuem acordo de repasse.' USING ERRCODE = '22023';
    END IF;
    IF NOT existing OR contract_changed OR assignee_changed THEN
      IF (previous.payment_amount IS NOT NULL AND previous.payment_amount <> 0 OR previous.payment_agreement IS NOT NULL
        OR previous.payment_note IS NOT NULL) AND NOT public.nv_can_finance(item.organization_id) THEN
        RAISE EXCEPTION 'A mudança exige permissão financeira para encerrar o acordo anterior.' USING ERRCODE = '42501';
      END IF;
      item.payment_amount := NULL;
      item.payment_frequency := 'on_delivery';
      item.payment_agreement := NULL;
      item.payment_note := NULL;
    END IF;
  ELSE
    IF existing AND previous.doctor_id IS NOT NULL AND item.doctor_id IS NULL AND NOT contract_changed AND selection IS NULL THEN
      IF (coalesce(previous.payment_amount,0) <> 0 OR previous.payment_agreement IS NOT NULL OR previous.payment_note IS NOT NULL)
        AND NOT public.nv_can_finance(item.organization_id) THEN
        RAISE EXCEPTION 'A mudança exige permissão financeira para encerrar o acordo anterior.' USING ERRCODE = '42501';
      END IF;
      item.payment_amount := NULL;
      item.payment_agreement := NULL;
      item.payment_note := NULL;
      RETURN item;
    END IF;
    IF new_agreement AND item.doctor_id IS NOT NULL AND (selection IS NULL OR selection->>'mode' IS NULL OR selection->>'mode' = 'keep') THEN
      RAISE EXCEPTION 'Confirme o valor combinado e a modalidade de pagamento do plantão PJ.' USING ERRCODE = '22023';
    END IF;
    IF selection IS NOT NULL THEN
      IF NOT public.nv_can_finance(item.organization_id) THEN
        RAISE EXCEPTION 'A definição do acordo PJ exige permissão financeira.' USING ERRCODE = '42501';
      END IF;
      IF public.nv_shift_has_settlement(previous) THEN
        RAISE EXCEPTION 'Use o ajuste administrativo para um plantão pago.' USING ERRCODE = '22023';
      END IF;
      IF new_agreement THEN
        item.payment_amount := NULL;
        item.payment_agreement := NULL;
        item.payment_note := NULL;
        IF existing THEN
          selection := selection || jsonb_build_object('reason','Confirmação de nova contratação PJ.');
        END IF;
      END IF;
      item := public.nv_apply_shift_agreement(item, selection, existing AND NOT new_agreement, false);
      IF item.payment_amount IS NULL AND item.payment_agreement->>'mode' NOT IN ('unconfigured','keep') THEN
        RAISE EXCEPTION 'Informe o valor combinado do plantão PJ.' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF selection IS NULL OR selection->>'mode' = 'keep' THEN
      item := nv_master_private.resize_priced_agreement(item, previous);
    END IF;
  END IF;
  RETURN item;
END;
$$;

CREATE OR REPLACE FUNCTION nv_master_private.coverage_edit_agreement(record jsonb, previous public.shifts, planned jsonb, zone text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  item public.shifts := jsonb_populate_record(NULL::public.shifts,record);
  rate public.organization_shift_rates;
BEGIN
  IF item.doctor_id IS NULL OR item.status='cancelled' OR item.employment_type IS DISTINCT FROM 'pj'
    OR jsonb_typeof(record->'agreement')='object' OR record->>'hourly_rate_cents' IS NOT NULL
    OR (previous.doctor_id=item.doctor_id AND previous.employment_type='pj') THEN RETURN record; END IF;
  IF public.nv_can_finance(item.organization_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'A alteração do acordo PJ exige permissão financeira.' USING ERRCODE='42501';
  END IF;
  item.shift_time_zone := zone;
  -- The draft already belongs to a planned post. The write RPC validates containment.
  item.coverage_post_id := coalesce(previous.coverage_post_id,item.id);
  rate := public.nv_resolve_shift_rate(item);
  RETURN record || jsonb_build_object('agreement',jsonb_build_object(
    'mode',CASE WHEN rate.id IS NULL THEN 'unconfigured' ELSE 'default' END,
    'rate_id',rate.id,'rate_cents',rate.amount_cents,'rate_hourly_cents',rate.hourly_cents,
    'frequency',coalesce(item.payment_frequency,'on_delivery')));
END $$;

CREATE FUNCTION nv_master_private.price_master_occurrence(item public.shifts, finance jsonb, authorized_by uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
  agreement jsonb := finance->'payment_agreement';
  mode text := agreement->>'mode';
  rate public.organization_shift_rates;
  minutes numeric;
  agreed numeric;
BEGIN
  IF item.employment_type IS DISTINCT FROM 'pj' THEN RETURN finance; END IF;
  IF item.doctor_id IS NULL THEN RETURN finance - ARRAY['payment_amount','payment_agreement','payment_note']; END IF;
  item := nv_master_private.pricing_shift_context(item,NULL::public.shifts);
  minutes := nv_master_private.pricing_minutes(item);
  rate := public.nv_resolve_shift_rate(item);
  IF mode IN ('default','unconfigured') THEN
    mode := CASE WHEN rate.id IS NULL THEN 'unconfigured' ELSE 'default' END;
    agreed := rate.amount_cents / 100.0;
  ELSE
    agreed := (finance->>'payment_amount')::numeric;
  END IF;
  IF agreed>9999999999.99 THEN
    RAISE EXCEPTION 'O valor previsto excede o limite permitido.' USING ERRCODE='22023';
  END IF;
  RETURN coalesce(finance,'{}'::jsonb) || jsonb_build_object('payment_amount',agreed,'payment_agreement',
    coalesce(agreement,'{}'::jsonb) ||
    nv_master_private.priced_terms(coalesce(mode,'manual'),nv_master_private.rate_snapshot(rate),minutes,rate.amount_cents,agreed,'master')
    || jsonb_build_object('actor',coalesce(public.nv_session_actor(),authorized_by),
      'changed_at',statement_timestamp(),'kind','agreement'));
END $$;


CREATE OR REPLACE FUNCTION nv_master_private.generate_rule(target uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.master_schedule_rules; v public.master_schedule_versions; o public.master_schedule_occurrences;
 item public.shifts; original public.shifts; vacancy public.shifts; a public.doctor_absences; day date; cutoff date;
 generated integer:=0; preserved integer:=0; covered integer:=0; blocked integer:=0; demand integer; slots integer; why text; plan jsonb; plan_start text; plan_end text;
 plan_capacity integer; zone text; occurrence_finance jsonb;
BEGIN
 SELECT * INTO r FROM public.master_schedule_rules WHERE id=target;
 IF NOT FOUND THEN RETURN '{"generated":0,"preserved":0,"coverage":0,"blocked":0}'::jsonb; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(r.organization_id||':'||r.doctor_id,0));
 IF NOT pg_try_advisory_xact_lock(hashtextextended('nv-master:'||target::text,0)) THEN RETURN '{"generated":0,"preserved":0,"coverage":0,"blocked":0}'::jsonb; END IF;
 SELECT * INTO r FROM public.master_schedule_rules WHERE id=target FOR UPDATE;
 IF NOT FOUND OR r.status<>'active' THEN RETURN '{"generated":0,"preserved":0,"coverage":0,"blocked":0}'::jsonb; END IF;
 cutoff:=(date_trunc('month',nv_master_private.today())+make_interval(months=>r.horizon_months+1)-interval '1 day')::date;
 FOR day IN SELECT d::date FROM generate_series(nv_master_private.today()::timestamp,cutoff::timestamp,interval '1 day') d LOOP
  v:=nv_master_private.version_at(r.id,day);
  IF v.rule_id IS NULL OR NOT nv_master_private.matches(v.definition,day) THEN CONTINUE; END IF;
  SELECT * INTO o FROM public.master_schedule_occurrences x WHERE x.rule_id=r.id AND x.date=day FOR UPDATE;
  IF FOUND AND (o.state IN('generated','coverage','manual') OR EXISTS(SELECT FROM public.master_schedule_exceptions e WHERE e.rule_id=r.id AND e.date=day)) THEN
   preserved:=preserved+1; CONTINUE;
  END IF;
  BEGIN
   IF NOT nv_master_private.actor_allowed(v.authorized_by,r.organization_id,v.definition->>'employment_type'='pj') THEN
    RAISE EXCEPTION 'A autorização da recorrência precisa ser renovada.' USING ERRCODE='22023';
   END IF;
   item:=jsonb_populate_record(NULL::public.shifts,v.definition||coalesce(v.finance,'{}')||jsonb_build_object('id',gen_random_uuid()::text,
    'organization_id',r.organization_id,'date',day,'status','pending','coverage_mode','regular','payment_status','pending'));
   plan:=v.definition->'coverage_plan';
   plan_start:=coalesce(plan->>'start_time',item.start_time);
   plan_end:=coalesce(plan->>'end_time',item.end_time);
   plan_capacity:=coalesce((plan->>'capacity')::integer,1);
   SELECT u.time_zone INTO zone FROM public.units u WHERE u.id=item.unit_id AND u.organization_id=item.organization_id;
   item.shift_time_zone:=zone;
   IF plan IS NOT NULL THEN
    item.coverage_post_id:=item.id;
    IF plan_end<=plan_start AND item.start_time<plan_start THEN item.date:=day+1; END IF;
   END IF;
   original:=item;
   IF public.nv_shift_starts(item)<=now() THEN CONTINUE; END IF;
   -- An identical occupied legacy assignment is already providing this coverage.
   -- Do not adopt it silently or create another post for the same assignment.
   IF EXISTS(SELECT FROM public.shifts s WHERE s.organization_id=item.organization_id AND s.doctor_id=item.doctor_id
    AND s.unit_id=item.unit_id AND s.sector_id=item.sector_id AND s.date=item.date AND s.start_time=item.start_time
    AND s.end_time=item.end_time AND s.status<>'cancelled' AND s.coverage_mode='regular') THEN
    INSERT INTO public.master_schedule_occurrences(rule_id,date,rule_revision,state,issue)
    VALUES(r.id,day,v.revision,'blocked','Já existe uma atribuição neste posto e horário. Confira a vigência da regra; o plantão existente foi preservado.')
    ON CONFLICT(rule_id,date) DO UPDATE SET state='blocked',issue=EXCLUDED.issue,updated_at=now();
    blocked:=blocked+1; CONTINUE;
   END IF;
   why:=NULL;
   IF nv_master_private.unavailable(r.organization_id,r.doctor_id,item) THEN why:='Cobertura necessária';
   ELSIF NOT public.nv_credentialed_for_shift(r.doctor_id,item) OR NOT public.nv_shift_documents_clear(r.doctor_id,item) THEN why:='Revisar elegibilidade do médico fixo';
   ELSIF EXISTS(SELECT FROM public.shifts s WHERE s.organization_id=r.organization_id AND s.doctor_id=r.doctor_id AND s.status<>'cancelled'
    AND public.nv_shift_starts(s)<public.nv_shift_ends(item) AND public.nv_shift_ends(s)>public.nv_shift_starts(item))
    OR EXISTS(SELECT FROM public.doctor_enrollments e WHERE e.doctor_id=r.doctor_id AND e.auth_user_id IS NOT NULL AND public.nv_portal_conflict(e.auth_user_id,item))
    THEN why:='Revisar conflito do médico fixo'; END IF;
   IF why IS NOT NULL THEN
    item.doctor_id:=NULL; item.status:='open';
    IF plan IS NOT NULL THEN item.date:=day; item.start_time:=plan_start; item.end_time:=plan_end; END IF;
   END IF;
   occurrence_finance := nv_master_private.price_master_occurrence(item,v.finance,v.authorized_by);
   item.payment_amount := (occurrence_finance->>'payment_amount')::numeric;
   PERFORM pg_advisory_xact_lock(hashtextextended('nv-master-post:'||item.sector_id||':'||day::text,0));
   SELECT * INTO vacancy FROM public.shifts s WHERE plan IS NULL AND s.coverage_post_id IS NULL AND s.organization_id=r.organization_id AND s.unit_id=item.unit_id AND s.sector_id=item.sector_id
    AND s.date=day AND s.start_time=item.start_time AND s.end_time=item.end_time AND s.specialty=item.specialty
    AND s.doctor_id IS NULL AND s.status='open' AND s.coverage_mode='regular'
    AND (s.employment_type IS NULL OR s.employment_type=item.employment_type)
    AND (s.payment_amount IS NULL OR (s.payment_amount IS NOT DISTINCT FROM item.payment_amount AND s.payment_frequency IS NOT DISTINCT FROM item.payment_frequency))
    AND NOT EXISTS(SELECT FROM public.master_schedule_occurrences other WHERE other.shift_id=s.id AND (other.rule_id<>r.id OR other.date<>day OR other.state<>'retired'))
    AND NOT EXISTS(SELECT FROM public.shift_opportunities p WHERE p.shift_id=s.id)
    AND NOT EXISTS(SELECT FROM public.shift_assignment_history h WHERE h.shift_id=s.id)
    AND NOT nv_master_private.protected(s) ORDER BY s.id LIMIT 1 FOR UPDATE OF s;
   IF vacancy.id IS NOT NULL THEN item.id:=vacancy.id; item.notes:=vacancy.notes;
   ELSE
    SELECT coalesce(sum((p->>'requiredDoctors')::integer),0) INTO demand FROM public.sectors sec,
     LATERAL jsonb_array_elements(sec.coverage_periods) p WHERE sec.id=item.sector_id
     AND p->>'kind'=CASE WHEN plan_start>='18:00' OR plan_start<'06:00' THEN 'night' ELSE 'day' END;
    IF demand=0 THEN SELECT required_doctors INTO demand FROM public.sectors WHERE id=item.sector_id; END IF;
    SELECT count(*) INTO slots FROM public.shifts s WHERE s.organization_id=r.organization_id AND s.sector_id=item.sector_id
     AND s.date=day AND s.status<>'cancelled' AND s.coverage_mode='regular' AND s.coverage_post_id IS NULL
     AND (s.start_time>='18:00' OR s.start_time<'06:00')=(plan_start>='18:00' OR plan_start<'06:00');
    slots:=slots+coalesce((SELECT sum(p.capacity) FROM public.shift_coverage_posts p
     WHERE p.organization_id=r.organization_id AND p.sector_id=item.sector_id AND p.operational_date=day
      AND p.coverage_mode='regular' AND p.cancelled_at IS NULL AND (p.start_time>='18:00' OR p.start_time<'06:00')=(plan_start>='18:00' OR plan_start<'06:00')),0);
    IF slots+plan_capacity>demand THEN RAISE EXCEPTION 'Não há posto compatível disponível para esta recorrência.' USING ERRCODE='22023'; END IF;
   END IF;
   IF plan IS NOT NULL THEN
    INSERT INTO public.shift_coverage_posts(id,organization_id,unit_id,sector_id,specialty,operational_date,start_time,end_time,
      starts_at,ends_at,time_zone,capacity,type,coverage_mode)
    VALUES(item.id,item.organization_id,item.unit_id,item.sector_id,item.specialty,day,plan_start,plan_end,
      nv_master_private.coverage_time(day,plan_start,zone),nv_master_private.coverage_time(day,plan_end,zone,plan_end<=plan_start),
      zone,plan_capacity,item.type,'regular');
    INSERT INTO nv_master_private.coverage_write VALUES(txid_current(),item.id,item.id,false);
   END IF;
   PERFORM nv_master_private.write_shift(item,occurrence_finance);
   IF plan IS NOT NULL THEN
    DELETE FROM nv_master_private.coverage_write WHERE transaction_id=txid_current() AND shift_id=item.id;
   END IF;
   INSERT INTO public.master_schedule_occurrences(rule_id,date,shift_id,rule_revision,state,created_post,issue)
   VALUES(r.id,day,item.id,v.revision,CASE WHEN why IS NULL THEN 'generated' ELSE 'coverage' END,vacancy.id IS NULL,why)
   ON CONFLICT(rule_id,date) DO UPDATE SET shift_id=EXCLUDED.shift_id,rule_revision=EXCLUDED.rule_revision,state=EXCLUDED.state,
    created_post=EXCLUDED.created_post,issue=EXCLUDED.issue,updated_at=now();
   IF why IS NULL THEN generated:=generated+1; ELSE
    covered:=covered+1;
    INSERT INTO public.master_coverage_publication(shift_id) VALUES(item.id) ON CONFLICT DO NOTHING;
   END IF;
   FOR a IN SELECT * FROM public.doctor_absences absence WHERE absence.organization_id=r.organization_id AND absence.doctor_id=r.doctor_id
    AND nv_master_private.overlaps(absence,public.nv_shift_starts(original),public.nv_shift_ends(original)) LOOP
    INSERT INTO public.doctor_absence_shifts(absence_id,shift_id,original_doctor_id,snapshot,state)
    VALUES(a.id,item.id,r.doctor_id,to_jsonb(original),'open') ON CONFLICT DO NOTHING;
   END LOOP;
   PERFORM nv_master_private.audit(r.organization_id,r.id::text,'occurrence_generated',item.id,jsonb_build_object('date',day,'version',v.revision,'coverage',why IS NOT NULL));
  EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE 'P0001' OR unique_violation OR insufficient_privilege THEN
   INSERT INTO public.master_schedule_occurrences(rule_id,date,rule_revision,state,issue)
   VALUES(r.id,day,v.revision,'blocked','Confira os postos, as autorizações e os vínculos da recorrência.')
   ON CONFLICT(rule_id,date) DO UPDATE SET state='blocked',issue=EXCLUDED.issue,updated_at=now();
   blocked:=blocked+1;
  END;
 END LOOP;
 RETURN jsonb_build_object('generated',generated,'preserved',preserved,'coverage',covered,'blocked',blocked);
END $$;


CREATE OR REPLACE FUNCTION public.nv_master_save_rule(org text, target uuid, spec jsonb, expected_revision integer,
 effective_from date, horizon integer, agreement jsonb DEFAULT NULL, confirmed boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.master_schedule_rules; item public.shifts; normalized jsonb; finance jsonb; v public.master_schedule_versions;
 since date:=greatest(effective_from,nv_master_private.today()); preserved integer:=0; id uuid; report jsonb;
BEGIN
 PERFORM nv_master_private.require_access(org,CASE WHEN target IS NULL THEN 'create' ELSE 'edit' END);
 PERFORM nv_master_private.require_access(org,'create');
 IF horizon NOT BETWEEN 1 AND 12 OR effective_from IS NULL THEN RAISE EXCEPTION 'Confira o horizonte e a data da alteração.' USING ERRCODE='22023'; END IF;
 normalized:=nv_master_private.validate_definition(org,spec);
 IF target IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('nv-master:'||target::text,0));
  SELECT * INTO r FROM public.master_schedule_rules x WHERE x.id=target AND x.organization_id=org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recorrência indisponível.' USING ERRCODE='42501'; END IF;
  IF r.status='ended' OR r.revision<>expected_revision THEN RAISE EXCEPTION 'A recorrência mudou. Reabra os dados.' USING ERRCODE='PT409'; END IF;
  IF r.doctor_id<>normalized->>'doctor_id' THEN RAISE EXCEPTION 'Encerre a regra e cadastre outra para trocar o médico fixo.' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT FROM public.master_schedule_versions x WHERE x.rule_id=target AND x.effective_from>since) THEN
   RAISE EXCEPTION 'Há uma revisão futura. Edite a partir da última revisão agendada.' USING ERRCODE='22023'; END IF;
  IF NOT confirmed THEN RAISE EXCEPTION 'Confirme a revisão das ocorrências futuras. Históricos e substituições serão preservados.' USING ERRCODE='22023'; END IF;
 END IF;
 item:=jsonb_populate_record(NULL::public.shifts,normalized||jsonb_build_object('id',gen_random_uuid()::text,'organization_id',org,'date',greatest(since,(normalized->>'start_date')::date),'status','pending','coverage_mode','regular'));
 IF normalized->'coverage_plan' IS NOT NULL THEN
  item.coverage_post_id:=item.id;
  IF normalized->'coverage_plan'->>'end_time'<=normalized->'coverage_plan'->>'start_time'
    AND item.start_time<normalized->'coverage_plan'->>'start_time' THEN item.date:=item.date+1; END IF;
 END IF;
 IF item.employment_type='pj' AND NOT public.nv_can_finance(org) THEN RAISE EXCEPTION 'O acordo PJ exige edição financeira.' USING ERRCODE='42501'; END IF;
 item:=public.nv_prepare_shift_employment(item,NULL::public.shifts,agreement);
 finance:=jsonb_build_object('payment_amount',item.payment_amount,'payment_frequency',item.payment_frequency,'payment_agreement',item.payment_agreement,'payment_note',item.payment_note);
 IF target IS NULL THEN
  INSERT INTO public.master_schedule_rules(organization_id,doctor_id,unit_id,sector_id,definition,horizon_months,created_by)
  VALUES(org,item.doctor_id,item.unit_id,item.sector_id,normalized,horizon,public.nv_session_actor()) RETURNING * INTO r;
  since:=(normalized->>'start_date')::date;
 ELSE
  preserved:=nv_master_private.release_future(target,since);
  UPDATE public.master_schedule_rules x SET unit_id=item.unit_id,sector_id=item.sector_id,definition=normalized,horizon_months=horizon,revision=x.revision+1,updated_at=now()
  WHERE x.id=target RETURNING * INTO r;
 END IF;
 INSERT INTO public.master_schedule_versions(rule_id,revision,effective_from,definition,finance,authorized_by)
 VALUES(r.id,r.revision,since,normalized,finance,public.nv_session_actor());
 PERFORM nv_master_private.audit(org,r.id::text,CASE WHEN target IS NULL THEN 'rule_created' ELSE 'rule_edited' END,NULL,jsonb_build_object('revision',r.revision,'effective_from',since,'preserved',preserved));
 report:=nv_master_private.generate_rule(r.id);
 RETURN jsonb_build_object('id',r.id,'generation',report,'preserved_on_edit',preserved);
END $$;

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
  s.shift_time_zone,public.nv_shift_starts(s) approval_started_at
FROM public.shifts s JOIN organization_access access ON access.id = s.organization_id
LEFT JOIN public.shift_coverage_posts post ON post.id=s.coverage_post_id AND post.organization_id=s.organization_id
LEFT JOIN public.master_coverage_publication publication ON publication.shift_id=s.id
WHERE access.can_view_schedule OR access.can_read_finance;

REVOKE ALL ON FUNCTION nv_master_private.audit_shift_rate(),nv_master_private.pricing_shift_context(public.shifts,public.shifts),
  nv_master_private.pricing_minutes(public.shifts),nv_master_private.rate_snapshot(public.organization_shift_rates),
  nv_master_private.priced_terms(text,jsonb,numeric,bigint,numeric,text),
  nv_master_private.resize_priced_agreement(public.shifts,public.shifts),
  nv_master_private.price_master_occurrence(public.shifts,jsonb,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;

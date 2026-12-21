-- An import authorization only permits a pending assignment. For a status-only
-- update, mirror nv_validate_portal_assignment, including revoked import records.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION nv_master_private.auto_approval_assignment_allowed(s public.shifts)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN EXISTS (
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
REVOKE ALL ON FUNCTION nv_master_private.auto_approval_assignment_allowed(public.shifts)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION nv_master_private.auto_approve_expired_shifts(organization_scope text, deadline_after timestamptz)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  candidate_id text;
  approved integer := 0;
BEGIN
  IF deadline_after IS NULL THEN RETURN 0; END IF;
  -- Filter before LIMIT so any number of uncredentialed imports cannot starve the queue.
  FOR candidate_id IN
    SELECT s.id FROM public.shifts s
    JOIN public.doctors d ON d.id = s.doctor_id AND d.organization_id = s.organization_id
    JOIN public.organizations o ON o.id = s.organization_id
    JOIN public.units u ON u.id = s.unit_id AND u.organization_id = s.organization_id
    WHERE s.status = 'pending' AND s.doctor_id IS NOT NULL AND (s.approval_source IS NULL OR s.approval_source = 'pending')
      AND (organization_scope IS NULL OR s.organization_id = organization_scope)
      AND s.date BETWEEN (deadline_after AT TIME ZONE 'UTC')::date - 2
        AND (statement_timestamp() AT TIME ZONE 'UTC')::date + 1
      AND public.nv_shift_ends(s) > deadline_after
      AND public.nv_shift_ends(s) <= statement_timestamp()
      AND d.status = 'active' AND o.status = 'active' AND u.status = 'active'
      AND nv_master_private.auto_approval_assignment_allowed(s)
    ORDER BY s.date, s.id LIMIT 200 FOR UPDATE OF s SKIP LOCKED
  LOOP
    BEGIN
      INSERT INTO nv_master_private.shift_approval_context(transaction_id, shift_id, source, reason)
      VALUES (txid_current(), candidate_id, 'automatic', 'Plantão aprovado automaticamente por expiração do prazo de confirmação.');
      UPDATE public.shifts SET status = 'confirmed' WHERE id = candidate_id;
      IF FOUND THEN approved := approved + 1; END IF;
      DELETE FROM nv_master_private.shift_approval_context
      WHERE transaction_id = txid_current() AND shift_id = candidate_id;
    EXCEPTION WHEN invalid_parameter_value THEN
      -- Enrollment or documents may change while a shift is locked. Ignore only
      -- a now-blocked import. Other validation errors must still fail the job.
      IF NOT EXISTS (
        SELECT FROM public.shifts s WHERE s.id = candidate_id
          AND NOT nv_master_private.auto_approval_assignment_allowed(s)
      ) THEN RAISE; END IF;
    END;
  END LOOP;
  RETURN approved;
END $$;
REVOKE ALL ON FUNCTION nv_master_private.auto_approve_expired_shifts(text,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;

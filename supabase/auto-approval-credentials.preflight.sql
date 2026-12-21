-- Aggregate dry run for migration 69. No writes, no doctor/organization IDs in output.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
WITH candidates AS MATERIALIZED (
 SELECT s as item, s.id,s.organization_id,s.doctor_id,s.unit_id,s.employment_type,s.date, s.payment_amount,s.payment_status,
   a.shift_id IS NOT NULL AS has_auth,
   public.nv_credentialed_for_shift(s.doctor_id,s) as credentialed, public.nv_shift_documents_clear(s.doctor_id,s) AS docs,
   (e.auth_user_id IS NOT NULL) as portal,case when e.auth_user_id is not null then public.nv_portal_conflict(e.auth_user_id,s) else false end as conflict,
   public.nv_shift_has_settlement(s) as settled
 FROM public.shifts s JOIN public.doctors d ON d.id=s.doctor_id AND d.organization_id=s.organization_id
 JOIN public.organizations o ON o.id=s.organization_id JOIN public.units u ON u.id=s.unit_id AND u.organization_id=s.organization_id
 LEFT JOIN public.import_assignment_authorizations a ON a.shift_id=s.id AND a.doctor_id=s.doctor_id
 LEFT JOIN public.doctor_enrollments e ON e.doctor_id=s.doctor_id AND e.organization_id=s.organization_id
 CROSS JOIN nv_master_private.shift_approval_schedule c
 WHERE s.status='pending' AND s.doctor_id IS NOT NULL AND (s.approval_source IS NULL OR s.approval_source='pending')
 AND s.date BETWEEN (c.activated_at AT TIME ZONE 'UTC')::date-2 AND (statement_timestamp() AT TIME ZONE 'UTC')::date+1
 AND public.nv_shift_ends(s)>c.activated_at AND public.nv_shift_ends(s)<=statement_timestamp()
 AND d.status='active' AND o.status='active' AND u.status='active'
), decisions AS (
 SELECT *, (NOT has_auth OR (credentialed IS TRUE AND docs IS TRUE AND NOT conflict)) AS allowed FROM candidates
)
SELECT CASE WHEN allowed THEN 'eligible' ELSE 'blocked' END AS decision,
 count(*) AS shifts, count(DISTINCT organization_id) AS companies, count(DISTINCT unit_id) AS units, count(DISTINCT doctor_id) AS doctors,
 min(date) AS first_day,max(date) AS last_day,
 count(*) FILTER(WHERE employment_type='clt') AS clt,count(*) FILTER(WHERE employment_type='pj') AS pj,
 count(*) FILTER(WHERE has_auth) AS imported, count(*) FILTER(WHERE NOT credentialed) AS missing_credential,
 count(*) FILTER(WHERE NOT docs OR conflict) AS documents_or_conflict,
 count(*) FILTER(WHERE portal) AS portal_accounts_on_shifts, count(payment_amount) AS priced,
 count(*) FILTER(WHERE settled OR payment_status='paid') AS settled,
 md5(string_agg(md5(to_jsonb(item)::text),'' ORDER BY id)) AS fingerprint
FROM decisions GROUP BY allowed ORDER BY allowed DESC;
COMMIT;

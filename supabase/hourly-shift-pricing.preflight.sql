-- Run before migration 62 in the explicitly approved target. This session is read-only.
BEGIN READ ONLY;
SET LOCAL statement_timeout='15s';

WITH review AS (
  SELECT id,organization_id,active,post_default,
    CASE
      WHEN amount_cents IS NULL THEN 'Somente modalidade ou observação'
      WHEN duration_minutes IS NULL THEN 'Duração desconhecida'
      WHEN duration_minutes NOT BETWEEN 1 AND 1440 THEN 'Duração inválida'
      WHEN amount_cents <= 0 OR amount_cents > 999999999999
        OR amount_cents * 60::numeric / nullif(duration_minutes,0) > 9999999999 THEN 'Valor inconsistente ou fora do limite'
      WHEN mod(amount_cents * 60::numeric,nullif(duration_minutes,0)) <> 0 THEN 'Valor por hora exige arredondamento'
      ELSE 'Conversão exata'
    END AS situacao
  FROM public.organization_shift_rates
)
SELECT organization_id,situacao,active,post_default,count(*) AS regras,array_agg(id ORDER BY id) AS referencias
FROM review GROUP BY organization_id,situacao,active,post_default
ORDER BY organization_id,situacao,active DESC,post_default;

-- Rules of equal priority can overlap only if all their populated scope values match.
SELECT organization_id,unit_id,sector_id,specialty,turn,duration_minutes,shift_type,post_default,
       array_agg(id ORDER BY id) AS referencias
FROM public.organization_shift_rates
WHERE active AND amount_cents IS NOT NULL
GROUP BY organization_id,unit_id,sector_id,specialty,turn,duration_minutes,shift_type,post_default
HAVING count(*) > 1;

SELECT conname,convalidated,pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid='public.organization_shift_rates'::regclass AND conname='nv_shift_rate_scope';

ROLLBACK;

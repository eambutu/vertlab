-- One-time cleanup: custom labels like "Power clean 135lbs" were how weights
-- were recorded before clips had a weight field. Move the number into
-- weight/weight_unit and drop it from the label ("Power clean"). Only clips
-- without a weight yet are touched.

with parsed as (
  select id,
    regexp_match(mode, '^custom:(.*[^\d\s.])\s*(\d+(?:\.\d+)?)\s*(lbs?|pounds?|kgs?|kilos?)\.?$', 'i') as m
  from public.clips
  where mode like 'custom:%' and weight is null
)
update public.clips c
set mode = 'custom:' || p.m[1],
    weight = p.m[2]::numeric,
    weight_unit = case when lower(p.m[3]) like 'k%' then 'kg' else 'lb' end
from parsed p
where c.id = p.id and p.m is not null
  and p.m[2]::numeric > 0 and p.m[2]::numeric <= 2000;

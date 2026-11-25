-- Only the full monthly salary opens a new financial month.
-- Adds the rule's settings. The minimum amount is left empty here and is set
-- privately in Supabase; while it is empty, any Salary entry behaves as before.
alter table settings
  add column if not exists full_salary_min numeric,
  add column if not exists salary_day_from smallint not null default 25,
  add column if not exists salary_day_to smallint not null default 27;

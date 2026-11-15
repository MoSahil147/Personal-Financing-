-- Add an opt-in fixed-target allocation mode for pockets.
-- Existing rows keep proportional behaviour. No financial values are changed.
alter table account_buckets
  add column if not exists sub_split_mode text not null default 'proportional';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'account_buckets_sub_split_mode_check'
      and conrelid = 'account_buckets'::regclass
  ) then
    alter table account_buckets
      add constraint account_buckets_sub_split_mode_check
      check (sub_split_mode in ('proportional', 'fixed'));
  end if;
end;
$$;

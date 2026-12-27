-- Adds the admin Settings page to a club set up before 27 December 2026, 14:00. A new database needs schema.sql alone. Run once.
begin;

-- Club settings: one row, read by members and changed only by admins -------------

create table public.settings (
  id boolean primary key default true check (id),
  fair_odds boolean not null default true,
  skip_read boolean not null default true
);
insert into public.settings default values;
revoke all on public.settings from anon, authenticated;
grant select, update (fair_odds, skip_read) on public.settings to authenticated;
alter table public.settings enable row level security;
create policy "members see settings" on public.settings for select to authenticated using ((select private.is_member()));
create policy "admins change settings" on public.settings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

commit;

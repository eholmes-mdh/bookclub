-- Adds the admin Settings page and its rules to an existing club. A new database needs schema.sql alone.
-- Safe to run again, for example if you ran an earlier version of this file. Needs upgrade-extras.sql first.
begin;

-- Club settings: one row, read by members and changed only by admins -------------

create table if not exists public.settings (
  id boolean primary key default true check (id),
  fair_odds boolean not null default true,
  skip_read boolean not null default true
);
alter table public.settings
  add column if not exists plan_meetups text not null default 'everyone' check (plan_meetups in ('everyone', 'admins')),
  add column if not exists invite_days int not null default 14 check (invite_days between 1 and 90),
  add column if not exists reviews_open text not null default 'day' check (reviews_open in ('day', 'start', 'after', 'now'));
insert into public.settings default values on conflict do nothing;
revoke all on public.settings from anon, authenticated;
grant select, update (fair_odds, skip_read, plan_meetups, invite_days, reviews_open) on public.settings to authenticated;
alter table public.settings enable row level security;
drop policy if exists "members see settings" on public.settings;
create policy "members see settings" on public.settings for select to authenticated using ((select private.is_member()));
drop policy if exists "admins change settings" on public.settings;
create policy "admins change settings" on public.settings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- How long invites last. Changing it only affects new invites.
create or replace function private.invite_days() returns int
language sql stable security definer set search_path = '' as $$ select invite_days from public.settings $$;
alter table public.invites alter column expires_at set default now() + private.invite_days() * interval '1 day';

-- Who can plan, move and cancel meet-ups. Anyone can still suggest and vote on dates.
create or replace function private.can_plan() returns boolean
language sql stable security definer set search_path = '' as
$$ select private.is_admin() or (private.is_member() and exists (select 1 from public.settings where plan_meetups = 'everyone')) $$;
drop policy if exists "members plan meetups" on public.meetups;
create policy "members plan meetups" on public.meetups for insert to authenticated with check ((select private.can_plan()));
drop policy if exists "members change meetups" on public.meetups;
create policy "members change meetups" on public.meetups for update to authenticated using ((select private.can_plan())) with check ((select private.can_plan()));
drop policy if exists "planner or admin cancels meetups" on public.meetups;
create policy "planner or admin cancels meetups" on public.meetups for delete to authenticated using ((select private.can_plan()) and (created_by = (select auth.uid()) or (select private.is_admin())));

create or replace function public.choose_date(p_date uuid, p_place text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_when timestamptz;
  v_meet uuid;
begin
  if not private.is_member() then raise exception 'MEMBERS_ONLY'; end if;
  if not private.can_plan() then raise exception 'ADMINS_PLAN'; end if;
  select starts_at into v_when from public.poll_dates where id = p_date;
  if v_when is null then raise exception 'DATE_GONE'; end if;
  select id into v_meet from public.meetups where starts_at > now() order by starts_at limit 1;
  if v_meet is null then
    insert into public.meetups (starts_at, place, book_id, created_by)
      values (v_when, trim(p_place), (select id from public.books where status = 'now'), auth.uid()) returning id into v_meet;
  else
    update public.meetups set starts_at = v_when, place = trim(p_place) where id = v_meet;
    delete from public.rsvps where meetup_id = v_meet;
  end if;
  insert into public.rsvps (meetup_id, member_id, reply) select v_meet, member_id, 'going' from public.poll_votes where date_id = p_date;
  delete from public.poll_dates where id is not null;
end $$;

-- True once the club has reached the meet-up day for a book (UK time), or if a finished book never had one.
create or replace function private.has_met(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.meetups where book_id = b
           and (starts_at at time zone 'Europe/London')::date <= (now() at time zone 'Europe/London')::date)
      or (exists (select 1 from public.books where id = b and status = 'read')
          and not exists (select 1 from public.meetups where book_id = b))
$$;

-- When reviews, scores and questions open: on the day, when the meet-up starts, the day after, or straight away.
create or replace function private.revealed(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case (select reviews_open from public.settings)
    when 'now' then true
    when 'start' then exists (select 1 from public.meetups where book_id = b and starts_at <= now())
    when 'after' then exists (select 1 from public.meetups where book_id = b
      and (starts_at at time zone 'Europe/London')::date < (now() at time zone 'Europe/London')::date)
    else private.has_met(b) end
    or (exists (select 1 from public.books where id = b and status = 'read')
        and not exists (select 1 from public.meetups where book_id = b))
$$;

-- Notes can hold spoilers, so they keep their own rule: as far as you've read, or everything from the meet-up day.
drop policy if exists "see notes up to where you are" on public.notes;
create policy "see notes up to where you are" on public.notes for select to authenticated
  using ((select private.is_member()) and (member_id = (select auth.uid()) or (private.takes_part(member_id) and (private.has_met(book_id) or place <= private.my_place(book_id) + 0.000001))));

revoke all on function private.invite_days(), private.can_plan(), private.has_met(uuid) from public;
grant execute on function private.invite_days(), private.can_plan(), private.has_met(uuid) to authenticated;

commit;

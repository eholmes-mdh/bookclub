-- Adds the date poll, discussion questions, notes, bring list, already-read, wine and reminder settings
-- to a club set up before 27 December 2026, 13:00. A new database needs schema.sql alone.
-- If your club is older than the admin options, run upgrade-admins.sql first. Run this once.
begin;

-- Extras: date poll, discussion questions, who's bringing what, notes by page, already-read, wine and reminders -------------

alter table public.members add column email_reminders boolean not null default true;
grant update (email_reminders) on public.members to authenticated;
alter table public.meetups add column host_id uuid references public.members(id) on delete set null;
grant insert (host_id), update (host_id) on public.meetups to authenticated;

-- One poll at a time: every row here is a date being considered.
create table public.poll_dates (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null unique,
  created_by uuid default auth.uid() references public.members(id) on delete set null
);
create table public.poll_votes (
  date_id uuid not null references public.poll_dates(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  primary key (date_id, member_id)
);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books(id) on delete cascade,
  member_id uuid default auth.uid() references public.members(id) on delete set null,
  body text not null check (char_length(trim(body)) between 1 and 600),
  created_at timestamptz not null default now()
);

-- place is how far through the book the note is, from 0 to 1, so it means the same in every edition.
create table public.notes (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  place double precision not null check (place between 0 and 1),
  body text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table public.bring_items (
  id uuid primary key default gen_random_uuid(),
  meetup_id uuid not null references public.meetups(id) on delete cascade,
  item text not null check (char_length(trim(item)) between 1 and 80),
  member_id uuid references public.members(id) on delete set null,
  created_by uuid default auth.uid() references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.already_read (
  book_id uuid not null references public.books(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  primary key (book_id, member_id)
);

create table public.wines (
  id uuid primary key default gen_random_uuid(),
  meetup_id uuid not null references public.meetups(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  kind text not null check (kind in ('red','white','rose','fizz','other')),
  added_by uuid default auth.uid() references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.wine_scores (
  wine_id uuid not null references public.wines(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  score int not null check (score between 1 and 10),
  primary key (wine_id, member_id)
);

-- How far through a book the signed-in member is, from 0 to 1.
create function private.my_place(b uuid) returns double precision
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select least(1, case when t.pages > 0 and p.page is not null then p.page::double precision / t.pages else p.carried end)
    from public.progress p join public.books k on k.id = p.book_id
    cross join lateral (select case p.format when 'kindle' then 100 when 'hardback' then k.hardback_pages else k.paperback_pages end as pages) t
    where p.book_id = b and p.member_id = auth.uid()), 0)
$$;
revoke all on function private.my_place(uuid) from public;
grant execute on function private.my_place(uuid) to authenticated;

-- How many questions and notes exist, without giving away what they say.
create function public.waiting_counts() returns table (book_id uuid, questions bigint, notes bigint)
language sql stable security definer set search_path = '' as $$
  select b.id, (select count(*) from public.questions q where q.book_id = b.id),
         (select count(*) from public.notes n where n.book_id = b.id and private.takes_part(n.member_id))
  from public.books b where private.is_member() and b.status <> 'rec'
$$;

-- Turns the chosen date into the meet-up. Everyone who ticked it is marked as going.
create function public.choose_date(p_date uuid, p_place text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_when timestamptz;
  v_meet uuid;
begin
  if not private.is_member() then raise exception 'MEMBERS_ONLY'; end if;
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

-- Take or give back something on the list. You can't take what someone else has already claimed.
create function public.claim_item(p_item uuid, p_mine boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.takes_part(auth.uid()) then raise exception 'MEMBERS_ONLY'; end if;
  update public.bring_items set member_id = case when p_mine then auth.uid() end
    where id = p_item and (member_id is null or member_id = auth.uid());
  if not found then raise exception 'ALREADY_CLAIMED'; end if;
end $$;

revoke all on function public.waiting_counts(), public.choose_date(uuid, text), public.claim_item(uuid, boolean) from public, anon;
grant execute on function public.waiting_counts(), public.choose_date(uuid, text), public.claim_item(uuid, boolean) to authenticated;

revoke all on public.poll_dates, public.poll_votes, public.questions, public.notes, public.bring_items, public.already_read, public.wines, public.wine_scores from anon, authenticated;
grant select, delete on public.poll_dates, public.poll_votes, public.questions, public.notes, public.bring_items, public.already_read, public.wines, public.wine_scores to authenticated;
grant insert (starts_at) on public.poll_dates to authenticated;
grant insert (date_id) on public.poll_votes to authenticated;
grant insert (book_id, body) on public.questions to authenticated;
grant insert (book_id, place, body) on public.notes to authenticated;
grant insert (meetup_id, item, member_id) on public.bring_items to authenticated;
grant insert (book_id) on public.already_read to authenticated;
grant insert (meetup_id, name, kind) on public.wines to authenticated;
grant insert (wine_id, member_id, score), update (wine_id, member_id, score) on public.wine_scores to authenticated;

alter table public.poll_dates   enable row level security;
alter table public.poll_votes   enable row level security;
alter table public.questions    enable row level security;
alter table public.notes        enable row level security;
alter table public.bring_items  enable row level security;
alter table public.already_read enable row level security;
alter table public.wines        enable row level security;
alter table public.wine_scores  enable row level security;

create policy "members see poll dates" on public.poll_dates for select to authenticated using ((select private.is_member()));
create policy "members suggest dates" on public.poll_dates for insert to authenticated with check ((select private.is_member()) and starts_at > now());
create policy "suggester or admin removes dates" on public.poll_dates for delete to authenticated using ((select private.is_member()) and (created_by = (select auth.uid()) or (select private.is_admin())));
create policy "members see votes" on public.poll_votes for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
create policy "add own vote" on public.poll_votes for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "remove own vote" on public.poll_votes for delete to authenticated using (member_id = (select auth.uid()));

create policy "see own questions, and all from the meet-up date" on public.questions for select to authenticated using ((select private.is_member()) and (member_id = (select auth.uid()) or private.revealed(book_id)));
create policy "members ask questions" on public.questions for insert to authenticated with check ((select private.is_member()) and member_id = (select auth.uid()));
create policy "asker or admin removes questions" on public.questions for delete to authenticated using ((select private.is_member()) and (member_id = (select auth.uid()) or (select private.is_admin())));

create policy "see notes up to where you are" on public.notes for select to authenticated
  using ((select private.is_member()) and (member_id = (select auth.uid()) or (private.takes_part(member_id) and (private.revealed(book_id) or place <= private.my_place(book_id) + 0.000001))));
create policy "write own notes" on public.notes for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "delete own notes" on public.notes for delete to authenticated using (member_id = (select auth.uid()));

create policy "members see the list" on public.bring_items for select to authenticated using ((select private.is_member()));
create policy "members add to the list" on public.bring_items for insert to authenticated
  with check ((select private.is_member()) and (member_id is null or (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())))));
create policy "adder or admin removes from the list" on public.bring_items for delete to authenticated using ((select private.is_member()) and (created_by = (select auth.uid()) or (select private.is_admin())));

create policy "members see who has read what" on public.already_read for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
create policy "say you have read it" on public.already_read for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "take that back" on public.already_read for delete to authenticated using (member_id = (select auth.uid()));

create policy "members see wines" on public.wines for select to authenticated using ((select private.is_member()));
create policy "members add wines" on public.wines for insert to authenticated with check ((select private.is_member()));
create policy "adder or admin removes wines" on public.wines for delete to authenticated using ((select private.is_member()) and (added_by = (select auth.uid()) or (select private.is_admin())));
create policy "members see wine scores" on public.wine_scores for select to authenticated using ((select private.is_member()) and private.takes_part(member_id));
create policy "score a wine" on public.wine_scores for insert to authenticated with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));
create policy "change own wine score" on public.wine_scores for update to authenticated using (member_id = (select auth.uid())) with check (member_id = (select auth.uid()) and (select private.takes_part(auth.uid())));

commit;

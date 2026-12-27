-- Emails everyone taking part when a meet-up is planned, changed or cancelled, a week before it and the day before it.
-- Also lets admins email an invite link from the Members page.
-- Needs a Resend account with your domain verified, and your Resend API key saved in Supabase Vault
-- under the name resend_api_key. Until the key is there, this does nothing.
-- Safe to run again, for example to update an older version or change the sender address below.
begin;

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Change these two if your sender address or website ever changes.
create or replace function private.sender() returns text language sql immutable set search_path = '' as $$ select 'Read Sip Repeat <hello@bookclub.mdhconsulting.co.uk>' $$;
create or replace function private.site() returns text language sql immutable set search_path = '' as $$ select 'https://bookclub.mdhconsulting.co.uk' $$;

-- Remembers which reminders have been sent, so nobody gets the same one twice.
create table if not exists private.reminders_sent (
  meetup_id uuid not null references public.meetups(id) on delete cascade,
  days_before int not null,
  meet_date date not null,
  sent_at timestamptz not null default now(),
  primary key (meetup_id, days_before, meet_date)
);

-- What members were last told about each meet-up, and when it last changed.
create table if not exists private.meetup_notices (
  meetup_id uuid primary key references public.meetups(id) on delete cascade,
  changed_at timestamptz not null default now(),
  told_time timestamptz,
  told_place text
);
-- Meet-ups that already exist count as announced, so running this never sends a surprise email.
insert into private.meetup_notices (meetup_id, told_time, told_place)
  select id, starts_at, place from public.meetups on conflict do nothing;

-- Cancelled meet-ups that members knew about, waiting to be emailed.
create table if not exists private.meetup_cancelled (
  meetup_id uuid primary key,
  was_at timestamptz not null,
  place text not null,
  title text,
  cancelled_at timestamptz not null default now(),
  sent_at timestamptz
);

create or replace function private.note_meetup_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.meetup_notices (meetup_id) values (new.id)
    on conflict (meetup_id) do update set changed_at = now();
  return new;
end $$;
drop trigger if exists note_new_meetup on public.meetups;
create trigger note_new_meetup after insert on public.meetups for each row execute function private.note_meetup_change();
drop trigger if exists note_changed_meetup on public.meetups;
create trigger note_changed_meetup after update on public.meetups for each row
  when (old.starts_at is distinct from new.starts_at or old.place is distinct from new.place) execute function private.note_meetup_change();

create or replace function private.note_meetup_cancelled() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.meetup_cancelled (meetup_id, was_at, place, title)
    select old.id, n.told_time, coalesce(n.told_place, old.place), (select title from public.books where id = old.book_id)
    from private.meetup_notices n where n.meetup_id = old.id and n.told_time > now() and old.starts_at > now()
    on conflict do nothing;
  return old;
end $$;
drop trigger if exists note_cancelled_meetup on public.meetups;
create trigger note_cancelled_meetup before delete on public.meetups for each row execute function private.note_meetup_cancelled();

create or replace function private.html(t text) returns text
language sql immutable set search_path = '' as
$$ select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;') $$;

create or replace function private.nice_time(t timestamptz) returns text
language sql stable set search_path = '' as
$$ select to_char(t at time zone 'Europe/London', 'FMDay FMDD FMMonth') || ' at ' || to_char(t at time zone 'Europe/London', 'HH24:MI') $$;

-- Builds one email, ready for Resend. The first line of details is shown in bold.
create or replace function private.make_email(p_to text, p_name text, p_subject text, p_heading text, p_details text[], p_ask text, p_button text, p_link text, p_footer text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'from', private.sender(),
    'to', jsonb_build_array(p_to),
    'subject', p_subject,
    'text', 'Hi ' || p_name || E',\n\n' || p_heading || E'.\n\n' || array_to_string(p_details, E'\n') || E'\n\n' || p_ask || ' ' || p_link || E'\n\n' || p_footer,
    'html', '<div style="font:16px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#0f2430;max-width:480px;margin:auto;padding:24px;background:#edf5f9;border-radius:20px"><p>Hi ' || private.html(p_name) || ',</p>'
      || '<h1 style="font-size:24px;line-height:1.2;margin:0 0 12px">' || private.html(p_heading) || '</h1>'
      || '<p style="margin:0 0 16px"><b>' || private.html(p_details[1]) || '</b>' || coalesce((select string_agg('<br>' || private.html(l), '' order by k) from unnest(p_details[2:]) with ordinality as x(l, k)), '') || '</p>'
      || '<p>' || private.html(p_ask) || '</p><p><a href="' || private.html(p_link) || '" style="display:inline-block;background:#22658a;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:99px">' || private.html(p_button) || '</a></p>'
      || '<p style="font-size:13px;color:#5b717d">' || private.html(p_footer) || '</p></div>')
$$;

create or replace function private.post_emails(p_emails jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(url := 'https://api.resend.com/emails/batch', body := p_emails,
    headers := jsonb_build_object('Content-Type', 'application/json', 'User-Agent', 'read-sip-repeat/1.0',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key')),
    timeout_milliseconds := 15000);
end $$;

-- Sends one email to each member who wants them. Returns how many. The first line of details is shown in bold.
create or replace function private.email_members(p_subject text, p_heading text, p_details text[], p_ask text) returns int
language plpgsql security definer set search_path = '' as $$
declare
  lines text[] := array_remove(p_details, null);
  emails jsonb;
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'resend_api_key') then return 0; end if;
  select jsonb_agg(private.make_email(a.email, p.name, p_subject, p_heading, lines, p_ask, 'Open Read Sip Repeat', private.site(), 'You can turn these emails off in your account.')) into emails
    from (select * from public.members where takes_part and email_reminders order by created_at limit 100) p join auth.users a on a.id = p.id where a.email is not null;
  if emails is null then return 0; end if;
  perform private.post_emails(emails);
  return jsonb_array_length(emails);
end $$;

create or replace function private.email_meetup(p_meetup uuid, p_subject text, p_heading text, p_ask text) returns int
language sql security definer set search_path = '' as $$
  select private.email_members(p_subject || coalesce(': ' || b.title, ''), p_heading,
    array[private.nice_time(u.starts_at), u.place, 'Book: ' || b.title, 'Host: ' || h.name, 'Note: ' || nullif(u.note, ''),
      'Bringing: ' || (select string_agg(i.item || coalesce(' (' || c.name || ')', ' (still needed)'), ', ' order by i.created_at)
        from public.bring_items i left join public.members c on c.id = i.member_id and c.takes_part where i.meetup_id = u.id)], p_ask)
  from public.meetups u
  left join public.books b on b.id = u.book_id
  left join public.members h on h.id = u.host_id and h.takes_part
  where u.id = p_meetup
$$;

create or replace function private.send_reminders() returns int
language plpgsql security definer set search_path = '' as $$
declare
  m record;
  total int := 0;
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'resend_api_key') then return 0; end if;
  for m in
    select id, (starts_at at time zone 'Europe/London')::date as day,
           (starts_at at time zone 'Europe/London')::date - (now() at time zone 'Europe/London')::date as days
    from public.meetups where (starts_at at time zone 'Europe/London')::date - (now() at time zone 'Europe/London')::date in (1, 7)
  loop
    insert into private.reminders_sent (meetup_id, days_before, meet_date) values (m.id, m.days, m.day) on conflict do nothing;
    if not found then continue; end if;
    total := total + private.email_meetup(m.id,
      case m.days when 1 then 'Book club is tomorrow' else 'Book club is in a week' end,
      case m.days when 1 then 'Book club is tomorrow' else 'Book club is a week today' end,
      'Reply and update your progress in the app.');
  end loop;
  return total;
end $$;

-- Announces new, changed and cancelled meet-ups after five minutes, so quick corrections make one email.
create or replace function private.send_notices() returns int
language plpgsql security definer set search_path = '' as $$
declare
  m record;
  total int := 0;
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'resend_api_key') then return 0; end if;
  for m in
    select u.id, u.starts_at, u.place, n.told_time is not null as told
    from private.meetup_notices n join public.meetups u on u.id = n.meetup_id
    where n.changed_at < now() - interval '5 minutes' and u.starts_at > now()
      and (n.told_time, n.told_place) is distinct from (u.starts_at, u.place)
    for update of n skip locked
  loop
    update private.meetup_notices set told_time = m.starts_at, told_place = m.place where meetup_id = m.id;
    total := total + case when m.told
      then private.email_meetup(m.id, 'Book club has changed', 'Our next meet-up has changed', 'Check your reply still fits, and change it in the app if you need to.')
      else private.email_meetup(m.id, 'New book club date', 'We have a date for book club', 'Can you make it? Let everyone know in the app.') end;
  end loop;
  for m in
    select * from private.meetup_cancelled where sent_at is null and cancelled_at < now() - interval '5 minutes' and was_at > now() for update skip locked
  loop
    update private.meetup_cancelled set sent_at = now() where meetup_id = m.meetup_id;
    total := total + private.email_members('Book club is cancelled' || coalesce(': ' || m.title, ''), 'This meet-up has been cancelled',
      array[private.nice_time(m.was_at), m.place, 'Book: ' || m.title], 'We’ll email you when there’s a new date.');
  end loop;
  return total;
end $$;

-- Invites by email -----------------------------------------------------------

alter table public.invites add column if not exists emailed_to text, add column if not exists emailed_at timestamptz;

-- Tells the app whether to offer it: admins only, once the Resend key is saved.
create or replace function public.can_email_invites() returns boolean
language sql stable security definer set search_path = '' as
$$ select private.is_admin() and exists (select 1 from vault.decrypted_secrets where name = 'resend_api_key') $$;

create or replace function public.email_invite(p_token text, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.invites;
  addr text := lower(trim(p_email));
begin
  if not private.is_admin() then raise exception 'ADMINS_ONLY'; end if;
  if not public.can_email_invites() then raise exception 'EMAIL_NOT_READY'; end if;
  if addr is null or addr !~ '^[^@[:space:],<>"]+@[^@[:space:],<>"]+[.][^@[:space:],<>"]+$' or char_length(addr) > 254 then raise exception 'BAD_EMAIL'; end if;
  select * into v from public.invites where token = p_token and used_at is null and expires_at > now() for update;
  if not found then raise exception 'INVITE_INVALID'; end if;
  if v.emailed_at > now() - interval '1 minute' then raise exception 'JUST_SENT'; end if;
  update public.invites set emailed_to = addr, emailed_at = now() where token = p_token;
  perform private.post_emails(jsonb_build_array(private.make_email(addr, v.label, 'You’re invited to join our book club', 'You’re invited to join our book club',
    array['Read Sip Repeat', 'Pick books together, see how everyone’s getting on, and plan our meet-ups.'],
    'Create your account to get started.', 'Join the club', private.site() || '/?invite=' || v.token,
    'This link is just for you and works once, until ' || to_char(v.expires_at at time zone 'Europe/London', 'FMDD FMMonth') || '. If you weren’t expecting this, you can ignore it.')));
end $$;
revoke all on function public.can_email_invites(), public.email_invite(text, text) from public, anon;
grant execute on function public.can_email_invites(), public.email_invite(text, text) to authenticated;

revoke all on function private.sender(), private.site(), private.post_emails(jsonb), private.make_email(text, text, text, text, text[], text, text, text, text), private.send_reminders(), private.send_notices(), private.email_meetup(uuid, text, text, text), private.email_members(text, text, text[], text), private.html(text), private.nice_time(timestamptz), private.note_meetup_change(), private.note_meetup_cancelled() from public, anon, authenticated;

-- Reminders: every day at 9am GMT, which is 10am during British Summer Time. Announcements: checked every five minutes.
select cron.schedule('book-club-reminders', '0 9 * * *', 'select private.send_reminders()');
select cron.schedule('book-club-notices', '*/5 * * * *', 'select private.send_notices()');

commit;

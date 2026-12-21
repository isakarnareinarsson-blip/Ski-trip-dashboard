-- Ski trip app. All data lives in schema "trip", which the public API cannot see.
-- The browser reaches it only through the public.trip_* functions, which check a session token.
create schema if not exists trip;
revoke all on schema trip from public, anon, authenticated;

create table trip.config (
  id int primary key default 1 check (id = 1),
  pin_hash text,
  channel text not null default encode(extensions.gen_random_bytes(16), 'hex'),
  vapid_public text,
  vapid_private text
);
insert into trip.config (id) values (1);

create table trip.people (
  name text primary key,
  kind text not null default 'adult' check (kind in ('adult','child')),
  ski_team text,
  color text not null default '#1463D8',
  sort int not null default 0
);
create table trip.sessions (
  token_hash text primary key,
  person text not null references trip.people(name) on update cascade on delete cascade,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create table trip.login_fails (ip text not null, at timestamptz not null default now());
create index on trip.login_fails (at);
create table trip.cabin (key text primary key, label text not null, value text not null default '', sort int not null default 0);
create table trip.duties (day date primary key, cooks text not null default '', cleaners text not null default '', note text not null default '');
create table trip.bring (id bigint generated always as identity primary key, person text not null, item text not null check (char_length(item) between 1 and 120), done boolean not null default false, created_at timestamptz not null default now());
create table trip.outof (id bigint generated always as identity primary key, item text not null check (char_length(item) between 1 and 120), added_by text not null, done boolean not null default false, created_at timestamptz not null default now());
create table trip.stats (
  team text not null, day date not null,
  runs int not null default 0 check (runs between 0 and 100),
  vertical int not null default 0 check (vertical between 0 and 30000),
  top_speed numeric(4,1) check (top_speed between 0 and 200),
  updated_by text, updated_at timestamptz not null default now(),
  primary key (team, day)
);
create table trip.pings (
  id uuid primary key default gen_random_uuid(),
  sender text not null, targets text[] not null,
  kind text not null check (kind in ('lunch','drinks','lastrun','home','charger','custom')),
  place text not null default '', at_time text not null default '', note text not null default '',
  lat double precision, lng double precision,
  created_at timestamptz not null default now()
);
create index on trip.pings (created_at desc);
create table trip.replies (
  ping_id uuid not null references trip.pings(id) on delete cascade, person text not null,
  answer text not null check (answer in ('coming','ten','no')), at timestamptz not null default now(),
  primary key (ping_id, person)
);
create table trip.locations (person text primary key, lat double precision not null, lng double precision not null, accuracy real, updated_at timestamptz not null default now(), expires_at timestamptz not null);
create table trip.push_subs (endpoint text primary key, person text not null, p256dh text not null, auth text not null, created_at timestamptz not null default now());
create table trip.charge_reports (id bigint generated always as identity primary key, station text not null, car text not null default '', status text not null check (status in ('blocked','ok')), soc int, person text not null, at timestamptz not null default now());

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'trip' loop
    execute format('alter table trip.%I enable row level security', t);
  end loop;
end $$;

-- helpers -------------------------------------------------------------
create function trip.client_ip() returns text language sql stable set search_path = '' as $$
  select coalesce(h->>'cf-connecting-ip', split_part(h->>'x-forwarded-for', ',', 1), '?')
  from (select nullif(current_setting('request.headers', true), '')::jsonb as h) x
$$;

create function trip.check_pin(p_pin text) returns text language plpgsql volatile set search_path = '' as $$
declare v_ip text := coalesce(trip.client_ip(), '?'); v_hash text;
begin
  delete from trip.login_fails where at < now() - interval '1 day';
  if (select count(*) from trip.login_fails where ip = v_ip and at > now() - interval '15 minutes') >= 8
     or (select count(*) from trip.login_fails where at > now() - interval '1 hour') >= 40 then
    return 'locked';
  end if;
  select pin_hash into v_hash from trip.config where id = 1;
  if v_hash is not null and p_pin ~ '^\d{6}$' and extensions.crypt(p_pin, v_hash) = v_hash then return 'ok'; end if;
  insert into trip.login_fails (ip) values (v_ip);
  return 'bad';
end $$;

create function trip.who(p_token text) returns text language plpgsql volatile set search_path = '' as $$
declare v text;
begin
  update trip.sessions set last_seen = now()
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
     and created_at > now() - interval '60 days'
  returning person into v;
  if v is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  return v;
end $$;

-- public API ----------------------------------------------------------
create function public.trip_names(p_pin text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r text := trip.check_pin(p_pin);
begin
  if r <> 'ok' then return jsonb_build_object('error', r); end if;
  return jsonb_build_object('people', (select jsonb_agg(jsonb_build_object('name', name, 'color', color) order by sort) from trip.people where kind = 'adult'));
end $$;

create function public.trip_login(p_pin text, p_person text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r text := trip.check_pin(p_pin); v_token text;
begin
  if r <> 'ok' then return jsonb_build_object('error', r); end if;
  if not exists (select 1 from trip.people where name = p_person and kind = 'adult') then return jsonb_build_object('error', 'unknown_person'); end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into trip.sessions (token_hash, person) values (encode(extensions.digest(v_token, 'sha256'), 'hex'), p_person);
  return jsonb_build_object('token', v_token, 'person', p_person);
end $$;

create function public.trip_state(p_token text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me text := trip.who(p_token);
begin
  return jsonb_build_object(
    'me', me,
    'now', now(),
    'channel', (select channel from trip.config),
    'vapid', (select vapid_public from trip.config),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('name', p.name, 'kind', p.kind, 'team', p.ski_team, 'color', p.color,
        'push', exists (select 1 from trip.push_subs s where s.person = p.name)) order by p.sort), '[]') from trip.people p),
    'cabin', (select coalesce(jsonb_agg(jsonb_build_object('key', key, 'label', label, 'value', value) order by sort), '[]') from trip.cabin),
    'duties', (select coalesce(jsonb_agg(to_jsonb(d) order by day), '[]') from trip.duties d),
    'bring', (select coalesce(jsonb_agg(to_jsonb(b) order by id), '[]') from trip.bring b),
    'outof', (select coalesce(jsonb_agg(to_jsonb(o) order by done, id), '[]') from trip.outof o),
    'stats', (select coalesce(jsonb_agg(to_jsonb(s) order by day, team), '[]') from trip.stats s),
    'pings', (select coalesce(jsonb_agg(x.j order by x.created_at desc), '[]') from (
        select g.created_at, to_jsonb(g) || jsonb_build_object('replies', (select coalesce(jsonb_agg(jsonb_build_object('person', r.person, 'answer', r.answer, 'at', r.at) order by r.at), '[]') from trip.replies r where r.ping_id = g.id)) j
        from trip.pings g where g.created_at > now() - interval '24 hours' and (me = any(g.targets) or g.sender = me)
        order by g.created_at desc limit 30) x),
    'locations', (select coalesce(jsonb_agg(to_jsonb(l)), '[]') from trip.locations l where l.expires_at > now()),
    'charging', (select coalesce(jsonb_agg(to_jsonb(c) order by at desc), '[]') from trip.charge_reports c where c.at > now() - interval '6 hours')
  );
end $$;

create function public.trip_act(p_token text, p_action text, p jsonb default '{}') returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me text := trip.who(p_token); v_team text; n int := 1;
begin
  case p_action
  when 'bring.add' then
    if (select count(*) from trip.bring) >= 300 then raise exception 'list_full'; end if;
    insert into trip.bring (person, item) values (coalesce((select name from trip.people where name = p->>'person'), me), btrim(p->>'item'));
  when 'bring.toggle' then update trip.bring set done = (p->>'done')::boolean where id = (p->>'id')::bigint;
  when 'bring.del' then delete from trip.bring where id = (p->>'id')::bigint;
  when 'outof.add' then
    if (select count(*) from trip.outof) >= 300 then raise exception 'list_full'; end if;
    insert into trip.outof (item, added_by) values (btrim(p->>'item'), me);
  when 'outof.toggle' then update trip.outof set done = (p->>'done')::boolean where id = (p->>'id')::bigint;
  when 'outof.del' then delete from trip.outof where id = (p->>'id')::bigint;
  when 'cabin.set' then update trip.cabin set value = left(coalesce(p->>'value', ''), 1000) where key = p->>'key';
  when 'duty.set' then update trip.duties set cooks = left(coalesce(p->>'cooks', ''), 120), cleaners = left(coalesce(p->>'cleaners', ''), 120), note = left(coalesce(p->>'note', ''), 200) where day = (p->>'day')::date;
  when 'stats.set' then
    select ski_team into v_team from trip.people where name = me;
    if v_team is null then raise exception 'not_skiing'; end if;
    if (p->>'day')::date not between date '2026-12-26' and date '2027-01-02' then raise exception 'bad_day'; end if;
    insert into trip.stats (team, day, runs, vertical, top_speed, updated_by)
    values (v_team, (p->>'day')::date, coalesce((p->>'runs')::int, 0), coalesce((p->>'vertical')::int, 0), (p->>'top_speed')::numeric, me)
    on conflict (team, day) do update set runs = excluded.runs, vertical = excluded.vertical, top_speed = excluded.top_speed, updated_by = me, updated_at = now();
  when 'loc.share' then
    insert into trip.locations (person, lat, lng, accuracy, expires_at) values (me, (p->>'lat')::float8, (p->>'lng')::float8, (p->>'accuracy')::real, now() + interval '2 hours')
    on conflict (person) do update set lat = excluded.lat, lng = excluded.lng, accuracy = excluded.accuracy, updated_at = now(), expires_at = excluded.expires_at;
  when 'loc.stop' then delete from trip.locations where person = me;
  when 'charge.report' then
    insert into trip.charge_reports (station, car, status, soc, person) values (left(p->>'station', 60), left(coalesce(p->>'car', ''), 20), p->>'status', (p->>'soc')::int, me);
  when 'push.add' then
    if (p->>'endpoint') !~ '^https://([a-z0-9-]+\.)*(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/' then raise exception 'bad_endpoint'; end if;
    insert into trip.push_subs (endpoint, person, p256dh, auth) values (p->>'endpoint', me, p->>'p256dh', p->>'auth')
    on conflict (endpoint) do update set person = excluded.person, p256dh = excluded.p256dh, auth = excluded.auth;
  when 'push.del' then delete from trip.push_subs where endpoint = p->>'endpoint' and person = me;
  when 'logout' then delete from trip.sessions where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  else raise exception 'unknown_action';
  end case;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'rows', n);
end $$;

-- only the push edge function (service role) may call these ------------
create function public.trip_push_config(p_public text default null, p_private text default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_public is not null and p_private is not null then
    update trip.config set vapid_public = p_public, vapid_private = p_private where id = 1 and vapid_public is null;
  end if;
  return (select jsonb_build_object('public', vapid_public, 'private', vapid_private, 'channel', channel) from trip.config);
end $$;

create function public.trip_ping_create(p_token text, p jsonb) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me text := trip.who(p_token); v_targets text[]; v trip.pings;
begin
  if (select count(*) from trip.pings where sender = me and created_at > now() - interval '1 minute') >= 6 then raise exception 'slow_down'; end if;
  select array_agg(name order by sort) into v_targets from trip.people
   where kind = 'adult' and name <> me and (p->'targets' is null or jsonb_typeof(p->'targets') <> 'array' or p->'targets' ? name);
  if v_targets is null then raise exception 'no_targets'; end if;
  insert into trip.pings (sender, targets, kind, place, at_time, note, lat, lng)
  values (me, v_targets, p->>'kind', left(coalesce(p->>'place', ''), 80), left(coalesce(p->>'at_time', ''), 20), left(coalesce(p->>'note', ''), 200), (p->>'lat')::float8, (p->>'lng')::float8)
  returning * into v;
  return jsonb_build_object('ping', to_jsonb(v), 'subs', (select coalesce(jsonb_agg(to_jsonb(s)), '[]') from trip.push_subs s where s.person = any(v_targets)));
end $$;

create function public.trip_reply_create(p_token text, p_ping uuid, p_answer text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me text := trip.who(p_token); v trip.pings;
begin
  select * into v from trip.pings where id = p_ping and me = any(targets);
  if not found then raise exception 'no_ping'; end if;
  insert into trip.replies (ping_id, person, answer) values (p_ping, me, p_answer)
  on conflict (ping_id, person) do update set answer = excluded.answer, at = now();
  return jsonb_build_object('me', me, 'ping', to_jsonb(v), 'subs', (select coalesce(jsonb_agg(to_jsonb(s)), '[]') from trip.push_subs s where s.person = v.sender));
end $$;

create function public.trip_push_drop(p_endpoint text) returns void language sql volatile security definer set search_path = '' as $$
  delete from trip.push_subs where endpoint = p_endpoint
$$;

revoke all on all functions in schema trip from public, anon, authenticated;
revoke all on function public.trip_names(text), public.trip_login(text, text), public.trip_state(text), public.trip_act(text, text, jsonb),
  public.trip_push_config(text, text), public.trip_ping_create(text, jsonb), public.trip_reply_create(text, uuid, text), public.trip_push_drop(text) from public, anon, authenticated;
grant execute on function public.trip_names(text), public.trip_login(text, text), public.trip_state(text), public.trip_act(text, text, jsonb) to anon, authenticated;
grant execute on function public.trip_push_config(text, text), public.trip_ping_create(text, jsonb), public.trip_reply_create(text, uuid, text), public.trip_push_drop(text) to service_role;

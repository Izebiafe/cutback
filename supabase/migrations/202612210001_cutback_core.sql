-- Cutback initial database schema (Supabase PostgreSQL).
-- Apply once to a new dedicated Supabase project as a database migration.
-- All writes are restricted to checked RPCs. The browser needs only a
-- publishable key and the authenticated user's JWT, never a service-role key.
begin;

create table public.cutback_shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  program_title text not null default 'The Fresh Cut Club' check (char_length(btrim(program_title)) between 1 and 80),
  reward text not null default 'A free haircut' check (char_length(btrim(reward)) between 1 and 120),
  stamp_goal integer not null default 10 check (stamp_goal between 2 and 30),
  card_color text not null default '#242321' check (card_color ~ '^#[0-9a-fA-F]{6}$'),
  terms text not null default 'Earn one stamp with every paid haircut.' check (char_length(terms) <= 1000),
  join_code text not null unique default upper(replace(gen_random_uuid()::text, '-', '')),
  reminder_enabled boolean not null default true,
  reminder_days integer not null default 21 check (reminder_days between 1 and 365),
  reminder_message text not null default 'Hey {name}, it’s time for your next fresh cut! You have {stamps} stamps at {shop}. See you soon.' check (char_length(reminder_message) <= 1000),
  created_at timestamptz not null default now()
);

create table public.cutback_members (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.cutback_shops(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  contact text not null default '' check (char_length(contact) <= 160),
  member_code text not null unique default ('CB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))),
  stamps integer not null default 0 check (stamps >= 0),
  total_stamps integer not null default 0 check (total_stamps >= stamps),
  redeemed integer not null default 0 check (redeemed >= 0),
  last_visit timestamptz,
  created_at timestamptz not null default now(),
  unique (shop_id, user_id),
  unique (shop_id, id)
);

create table public.cutback_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.cutback_shops(id) on delete cascade,
  member_id uuid not null,
  event_type text not null check (event_type in ('enroll','stamp','redeem','reminder')),
  stamp_delta integer not null default 0,
  request_id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  foreign key (shop_id, member_id) references public.cutback_members(shop_id, id) on delete cascade,
  unique (shop_id, request_id),
  check ((event_type = 'stamp' and stamp_delta = 1)
     or (event_type = 'redeem' and stamp_delta < 0)
     or (event_type in ('enroll','reminder') and stamp_delta = 0))
);

-- Separate, non-API-accessible claim records. A visible member code is NOT
-- an ownership credential. The merchant issues a one-time claim token instead.
create table public.cutback_member_claims (
  member_id uuid primary key references public.cutback_members(id) on delete cascade,
  token_hash bytea not null unique,
  expires_at timestamptz not null,
  used_at timestamptz
);

create index cutback_shops_owner_idx on public.cutback_shops(owner_id);
create index cutback_members_shop_idx on public.cutback_members(shop_id);
create index cutback_members_user_idx on public.cutback_members(user_id);
create index cutback_events_shop_time_idx on public.cutback_events(shop_id, created_at desc);
create index cutback_events_member_time_idx on public.cutback_events(member_id, created_at desc);

alter table public.cutback_shops enable row level security;
alter table public.cutback_members enable row level security;
alter table public.cutback_events enable row level security;
alter table public.cutback_member_claims enable row level security;

-- Authorization helpers are deliberately private (not exposed as public RPCs).
-- Security-definer avoids recursive RLS between shops and memberships.
create schema cutback_private;
revoke all on schema cutback_private from public, anon, authenticated;

create function cutback_private.is_owner(p_shop uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.cutback_shops s
    where s.id = p_shop and s.owner_id = auth.uid()
  )
$$;
revoke all on function cutback_private.is_owner(uuid) from public, anon, authenticated;
grant usage on schema cutback_private to authenticated;
grant execute on function cutback_private.is_owner(uuid) to authenticated;

create function cutback_private.is_member(p_member uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.cutback_members m
    where m.id = p_member and m.user_id = auth.uid()
  )
$$;
revoke all on function cutback_private.is_member(uuid) from public, anon, authenticated;
grant execute on function cutback_private.is_member(uuid) to authenticated;

create function cutback_private.belongs_to_shop(p_shop uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.cutback_members m
    where m.shop_id = p_shop and m.user_id = auth.uid()
  )
$$;
revoke all on function cutback_private.belongs_to_shop(uuid) from public, anon, authenticated;
grant execute on function cutback_private.belongs_to_shop(uuid) to authenticated;

-- Revoke default CRUD grants, then allow strictly scoped reads.
revoke all on public.cutback_shops, public.cutback_members, public.cutback_events,
  public.cutback_member_claims from public, anon, authenticated;
grant select on public.cutback_shops, public.cutback_members, public.cutback_events to authenticated;

create policy merchant_and_member_shop_read on public.cutback_shops
  for select to authenticated using (
    owner_id = (select auth.uid()) or cutback_private.belongs_to_shop(id)
  );
create policy merchant_or_self_member_read on public.cutback_members
  for select to authenticated using (
    cutback_private.is_owner(shop_id) or user_id = (select auth.uid())
  );
create policy merchant_or_self_event_read on public.cutback_events
  for select to authenticated using (
    cutback_private.is_owner(shop_id) or cutback_private.is_member(member_id)
  );
-- No direct INSERT, UPDATE, DELETE or token-table policy is granted.

-- An authenticated account can open a merchant workspace. Ownership comes
-- from the verified JWT, not a user-supplied role or ID.
create function cutback_private.cutback_create_shop(p_name text)
returns public.cutback_shops
language plpgsql security definer set search_path = ''
as $$
declare v_shop public.cutback_shops;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  insert into public.cutback_shops(owner_id, name)
    values (auth.uid(), btrim(p_name)) returning * into v_shop;
  return v_shop;
end
$$;
revoke all on function cutback_private.cutback_create_shop(text) from public, anon, authenticated;
grant execute on function cutback_private.cutback_create_shop(text) to authenticated;

-- Settings cannot change ownership, the shop identifier, or join code.
create function cutback_private.cutback_save_program(
  p_shop uuid, p_name text, p_title text, p_reward text,
  p_goal integer, p_color text, p_terms text
) returns public.cutback_shops
language plpgsql security definer set search_path = ''
as $$
declare v_shop public.cutback_shops;
begin
  if not cutback_private.is_owner(p_shop) then raise exception 'Merchant access required'; end if;
  update public.cutback_shops set name = btrim(p_name), program_title = btrim(p_title),
    reward = btrim(p_reward), stamp_goal = p_goal, card_color = p_color, terms = p_terms
    where id = p_shop returning * into v_shop;
  return v_shop;
end
$$;
revoke all on function cutback_private.cutback_save_program(uuid,text,text,text,integer,text,text) from public, anon, authenticated;
grant execute on function cutback_private.cutback_save_program(uuid,text,text,text,integer,text,text) to authenticated;

create function cutback_private.cutback_save_reminders(
  p_shop uuid, p_enabled boolean, p_days integer, p_message text
) returns public.cutback_shops
language plpgsql security definer set search_path = ''
as $$
declare v_shop public.cutback_shops;
begin
  if not cutback_private.is_owner(p_shop) then raise exception 'Merchant access required'; end if;
  update public.cutback_shops set reminder_enabled = p_enabled,
    reminder_days = p_days, reminder_message = p_message
    where id = p_shop returning * into v_shop;
  return v_shop;
end
$$;
revoke all on function cutback_private.cutback_save_reminders(uuid,boolean,integer,text) from public, anon, authenticated;
grant execute on function cutback_private.cutback_save_reminders(uuid,boolean,integer,text) to authenticated;

-- Merchant-created walk-in record (not automatically linked to an identity).
create function cutback_private.cutback_enroll_member(p_shop uuid, p_name text, p_contact text default '')
returns public.cutback_members
language plpgsql security definer set search_path = ''
as $$
declare v_member public.cutback_members;
begin
  if not cutback_private.is_owner(p_shop) then raise exception 'Merchant access required'; end if;
  insert into public.cutback_members(shop_id, name, contact)
    values (p_shop, btrim(p_name), coalesce(btrim(p_contact), '')) returning * into v_member;
  insert into public.cutback_events(shop_id,member_id,event_type)
    values (p_shop,v_member.id,'enroll');
  return v_member;
end
$$;
revoke all on function cutback_private.cutback_enroll_member(uuid,text,text) from public, anon, authenticated;
grant execute on function cutback_private.cutback_enroll_member(uuid,text,text) to authenticated;

-- Authenticated customers join via the merchant's shared invitation code.
-- Repeated joins return the existing membership, rather than minting new cards.
create function cutback_private.cutback_join_shop(p_join_code text, p_name text)
returns public.cutback_members
language plpgsql security definer set search_path = ''
as $$
declare v_shop uuid; v_member public.cutback_members;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select id into v_shop from public.cutback_shops
    where join_code = upper(btrim(p_join_code));
  if v_shop is null then raise exception 'Invalid shop invitation'; end if;
  insert into public.cutback_members(shop_id,user_id,name)
    values (v_shop,auth.uid(),btrim(p_name))
    on conflict (shop_id,user_id) do nothing returning * into v_member;
  if v_member.id is null then
    select * into v_member from public.cutback_members
      where shop_id = v_shop and user_id = auth.uid();
  else
    insert into public.cutback_events(shop_id,member_id,event_type)
      values (v_shop,v_member.id,'enroll');
  end if;
  return v_member;
end
$$;
revoke all on function cutback_private.cutback_join_shop(text,text) from public, anon, authenticated;
grant execute on function cutback_private.cutback_join_shop(text,text) to authenticated;

-- Merchant issues a separate time-limited token for an existing walk-in.
-- Token is returned once and only its SHA-256 digest is stored.
create function cutback_private.cutback_issue_claim(p_member uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare v_member public.cutback_members; v_token text;
begin
  select * into v_member from public.cutback_members where id = p_member for update;
  if v_member.id is null or not cutback_private.is_owner(v_member.shop_id) then
    raise exception 'Merchant access required';
  end if;
  if v_member.user_id is not null then raise exception 'Member already linked'; end if;
  v_token := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  insert into public.cutback_member_claims(member_id,token_hash,expires_at)
    values (p_member,sha256(convert_to(v_token,'UTF8')),now()+interval '24 hours')
    on conflict(member_id) do update set token_hash=excluded.token_hash,
      expires_at=excluded.expires_at, used_at=null;
  return v_token;
end
$$;
revoke all on function cutback_private.cutback_issue_claim(uuid) from public, anon, authenticated;
grant execute on function cutback_private.cutback_issue_claim(uuid) to authenticated;

-- Claiming is one-time and race-safe. Standard member codes do not grant
-- access; only the separately issued bearer token can link a walk-in record.
create function cutback_private.cutback_claim_member(p_token text)
returns public.cutback_members
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid; v_member public.cutback_members; v_claim public.cutback_member_claims;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select member_id into v_id from public.cutback_member_claims
    where token_hash=sha256(convert_to(btrim(p_token),'UTF8'));
  if v_id is null then raise exception 'Invalid or expired claim'; end if;
  -- Acquire the member lock before the claim lock, matching token issuance.
  select * into v_member from public.cutback_members where id=v_id for update;
  select * into v_claim from public.cutback_member_claims where member_id=v_id for update;
  if v_member.id is null or v_member.user_id is not null
     or v_claim.member_id is null or v_claim.used_at is not null
     or v_claim.expires_at <= now()
     or v_claim.token_hash <> sha256(convert_to(btrim(p_token),'UTF8')) then
    raise exception 'Invalid or expired claim';
  end if;
  if exists (select 1 from public.cutback_members
    where shop_id=v_member.shop_id and user_id=auth.uid()) then
    raise exception 'You already have a membership at this shop';
  end if;
  update public.cutback_members set user_id=auth.uid() where id=v_id returning * into v_member;
  update public.cutback_member_claims set used_at=now() where member_id=v_id;
  return v_member;
end
$$;
revoke all on function cutback_private.cutback_claim_member(text) from public, anon, authenticated;
grant execute on function cutback_private.cutback_claim_member(text) to authenticated;

-- Single merchant-only transactional RPC. Lock rows and use a request UUID
-- to prevent a retried request from double-stamping/redeeming.
create function cutback_private.cutback_record_action(p_member uuid,p_action text,p_request_id uuid)
returns public.cutback_members
language plpgsql security definer set search_path = ''
as $$
declare
  v_member public.cutback_members;
  v_shop public.cutback_shops;
  v_existing public.cutback_events;
  v_delta integer;
begin
  if p_request_id is null or p_action is null or p_action not in ('stamp','redeem','reminder') then
    raise exception 'Invalid loyalty action';
  end if;
  select * into v_member from public.cutback_members where id=p_member for update;
  if v_member.id is null or not cutback_private.is_owner(v_member.shop_id) then
    raise exception 'Merchant access required';
  end if;
  select * into v_shop from public.cutback_shops where id=v_member.shop_id for share;

  select * into v_existing from public.cutback_events
    where shop_id=v_member.shop_id and request_id=p_request_id;
  if v_existing.id is not null then
    if v_existing.member_id<>p_member or v_existing.event_type<>p_action then
      raise exception 'Request identifier already used';
    end if;
    return v_member;
  end if;

  if p_action='stamp' then
    if v_member.stamps >= v_shop.stamp_goal then raise exception 'Redeem the completed card first'; end if;
    v_delta := 1;
    update public.cutback_members set stamps=stamps+1,total_stamps=total_stamps+1,
      last_visit=now() where id=p_member returning * into v_member;
  elsif p_action='redeem' then
    if v_member.stamps < v_shop.stamp_goal then raise exception 'Reward not earned yet'; end if;
    v_delta := -v_shop.stamp_goal;
    update public.cutback_members set stamps=stamps+v_delta,redeemed=redeemed+1,
      last_visit=now() where id=p_member returning * into v_member;
  else
    v_delta := 0; -- Logs manual follow-up; does not claim a message was sent.
  end if;
  insert into public.cutback_events(shop_id,member_id,event_type,stamp_delta,request_id)
    values (v_member.shop_id,p_member,p_action,v_delta,p_request_id);
  return v_member;
end
$$;
revoke all on function cutback_private.cutback_record_action(uuid,text,uuid) from public, anon, authenticated;
grant execute on function cutback_private.cutback_record_action(uuid,text,uuid) to authenticated;

-- Public API wrappers call checked privileged implementations in the private schema.

create function public.cutback_create_shop(p_name text) returns public.cutback_shops
language sql security invoker set search_path = ''
as $$ select cutback_private.cutback_create_shop(p_name) $$;
revoke all on function public.cutback_create_shop(text) from public, anon, authenticated;
grant execute on function public.cutback_create_shop(text) to authenticated;


create function public.cutback_save_program(p_shop uuid, p_name text, p_title text, p_reward text, p_goal integer, p_color text, p_terms text) returns public.cutback_shops
language sql security invoker set search_path = ''
as $$ select cutback_private.cutback_save_program(p_shop,p_name,p_title,p_reward,p_goal,p_color,p_terms) $$;
revoke all on function public.cutback_save_program(uuid,text,text,text,integer,text,text) from public, anon, authenticated;
grant execute on function public.cutback_save_program(uuid,text,text,text,integer,text,text) to authenticated;


create function public.cutback_save_reminders(p_shop uuid, p_enabled boolean, p_days integer, p_message text) returns public.cutback_shops
language sql security invoker set search_path = ''
as $$ select cutback_private.cutback_save_reminders(p_shop,p_enabled,p_days,p_message) $$;
revoke all on function public.cutback_save_reminders(uuid,boolean,integer,text) from public, anon, authenticated;
grant execute on function public.cutback_save_reminders(uuid,boolean,integer,text) to authenticated;


create function public.cutback_enroll_member(p_shop uuid, p_name text, p_contact text default '') returns public.cutback_members
language sql security invoker set search_path = ''
as $$ select cutback_private.cutback_enroll_member(p_shop,p_name,p_contact) $$;
revoke all on function public.cutback_enroll_member(uuid,text,text) from public, anon, authenticated;
grant execute on function public.cutback_enroll_member(uuid,text,text) to authenticated;


create function public.cutback_join_shop(p_join_code text, p_name text) returns public.cutback_members
language sql security invoker set search_path = ''
as $$ select cutback_private.cutback_join_shop(p_join_code,p_name) $$;
revoke all on function public.cutback_join_shop(text,text) from public, anon, authenticated;
grant execute on function public.cutback_join_shop(text,text) to authenticated;


create function public.cutback_issue_claim(p_member uuid) returns text
language sql security invoker set search_path = ''
as $$ select cutback_private.cutback_issue_claim(p_member) $$;
revoke all on function public.cutback_issue_claim(uuid) from public, anon, authenticated;
grant execute on function public.cutback_issue_claim(uuid) to authenticated;


create function public.cutback_claim_member(p_token text) returns public.cutback_members
language sql security invoker set search_path = ''
as $$ select cutback_private.cutback_claim_member(p_token) $$;
revoke all on function public.cutback_claim_member(text) from public, anon, authenticated;
grant execute on function public.cutback_claim_member(text) to authenticated;


create function public.cutback_record_action(p_member uuid,p_action text,p_request_id uuid) returns public.cutback_members
language sql security invoker set search_path = ''
as $$ select cutback_private.cutback_record_action(p_member,p_action,p_request_id) $$;
revoke all on function public.cutback_record_action(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.cutback_record_action(uuid,text,uuid) to authenticated;

commit;

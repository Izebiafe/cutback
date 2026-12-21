-- Shop-level visual identity. Logos are intentionally public brand assets;
-- all mutations are still scoped to the business owner.
begin;
alter table public.cutback_shops
  add column brand_accent text not null default '#b63827'
    check (brand_accent ~ '^#[0-9a-fA-F]{6}$'),
  add column brand_tagline text not null default ''
    check (char_length(brand_tagline) <= 100),
  add column brand_logo_path text
    check (brand_logo_path is null or (
      split_part(brand_logo_path,'/',1) = id::text and
      brand_logo_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
    ));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('cutback-branding','cutback-branding',true,2097152,
  array['image/png','image/jpeg','image/webp']);

create function cutback_private.can_manage_logo(p_path text)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select case when p_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
    then cutback_private.is_owner(split_part(p_path,'/',1)::uuid)
    else false end
$$;
revoke all on function cutback_private.can_manage_logo(text) from public, anon, authenticated;
grant execute on function cutback_private.can_manage_logo(text) to authenticated;

create policy cutback_brand_logo_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cutback-branding' and cutback_private.can_manage_logo(name));
create policy cutback_brand_logo_owner_read on storage.objects for select to authenticated
  using (bucket_id = 'cutback-branding' and cutback_private.can_manage_logo(name));
create policy cutback_brand_logo_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cutback-branding' and cutback_private.can_manage_logo(name));

create function cutback_private.cutback_save_brand(
  p_shop uuid, p_accent text, p_tagline text, p_logo_path text
) returns public.cutback_shops
language plpgsql security definer set search_path = ''
as $$
declare v_shop public.cutback_shops;
begin
  if not cutback_private.is_owner(p_shop) then raise exception 'Merchant access required'; end if;
  if p_logo_path is not null and (
    not cutback_private.can_manage_logo(p_logo_path) or
    split_part(p_logo_path,'/',1) <> p_shop::text or
    not exists (select 1 from storage.objects where bucket_id='cutback-branding' and name=p_logo_path)
  ) then raise exception 'Upload a valid logo for this shop first'; end if;
  update public.cutback_shops set brand_accent=lower(p_accent),
    brand_tagline=btrim(p_tagline), brand_logo_path=p_logo_path
    where id=p_shop returning * into v_shop;
  return v_shop;
end
$$;
revoke all on function cutback_private.cutback_save_brand(uuid,text,text,text) from public, anon, authenticated;
grant execute on function cutback_private.cutback_save_brand(uuid,text,text,text) to authenticated;

create function public.cutback_save_brand(p_shop uuid,p_accent text,p_tagline text,p_logo_path text)
returns public.cutback_shops language sql security invoker set search_path = ''
as $$ select cutback_private.cutback_save_brand(p_shop,p_accent,p_tagline,p_logo_path) $$;
revoke all on function public.cutback_save_brand(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.cutback_save_brand(uuid,text,text,text) to authenticated;

-- Invite links reveal only the public-facing programme information, not
-- the shop ID, owner, join code, membership, events, or reminder details.
create function cutback_private.cutback_invite_brand(p_join_code text)
returns table(name text, program_title text, reward text, stamp_goal integer, card_color text,
  brand_accent text,brand_tagline text,brand_logo_path text)
language sql stable security definer set search_path = ''
as $$
  select s.name,s.program_title,s.reward,s.stamp_goal,s.card_color,s.brand_accent,s.brand_tagline,s.brand_logo_path
  from public.cutback_shops s
  where length(btrim(p_join_code))=32 and s.join_code=upper(btrim(p_join_code))
$$;
revoke all on function cutback_private.cutback_invite_brand(text) from public, anon, authenticated;
grant usage on schema cutback_private to anon;
grant execute on function cutback_private.cutback_invite_brand(text) to anon,authenticated;

create function public.cutback_invite_brand(p_join_code text)
returns table(name text, program_title text, reward text, stamp_goal integer, card_color text,
  brand_accent text,brand_tagline text,brand_logo_path text)
language sql stable security invoker set search_path = ''
as $$ select * from cutback_private.cutback_invite_brand(p_join_code) $$;
revoke all on function public.cutback_invite_brand(text) from public, anon, authenticated;
grant execute on function public.cutback_invite_brand(text) to anon,authenticated;
commit;

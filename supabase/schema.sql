-- 食刻 Shike v2.0.0 · 云同步、餐食缩略图存储与账号注销结构（Supabase / PostgreSQL）
-- 用法：在 Supabase Dashboard → SQL Editor 新建查询，整段粘贴并运行。
-- 1. public.shike_sync_state：每账号一行业务快照（支持明文 JSONB 或端到端加密 E2EE 密文信封）。
-- 2. storage.buckets / storage.objects：可选餐食缩略图私有桶 shike-photos，严格按 auth.uid() 目录隔离。
-- 3. public.shike_delete_own_account()：已登录用户自助注销账号并级联清除所有云端数据。

-- =====================================================================
-- 1) 业务快照同步表
-- =====================================================================
create table if not exists public.shike_sync_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.shike_sync_state enable row level security;
revoke all on table public.shike_sync_state from anon, authenticated;
grant select, insert, update, delete on table public.shike_sync_state to authenticated;

drop policy if exists "shike_sync_state_select_own" on public.shike_sync_state;
create policy "shike_sync_state_select_own"
  on public.shike_sync_state for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "shike_sync_state_insert_own" on public.shike_sync_state;
create policy "shike_sync_state_insert_own"
  on public.shike_sync_state for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "shike_sync_state_update_own" on public.shike_sync_state;
create policy "shike_sync_state_update_own"
  on public.shike_sync_state for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "shike_sync_state_delete_own" on public.shike_sync_state;
create policy "shike_sync_state_delete_own"
  on public.shike_sync_state for delete to authenticated
  using (auth.uid() = user_id);

create or replace function public.shike_sync_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists shike_sync_state_touch on public.shike_sync_state;
create trigger shike_sync_state_touch
  before insert or update on public.shike_sync_state
  for each row execute function public.shike_sync_touch_updated_at();

-- =====================================================================
-- 2) 可选餐食照片云同步私有桶（shike-photos）
--    路径规范：{auth.uid()}/{imageId}.jpg，单文件限制 2MB
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shike-photos', 'shike-photos', false, 2097152, array['image/jpeg', 'image/webp', 'image/png'])
on conflict (id) do update
set public = false,
    file_size_limit = 2097152,
    allowed_mime_types = array['image/jpeg', 'image/webp', 'image/png'];

drop policy if exists "shike_photos_select_own" on storage.objects;
create policy "shike_photos_select_own"
  on storage.objects for select to authenticated
  using (bucket_id = 'shike-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "shike_photos_insert_own" on storage.objects;
create policy "shike_photos_insert_own"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'shike-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "shike_photos_update_own" on storage.objects;
create policy "shike_photos_update_own"
  on storage.objects for update to authenticated
  using (bucket_id = 'shike-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'shike-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "shike_photos_delete_own" on storage.objects;
create policy "shike_photos_delete_own"
  on storage.objects for delete to authenticated
  using (bucket_id = 'shike-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- =====================================================================
-- 3) 自助注销账号 RPC（仅允许删除当前登录用户自身及关联数据）
-- =====================================================================
create or replace function public.shike_delete_own_account()
returns void
language plpgsql
security definer
set search_path = public, auth, storage
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  delete from storage.objects where bucket_id = 'shike-photos' and (storage.foldername(name))[1] = v_uid::text;
  delete from public.shike_sync_state where user_id = v_uid;
  delete from auth.users where id = v_uid;
end;
$$;

revoke all on function public.shike_delete_own_account() from public, anon;
grant execute on function public.shike_delete_own_account() to authenticated;

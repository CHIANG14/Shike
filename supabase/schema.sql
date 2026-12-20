-- 食刻 Shike · 云同步数据库结构（Supabase / PostgreSQL）
-- 用法：在 Supabase Dashboard → SQL Editor 新建查询，整段粘贴并运行。
-- 每个账号只保存一份合并后的业务快照（JSONB）；revision 用于多设备并发写入保护。
-- 业务数据不包含 API Key、餐食照片与打卡照片。

create table if not exists public.shike_sync_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);

-- 只允许已登录用户通过 PostgREST 访问自己的那一行；匿名键读不到任何人的数据。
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

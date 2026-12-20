# 食刻云同步 · Supabase 配置

食刻的账号与云同步使用你自己的 [Supabase](https://supabase.com/) 项目：Supabase Auth 负责邮箱 + 密码账号，PostgreSQL 表 `shike_sync_state` 保存账号快照，RLS 保证每个账号只能读写自己的那一行。

## 1. 创建项目

1. 登录 [Supabase Dashboard](https://supabase.com/dashboard)，新建一个项目（免费套餐足够个人使用），记下数据库密码并选择离你较近的区域。
2. 项目创建完成后，打开 **SQL Editor** → **New query**，把本目录 [`schema.sql`](schema.sql) 的全部内容粘贴进去运行。执行成功后会看到 `Success. No rows returned`。
3. **把表暴露给 Data API**（新版 Supabase 默认不会自动暴露新表）：打开 **Integrations → Data API → Settings**，在 **Exposed tables** 里勾选 `public.shike_sync_state` 并保存；保存后应显示 `1 of 1 tables exposed`。如果先打开了 “Automatically expose new tables”，这一步可以省略。也可以在 SQL Editor 执行 `notify pgrst, 'reload schema';`，或在 Data API 设置页保存后等待几秒让 PostgREST 刷新。

## 2. 开启邮箱登录

新版后台路径为 **Authentication → Sign In / Providers → Email**（在 `CONFIGURATION` 分组下），确保 Email 已启用。

- 开发/自用最方便：关闭 **Confirm email**。这样注册后立即返回登录会话，App 可以自动同步。
- 保持 Confirm email 开启也可以：注册后到邮箱点击确认链接（链接跳到默认 Site URL 404 不影响邮箱验证），再回到 App 用同一邮箱密码登录。

App 使用 Supabase Auth 的邮箱 + 密码登录；不需要配置 OAuth 或重定向地址。

## 3. 取得公开配置

打开 **Project Settings → API**（或 **Data API**），复制：

- **Project URL**：`https://<project-ref>.supabase.co`
- **anon / public key**：`sb_publishable_...` 或旧版 `eyJ...` 的 anon key

不要使用 **service_role** key，也不要把它写进 App、网页或 Git 仓库。

把这两个值填入 [`web/js/data.js`](../web/js/data.js) 顶部的 `CLOUD_CONFIG`：

```js
const CLOUD_CONFIG = {
  url: 'https://<project-ref>.supabase.co',
  anonKey: '<anon public key>'
};
```

Supabase 的 anon key 本来就是给客户端使用的公开标识，不是管理员密钥；真正的权限边界是 `schema.sql` 中的 RLS 策略。重新执行 `tools/build-android.ps1` 即可把配置打包进新的 APK。

> 浏览器本地调试时也可以在控制台写 `localStorage['shike.cloud.config.v1'] = JSON.stringify({url, anonKey})` 覆盖打包配置（仅用于测试，正式用户不需要操作）。

## 4. 验证 RLS（推荐）

在 SQL Editor 用 `anon` 身份查询应返回 0 行且无法写入；App 登录后只返回自己的行。可以用下面语句在 SQL Editor 检查 RLS 已开启：

```sql
select relname, relrowsecurity
from pg_class
where relname = 'shike_sync_state';
-- relrowsecurity 应为 true
```

表的访问规则：

| 操作 | 允许条件 |
| --- | --- |
| select | `auth.uid() = user_id` |
| insert | `auth.uid() = user_id` |
| update | `auth.uid() = user_id`（using + with check） |
| delete | `auth.uid() = user_id` |

`anon` 角色没有任何表权限；`authenticated` 也只能访问自己 `user_id` 的行。

## 5. 同步协议概览

- 表结构：`user_id uuid primary key`、`state jsonb`、`revision bigint`、`updated_at timestamptz`。
- 客户端：`GET /rest/v1/shike_sync_state?user_id=eq.<uid>&select=state,revision` → 在本机与云端快照之间做合并 → `PATCH ...?user_id=eq.<uid>&revision=eq.<rev>` 带 `revision=rev+1` 与 `Prefer: return=representation`；首次写入用 `POST`。若 0 行返回（其他设备先写入，或 revision 已被占用）就重新拉取、合并并重试，最多 4 次。
- 多设备合并：不同记录取并集；同一条记录以 `updatedAt` 较新者为准；删除通过墓碑 `sync.tombstones` 传播；体重同一天只保留更新时间较新的一条；教练对话按 `id` 并集、按时间排序；档案与目标分别用 `profileUpdatedAt`/`goalsUpdatedAt` 记录修改时间。
- 冲突只会存在于同一记录被两台设备同时修改的情况，此时较新的 `updatedAt` 获胜（删除在时间相同时优先）。不同设备新增的记录不会互相覆盖。
- 密码：由 Supabase Auth 管理；App 不保存密码，只保存 Supabase 的 access/refresh token（存于当前设备 WebView 本地存储，登出时清除并调用 Supabase logout）。
- 业务数据：不包含餐食照片（IndexedDB）与 AI API Key（Android Keystore）。照片仍只留在拍摄设备。

## 6. 常见问题

- **提示“云端数据表不存在”**：没有运行 `schema.sql`，或运行在了别的项目。
- **提示 RLS/权限错误**：确认 `schema.sql` 整段执行成功，且用了 anon key（不是 service_role）。
- **注册后没有立即登录**：项目开启了 Confirm email；去邮箱点击确认链接后回来登录即可，或在 Auth 设置里关闭 Confirm email。
- **登录过期**：客户端会用 refresh token 自动刷新；刷新失败会清除登录状态并在“我的 → 账号与云同步”提示重新登录，本地记录不会丢失。
- **换账号**：退出后在同一设备注册/登录另一个账号，如果本机还有上一个账号的记录，App 会弹窗确认“覆盖本机”；取消则不会切换，原账号云端数据也不会受影响。

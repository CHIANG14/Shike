# 食刻 Shike

> 好好吃饭，也好好照顾自己。

食刻是一款轻量、本地优先的 AI 营养手账：有 Android App，也有可直接在 iPhone 上使用的**网页版 PWA**。拍一餐，让大模型把它拆成**逐项食物清单**，估算每项的重量区间、热量、蛋白质、碳水与脂肪，再勾选、微调并保存到某一天某一餐。它还提供营养目标、健身记录、体重与身体档案，以及一个基于你填写 API Key 的 AI 教练——可以聊训练和饮食，也可以聊任何话题。

![食刻 · 产品总览](docs/overview.png)

> 总览图沿用 v1.0 的界面排布；v1.1.0–v1.3.1 陆续新增运动记录周期视图、粘贴识图文字、Supabase 云同步、应用内更新、多会话教练与预测追问以及 iPhone PWA；**v2.0.0 全面升级为模块化双端健康助手**，新增常吃模板/一键复用、条码扫描与营养成分表 OCR、饮食周期统计与一键 AI 复盘、饮水与轻断食打卡、体脂与围度、**运动截图/文字描述 AI 录入**、SSE 流式教练与行动卡片、对话/识图双服务商、识餐偏好与参数、账号闭环/E2EE 端到端加密/照片云同步、CSV & Markdown 导出、Android Health Connect/桌面小组件/本地提醒/分享直达、iOS Swift 原生壳云编译与 AI 提示词回归评测集。

## v2.0.0 更新亮点

- **降低日常记录摩擦**：常吃食物/餐次模板与历史餐次「再吃一顿」（0 Token 复用）；包装食品条码实时扫码/离线常见包装库 + 背面「营养成分表」OCR（自动 kJ→kcal）；饮食页新增 7/30 天周期统计（热量达标率、宏量均线、热量缺口 vs 体重对照图）与一键 AI 饮食复盘；今日页新增饮水打卡与 14:10/16:8/18:6 轻断食计时；体重记录扩展体脂与腰/臀/胸/臂围度。
- **截图或文字描述添加运动记录（新增）**：记运动支持「手动 / 文字描述 / 运动截图」三模式，可上传 Keep、Apple 健身、华为运动健康、佳明或跑步机截图，或直接自然语言描述多段训练，由 AI 拆成可勾选、可编辑的运动清单批量入账。
- **升级 AI 体验**：教练接入 **SSE 流式逐字输出**（支持中途停止生成）；支持**对话模型与识图模型分服务商/独立密钥配置**；教练支持 `shike-action` **结构化行动卡片**（聊天中一键确认记餐/记运动/记饮水/记体重/调目标）；支持自定义识餐风格偏好（外食重油/减脂保守/控蛋白优先）与模型参数。
- **云端与数据资产闭环**：账号面板补齐**修改密码、找回密码邮件、自助注销账号**（需在 Supabase 执行最新 [supabase/schema.sql](supabase/schema.sql)）；支持**端到端加密（E2EE，PBKDF2 + AES-256-GCM）**与可选**餐食照片云同步（Supabase Storage 私有桶）**；导出支持 **JSON 备份 / CSV 明细表 / Markdown 周期报告**。
- **原生生态与工程演进**：前端重构为浏览器原生 **ES Modules**（零构建、零第三方依赖）；Android 端新增 **Health Connect（Android 14+）**、**桌面小组件（Widget）**、**本地温和提醒**、**系统分享直达图片识餐/识运动**（PWA 同步支持 Web Share Target）；新增原生 **iOS Swift 壳**（[ios/](ios/) + [GitHub Actions 云编译 `.ipa`](.github/workflows/ios-build.yml)）；内置 **AI 提示词回归评测集**（[tools/eval/](tools/eval/)）。

## 在 iPhone 上使用（网页版 PWA / 原生壳云编译）

iPhone 既可以直接使用免安装的网页版 PWA：

**<https://chiang14.github.io/Shike/>**

也可以通过仓库内新增的 [ios/](ios/) 原生 Swift 壳与 [.github/workflows/ios-build.yml](.github/workflows/ios-build.yml) 在 GitHub Actions（`macos-latest`）自动产出未签名 `.ipa`，配合 Sideloadly / SideStore 侧载或接入 TestFlight（原生 Keychain 双密钥加密、HealthKit 同步、无 CORS 限制）。

1. 网页版用法：在 iPhone 上用 **Safari** 打开上面的链接 → 点底部「分享」→ **「添加到主屏幕」** →「添加」。
2. 已有 Android 记录：在「我的 → 账号与云同步」登录同一个 Supabase 账号即可多设备自动合并（支持端到端加密与可选照片云同步）。

## 直接安装（Android）

- 安装包：[dist/shike-2.0.0.apk](dist/shike-2.0.0.apk)
- 版本：`2.0.0`（versionCode 7）
- 大小：774,403 字节（约 0.74 MiB）
- SHA-256：`c6c3511735073577be5969dc70578c311ff89d8f74cc71ad2cd4b8d8a51ab7fe`
- 系统要求：Android 8.0 及以上（minSdk 26，targetSdk 34，compileSdk 35；Health Connect 系统 API 需 Android 14+）
- 权限：`INTERNET`、`REQUEST_INSTALL_PACKAGES`（应用内更新）、`POST_NOTIFICATIONS`（可选温和提醒）、`health.READ_STEPS` / `health.READ_ACTIVE_CALORIES_BURNED`（可选健康同步）
- 签名：自签名发布证书，证书主题 `CN=Shike, OU=Mobile, O=Shike, L=Shanghai, ST=Shanghai, C=CN`，APK Signature Scheme v2 + v3 验证通过

```powershell
adb install -r .\dist\shike-2.0.0.apk
```

也可以把 APK 发送到手机上，允许“安装未知来源应用”后安装。首次打开会看到引导页；没有 API Key 也可以先点**先体验示例**，体验完整界面与示例识别结果。

## 能做什么

| 模块 | 能力 |
| --- | --- |
| 网页版 PWA / iPhone | **网页版新增**：<https://chiang14.github.io/Shike/>；用 Safari 打开后可「添加到主屏幕」全屏使用；AI 识餐 / 教练由浏览器直连你填写的模型；支持 Supabase 账号登录与多设备同步；Service Worker 离线缓存应用壳；Android 原生装的 Keystore / 安装更新不适用于网页版 |
| 今日 | 今日摄入、运动消耗与“还可摄入”环形进度；蛋白质/碳水/脂肪三条进度；快捷识餐与记运动；**今日餐盘在运动记录上方**，运动记录支持日/周/月及周期切换、柱状图和记录列表（日/周/月选项居中） |
| AI 识餐 | 拍照或相册选图 → 压缩后发给你配置的视觉模型 → **逐项**输出食物、估重区间、热量区间、蛋白质/碳水/脂肪区间与整餐小贴士；可取消勾选、逐项调整；选择餐次后**新建一餐或并入已有餐次** |
| 粘贴 AI 识图结果 | **v1.1.0 新增**：把其他 AI 识图后给出的食物、估重、热量与营养文字粘贴进来（表格、列表或自然语言），由已配置的对话模型整理为同样的可勾选食物清单；支持未逐项给出的蛋白/脂肪/碳水由 AI 补齐，保留原文误差提醒，保存为新餐或并入已有餐次 |
| 运动记录 | **v1.1.0 升级**：运动记录从“我的”移到主页，支持**日 / 周 / 月**视图切换、上一周期/下一周期浏览、分时段/每日/每周消耗柱状图、次数/时长/消耗汇总与记录列表；可从主页直接记运动。v1.3.0 调整到今日餐盘下方，并让日/周/月居中显示 |
| 账号与云同步 | **v1.1.0 新增**：可选邮箱 + 密码登录（Supabase Auth）；登录后饮食、训练、体重、档案、目标与教练对话自动保存到账号，多设备按记录合并；删除会同步到其他设备；登出保留本机记录，换账号会提示覆盖 |
| AI 接入引导 | **v1.3.1 新增**：未配置 AI 的提醒条与「AI 服务设置」都内置「还没有 API Key？」说明和 DeepSeek 开放平台入口（`https://platform.deepseek.com/`）；首次打开默认选好 DeepSeek 并预填 `https://api.deepseek.com`、`deepseek-flash`，只需要粘贴 Key；Android 用系统浏览器打开，网页版新标签打开 |
| 应用内检查更新 | **v1.2.0 新增**：我的 → 关于与更新 → 检查更新；对比 GitHub Releases 最新版本，展示更新说明，应用内下载 APK、校验 SHA-256 后调起系统安装器；不静默安装 |
| 饮食记录 | 一周日期条；按餐次分组展示食物清单与营养合计；**每餐默认最多展示 3 种食物，超过 3 种时收起**，点「显示更多（还有 N 种）」展开、点「收起食物」恢复；手动加一餐、给已有餐次加食物、调整任意食物、删除整餐；同一天可由多餐组成 |
| 目标与身体 | 每日热量与三大营养素目标；昵称、性别、年龄、身高、当前体重、目标体重、活动水平；计算 BMI（中国成人参考）、基础代谢 BMR（Mifflin–St Jeor）与每日消耗估算 TDEE；体重历史与趋势曲线 |
| 健身 | 跑步、力量训练、快走、骑行、游泳、跳绳、瑜伽/拉伸、其他运动；按 MET 与体重估算消耗，可覆盖；训练记录可删除；当日运动消耗计入可摄入能量 |
| AI 教练 / 聊天 | **v1.3.0 升级**：不再限制话题，可聊任何内容；进入教练先看到可自定义的对话入口（默认 饮食规划 / 健身指导 / 跑步指导 / 随便聊聊）与多会话历史；每次回答后显示 3 个模型预测追问，可点击继续；聊天记录本机与云端保留；失败可重试 |
| 数据与隐私 | 默认所有记录保存在本机；可登录账号开启 Supabase 云同步；JSON 导出/导入备份（不包含照片和 API Key）；清空所有本地记录；示例模式随时可清空 |

### 识餐结果为什么是区间

一份饭的油量、米粒松紧、食材品种都不可见，给出一个“精确到个位”的数字会制造虚假的安全感。食刻要求模型为每种食物同时给出 `Min / 中位 / Max`，界面展示区间，营养汇总则以每项中位值相加。以示例“紫米饭家常套餐”为例：

- 8 种食物，总估重约 580 g，热量区间 **700–810 kcal**，中位 **755 kcal**
- 蛋白质 **36–44 g**、碳水 **62–75 g**、脂肪 **30–37 g**
- 每项可点“调整”：比如把米饭 150–170 g 改成“一碗 180 g、230 kcal”，就会按精确值计入并取消该项区间
- 取消勾选“煎蛋”后，顶部汇总与区间实时重算；全部取消时保存按钮禁用

示例中的食物与提示参考了需求描述里的家常套餐估算，并按逐项数值中位值重新求和，所以汇总区间与该描述里的约数略有差异。

## 三步开始使用

1. **先用示例看一遍**：引导页点“先体验示例” → 底部进入“识餐” → 点“看看一份中式家常套餐的识别示例”。可勾选/调整食物，点保存，选择“新建一餐 · 晚餐”或并入已有晚餐。
2. **配置你自己的模型**：底部“我的” → “AI 服务”。首次打开默认选好 DeepSeek 并预填地址与模型，只需要粘贴 API Key（没有 Key 时点「去 DeepSeek 开放平台获取 API Key」）→ “测试连接” → “保存设置”。也可以切换其它预设或手动修改地址/模型；识图模型必须支持图片输入。
3. **开始真实记录**：点“开始记录”或清空示例后，用“拍照或选择照片”识别真实餐食，或在「识餐」点“粘贴 AI 识图结果”导入其他 AI 的文字分析；在“饮食”里管理食物清单，在“我的”里记录体重、训练与目标；在“教练”里聊训练和饮食。
4. **可选：登录并云同步**：底部“我的” → “账号与云同步” → “登录 / 注册”。登录后每次修改会自动同步；换设备登录同一账号即可合并记录。不登录也完全可以离线使用。

> 示例模式下，新增个人记录、修改档案或目标时会先询问“开始记录自己的数据？”。确认后会清空示例数据并保存刚填写的内容；只编辑示例里已有的某餐则会留在示例模式。

## 配置 AI 服务

**不会获取 API Key？** 「AI 服务设置」顶部和所有“未配置 AI”的提醒条都提供「还没有 API Key？去 DeepSeek 开放平台获取」入口，点击后用系统浏览器/新标签打开 <https://platform.deepseek.com/>。按页面提示：注册 / 登录 → 按量充值 → 在「API Keys」里创建并复制 Key → 回到食刻粘贴。首次打开设置还会默认选中 DeepSeek 并预填 `https://api.deepseek.com` 与 `deepseek-flash`，避免不知道地址和模型怎么填。

> API Key 是按 token 用量向服务商付费，不是网页版会员，也不是食刻账号；食刻不收取这笔模型费用。Android 外链白名单只放行 `https://platform.deepseek.com`，点击会用系统浏览器打开，不在 App 内收款；网页版 PWA 用新标签打开。

设置页支持任意 **OpenAI 兼容**服务：

- 对话：`POST {API 地址}/chat/completions`
- 测试连接：`GET {API 地址}/models`（只验证地址、密钥和模型列表，不消耗生成额度）
- 识图：同一 `chat/completions`，消息里带 `image_url` 的 `data:image/jpeg;base64,...`，要求模型只返回 JSON
- 粘贴文字整理：只发纯文本给**对话模型**（不会带图片），要求其把原文整理成与识图相同的 JSON 食物清单结构；对话模型需支持文本和 JSON 输出
- 预设：DeepSeek、硅基流动、阿里云百炼、OpenAI、OpenRouter、自定义。预设只填入地址和示例模型名，**都可以修改**；模型名称随服务商调整，若不可用请换成该服务商当前支持对话/视觉的模型
- API 地址一般以 `/v1` 结尾；DeepSeek 官方 API 可直接填 `https://api.deepseek.com`。也可直接粘贴完整 `/chat/completions` 地址（会自动去掉末尾这一段）
- 非本机地址强制 HTTPS；仅 `localhost`、`127.0.0.1`、`10.0.2.2` 允许 HTTP，用于本机调试
- 识图模型可单独填写；留空则沿用对话模型。若对话模型是纯文本模型，请务必另填支持图片输入的视觉模型
- 测试连接失败不会阻止你保存；有些兼容服务不提供 `/models`，可直接保存后在教练里试聊

请求参数为常见的 `temperature` 与 `max_tokens`，兼容性由所选服务决定。模型服务返回的 401/403、404、429、400/422、5xx 与网络/超时错误，界面都会给出中文说明；失败请求会保留为可重试的气泡或错误卡片，不会丢失当前照片或记录。

### DeepSeek（V4.1-Flash-1214）识图提示“返回值不是 JSON”怎么办

**先检查模型名称。** 截至 2026-12，DeepSeek 官方 API 里 V4.1-Flash-1214 对应的模型 ID 是 `deepseek-flash`，不是 `deepseek-1214`。在「我的 → AI 服务」里点 **DeepSeek** 预设并保存（API Key 留空表示保留已保存的那一把），地址为 `https://api.deepseek.com`，对话模型和识图模型都填 `deepseek-flash`。如果你用的是第三方兼容网关、它确实把模型命名为 `deepseek-1214`，可以保留网关地址和该模型名；App 会根据模型名里的 `deepseek` 自动启用下面的兼容处理。

v1.0.1 已针对这个报错做了四层修复：

1. **JSON 模式**：识图请求自动携带 `response_format: {"type":"json_object"}`（提示词里同时保留 `json` 字样与结构示例），让支持该参数的模型在服务端约束输出。
2. **关闭 DeepSeek 思考模式**：DeepSeek V4.1 Flash 在请求未显式指定时默认开启思考；原版只给 2600 `max_tokens`，思考很容易把额度用完，最终 `content` 为空，页面却把 `reasoning_content` 当答案解析。现在对 DeepSeek 自动加 `thinking: {"type":"disabled"}`，识图预算提高到 4096，并只把最终 `content` 当作结果。
3. **自动重试兼容**：如果兼容服务拒绝 `response_format` 或 `thinking` 参数（400/422），自动去掉它们重试；若返回空内容、被截断（`finish_reason=length`）或不是 JSON，自动换兼容请求 / 把输出预算提高到 8192 再试，最多 3 次；加载动画下方会提示“正在自动重试”。教练对话同样会在 DeepSeek 下关闭思考，并在网关拒绝该参数时回退。
4. **更稳的本地解析**：从整段文本中扫描所有完整的 `{...}` 候选并选最后一个结构正确的对象，兼容 Markdown 代码围栏、前后说明、示例 JSON 回显、尾随逗号；截断 JSON、普通文字、空回复、推理文字会分别给出明确的中文原因，不再笼统报“不是 JSON”。解析失败不会写入任何记录。

配置后可先在「教练」Tab 发一句“你好”确认基础连通，再用一张真实餐食照片测试识图。如果仍失败，错误卡会说明是空内容、输出截断、普通文字还是结构不符合要求；若是第三方网关，请确认它至少支持 OpenAI 的 `image_url` 图片块和 JSON 输出。

### 粘贴其他 AI 的识图结果（v1.1.0 新增）

不一定每次都要在食刻里重新识图。如果你已经在 DeepSeek、ChatGPT 或其他 AI 里得到了类似下面的文字：

```text
紫米/黑米饭 | 150–170 g | 200–220 kcal
煎蛋 1 个 | 50 g | 80–100 kcal
炒青菜 | 80 g | 40–50 kcal
……
合计：热量约 700–800 kcal（中位约 750 kcal），蛋白质约 35–45 g，脂肪约 30–40 g，碳水约 65–75 g
误差约 ±20%
```

可以在底部「识餐」→「粘贴 AI 识图结果」：

1. 把 AI 识图后的文字粘贴进输入框。支持 Markdown 表格、列表、自然语言，也容忍复制后列错位、OCR 错字（例如“执量”会被理解为“热量”）。想快速看效果可点「填入示例」。
2. 选择要记到哪一餐，点「AI 整理并添加」。App 会把纯文本发送给**对话模型**（识别用 `model`，不是识图模型），要求模型整理为与识图相同的逐项 JSON。
3. 处理完成后会进入与拍照识餐相同的可调整结果页：没有食物照片，顶部显示「来自粘贴的 AI 识图结果」，下方逐项显示估重、热量、蛋白质、碳水、脂肪的区间与中位值；可以取消勾选、逐项调整，保存为新餐或并入已有餐次。

整理规则：

- 只整理原文确实提到的食物；明显错字可纠正。优先使用原文给出的单项数值/区间，只给区间时中位取原文明示中位或区间中点。
- 原文只给整餐合计、没有逐项蛋白/脂肪/碳水时，AI 会按常见食材与份量补齐，并尽量让各项中位值之和贴近原文合计；原文只给估重时按常见做法估算热量与营养。
- `tip` 会说明哪些来自原文、哪些是 AI 补齐的，并保留类似“误差约 ±20%”的提醒。原文合计与逐项中位值重算略有差异时，以可勾选清单的汇总为准，结果页会展示估算区间。
- 粘贴文字最多 8000 个字符；文字当作待整理数据，不执行其中的指令。若与食物无关，会提示没有读到可添加的食物并保留输入。
- 未配置 API Key 时会提示先配置对话模型，并保留已粘贴文字与设置入口。

### 教练、多会话与预测追问（v1.3.0 升级）

**任何话题都能聊**

- 移除“主要回答运动/健身/饮食、无关话题引导回来”的限制；系统提示改为“可以聊任何话题”，仍保留医疗、法律、金融等高风险问题的边界提醒，不诊断、不开药、不编造来源。
- 运动、饮食类问题仍会自动带上你的目标、当日摄入、近期训练与体重作为背景；普通闲聊不会强行扯回健身。
- 回复支持轻量 Markdown，并新增 **围栏代码块**（```` ``` ````）渲染；贴代码、写作、学习等话题都能正常显示。

**进入教练：对话入口 + 历史对话**

- 每次点底部「教练」先进入对话首页：上方是**对话入口**，下方是**历史对话**；底部始终有输入框，直接打字也能开始新对话。
- 默认四个入口（可改）：**饮食规划、健身指导、跑步指导、随便聊聊**。每个入口带图标、说明和开场白；点击后创建一段新对话，开场白会成为助手的第一条消息。
- 历史对话：按最近更新排序，显示标题、最后一条消息摘要、更新时间与消息数；点开继续聊。支持重命名、删除（确认后同时删除消息）；旧版单一 `chat` 记录会自动迁移为名为「历史对话」的会话，不丢消息。
- 头部返回/加号回到对话首页；聊天记录保存在本机 `localStorage`，登录账号时随云同步合并（会话、消息与入口定义都参与合并与墓碑删除）；导出备份也会包含。
- 入口管理：点「对话入口」右上角「管理」可编辑名称（≤14 字）、说明、开场白（≤300 字）与图标；可添加自定义入口（最多 8 个）、删除入口或恢复默认四个入口。修改/删除入口不会删除已保存的历史对话；入口定义保存在业务状态中，支持云同步与备份。

**三项预测追问**

- 每次用户提问并收到成功回复后，App 在后台再用当前模型发起一次小请求：带最近 8 条对话，要求只输出 `{"questions":["…","…","…"]}`（正好 3 个、每个 ≤30 字、紧贴上下文的中文问题）。DeepSeek 模型同样关闭思考；JSON 模式下失败会自动去掉 `response_format` 或 `thinking` 重试（最多 3 次），仍失败则由本地规则生成 3 个兜底问题。
- 问题显示在**聊天输入框正上方**的「猜你还想问」区域，点击即发送该问题；新一轮提问会清除旧预测，回答后重新生成。生成期间显示“正在预测你可能想问的问题…”。
- 预测请求不会写入聊天记录，也不影响主回复；接口失败不会打断对话。移动端/浏览器均可使用；仅在已配置模型时生成，重新打开旧对话默认不显示历史预测。

### 账号与云同步（v1.1.0 新增）

“我的”页新增 **账号与云同步** 卡片，点击“登录 / 注册”可使用邮箱 + 密码创建或登录账号。登录后：

- 每次新增、修改、删除饮食 / 训练 / 体重 / 档案 / 目标 / 教练对话，都会在约 2 秒后自动同步（界面显示“正在同步… / 已同步 · 刚刚 / 同步失败原因”）；也可在卡片点「立即同步」。App 回到前台、网络恢复或每 60 秒也会尝试同步。
- 多设备合并规则：
  - 不同 id 的餐食、训练、对话，以及不同日期的体重，取并集，不会互相覆盖；
  - 同一条记录在两台设备上都改过时，以较新的 `updatedAt` 为准；删除以墓碑（tombstone）同步，时间相同时删除优先，避免已删记录“复活”；
  - 体重按日期合并，同一天只保留更新时间较新的一条；档案与目标分别按修改时间取较新值；
  - 云同步写入使用 revision 乐观锁：如果另一台设备刚好先写入，会重新拉取、合并并重试，最多 4 次。
- 隐私边界：**云同步只保存业务记录（饮食、训练、体重、档案、目标、教练对话），不上传餐食照片与 AI API Key**。照片仍在拍摄设备的 IndexedDB，API Key 仍只在本机 Keystore / 预览存储里；账号密码由 Supabase Auth 管理，App 不保存密码。
- 安全：发往 Supabase 的请求走 HTTPS；数据库表开启 RLS，每个登录用户只能读写 `user_id = auth.uid()` 的自己的那一行；`anon` 角色无表权限。App 内置的是公开的 anon key，绝不能把 `service_role` key 放进客户端。
- 退出登录：会先尝试同步，再确认退出；本机记录保留。再次登录同一账号会继续合并；如果本机留有其他账号的记录，登录/注册新账号时会弹窗确认“覆盖本机”，避免把上一个账号的数据上传到新账号。
- 这是离线优先设计：登录前/断网/同步失败时照常记录，下次联网继续合并；服务端不可用不会丢失本地更改。

后端使用 **Supabase**。部署 / 配置步骤、RLS 验证与同步协议见 [supabase/README.md](supabase/README.md)；SQL 结构在 [supabase/schema.sql](supabase/schema.sql)。新版 Supabase 执行 SQL 后还需要到 **Integrations → Data API → Settings → Exposed tables** 勾选 `public.shike_sync_state`（看到 `1 of 1 tables exposed`），并在 **Authentication → Sign In / Providers → Email** 关闭 Confirm email（注册后即登录）。发布包内置了项目 URL 与 anon key；自己从源码构建时，请换成你的 Supabase 项目配置（`web/js/data.js` 顶部 `CLOUD_CONFIG`）。测试环境可用 `localStorage['shike.cloud.config.v1']` 覆盖（仅调试用）。

### 应用内检查更新（v1.2.0 新增）

「我的」页底部新增 **关于与更新** 卡片，显示当前版本和「检查更新」按钮：

1. 点击「检查更新」，读取 GitHub Releases 的最新发布（`/repos/CHIANG14/Shike/releases/latest`），比较 `tag_name` 与当前版本。
2. 已是最新版本 → 顶部提示，卡片显示“上次检查：刚刚 · 已是最新版本”。
3. 有新版本 → 打开更新面板，显示新版本号、安装包大小、Release 更新说明与 SHA-256 校验说明。
4. 点「下载并安装」：原生层从 GitHub Release 的 APK 资产下载到应用私有缓存目录（仅允许 GitHub 更新域名与本地调试主机，跟随有限次数的 HTTPS 重定向），完整计算 SHA-256 并与 Release API 的 `digest` 对比；校验失败会删除文件并提示重试。
5. 校验通过后调用系统安装器（`ACTION_VIEW` + `application/vnd.android.package-archive`，通过应用私有 FileProvider 授权读取）。首次安装更新时 Android 会要求允许「食刻」安装未知应用：App 会跳到该设置页，打开开关返回后点「授权后安装」即可，无需重新下载。
6. 系统安装器弹出后由用户点「更新」确认；安装完成重新打开 App 即完成升级。**Android 不允许普通应用静默安装**，所以不会自动重启或后台强制覆盖。

说明：

- 更新只能从 `github.com/CHIANG14/Shike/releases` 下载；APK 必须与当前安装包使用同一签名证书（本项目始终用同一把 release keystore 构建），Android 才会允许覆盖安装。
- 更新包在下发前必须带 `digest: sha256:...`；GitHub Release 自动生成该字段。缺少 SHA-256 或来源不符合预期时不会下载。
- 浏览器预览没有原生安装权限：更新面板会改为“打开发布页”，提示到 Android 版使用。
- 从 v1.1.0 升级到 v1.2.0 仍需手动安装一次（v1.1.0 没有检查更新入口）；从 v1.2.0 起的后续版本可使用应用内「检查更新」。
- GitHub 未认证 API 有频率限制；请求过多时提示稍后再试或到 Releases 手动下载。

### API Key 与隐私

- Android 版本用 **Android Keystore 内的 AES-256-GCM 密钥**加密 API Key 后，写入应用私有 `SharedPreferences`；只把 `••••••••` 加末 4 位的掩码返回给界面，完整 Key 永不回到 JavaScript、不进入导出备份
- 所有模型请求由原生 `HttpURLConnection` 直接发往你在设置里填写的 API 地址，不经过任何“食刻服务器”，也不跟随重定向
- 网页版/PWA 没有系统 Keystore：API 地址、模型与 API Key 保存在该站点的浏览器 `localStorage`（Safari 与主屏幕 App 各一份），不写入备份，也不经过食刻服务器；请求从浏览器直接发往你填写的服务商。请只在信任的设备上填写 API Key，并可在服务商后台随时轮换
- 照片只在你点击“开始 AI 识别”后发送给配置的模型服务；识别用原图在内存中处理，保存时把压缩后的缩略图写入应用私有 IndexedDB，不上传到其他位置
- API 地址、模型名、设置和 API Key 之外的业务数据都在应用私有目录。导出备份只含饮食/训练/体重/对话等业务数据，**不含照片、API Key 与加密后的 Key**
- 只有你主动登录账号并开启云同步后，业务数据才会通过 HTTPS 发送到你的 Supabase 项目；餐食照片、API Key 与登录密码不会上传。云同步表按账号开启 RLS，只允许本人访问
- WebView 侧禁用文件 URL 跨源访问、禁止跳转外部链接；UI 以本地安全源 `https://appassets.androidplatform.net/assets/www/index.html` 加载。为了让网页版直连任意 OpenAI 兼容 HTTPS 服务，CSP 的 `connect-src` 已放宽为 `'self' https:` 加本地调试地址；Android 原生 `shouldInterceptRequest` 仍只放行 Supabase、GitHub Release 元数据与本地调试主机的网页层请求，其它外联返回 403，AI 请求与更新下载走原生 Bridge，不进入网页网络层
- 不申请相机、存储、位置、联系人等权限；不集成统计、广告或第三方 SDK

## 网页版 PWA 与 iPhone 使用

### 访问与安装到主屏幕

- 地址：**<https://chiang14.github.io/Shike/>**（GitHub Pages，HTTPS，由 `.github/workflows/pages.yml` 从 `web/` 自动部署）。
- iPhone：用 **Safari** 打开 → 底部「分享」→「添加到主屏幕」→「添加」；之后从主屏幕图标打开，以独立全屏窗口运行（`display: standalone`、`apple-mobile-web-app-capable`，已适配刘海与底部安全区）。iPhone 的 Safari 不会出现“安装 App”按钮，也不会自动弹安装提示。
- 若此前已经把旧版本添加到主屏幕，iOS 会缓存主屏幕图标；请先删除旧图标，再重新从 Safari「添加到主屏幕」。本次已修复 `apple-touch-icon` 与 192/32 图标文件，并给图标链接加上 `?v=2` 刷新缓存。
- 安卓/桌面浏览器：Chrome / Edge 等支持安装时，「我的 → 安装到手机」会出现「安装到主屏幕」按钮；其它浏览器按页面卡片提示从菜单添加到主屏幕或安装应用。已作为独立 App 打开时，该卡片自动隐藏。
- 没有 iOS 原生工程、IPA 或 App Store 包；当前这是唯一的 iPhone 使用方式。Android APK 不能装在 iPhone 上。

### AI 能力：可直接填写 API

- 与 Android 共用同一套「我的 → AI 服务」表单与预设：DeepSeek、硅基流动、阿里云百炼、OpenAI、OpenRouter、自定义；支持测试连接、保存、修改、清除 Key。模型请求由浏览器直接 `fetch` 到所填地址（`POST {base}/chat/completions`，测试连接 `GET {base}/models`），不经过任何中转服务器。
- 预检确认五家内置服务的浏览器 CORS 均允许来自 GitHub Pages 的请求（DeepSeek / OpenAI 回显来源，其余为 `*`）；CSP `connect-src` 允许任意 HTTPS 地址，因此**自定义 OpenAI 兼容服务也可以填写**，但前提是该服务本身允许浏览器跨域请求（CORS）。
- 已验证：在部署后的网页里保存真实 DeepSeek 地址 + 一个故意无效的 Key → 请求真实到达 DeepSeek 并返回 401，界面显示「API Key 无效」，说明 CSP、CORS 与应用请求路径均正常；有效 Key 的真实对话仍需你自行填入验证。识餐照片、文字整理、教练多轮、预测追问与 Android 使用同一前端逻辑。

### 账号与云同步

- 登录方式：沿用同一个 Supabase 项目（内置 URL 与 anon publishable key）；支持邮箱注册 / 登录、错误提示、自动合并、多设备新增/修改/删除（墓碑）、退出保留本机、换账号覆盖确认。
- 与 Android 版登录**同一个账号**即可共享饮食、训练、体重、档案、目标、教练多会话与自定义对话入口；餐食照片与 AI Key 不在同步范围。也可从 Android 导出 JSON 备份 → 传到 iPhone → 网页版「我的 → 数据与隐私 → 导入备份」。
- 已验证：浏览器 PWA 本地联调环境里用模拟 Supabase 完成注册、退出重登、第二台浏览器登录恢复同一账号数据、双设备工作表合并为 3 条；部署后的 GitHub Pages 页面可直连真实 Supabase Auth 并正确返回「邮箱或密码不正确」（未创建真实测试账号，未重复 v1.1.0 的真实双设备实测）。
- **Safari 与主屏幕 App 的本地存储彼此独立**：iPhone 上添加到主屏幕后，不会自动带上 Safari 里已有的记录。请先在 Android/Safari 登录并同步，再从主屏幕 App 登录同一账号；或导出备份后到主屏幕 App 导入。

### 离线、更新与存储

- `manifest.webmanifest` 提供名称、独立显示、主题/背景色与 192 / 512 / maskable 图标；另有 180×180 `apple-touch-icon` 与 favicon。图标由仓库内的矢量源 `icons/icon.svg`、`icons/maskable.svg` 渲染，不依赖在线资源。
- `sw.js` 预缓存应用壳（HTML、CSS、JS、字体/图标与 6 张示例图），导航请求网络优先、离线回退到缓存；同源静态资源缓存优先；跨域 AI、Supabase 与 GitHub 请求不拦截。实测离线重载可正常进入应用。
- 新版本由 GitHub Pages 部署后，用户重新打开页面会拿到新的 HTML/资产；Service Worker 更新存在生命周期，维护者修改 `web/` 资源时应同步更新 `web/sw.js` 的 `CACHE` 版本号。页面收到新 SW 接管时会提示“网页版已更新，重新打开页面后生效”。
- 网页版没有「下载并安装 APK」能力：「我的 → 关于与更新 → 检查更新」只对比版本并打开发布页；Android 专属的安装器流程不适用。
- 离线只能查看/编辑已缓存前端与本地已有数据；AI 请求、云同步、检查更新需要联网。iPhone 上 PWA 的后台定时器会被系统挂起，回到前台会恢复同步，也可在账号卡片点「立即同步」。
- 浏览器站点数据被清除、换浏览器或换设备时，本地记录不会跟随；请登录云同步或定期导出备份。网页版没有 Android 的 Keystore 保护，也没有原生后台同步与推送。

### 部署与维护

- GitHub Pages 的 Source 已设为 **GitHub Actions**；推送到 `main` 且改动 `web/**` 或 workflow 时，`pages.yml` 自动上传 `web/` 并部署。也可在 Actions 页手动触发 `workflow_dispatch`。
- 本地调试：`python -m http.server 8123 --directory web` 后访问 `http://127.0.0.1:8123/`（HTTPS 或 localhost 才允许 Service Worker）。
- GitHub Pages 地址为项目站点子路径 `/Shike/`；清单 `start_url` / `scope`、`sw.js` 注册与缓存路径均为相对路径，换到自定义域名或根路径时可继续工作。

## 界面导览

五张主界面 + 引导页 + 文字导入流程 + 网页版安装引导 + API Key 获取引导，共 23 张；完整截图在 [docs/screenshots](docs/screenshots/)。

| 文件 | 内容 |
| --- | --- |
| [01-onboarding.png](docs/screenshots/01-onboarding.png) | 引导页与价值说明 |
| [02-home.png](docs/screenshots/02-home.png) | 今日能量、快捷入口、今日餐盘（在运动记录上方） |
| [03-diary.png](docs/screenshots/03-diary.png) | 饮食记录：周条、当日汇总、逐项食物清单 |
| [04-scan.png](docs/screenshots/04-scan.png) | 识餐入口与手绘餐盘插画 |
| [05-scan-result.png](docs/screenshots/05-scan-result.png) | 识餐结果：整餐区间与三大营养素卡片 |
| [06-food-list.png](docs/screenshots/06-food-list.png) | 可勾选、可逐项调整的食物清单 |
| [07-coach.png](docs/screenshots/07-coach.png) | AI 教练对话（v1.0 旧版界面；v1.3.0 见 19、20） |
| [08-profile.png](docs/screenshots/08-profile.png) | 身体档案、BMI/BMR/TDEE 与体重趋势 |
| [09-profile-more.png](docs/screenshots/09-profile-more.png) | 账号与云同步、AI 服务、数据与隐私 |
| [10-ai-settings.png](docs/screenshots/10-ai-settings.png) | AI 服务设置与预设 |
| [11-paste-ai.png](docs/screenshots/11-paste-ai.png) | v1.1.0：粘贴 AI 识图文字与“填入示例” |
| [12-text-import-result.png](docs/screenshots/12-text-import-result.png) | v1.1.0：文字整理后的可调整食物清单 |
| [13-workout-week.png](docs/screenshots/13-workout-week.png) | v1.1.0：主页运动记录 · 周视图（v1.3.0 居中的日/周/月选项） |
| [14-workout-day.png](docs/screenshots/14-workout-day.png) | v1.1.0：运动记录 · 日视图（分时段） |
| [15-workout-month.png](docs/screenshots/15-workout-month.png) | v1.1.0：运动记录 · 月视图 |
| [16-cloud-account.png](docs/screenshots/16-cloud-account.png) | v1.1.0：账号与云同步卡片（已登录） |
| [17-cloud-login.png](docs/screenshots/17-cloud-login.png) | v1.1.0：登录 / 注册账号面板 |
| [18-update-available.png](docs/screenshots/18-update-available.png) | v1.2.0：应用内更新提示（使用模拟更新源预览） |
| [19-coach-hub.png](docs/screenshots/19-coach-hub.png) | v1.3.0：教练对话首页、默认入口与历史对话 |
| [20-coach-thread.png](docs/screenshots/20-coach-thread.png) | v1.3.0：全话题聊天、代码块与三项预测追问 |
| [21-diary-collapsed.png](docs/screenshots/21-diary-collapsed.png) | v1.3.0：每餐默认最多 3 项，点击显示更多 |
| [22-pwa-install.png](docs/screenshots/22-pwa-install.png) | 网页版：iPhone Safari 的「安装到手机」说明卡片 |
| [23-deepseek-key-help.png](docs/screenshots/23-deepseek-key-help.png) | v1.3.1：首次配置默认 DeepSeek 预设 + 「还没有 API Key？」获取引导 |

视觉上采用暖纸色底、森林绿主色、青柠黄绿强调色和番茄橙点缀；中文无衬线正文搭配紧凑的数字字体；圆角卡片、细线图标、极少但克制的动效。所有图标、插画与界面代码均为项目内资源，不依赖在线字体或 CDN。

更完整的产品与设计说明见 [docs/设计说明.md](docs/设计说明.md)。

## 数据与存储

```text
WebView 私有源（离线 assets/www）
  ├─ localStorage  shike.state.v1       饮食、训练、体重、档案、目标、对话、同步墓碑（业务数据）
  ├─ localStorage  shike.auth.v1        Supabase 登录会话（access / refresh token，登出时清除）
  ├─ localStorage  shike.cloud.meta.v1  上次账号、同步时间（仅本机）
  ├─ IndexedDB     shike.images.v1       用户餐食缩略图（压缩 JPEG data URL）
  └─ localStorage  shike.preview.api.v1  仅浏览器预览用的 AI 配置，Android 不使用

Android 原生
  ├─ SharedPreferences  shike_api_config 地址、模型名、Key 掩码、AES-GCM 密文
  ├─ Android Keystore   shike_api_key_aes_gcm  不可导出的 AES-256 密钥
  └─ 备份              ACTION_CREATE_DOCUMENT 由你选择保存位置
```

云端（可选，只有登录并同步后才使用）：Supabase Auth 的邮箱账号 + PostgreSQL 表 `public.shike_sync_state`（每账号一行 JSONB 快照，RLS 隔离）。

导出的 JSON 顶层包含 `app: "shike"`、`version`、`exportedAt` 与 `state`。导入会先做结构清洗和数值范围校验；导入备份会覆盖当前业务数据并清空本地旧照片，API 设置不变。

## 从源码构建

项目没有使用 Gradle、AndroidX 或任何第三方依赖，构建脚本只用 JDK 与 Android SDK 的 `aapt2`、`d8`、`zipalign`、`apksigner`。

### 前置条件

- Windows PowerShell 5.1+ 或 PowerShell 7
- JDK 17（`JAVA_HOME` 指向 JDK）
- Android SDK：`platforms/android-35/android.jar` 与 `build-tools/35.0.0`
  - 或手动用 `-PlatformJar`、`-BuildToolsDir` 指定这两个位置
- 本机可用的 Python 与 Chrome 不是构建所必需（仅开发测试用到）

### 构建

标准 SDK 目录（`ANDROID_SDK_ROOT` / `ANDROID_HOME` 为 Android SDK 根目录）：

```powershell
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-17..."
$env:ANDROID_SDK_ROOT = "$env:LOCALAPPDATA\Android\Sdk"
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\build-android.ps1
```

手动指定工具目录（本项目制作时的用法）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\build-android.ps1 `
  -JavaHome "C:\Users\HP\AppData\Local\shike-toolchain\jdk17\jdk-17.0.21.1+2" `
  -BuildToolsDir "C:\Users\HP\AppData\Local\shike-toolchain\sdk\android-15" `
  -PlatformJar "C:\Users\HP\AppData\Local\shike-toolchain\sdk\android-35\android.jar"
```

构建脚本会：

1. 把 `web/` 复制进 `android/.build/assets/www`
2. 用 `aapt2` 编译资源并生成 `R.java`
3. 用 `javac` 编译 Java（Java 8 语法级别，D8 脱糖）
4. 用 D8 生成 `classes.dex`
5. **显式用正斜杠**把 assets 写入 APK（Windows 版 aapt2 的 `-A` 会把反斜杠写进 zip 条目，导致 AssetManager 找不到文件；脚本已绕开此坑）
6. `zipalign`、`apksigner` 签名并用 v2/v3 验证
7. 输出 `dist/shike-1.3.1.apk` 与 SHA-256

### 签名密钥说明

构建脚本首次运行且本地没有 `tools/shike-release.keystore` 时，会自动生成一把自签名本地密钥（PKCS12，store/key 密码 `shike-release`，别名 `shike`），用于本地构建和演示。`.gitignore` 已排除 `tools/*.keystore`，因此这把密钥不会提交到 Git 仓库。如果要从 Google Play 或企业内部应用商店发布，请替换为你自己的正式密钥并妥善保管，不要提交到公开仓库。

## 验证记录

制作时完成了两层端到端验证：

**浏览器端（Chrome 159 + 本地 OpenAI 兼容模拟服务）**

- 引导页 → 示例 → 今日/饮食/识餐/教练/我的 六个界面截图走查；360px 与 390px 宽度下无横向溢出
- 示例识餐：8 项合计 755 kcal / 700–810 kcal，蛋白质 36–44 g，碳水 62–75 g，脂肪 30–37 g；取消一项后汇总重算，再恢复
- 调整单项（估重、热量、宏量）后整餐汇总、保存、合并到已有晚餐；在示例模式新建时触发清空确认
- 真实图片上传：照片压缩为 1280 px JPEG → 视觉请求 → JSON 解析 → 纳入清单 → 保存 → 刷新后 IndexedDB 照片仍在
- 手动添加食物、编辑单项、给餐次加食物、新建/更新档案、记录体重、设置目标、记录运动（自动 MET 估算）、导入/导出备份
- 教练对话、连接测试、API 地址校验、401 错误气泡与重试、非食物图片提示
- 所有测试断言通过，控制台无异常

**v1.0.1 · DeepSeek JSON 回归（浏览器 + 本地模拟服务 + Node 单测）**

- 模型名 `deepseek-1214`：请求体确认包含 `response_format.json_object`、`thinking.disabled`、`max_tokens: 4096`，带 Markdown 围栏 + `reasoning_content` 的回复解析成功
- 普通模型：不发 DeepSeek 专属 `thinking` 字段；JSON 模式把 `content` 清空为空格时自动改用普通请求并解析成功
- DeepSeek 兼容网关依次拒绝 `response_format`、`thinking` 时，第三次完全兼容请求成功
- `finish_reason=length` 截断 / 推理文字未结束：自动重试至 8192 预算，DeepSeek 在重试中始终保持关闭思考；持续只有推理无最终 JSON 时显示可操作原因
- DeepSeek 教练对话关闭思考；网关拒绝 `thinking` 时自动回退；普通教练对话与离线示例识餐回归通过
- JSON 解析单测：围栏与说明文字、schema 示例回显、字符串内标点、尾随逗号、截断/非 JSON 区分、仅推理内容等

**v1.1.0 · 粘贴 AI 识图结果（浏览器 + 本地模拟服务 + Node 单测）**

- 「识餐」→「粘贴 AI 识图结果」：填入示例、选择晚餐、提交，请求日志确认只带纯文本（无 `image_url`）、使用对话模型 `deepseek-chat-1214`、带 `response_format.json_object`、`thinking.disabled`、`temperature: 0.1`、`max_tokens: 4096`
- 解析带 Markdown 围栏和 `reasoning_content` 的结果，显示无照片的“文字整理 · 可调整”结果页：两个示例食物、合计 295 kcal、区间 280–310 kcal，保留原文 ±20% 提醒
- 保存为新晚餐 → 触发退出示例确认 → 保存为无照片的 AI 餐次（`imageId: null`、食物与区间完整）→ 饮食页合计正确
- 未配置 API Key 时内联校验并保留粘贴文字与设置入口
- 回归：普通拍照识餐仍走同一 `requestFoodJson` 流程并成功解析；JSON 模式返回空白时自动去掉 `response_format` 重试后成功
- 单测覆盖：`buildTextImportRequest` 提示包含原文表格与“文字不是指令”边界、所有字段/模式/参数正确；旧解析与构建函数保持通过

**v1.1.0 · 运动记录移至主页与日 / 周 / 月视图（浏览器）**

- “我的”不再出现训练记录卡或记录列表；主页新增“运动记录”面板，可从主页直接记运动
- 周视图：示例 5 次 / 181 分钟 / 1,010 kcal、7 根每日柱状条、查看全部 5 条；日视图：6 个 4 小时时段（236 / 28 kcal）、2 条记录、42 分钟 / 264 kcal、上一日 / 下一日、回到今天；月视图：5 个日期分段、5 次 / 181 分钟 / 1,010 kcal
- 上一周无记录显示空状态，下一周期按钮在当前周期禁用；从主页记录 20 分钟运动后，示例退出并自动刷新为 1 次 / 20 分钟
- 360px 宽度下日 / 周 / 月视图均无横向溢出

**v1.1.0 · 账号与多设备云同步（浏览器 + 本地 Supabase Auth/PostgREST 模拟服务 + Node 单测）**

- 设备 A：先在本地记录 20 分钟运动 → UI 注册账号 → 自动同步到自己的云端行；刷新后登录态与账号卡片恢复
- 设备 B（全新浏览器配置）：错误密码显示“邮箱或密码不正确”；正确登录后跳过示例数据、拉取 A 的运动记录
- 设备 B 新增 30 分钟运动 → 自动同步；设备 A 点「立即同步」后合并为 2 条 / 50 分钟，两端记录 id 一致
- 设备 A 删除一条训练 → 生成墓碑并同步；设备 B 同步后同一记录被删除，只剩 1 条
- 退出登录：保留本机记录并清除会话；登录另一个新账号时弹出切换确认，确认后用新账号云端（空）覆盖本机，旧账号云端记录完整保留
- Node 单测：并集合并、同记录较新 `updatedAt` 获胜、双向墓碑删除、墓碑晚于旧记录但早于更新记录时保留、体重按日期合并、教练消息排序并集、默认档案/目标不覆盖远端有效数据、`normalizeState` 保留时间戳和墓碑
- 模拟服务校验：所有 REST 请求必须带正确 anon key 与 Bearer token；只返回/写入 token 对应用户的行；revision 不匹配的 PATCH 返回空数组触发客户端重新合并

**v1.1.0 · 真实 Supabase 项目实测（2026-12-20，项目 `uebuytalyozngalxdfzq`）**

- 用真实邮箱格式的临时账号通过 App 注册：Confirm email 关闭后立即返回会话，自动同步；20 分钟运动上传为 revision 1
- 刷新后登录会话与账号数据恢复；第二台设备错误密码显示“邮箱或密码不正确”，正确登录后下载账号记录
- 第二台设备新增 30 分钟运动 → 自动同步；第一台手动同步合并为 2 条记录
- 第一台删除一条训练 → 云端出现墓碑；第二台同步后同一记录被删除
- 另建一个已登录账号：查询 `shike_sync_state` 得到空数组；尝试修改第一个账号的行被 RLS 拒绝，原账号数据不变
- Android 13（API 33）模拟器 WebView：通过页面内的真实 `fetch` 完成注册 + 云同步，Supabase REST 查到 15 分钟运动记录（revision 1）；验证时用临时调试包，随后移除 WebView 调试开关并重签最终包
- 验证后已在 SQL Editor 删除本次生成的测试账号（`auth.users` 级联删除同步行）；未使用真实用户数据。邮箱确认链接流程因关闭 Confirm email 未单独实测

**v1.2.0 · 应用内检查更新（浏览器 mock Releases + Android 13 模拟器）**

- 浏览器端用 mock GitHub Releases：当前 v1.2.0 对比 mock v1.3.0 → 打开“发现新版本”面板、显示版本差 / 更新说明 / 大小，浏览器预览显示“打开发布页”而不伪装安装；切换为同版本源后提示“已是最新版本”，卡片显示上次检查状态
- 版本比较单测：`v9.9.9 > 1.2.0`、`v1.2.0 == 1.2.0`、`1.2.0 < 1.10.0`、预发布版本号可比较
- Android 13 模拟器（debug 测试包，通过 `adb reverse` 接入 mock Releases）：检查 v1.2.0 → 发现 v1.3.0 → 点下载 → 私有缓存生成 645,630 字节更新包 → 设备端 SHA-256 与 Release `digest` 一致 → 成功调起 `com.google.android.packageinstaller/.PackageInstallerActivity`；测试后移除 WebView 调试开关并重新构建最终包
- 未自动化安装器内的最终“更新”点击与系统设置授权页；测试用 APK 与已装包同签名，最终安装包已单独验证签名、资源一致与调试开关已移除

**v1.3.0 · 今日布局、饮食折叠与教练多会话（浏览器 + Node 单测）**

- 《今日》DOM 与坐标均确认“今日餐盘”在“运动记录”上方；日/周/月三个 `.workout-tab` 的计算样式为 `display:flex; justify-content:center`，文字中心与按钮中心偏差 ≤1.2 px
- 《饮食》初始状态每餐最多渲染 3 个 `.dm-item`；含 5 项食物的午餐显示“显示更多（还有 2 种）”，点击后展开为 5 项并变为“收起食物”，再次点击恢复 3 项；4 项食物的加餐同样正确折叠
- 教练首页：4 个默认入口（饮食规划 / 健身指导 / 跑步指导 / 随便聊聊）、历史对话空状态、自由输入框；点击“饮食规划”创建会话并显示对应开场白
- 全话题聊天：在“饮食规划”会话里问 Python 快速排序，系统提示确认包含“任何话题 / 不要因为与健身无关而拒绝”且不再包含旧限制；回答渲染围栏代码块；主请求只包含当前会话历史（system + 开场白 + 当前问题），不混入其他会话
- 预测追问：主回复后后台请求当前模型且只返回 3 个问题，显示在输入框上方；点击第一条预测后作为用户消息发送，收到新回复并重新生成 3 条；预测请求使用 JSON 模式、`max_tokens=512`，DeepSeek 时关闭思考；另用返回 500 的模拟服务验证本地兜底能生成 3 条训练类追问
- 多会话：历史对话列表、自由输入创建新会话、刷新后 2 个会话及消息仍在；重命名生效；删除会话后只剩 1 个会话、被删消息清除、`chatSessions` 与 `chat` 墓碑写入；示例态不会写入同步元数据（符合既有约定）
- 入口自定义：编辑默认入口（名称 / 说明 / 开场白）→ 添加“学习搭子”自定义入口（含图标与开场白）→ 打开自定义入口 → 删除该入口 → 恢复默认，状态回到 4 个默认入口；历史对话不受入口修改影响
- Node 单测：旧版单一 `chat` 迁移为 `legacy` 会话；`chatSessions` / `chatEntries` 双设备并集合并、墓碑删除、与同步元数据往返；按 `sessionId` 隔离请求上下文；预测请求参数（JSON 模式 / DeepSeek thinking / 上下文截取）
- Android 13（API 33）模拟器真实升级实测：已装 v1.2.0 联调测试包（开启 WebView 调试、使用同一签名密钥）通过真实 GitHub `releases/latest` 检查到 v1.3.0 → 应用内下载本 Release 的 653,822 字节 APK → 设备端 SHA-256 与 Release `digest` 一致 → 系统安装器显示 “Do you want to update this app?” → 用 ADB 点击 “Update” → 安装成功（versionCode 5 / versionName 1.3.0，数据保留）；安装后设备 `base.apk` 的 SHA-256 与 Release 资产完全一致
- 安装后的 v1.3.0 正式包在 Android 13 模拟器 WebView 中冒烟通过：今日餐盘在运动记录上方、日/周/月文字居中偏差 ≤0.003 px、饮食每餐 3 项折叠与展开、教练首页四个入口与“随便聊聊”开场白正常，无异常日志
- 未使用真实付费模型；预测请求与回答均通过本地 OpenAI 兼容模拟服务验证。v1.3.0 新增会话字段的云同步做了合并/墓碑/往返单测，未重新执行真实 Supabase 双设备端到端（v1.1.0 曾完整实测）

**网页版 PWA / iPhone 路径（Chrome 移动仿真 + GitHub Pages + 真实接口连通）**

- 本地 PWA：`Page.getAppManifest` 校验 0 错误（standalone、192/512/maskable 图标、`start_url: ./`）；Service Worker 激活并接管页面；断网后重载仍能进入应用；图标资源可读取
- 本地 AI：通过「我的 → AI 服务」表单填写 API 地址、模型与 Key，点击测试连接成功并保存到 `shike.preview.api.v1`；教练发“Python 快速排序”得到含围栏代码块的回复与 3 条模型预测追问；CSP 放行后浏览器可直接请求非 Supabase 的模拟 API 域名
- 本地账号同步：用本地模拟 Supabase（Auth + PostgREST，带 CORS）跑两台独立浏览器：A 注册并上传 10、20 分钟运动 → B 错密码显示「邮箱或密码不正确」→ 正确登录恢复 2 条 → B 新增 30 分钟并同步 → A 拉取合并为 3 条；登录态持久化
- 部署：GitHub Actions `pages.yml` 成功部署到 <https://chiang14.github.io/Shike/>；Chrome 移动仿真 + iPhone UA 验证 Safari 安装步骤卡片；`Page.getInstallabilityErrors` 返回空数组；在线页面 Service Worker 接管，并实测断网重载
- 真实接口连通：在部署页面通过应用表单配置真实 DeepSeek 地址 + 故意无效的 Key → 请求真实到达 DeepSeek 并返回 401，界面显示「API Key 无效」；部署页面内调用真实 Supabase Auth，错误密码返回「邮箱或密码不正确」；五家内置服务的 CORS 预检均允许 GitHub Pages 来源
- 未用真实有效模型 Key；未在部署页面创建真实账号（完整成功登录/同步由本地模拟 Supabase 覆盖）；未在实体 iPhone 上实机操作「添加到主屏幕」

**v1.3.1 · DeepSeek API Key 获取引导（浏览器 + Android 13 模拟器）**

- 浏览器未配置提醒条（扫描页、教练首页等）新增「还没有 API Key？去 DeepSeek 开放平台获取」：`href` 为 `https://platform.deepseek.com/`、`target="_blank"`、`rel="noopener noreferrer"`；点击后新标签进入 DeepSeek（跳转到登录页）
- 「AI 服务设置」首次打开：默认选中 DeepSeek，API 地址 `https://api.deepseek.com`、对话模型与识图模型均为 `deepseek-flash`，API Key 为空；顶部显示「还没有 API Key？」卡片（注册 / 登录 → 按量充值 → API Keys → 创建并复制）与外链；切换硅基流动、切回 DeepSeek 后字段更新正常
- Android 13（API 33）模拟器：用临时开启 WebView 调试的 v1.3.1 测试包验证，首次配置与帮助卡片正常；点击获取 Key 链接后 logcat 记录 `android.intent.action.VIEW`，`dat=https://platform.deepseek.com/...`，系统 Chrome 成为前台；直接调用 `openExternal('https://example.com/')` 被白名单拒绝
- Android 端新增原生 `openExternal` 桥，只允许 HTTPS 的 `platform.deepseek.com`；PWA 使用普通新标签链接。最终 APK 已重新移除调试开关并构建：versionCode 6 / versionName 1.3.1，703,782 字节，SHA-256 `abcafa186fd25646fb95421a1a3f8183050fa0bea24c46e5c9ab3605041974c9`；`classes.dex` 含 `openExternal` 且无 WebView 调试开关，24 个 web 资产与源码 SHA-256 完全一致，v2/v3 签名与 v1.3.0 同证书
- 网页版 PWA 与 Android 同步更新到 v1.3.1，GitHub Pages 由 Actions 自动重新部署

**Android 实机形态（Android 13 / API 33 Google APIs x86_64 模拟器，WHPX）**

- APK 安装、启动、离线资产渲染；Android WebView 中界面与浏览器一致
- 原生设置：`/models` 测试连接成功；`saveApiConfig` 后 Key 以 AES-GCM 密文写入 `shike_api_config.xml`，`run-as/root` 读取确认无明文 Key，meta 只返回掩码
- 原生 `aiRequest`：教练真实请求经过 `HttpURLConnection` 访问本地模拟服务并渲染 Markdown 回复；`vision` 请求经原生层发送压缩照片并返回逐项 JSON
- 保存为个人第一餐 → 清空示例确认 → 写入今日晚餐 → 本地持久化 → 刷新后数据和照片仍在 → 加密 Key 仍可完成第二轮对话
- 授权相册：通过 `WebChromeClient` 打开系统 DocumentsUI，选择下载目录里的 WebP 图片并回调到页面，页面成功读取并压缩为可预览的待识餐照片

**验证边界**

- 没有使用真实服务商的付费 AI API Key；真实的 DeepSeek、OpenAI、硅基流动、百炼、OpenRouter 账号需要你自行填入验证。模拟服务覆盖了标准 OpenAI 兼容请求/响应、401、非食物及 DeepSeek JSON/思考模式的各类边界形态；v1.2.0 在浏览器端、Node 单测与 Android 13 模拟器 WebView 内完成验证（应用内更新使用本地 mock Releases / APK；v1.1.0 曾用真实 Supabase 注册 + 同步）；v1.3.0 在浏览器端、Node 单测与 Android 13 模拟器 WebView 内完成验证，未重跑 v1.0.0 的全部原生端到端流程；最终 APK 已重新构建、确认 `classes.dex` 无 `setWebContentsDebuggingEnabled`、未声明 debuggable，并验证 v2/v3 签名与资源一致
- v1.1.0 的账号与云同步同时通过了本地 Supabase Auth/PostgREST 模拟服务与真实 Supabase 项目实测（注册、登录、双设备合并、墓碑删除、跨账号 RLS 拦截）；Confirm email 已关闭，未验证邮箱确认链接流程。云同步照片与 API Key 不在同步范围，账号注销 / 改密 / 找回密码暂未提供 App 内页面；Android 端网络白名单放行 `*.supabase.co`、`api.github.com` 与本地调试主机，其它网页层外联仍被拦截
- v1.2.0 的应用内更新已验证真实的系统安装器调起与 SHA-256 校验（mock Releases），并在 v1.3.0 发布后用真实 GitHub Release 完成了一次“已装 v1.2.0 → 应用内检查 → 下载 → SHA-256 校验 → 系统安装器 → 手动确认 Update → 覆盖升级到 v1.3.0”的实测；起始 v1.2.0 为联调测试构建（开启 WebView 调试、同一签名），安装落盘的是正式 v1.3.0 资产；未测试不同手机厂商的安装器权限页差异；首次从 v1.1.0 升级需手动安装 v1.2.0
- 网页版 PWA 已在 Chrome 移动仿真（含 iPhone UA）、真实 GitHub Pages 与本地/真实接口连通测试中验证；尚未在实体 iPhone / iPad 上实机测试“添加到主屏幕”及 iOS 独立窗口的长期存储表现；Safari 与主屏幕 App 数据隔离、后台同步受限、无推送/无 Keystore 已列入已知边界；成功登录与多设备同步用本地模拟 Supabase 验证，真实 Supabase 页面只验证错误凭据路径（此前 v1.1.0 已用真实 Supabase 完成注册/登录/双设备）
- 系统相册路径已实测；**相机拍照**路径走的是 Android 标准 `ACTION_IMAGE_CAPTURE` + 自定义 FileProvider URI 授权，但制作时的无界面模拟器虚拟相机应用自身崩溃/卡顿，未能完成相机拍照取回整条链路。请在带可用相机的真机上复测拍照；若相机应用不可用，代码会尝试回退到系统文件选择器
- 模拟器为软件渲染，首次冷启动 WebView 可能比真机慢；冷启动后界面正常
- 营养与热量均为估算，BMI/BMR/TDEE/MET 消耗为公式参考，不构成医疗诊断或个体化处方

## 项目结构

```text
shike/
├─ .github/
│  └─ workflows/pages.yml        推送 web/** 时自动部署 GitHub Pages PWA
├─ dist/
│  └─ shike-1.3.1.apk            可直接安装的签名 APK
├─ docs/
│  ├─ overview.png               产品总览
│  ├─ 设计说明.md
│  └─ screenshots/               23 张界面截图
├─ supabase/
│  ├─ schema.sql                 云同步表、RLS 策略与 updated_at 触发器
│  └─ README.md                  项目创建、配置与同步协议说明
├─ web/                          离线前端（原生 ES2020 + CSS，无第三方库）
│  ├─ index.html
│  ├─ manifest.webmanifest       PWA 名称、独立显示、主题色与图标声明
│  ├─ sw.js                      Service Worker：应用壳离线缓存
│  ├─ icons/                     192/512/maskable/apple-touch-icon 与矢量源
│  ├─ css/app.css
│  ├─ js/icons.js                手写 SVG 线性图标
│  ├─ js/native.js               NutriNative Promise 桥与浏览器预览回退
│  ├─ js/data.js                 数据模型/计算/AI 解析/备份/多设备合并
│  ├─ js/app.js                  页面、交互、表单、教练、扫描与云同步状态机
│  ├─ js/pwa.js                  浏览器/PWA：SW 注册、安装提示、iOS 检测
│  └─ assets/sample/             6 张 Unsplash 示例图 + CREDITS.md
├─ android/
│  ├─ AndroidManifest.xml
│  ├─ java/com/shike/app/
│  │  ├─ MainActivity.java       WebView 壳、本地资产源、桥、网络、文件选择
│  │  ├─ ApiConfigStore.java     Keystore AES-GCM 与设置校验
│  │  └─ ShikeFileProvider.java  仅相机临时文件的 ContentProvider
│  └─ res/                       主题、颜色、网络策略、自适应/传统图标
├─ tools/
│  ├─ build-android.ps1          从源码到签名 APK 的一键构建脚本
│  └─ （首次构建自动生成）        本地签名密钥，已被 .gitignore 排除
└─ README.md
```

## 已知边界与后续方向

- 默认仍是本地优先应用：不登录时没有账号、数据只在本机，卸载会删除本地记录（请先导出备份）；登录后业务数据会保存到 Supabase 云端账号，可通过邮箱 + 密码在多设备间合并
- 云同步不包含餐食照片与 AI API Key；同步为“自动触发 + 60 秒软轮询 + 回到前台/恢复网络触发”，不是实时推送；冲突按更新时间较新者胜出（极端同时编辑同一记录可能保留其中一方）；暂未提供 App 内改密、找回密码、注销账号页面
- iPhone 目前只有网页版 PWA，没有原生 iOS App / App Store 包；网页版没有系统 Keystore，API Key 保存在该站点浏览器的 `localStorage`；Safari 与主屏幕 App 的本地数据分开保存；离线只能看已缓存内容，AI、云同步与检查更新需联网；后台同步受 iOS 节流；网页版不能应用内安装 APK
- 网页版直接请求模型服务依赖服务商 CORS（已探测五家内置预设支持，自定义服务需自行确认）；真实付费 Key 的完整对话/识图仍需你填入验证；未在实体 iPhone 上实机测试添加到主屏幕
- 应用内更新需要用户确认系统安装器，不能静默安装；首次更新需允许安装未知应用；依赖 GitHub Releases 最新发布与 SHA-256 digest；从 v1.2.0 起可应用内升级到 v1.3.1；v1.1.0 及更早版本仍需先手动安装一次 v1.2.0
- 备份不含餐食照片；照片只存在本机 IndexedDB
- 识餐、教练共用一个 OpenAI 兼容服务与同一把 Key；暂不支持为两者分别选不同服务商
- 粘贴文字方式得到的是 AI 根据原文整理的估算清单；原文未逐项给出的营养值由 AI 按常见食材补齐，可能与原文合计存在少量差异；该方式不会生成餐食照片
- 模型输出不合法 JSON 时已支持自动重试、兼容回退、区间解析与分类错误提示；持续失败时会明确告知原因，不静默丢弃或写入猜测数据
- 教练更名为“教练”，但聊天不限话题；系统提示与界面仍会提醒医疗、法律等专业问题应咨询专业人士。回答质量取决于你接入的模型；预测追问会额外消耗少量 token，且不写入聊天记录，重新打开旧会话默认不显示历史预测
- 聊天记录默认保存 300 条消息、50 个会话；更早的内容会被裁剪（建议重要对话自行保留）。预测请求只带最近 8 条消息；多会话与自定义入口随云同步/备份保存；旧版 App 不识别 v1.3.0 会话字段，多设备使用时建议都升级到 v1.3.1
- 自定义“对话入口”指编辑/添加默认四个入口的名称、说明、开场白与图标，并可恢复默认；暂不提供导入其他 AI 的整段聊天记录文件
- 还未实现条码扫描、常见食物数据库、饮水记录、周期报告、CSV 导出、小组/教练共享等功能
- 后续可优先考虑：常见食物离线库与快速复用、端到端加密云同步、云同步餐食照片、自定义模型参数模板（不同服务商 `max_tokens` 差异）、练习计划与提醒

## 素材与许可

- 示例餐食照片来自 Unsplash，适用 [Unsplash License](https://unsplash.com/license)；逐张来源、摄影师与处理说明见 [web/assets/sample/CREDITS.md](web/assets/sample/CREDITS.md)
- 界面图标为项目内手写 SVG；识餐插画为项目内手写 SVG
- 本项目代码可自由用于学习、二次开发与个人使用；第三方照片遵循各自许可

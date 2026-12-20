# 食刻 Shike

> 好好吃饭，也好好照顾自己。

食刻是一款轻量、本地优先的 AI 营养手账 Android App：拍一餐，让大模型把它拆成**逐项食物清单**，估算每项的重量区间、热量、蛋白质、碳水与脂肪，再勾选、微调并保存到某一天某一餐。它还提供营养目标、健身记录、体重与身体档案，以及一个基于你填写 API Key 的 AI 运动营养教练。

![食刻 · 产品总览](docs/overview.png)

## 直接安装

- 安装包：[dist/shike-1.0.1.apk](dist/shike-1.0.1.apk)
- 版本：`1.0.1`（versionCode 2）
- 大小：621,054 字节（约 0.59 MiB）
- SHA-256：`b0d2eca0cc9e0bb9d7bcf3b3094d0a077f985d80d9af28aff935031935276bb8`
- 系统要求：Android 8.0 及以上（minSdk 26，targetSdk 34）；已在 Android 13（API 33）模拟器上实测核心流程
- 权限：只申请 `INTERNET`。相册/文件通过系统选择器读取，拍照交给系统相机，不申请全盘存储或相机权限
- 签名：自签名发布证书，证书主题 `CN=Shike, OU=Mobile, O=Shike, L=Shanghai, ST=Shanghai, C=CN`，APK Signature Scheme v2 + v3 验证通过

```powershell
adb install -r .\dist\shike-1.0.1.apk
```

也可以把 APK 发送到手机上，允许“安装未知来源应用”后安装。首次打开会看到引导页；没有 API Key 也可以先点**先体验示例**，体验完整界面与示例识别结果。

## 能做什么

| 模块 | 能力 |
| --- | --- |
| 今日 | 今日摄入、运动消耗与“还可摄入”环形进度；蛋白质/碳水/脂肪三条进度；今日餐盘卡片；快捷识餐与记运动 |
| AI 识餐 | 拍照或相册选图 → 压缩后发给你配置的视觉模型 → **逐项**输出食物、估重区间、热量区间、蛋白质/碳水/脂肪区间与整餐小贴士；可取消勾选、逐项调整；选择餐次后**新建一餐或并入已有餐次** |
| 饮食记录 | 一周日期条；按餐次分组展示食物清单与营养合计；手动加一餐、给已有餐次加食物、调整任意食物、删除整餐；同一天可由多餐组成 |
| 目标与身体 | 每日热量与三大营养素目标；昵称、性别、年龄、身高、当前体重、目标体重、活动水平；计算 BMI（中国成人参考）、基础代谢 BMR（Mifflin–St Jeor）与每日消耗估算 TDEE；体重历史与趋势曲线 |
| 健身 | 跑步、力量训练、快走、骑行、游泳、跳绳、瑜伽/拉伸、其他运动；按 MET 与体重估算消耗，可覆盖；训练记录可删除；当日运动消耗计入可摄入能量 |
| AI 教练 | 底部“教练”Tab；与同一套已填写密钥的 OpenAI 兼容模型多轮对话；将你的目标、当日摄入、近期训练和体重作为背景；健身/运动/营养建议；失败可重试、可开新对话 |
| 数据与隐私 | 所有记录保存在本机；JSON 导出/导入备份（不包含照片和 API Key）；清空所有本地记录；示例模式随时可清空 |

### 识餐结果为什么是区间

一份饭的油量、米粒松紧、食材品种都不可见，给出一个“精确到个位”的数字会制造虚假的安全感。食刻要求模型为每种食物同时给出 `Min / 中位 / Max`，界面展示区间，营养汇总则以每项中位值相加。以示例“紫米饭家常套餐”为例：

- 8 种食物，总估重约 580 g，热量区间 **700–810 kcal**，中位 **755 kcal**
- 蛋白质 **36–44 g**、碳水 **62–75 g**、脂肪 **30–37 g**
- 每项可点“调整”：比如把米饭 150–170 g 改成“一碗 180 g、230 kcal”，就会按精确值计入并取消该项区间
- 取消勾选“煎蛋”后，顶部汇总与区间实时重算；全部取消时保存按钮禁用

示例中的食物与提示参考了需求描述里的家常套餐估算，并按逐项数值中位值重新求和，所以汇总区间与该描述里的约数略有差异。

## 三步开始使用

1. **先用示例看一遍**：引导页点“先体验示例” → 底部进入“识餐” → 点“看看一份中式家常套餐的识别示例”。可勾选/调整食物，点保存，选择“新建一餐 · 晚餐”或并入已有晚餐。
2. **配置你自己的模型**：底部“我的” → “AI 服务” → 选择预设或手动填写 API 地址、API Key、对话模型、识图模型 → “测试连接” → “保存设置”。识图模型必须支持图片输入。
3. **开始真实记录**：点“开始记录”或清空示例后，用“拍照或选择照片”识别真实餐食；在“饮食”里管理食物清单，在“我的”里记录体重、训练与目标；在“教练”里聊训练和饮食。

> 示例模式下，新增个人记录、修改档案或目标时会先询问“开始记录自己的数据？”。确认后会清空示例数据并保存刚填写的内容；只编辑示例里已有的某餐则会留在示例模式。

## 配置 AI 服务

设置页支持任意 **OpenAI 兼容**服务：

- 对话：`POST {API 地址}/chat/completions`
- 测试连接：`GET {API 地址}/models`（只验证地址、密钥和模型列表，不消耗生成额度）
- 识图：同一 `chat/completions`，消息里带 `image_url` 的 `data:image/jpeg;base64,...`，要求模型只返回 JSON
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

### API Key 与隐私

- Android 版本用 **Android Keystore 内的 AES-256-GCM 密钥**加密 API Key 后，写入应用私有 `SharedPreferences`；只把 `••••••••` 加末 4 位的掩码返回给界面，完整 Key 永不回到 JavaScript、不进入导出备份
- 所有模型请求由原生 `HttpURLConnection` 直接发往你在设置里填写的 API 地址，不经过任何“食刻服务器”，也不跟随重定向
- 照片只在你点击“开始 AI 识别”后发送给配置的模型服务；识别用原图在内存中处理，保存时把压缩后的缩略图写入应用私有 IndexedDB，不上传到其他位置
- API 地址、模型名、设置和 API Key 之外的业务数据都在应用私有目录。导出备份只含饮食/训练/体重/对话等业务数据，**不含照片、API Key 与加密后的 Key**
- WebView 侧禁用文件 URL 跨源访问、禁止跳转外部链接、拦截网页层的直接网络请求；UI 以本地安全源 `https://appassets.androidplatform.net/assets/www/index.html` 加载，并带 CSP
- 不申请相机、存储、位置、联系人等权限；不集成统计、广告或第三方 SDK

## 界面导览

五张主界面 + 引导页，完整截图在 [docs/screenshots](docs/screenshots/)。

| 文件 | 内容 |
| --- | --- |
| [01-onboarding.png](docs/screenshots/01-onboarding.png) | 引导页与价值说明 |
| [02-home.png](docs/screenshots/02-home.png) | 今日能量、快捷入口与今日餐盘 |
| [03-diary.png](docs/screenshots/03-diary.png) | 饮食记录：周条、当日汇总、逐项食物清单 |
| [04-scan.png](docs/screenshots/04-scan.png) | 识餐入口与手绘餐盘插画 |
| [05-scan-result.png](docs/screenshots/05-scan-result.png) | 识餐结果：整餐区间与三大营养素卡片 |
| [06-food-list.png](docs/screenshots/06-food-list.png) | 可勾选、可逐项调整的食物清单 |
| [07-coach.png](docs/screenshots/07-coach.png) | AI 教练对话 |
| [08-profile.png](docs/screenshots/08-profile.png) | 身体档案、BMI/BMR/TDEE 与体重趋势 |
| [09-profile-more.png](docs/screenshots/09-profile-more.png) | 营养目标、训练记录、AI 服务、数据与隐私 |
| [10-ai-settings.png](docs/screenshots/10-ai-settings.png) | AI 服务设置与预设 |

视觉上采用暖纸色底、森林绿主色、青柠黄绿强调色和番茄橙点缀；中文无衬线正文搭配紧凑的数字字体；圆角卡片、细线图标、极少但克制的动效。所有图标、插画与界面代码均为项目内资源，不依赖在线字体或 CDN。

更完整的产品与设计说明见 [docs/设计说明.md](docs/设计说明.md)。

## 数据与存储

```text
WebView 私有源（离线 assets/www）
  ├─ localStorage  shike.state.v1       饮食、训练、体重、档案、目标、对话（业务数据）
  ├─ IndexedDB     shike.images.v1       用户餐食缩略图（压缩 JPEG data URL）
  └─ localStorage  shike.preview.api.v1  仅浏览器预览用的配置，Android 不使用

Android 原生
  ├─ SharedPreferences  shike_api_config 地址、模型名、Key 掩码、AES-GCM 密文
  ├─ Android Keystore   shike_api_key_aes_gcm  不可导出的 AES-256 密钥
  └─ 备份              ACTION_CREATE_DOCUMENT 由你选择保存位置
```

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
7. 输出 `dist/shike-1.0.1.apk` 与 SHA-256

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

**Android 实机形态（Android 13 / API 33 Google APIs x86_64 模拟器，WHPX）**

- APK 安装、启动、离线资产渲染；Android WebView 中界面与浏览器一致
- 原生设置：`/models` 测试连接成功；`saveApiConfig` 后 Key 以 AES-GCM 密文写入 `shike_api_config.xml`，`run-as/root` 读取确认无明文 Key，meta 只返回掩码
- 原生 `aiRequest`：教练真实请求经过 `HttpURLConnection` 访问本地模拟服务并渲染 Markdown 回复；`vision` 请求经原生层发送压缩照片并返回逐项 JSON
- 保存为个人第一餐 → 清空示例确认 → 写入今日晚餐 → 本地持久化 → 刷新后数据和照片仍在 → 加密 Key 仍可完成第二轮对话
- 授权相册：通过 `WebChromeClient` 打开系统 DocumentsUI，选择下载目录里的 WebP 图片并回调到页面，页面成功读取并压缩为可预览的待识餐照片

**验证边界**

- 没有使用真实服务商的付费 API Key；真实的 DeepSeek、OpenAI、硅基流动、百炼、OpenRouter 账号需要你自行填入验证。模拟服务覆盖了标准 OpenAI 兼容请求/响应、401、非食物及 DeepSeek JSON/思考模式的各类边界形态；v1.0.1 的回归在浏览器端完成，未重新跑完整 Android 模拟器端到端流程（原生层未改动，APK 用同一脚本重新构建并验证签名）
- 系统相册路径已实测；**相机拍照**路径走的是 Android 标准 `ACTION_IMAGE_CAPTURE` + 自定义 FileProvider URI 授权，但制作时的无界面模拟器虚拟相机应用自身崩溃/卡顿，未能完成相机拍照取回整条链路。请在带可用相机的真机上复测拍照；若相机应用不可用，代码会尝试回退到系统文件选择器
- 模拟器为软件渲染，首次冷启动 WebView 可能比真机慢；冷启动后界面正常
- 营养与热量均为估算，BMI/BMR/TDEE/MET 消耗为公式参考，不构成医疗诊断或个体化处方

## 项目结构

```text
shike/
├─ dist/
│  └─ shike-1.0.1.apk            可直接安装的签名 APK
├─ docs/
│  ├─ overview.png               产品总览
│  ├─ 设计说明.md
│  └─ screenshots/               10 张最终界面截图
├─ web/                          离线前端（原生 ES2020 + CSS，无第三方库）
│  ├─ index.html
│  ├─ css/app.css
│  ├─ js/icons.js                手写 SVG 线性图标
│  ├─ js/native.js               NutriNative Promise 桥与浏览器预览回退
│  ├─ js/data.js                 数据模型/计算/AI 解析/备份清洗
│  ├─ js/app.js                  页面、交互、表单、教练与扫描状态机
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

- 这是单机应用：没有账号、云同步与多设备合并；卸载应用会一起删除本地记录（请先导出备份）
- 备份不含餐食照片；照片只存在本机 IndexedDB
- 识餐、教练共用一个 OpenAI 兼容服务与同一把 Key；暂不支持为两者分别选不同服务商
- 模型输出不合法 JSON 时已支持自动重试、兼容回退、区间解析与分类错误提示；持续失败时会明确告知原因，不静默丢弃或写入猜测数据
- 还未实现条码扫描、常见食物数据库、饮水记录、周期报告、CSV 导出、小组/教练共享等功能
- 后续可优先考虑：常见食物离线库与快速复用、可选端到端加密云备份、自定义模型参数模板（不同服务商 `max_tokens` 差异）、练习计划与提醒

## 素材与许可

- 示例餐食照片来自 Unsplash，适用 [Unsplash License](https://unsplash.com/license)；逐张来源、摄影师与处理说明见 [web/assets/sample/CREDITS.md](web/assets/sample/CREDITS.md)
- 界面图标为项目内手写 SVG；识餐插画为项目内手写 SVG
- 本项目代码可自由用于学习、二次开发与个人使用；第三方照片遵循各自许可

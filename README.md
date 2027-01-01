# OfferMate

OfferMate 是一个面向学生求职和校招 HR 的双端求职匹配应用。它把 PDF 简历解析、岗位 JD 解析、可解释评分、真实岗位投递和候选人复核串成一条完整流程，而不是只展示一张静态匹配结果页。

项目使用原生 HTML、CSS 和 JavaScript 构建前端，后端运行在 Cloudflare Pages Functions，业务数据保存在 D1。没有配置外部模型时，内置解析器仍能完成文本型简历和岗位匹配；配置 OpenAI 或 DeepSeek 后，可以补充 OCR 和结构化画像解析。

## 已实现功能

### 求职者端

- 邮箱注册、登录和七天会话；同一账号重新登录时会替换旧会话。
- 上传 PDF 或使用示例简历，保留解析历史与匹配记录。
- 自动提取姓名、教育、技能、语言、软技能、经历证据和求职偏好。
- 在同一公司岗位池中比较匹配分、关键词缺口、评分维度和证据链。
- 生成岗位定制的简历片段与下一步补强建议。
- 把当前简历真实投递到目标岗位，查看投递状态，并支持撤回。

### HR 端

- 粘贴 JD 新增岗位，自动抽取薪资、技能、软技能、语言和职责。
- 按已投递优先、匹配分和上传时间组织候选人队列。
- 按姓名、技能或岗位搜索，并筛选已投递、待分流和高匹配候选人。
- 在候选人卡片中区分 `PDF 文本提取`、`OpenAI OCR 提取` 与 `OCR 回退`，方便优先复核低质量简历。
- 查看候选人的原简历、已投岗位、评分拆解、团队互补和面试问题。
- 下载上传时保存的原始 PDF；文件过大时自动提供文本版本。

### 管理与平台能力

- 管理员创建或删除求职者、HR 和管理员账号。
- 简历正文、账号身份字段和访问日志敏感信息使用 AES-GCM 加密后写入 D1。
- 受 token 保护的访问统计页面支持 HTML 和 JSON 输出。
- Pages 中间件会阻止直接访问数据库脚本、后端源码、测试和配置文件。

## 架构

```mermaid
flowchart LR
  Browser["浏览器工作台"] --> Pages["Cloudflare Pages Functions"]
  Pages --> D1["D1 数据库"]
  Pages --> Matcher["本地解析与匹配引擎"]
  Pages --> AI["OpenAI / DeepSeek（可选）"]
  Matcher --> Pages
  D1 --> Pages
```

核心数据流：

1. 求职者上传简历，后端先提取 PDF 文本，必要时调用 OpenAI OCR。
2. DeepSeek、OpenAI 或本地解析器把文本转换为统一候选人画像。
3. 匹配引擎针对每个岗位保存分数、命中标签、原因和评分明细。
4. 求职者投递后，`applications` 记录会把用户、岗位和当时的简历版本关联起来。
5. HR 候选人池读取真实投递记录，并结合最近一次匹配结果生成复核视图。

## 本地运行

OfferMate 是一个 Cloudflare Pages + Functions + D1 的简历/JD 匹配工具。学生可以上传 PDF 简历或粘贴自定义 JD；系统先做本地文本与规则解析，再输出分维度、可追溯的匹配结果。分数是本项目的证据分，不是任何 ATS 的官方分数，也不是录用或面试概率。

核心结果包括：已覆盖、部分覆盖、简历中未找到证据的要求；必备/优先级台账；硬技能、软技能、语言、经历、地点和兴趣子分；评分封顶原因；以及只基于原简历事实的改写建议。完整研究与设计依据见 [`docs/research-and-design.md`](docs/research-and-design.md)。

### 环境要求

- Node.js 22 或更新版本。
- npm。
- Wrangler 4。命令使用 `npx`，不要求全局安装。

### 1. 初始化本地 D1

```bash
npx wrangler d1 execute offermate_visits --local --file=db/schema.sql
```

应用首次请求时也会检查并补齐表结构；显式执行一次 schema 更方便确认本地配置是否正确。Wrangler 默认把本地 D1 数据保存在 `.wrangler/state`。

### 2. 配置本地环境变量

在仓库根目录创建 `.dev.vars`。只放当前开发环境需要的值，不要提交该文件。

```dotenv
OFFERMATE_ENCRYPTION_KEY="replace-with-a-long-random-value"
VISIT_ADMIN_TOKEN="replace-with-a-private-dashboard-token"

# 二选一或同时配置
DEEPSEEK_API_KEY="your-deepseek-key"
OPENAI_API_KEY="your-openai-key"

# 可选：把 OCR 和结构化画像的 key / 时长策略拆开
OCR_OPENAI_API_KEY="your-ocr-only-openai-key"
SESSION_MAX_AGE_SECONDS="604800"
```

没有 AI key 也可以运行。文本型 PDF 会使用本地提取与解析；图片扫描件需要 OpenAI OCR 才能可靠识别。

### 3. 启动 Pages Functions

```bash
npx wrangler pages dev . --port 4173
```

打开 [http://127.0.0.1:4173/](http://127.0.0.1:4173/)。请不要使用普通静态文件服务器，登录、上传、投递和 D1 都依赖 Pages Functions。

## 环境变量

| 变量 | 用途 | 是否必需 |
| --- | --- | --- |
| `OFFERMATE_ENCRYPTION_KEY` | 加密账号、简历和访问日志中的敏感字段 | 生产环境必需 |
| `DEEPSEEK_API_KEY` | 优先用于结构化简历画像 | 可选 |
| `OPENAI_API_KEY` | PDF OCR，也可用于结构化画像 | 扫描 PDF 场景建议配置 |
| `OCR_OPENAI_API_KEY` | 仅用于 PDF OCR；未配置时回退到 `OPENAI_API_KEY` | 可选 |
| `OFFERMATE_OCR_API_KEY` | OCR key 的旧别名，兼容现有环境 | 可选 |
| `OPENAI_PROFILE_API_KEY` | 只用于结构化画像，可与 OCR key 分离 | 可选 |
| `OPENAI_OCR_MODEL` | 覆盖默认 OCR 模型 | 可选 |
| `OPENAI_PROFILE_MODEL` | 覆盖默认画像解析模型 | 可选 |
| `OCR_MAX_FILE_BYTES` | 覆盖单份 PDF 进入 OCR 前的大小上限；默认 8MB | 可选 |
| `OCR_MODE` | 设为 `always` 时强制所有 PDF 走 OCR | 可选 |
| `OFFERMATE_OCR_MODE` | `OCR_MODE` 的兼容别名 | 可选 |
| `SESSION_MAX_AGE_SECONDS` | 覆盖登录会话时长；最短 1 小时，最长 30 天 | 可选 |
| `OFFERMATE_SESSION_MAX_AGE_SECONDS` | `SESSION_MAX_AGE_SECONDS` 的兼容别名 | 可选 |
| `VISIT_ADMIN_TOKEN` | 访问 `/admin/visits` | 生产环境建议配置 |
| `OFFERMATE_ADMIN_EMAIL` | 初始化管理员邮箱 | 首次生产初始化必需 |
| `OFFERMATE_ADMIN_NAME` | 初始化管理员名称 | 可选 |
| `OFFERMATE_ADMIN_PASSWORD_SALT` | 初始化管理员密码 salt | 首次生产初始化必需 |
| `OFFERMATE_ADMIN_PASSWORD_HASH` | 初始化管理员密码哈希 | 首次生产初始化必需 |
| `OFFERMATE_ENV=production` | 启用生产密钥强校验 | 生产部署必需 |

新账号密码使用带版本标识的 PBKDF2-SHA-256（120,000 次迭代）派生，具体实现见 `src/backend/auth.js` 的 `hashPassword`。登录校验仍兼容已有的无版本 SHA-256 哈希，因此旧管理员配置可以平滑过渡；新部署应使用 `hashPassword` 生成版本化哈希，并在首次生产请求前通过环境变量配置管理员邮箱、salt 和哈希。仓库不提供默认管理员凭据；本地未配置时不创建管理员。已有管理员账号不会因初始化环境变量变化而被重写，也不会按历史用户标识自动删除账号。曾使用旧默认凭据的部署应由维护者确认并轮换该账号密码。

## 简历上传规则

- 仅接受 `.pdf` 或 `application/pdf`。
- 空文件会在 OCR 和数据库写入前直接拒绝。
- 700KB 以内的原始 PDF 会加密保存，供 HR 下载。
- 更大的 PDF 仍会解析和匹配，但只保留文本，不保存原始二进制。
- OCR 失败但本地文本仍可用时，系统会回退到本地文本并显示警告。
- 可用原生 PDF 文本时，系统会尽量保留本地提取结果；只有文本明显损坏、结构缺失，或 `OCR_MODE=always` 时才强制走 OCR。
- 对于包含 `Expected Graduation`、`Availability`、`Available to Join`、`Current Location`、`Languages`、`Citizenship`、`Visa Status` 等结构化英文字段的短简历，会优先保留本地 PDF 文本结果，不强制走 OCR。
- 对于部分扫描仪或导出工具产生的 `application/x-pdf`、`application/acrobat` 等旧 MIME 类型，上传时会统一按 PDF 处理。
- 上传文件最多 10MB，提取后的简历文本最多 50000 字；过短输入会直接提示，不会生成虚假匹配。
- 学生端粘贴的自定义 JD 只保留在当前浏览器会话，不会写入岗位库；岗位库新增仍只开放给 HR。
- 历史记录可由学生主动删除；删除会清理该简历的匹配运行和评分，并解除投递记录对该简历版本的引用。
- 文本质量不足以形成可靠画像时，不会保存误导性的匹配结果。

## 测试与质量检查

```bash
npm test
npm run check
npx wrangler pages dev . --port 4173
```

`npm test` 覆盖 PDF/OCR 回退、解析、别名、评分边界、必备条件封顶、模型失败与模型结果落地校验、删除权限和 API 行为。当前仓库没有引入重量级 lint/type 依赖；`npm run check` 会运行语法扫描和完整测试。

## API 一览

| 路径 | 方法 | 角色 | 用途 |
| --- | --- | --- | --- |
| `/api/register` | `POST` | 公开 | 注册求职者并创建会话 |
| `/api/login` | `POST` | 公开 | 登录 |
| `/api/logout` | `POST` | 已登录 | 删除当前会话 |
| `/api/session` | `GET` | 已登录 | 获取当前用户 |
| `/api/jobs` | `GET` | 已登录 | 获取岗位池 |
| `/api/jobs` | `POST` | HR | 新增并解析岗位 JD |
| `/api/resumes` | `GET` / `POST` | 求职者 | 简历历史、上传和匹配 |
| `/api/applications` | `GET` / `POST` / `DELETE` | 求职者 | 查看、提交和撤回岗位投递 |
| `/api/hr/candidates` | `GET` | HR | 获取候选人队列 |
| `/api/hr/resume-download` | `GET` | HR | 下载候选人简历 |
| `/api/admin/users` | `GET` / `POST` / `DELETE` | 管理员 | 账号管理 |
| `/admin/visits` | `GET` | 管理 token | 查看访问日志 |

所有 JSON API 响应都设置 `Cache-Control: no-store`。会话 cookie 使用 `HttpOnly`、`SameSite=Lax`、显式过期时间，并在 HTTPS 环境增加 `Secure`。

## 数据表

- `users`：账号、角色、密码哈希和加密身份字段。
- `sessions`：七天有效的登录会话。
- `jobs`：种子岗位与 HR 新增岗位。
- `resumes`：解析文本、画像、提取来源和可选原始文件。
- `match_runs` / `match_scores`：每次简历解析对应的岗位评分快照。
- `applications`：真实岗位投递，用户和岗位组合有唯一约束。
- `visit_logs`：页面访问与加密访客信息。

## 项目结构

```text
.
├── index.html                 # 登录与三种角色工作台
├── job.html                   # 独立岗位详情页
├── styles.css                 # 响应式产品界面
├── src/
│   ├── app.js                 # 前端状态、请求与渲染
│   ├── matcher.js             # 简历/JD 解析与可解释匹配
│   └── backend/               # D1、认证、加密、OCR、PDF 与模型适配
├── functions/
│   ├── api/                   # Pages Functions JSON API
│   ├── admin/                 # 访问统计页
│   └── _middleware.js         # 私有路径保护与访问日志
├── db/schema.sql              # D1 schema
├── tests/                     # Node test runner 回归测试
└── wrangler.toml              # Pages 与 D1 binding 配置
```

## 测试

```bash
npm test
```

测试覆盖匹配算法、JD/简历解析、PDF 解码、OCR 回退、认证和加密、真实 SQLite/D1 投递流程、角色 API、静态页面结构、响应式布局和可访问性约束。

修改前后端接口时，至少同时检查：

1. 未登录和错误角色是否返回 `401` / `403`。
2. D1 写入是否保持幂等，是否会产生重复投递或孤立记录。
3. 客户端失败状态是否可见，按钮是否有 loading 和 disabled 状态。
4. `npm test`、`node --check src/app.js` 和 `git diff --check` 是否全部通过。

## 自动维护与失败恢复

每次维护先记录 `git status --short --branch`。存在用户未提交的修改时停止，不自动 stash、覆盖或提交这些改动。只有用户明确授权后，才恢复指定的遗留工作。

每个改进独立完成并通过 `npm test` 和 `git diff --check` 后提交，再开始下一个。新增回归测试时只复制目标测试块，检查 `git diff --stat` 与实际 diff，确认没有重复测试或意外复制到文件末尾；OCR 样例应同时覆盖独立页码、全角字符和需要保留的正文。

若本轮新改动导致检查失败，先修复并重新运行完整检查，禁止提交失败状态。若无法修复：

1. 将本轮未提交改动保存到仓库外的补丁文件，并记录路径、最后通过检查的提交和失败命令。
2. 仅在确认没有用户或并发改动后，按文件或补丁撤回本轮未提交的修改；禁止使用 `git reset --hard` 或 `git clean` 批量清理。
3. 再次确认工作区干净，报告未完成的改进，不以空提交补足数量。无法确认改动归属时保留现场并报告。

推送失败时保留已验证的本地提交；网络错误仅重试一次。非快进拒绝只在工作区干净时 fetch/rebase，重新测试后重试，禁止强推。最终报告应包含提交、检查结果、推送结果和工作区状态。

## 部署到 Cloudflare Pages

先初始化远端 D1：

```bash
npx wrangler d1 execute offermate_visits --remote --file=db/schema.sql
```

通过交互式命令写入生产 secret，不要把值放进命令参数或仓库：

```bash
npx wrangler pages secret put OFFERMATE_ENCRYPTION_KEY --project-name offermate-demo
npx wrangler pages secret put VISIT_ADMIN_TOKEN --project-name offermate-demo
npx wrangler pages secret put OPENAI_API_KEY --project-name offermate-demo
```

然后部署当前 Pages 目录：

```bash
npx wrangler pages deploy . --project-name offermate-demo --branch main
```

`wrangler.toml` 是 Pages 和 D1 binding 的配置来源。部署前应确认其中的 Pages 项目名、D1 `database_id` 和 Cloudflare Dashboard 中的项目一致。

Cloudflare 参考文档：

- [Pages Functions 本地开发](https://developers.cloudflare.com/pages/functions/local-development/)
- [Pages bindings 与本地 secrets](https://developers.cloudflare.com/pages/functions/bindings/)
- [D1 Wrangler 命令](https://developers.cloudflare.com/d1/wrangler-commands/)

## 当前边界

- 这是一个单公司岗位池 Demo，不包含多租户公司管理。
- 投递状态目前只有“已投递”和“撤回”，尚未实现面试、offer 等招聘阶段流转。
- 大文件不会保存原始 PDF，生产场景可改为 R2 对象存储。
- 评分用于解释岗位适配，不应替代人工招聘决策。

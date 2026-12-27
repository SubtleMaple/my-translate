# 数据模型与持久化

适用状态见 [CURRENT_STATE](CURRENT_STATE.md)。本章解释数据职责；完整DDL以 [databaseSchema.ts](../src/shared/databaseSchema.ts) 为唯一来源，跨进程数据以 [types.ts](../src/shared/types.ts) 为准。

## 版本与表总览

sql.js内存数据库使用 `PRAGMA user_version` 逐版本迁移，目前为v5。v1建立vocabulary，v2追加count，v3追加sources，v4增加推荐辅助表，v5增加复习表。

| 表 | 主键/约束 | 职责 |
|---|---|---|
| vocabulary | 自增id；word_lower唯一 | 词条与原始摘录资料 |
| recommendation_analysis | entry_id主键 | 单词难度/领域分析及输入指纹 |
| recommendation_candidates | id主键；word_lower唯一 | 候选的完整JSON、创建时间 |
| recommendation_history | word_lower主键 | 展示、查询与认识/跳过反馈 |
| recommendation_state | 固定id=1 | 当前画像、批次、剩余队列与生成状态 |
| review_cards | entry_id主键 | FSRS记忆状态及最近评分 |
| review_sessions | id主键 | 配置、题目、进度、加练与撤销快照 |
| review_events | id主键；未撤销的(session_id,question_id)唯一 | 每次评分/跳过前后状态、算法日志 |

主要索引：vocabulary.created_at、review_events.entry_id、review_events的未撤销题目唯一索引。当前表没有自动级联外键；删除词条要调用 [vocabRepo.deleteVocab](../src/main/db/vocabRepo.ts)，由 [reviewRepo.removeReviewEntry](../src/main/db/reviewRepo.ts) 清理记忆、日志和会话快照，不能只执行一条裸DELETE。

## 词条与来源

`vocabulary` 的字段分为：

- 身份：`id / word / word_lower`。word为词头，word_lower用于大小写归一去重；旧词条保留旧词形。
- 学习内容：`phonetic / pos / brief / detail / note`，detail为Markdown，note为用户备注。
- 生成状态：`status`为pending/ready/failed；`fail_reason`记录失败原因。详情队列使用 pending 行的 `fail_reason` 记录「请求可能已发出」的可读说明。[首次派发](../src/main/services/vocabService.ts)前提交并立即落盘，同轮 429 重试共用该标记。成功、失败或重置后替换说明。重启时带标记的 pending 转为需手动重试的 failed。未标记的队列项仍可自动开始。
- 来源与计数：`context_sentence / sources / count`。
- 时间：`created_at / updated_at`，均为Unix毫秒。

仓储转换成camelCase的 `VocabEntry`。`sources` 是JSON数组：

```json
{
  "original": "saw",
  "word": "see",
  "explanation": "该位置为 see 的过去式",
  "context": "I saw a rusty saw.",
  "selection": { "start": 2, "end": 5 }
}
```

- `selection` 是原文UTF-16字符范围 `[start,end)`，与JS String.slice一致；不是UTF-8字节，也不是单词序号。emoji可占两个code unit。
- `VocabSelection` 的 `text` 为该范围内单词按空格连接，原范围可含标点/换行；主进程用共享分词器复验边界和文本。
- sources去重包含原词、完整原句及起止位置；同句两个saw可有独立来源。旧来源/无上下文查词允许没有selection，不能据此推断句中所有同形词已收录。
- 归一后的相同词头在同批计一次，来源可保存多处。重复摘词增加count；查词收藏已有词幂等、不增加count。
- `context_sentence`用于原有详情生成语境；新增来源数组不会把已有详情/备注替换为新模型结果。sources数量不是count的别名。

相关实现见 [tokenize](../src/shared/tokenize.ts)、[normalizeWord](../src/main/llm/normalizeWord.ts) 与 [vocabRepo](../src/main/db/vocabRepo.ts)。

[阅读标记查询](../src/main/db/readingRepo.ts) 在首次读取时为当前数据库句柄建立有容量限制的内存索引。索引只缩小候选范围，每次返回前仍核对完整原文、词形和位置。无位置的来源不产生标记。提交后增量更新，批量迁入后失效重建，事务内读取绕过缓存。索引与界面草稿都不会写入数据库。

## 推荐持久状态

预览从未消费队列中取来源为语料的词，再读取完整储备池；仅在返回页面时派生这两组词。删除按最新状态写入 `queueIds` 和 `corpusPool`，显示卡片按现有规则重新计算。沿用原批次 ID 列表和历史记录。

现有候选复筛使用同一项任务，额外保存选中时的本批候选 ID、模型保留项对应的输入序号及期间删除的词。完成时事务更新候选卡片与剩余队列、语料池和任务状态。新语料卡片保留源词频和变形以支持复筛。

语料池记录兼容旧的 `{word,count}`；新记录可含代表拼写、变形及 AI 等级。推荐状态还保存模式、完成提示，以及最多一项待完成任务（任务 ID、预筛词表、当次目标等级、已处理位置与暂存保留项）。每批保存位置、保留项与跳过的输入序号（旧任务默认无跳过项）；后者使已有候选在复筛缺少有效决定时保持原样。任务完成时将清理任务与池/批次变更一并提交，沿用 schema v5。

状态 JSON 新增 `corpusPool`，保存待推荐词的拼写和在单份语料中的出现次数。旧状态按空池读取，沿用 v5。激活语料批次时，在同一 SQL 事务中保存候选、扣除已选池词并切换队列。候选的 `source: "corpus"` 标记决定使用普通归一查词，模型候选沿用既有义项。文件内容、文件名和路径不落库。

JSON结构定义在 [shared/recommendations.ts](../src/shared/recommendations.ts)，读写在 [recommendationRepo.ts](../src/main/db/recommendationRepo.ts)。

| 字段 | 含义/不变量 |
|---|---|
| coldLevel / adjustment | 空词库起始等级及难度偏移，偏移在±2内，目标收敛A1–C2 |
| batchIds | 当前生成批次的全部ID，至多10个；`null`=未初始化/旧数据待接入，`[]`=已有空批次 |
| queueIds | 本批尚未消费的ID，顺序保留；只能是batchIds的子集 |
| currentIds | 当前显示ID，读取时取有效queueIds前3个；消费写入与随后读取补位之间可短暂不足3个 |
| profileKey | 画像/模型/词库/反馈输入指纹；变化表示下次生成需更新，不授权自动重生成 |
| generatedAt / lastAttempt / lastError | 批次生成时间、首次初始化请求限流依据、错误反馈 |

`remainingCount` 包含正在展示的最多3个词；`batchSize` 为本批总数。`currentIds`、整个候选缓存和剩余队列不可互相替代。

- analysis payload含entryId、lemma、CEFR等级、topic、confidence、specialist；fingerprint结合有效词条证据与当前模型设置。API Key不参与指纹，备注/整份Markdown详情不发送给模型。
- candidate payload含词头、屈折变体、词族、等级、领域、拟解释词性/义项、理由和估计实用性。候选库可有历史缓存，但本批补位只读取queueIds。
- history保存kind、topic、updated_at、shown_at、looked_up_at、feedback_word；同次词形反馈用feedback_word归组撤销，不靠时间戳猜测分组。
- 查询历史和候选消费由成功查词调用 `recordLookup`；认识/不感兴趣会消费；普通收藏由词库排除逻辑在读队列时清除匹配词。不能重复将收藏计为一次查询消费。
- 新候选与激活批次在同一 SQL 事务提交，队列顺序与查词或反馈历史同时更新。冷却期过去不会把已消费的 ID 放回本批。
- 推荐和精筛页面的 `modelRevision` 是进程内的临时标记，密钥和临时标记都不写入推荐状态。继续精筛时要从当前页面重新绑定，不能沿用重启前的版本。
- 旧缓存首次读时本地接入至多10个候选；耗尽后的空数组必须保留，不能改回null，否则会错误触发付费初始化。

状态转移见 [推荐候选队列](BUSINESS_RULES.md#推荐候选队列)。

## 复习与学习摘要

- [reviewScheduler.ts](../src/main/services/reviewScheduler.ts) 把FSRS Card中的Date转换为毫秒存储；card含due、last_review、stability、difficulty、state、reps、lapses、学习步骤等，外层另存lastRating与engine。
- [reviewRepo.ts](../src/main/db/reviewRepo.ts) 的会话payload存config、seed、parameters、baseIds、queue、current、attempts、unavailableIds、deferredIds和上一题undo快照。当前题保存答案快照，揭晓前返回DTO不暴露答案。
- session状态为active/completed/ended；读取与提交检查最新会话，不能让旧会话操作作用于新轮次。
- 每个 `ReviewCommand` 带sessionId、questionId、revision。相同题目/版本/评分重放不重复记次，冲突评分或旧revision拒绝。
- rating为1–4；跳过日志rating为null，不更新记忆。撤销把事件标为reverted并恢复beforeMemory/beforeSession，同时提升revision。
- `review_cards.card.reps`、有效评分日志次数、首次评分统计、额外加练次数、vocabulary.count是不同语义；FSRS lapses也不是所有“忘了”按钮次数。

[vocabViewService.ts](../src/main/services/vocabViewService.ts) 和 [learning.ts](../src/shared/learning.ts) 用同一查询时刻派生长期阶段、稳定性、即时回忆率、遗忘风险及有效证据。列表只传递 `VocabViewItem` 摘要，完整词条和来源由 `getVocabViewEntry` 按 ID 读取。搜索条件在投影前应用，未显示的长段内容仍可命中。

[学习概览](../src/main/services/studyService.ts) 以本地午夜划分日期，逐日计算边界以适应夏令时。过去 28 天从仍在库词条的创建时间和未撤销的有效评分派生。未来七天按记忆卡下一次到期时间归桶，逾期归今天，自测可用条件与抽题共用。[自测服务](../src/main/services/reviewService.ts) 读取未改变的会话时不写入数据库。[明细查询](../src/main/db/studyRepo.ts)与统计共用有效事件条件，读取当前页的词头和时间。复习安排按到期先后，新增词和评分按倒序，每页 30 条。新一轮评分或撤销改变页数时，页码收敛到末页。概览返回 `nextChangeAt` 用于可见时刷新。

## 平台持久化

| 项目 | Windows | Android |
|---|---|---|
| 数据库加载 | [数据库](../src/main/db/database.ts) 读取 userData 的 SQLite 文件，WASM 在应用资源中 | [手机数据库](../src/android/database.ts) 解密后从 Base64 读入，按 WebView 选择 WASM 或纯 JS |
| 数据库保存 | [persist.ts](../src/main/db/persist.ts) 将 800 毫秒内的写入合并，导出到同目录临时文件再替换，正常退出提交未保存的更改 | 标脏后安排保存，词库命令成功返回或发出变更事件前同步保存。Java 用 AES-GCM 和 AtomicFile 写入 |
| 设置 | [主进程设置](../src/main/settings.ts) 同步写入模型变更，普通偏好合并 300 毫秒内的改动 | [手机设置](../src/android/settings.ts) 先同步完成原生写入，再更新内存 |
| 异常打开 | 两端共用 [openVocabulary](../src/shared/databaseSchema.ts)，只在文件缺失时建新库。拒绝损坏、未知、较新版本或缺少关键表的数据库 | 解密或校验失败保留原文件并停止启动 |
| 数据位置 | 开发版默认在 My Translate Development，常规安装版在 My Translate，预览版在 My Translate Preview。开发验证可显式指定目录 | 各包的私有 files 目录分别保存 settings.enc 和 database.enc，Keystore 密钥留在本机 |

Windows 默认位置见 [README](../README.md#数据与配置位置)。Android 桥接见 [native.ts](../src/android/native.ts)、[delivery.ts](../src/android/delivery.ts) 和 [原生宿主](../android/app/src/main/java/com/mytranslate/mobile/MainActivity.java)。[长备注](../src/android/noteTransfer.ts)每段最多 65,536 个 UTF-16 单位。服务一次只暂存一份，10 分钟失效，校验顺序、标识、字节总量和完整字符后写入。Android 单条上限为 16 MiB（UTF-8）。

两端共用[设置校验与合并](../src/shared/settings.ts)。Windows 读取旧配置时将原明文密钥与服务地址交给 Electron safeStorage 保护，写入新格式的 `protectedKeys`。密钥不可用、解密失败或地址不一致时保留原文件。其他设置和 Windows 词库仍是本机可读文件。旧版应用可能需要重新输入密钥，切换版本前完整备份原用户目录。

两端设置页只接收 `hasApiKey`。未提交密钥字段表示保留，显式空串表示移除。切换生效模型前先暂停旧任务，必要时强制保存已完成、已删除和已暂停的 pending 记录，避免重启后误发。

### 事务与保存失败不是一回事

[SQL 事务](../src/main/db/sql.ts) 只保证内存库内更新的一致性。平台落盘在提交后。Windows 写盘失败保留脏标记、提示并在五秒后重试。正常退出仍失败时可返回应用，明确放弃后才带着未保存的改动退出。Android 写失败可能使已提交的命令返回错误，内存改动仍保留。应用提示保持打开并安排有限次数重试，恢复时补发词库与学习变更。设置写入与翻译分片独立于无关的词库写入错误。

因此“RPC报错”不总等于“业务已回滚”，不能盲目重放会增加计数的操作。评分有幂等事件、批次刷新有事务，其他操作应核对实际状态；验证写失败时同时检查内存、磁盘、错误与重试行为。

## 迁移与删除的修改步骤

1. 在shared schema追加版本；不得改旧迁移来假装升级已经运行的用户库。
2. 同步仓储映射、默认 JSON 字段和共享类型。两端使用同一 DATABASE_VERSION，回归较新版本拒绝及旧库迁移。
3. JSON payload加字段要在默认对象/读取合并中兼容旧值，并区分null、空数组和缺失属性。
4. 所有SQL写入经过仓储/业务事务并markDirty；通知放在业务提交后。
5. 使用合成旧库验证跨版本升级、原字段不变、损坏/写失败、重启复读；跑两端对应测试，见 [验证矩阵](TESTING_RELEASE.md#验证矩阵)。

## 导出不是完整备份

[vocabExport.ts](../src/shared/vocabExport.ts) 的JSON格式版本为1，CSV列固定、sources_json保留完整来源；不含设置/API Key、推荐队列或完整复习会话。读取示例见 [README](../README.md#词库导出格式与分析)。

Windows 在保存位置确认后取全量快照并临时文件替换。Android 在启动导出时取快照，交给系统文档选择器保存，返回的 filePath 是 URI。不要把 Android URI 当作 Node 文件路径。

### Windows 原版完整词库

原版 v0.3.0 的 v5 文件包含自评、会话、卡片和推荐状态。预览版保留同一数据模型。[首次迁入](PREVIEW.md#首次启动前迁入-windows-学习记录)只处理用户明确选定的可信本机备份。工具拒绝原应用目录、链接、带有 SQLite 临时文件的备份、文件头或长度异常及版本不符的输入。它以只读方式锁定源文件，在同一盘的临时目录复制词库并校验哈希，最后移动整个新目录。目标目录必须不存在。

复制后先通过 Windows 系统目录中的 `winsqlite3.dll` 以只读模式检查副本的 SQLite 完整性和 v5 业务表，在校验通过前不会启用目录。工具没有迁移逻辑，不导入设置或启动模型。首次打开时仍由 `openVocabulary` 校验完整性和业务表字段。数据库内未完成任务使用正常启动恢复规则。原应用和备份各自独立，后续写入不会双向同步。Android 的本机加密文件不能使用该工具。

### 词库迁入

[格式检查](../src/shared/vocabImport.ts) 只接收 v1 JSON。检查应用名、时间单位、UTF-16 起止约定、词条总数、状态、计数及来源的真实位置。保留旧版长备注与已生成内容，不执行任何由文件指定的操作。导入兼容早期的长短语，词头及来源拼写可达原文长度上限，新摘词仍限制 160 字符。

1. UI 先检查 UTF-8 和 16 MiB 文件限制。每次发送不超过 65,536 个 UTF-16 单位，分块不拆开代理对。
2. [导入服务](../src/main/services/vocabImportService.ts) 验证顺序与总量，生成仅在内存中的临时预览。新上传替换旧预览，十分钟无后续操作失效，取消不改库。
3. 用户确认后只对预览中拟新增的词头再次查重。使用 [importRepo](../src/main/db/importRepo.ts) 一次事务追加，重新分配 ID，保留创建和更新时间、计数、详情、备注和来源。原先未完成的生成任务改为可手动重试，避免自动调用模型。SQL 异常整批回滚，写盘异常按上文处理。
4. 迁入不会把文件中的 ID 关联到本机已有记忆、推荐或会话，也不会恢复原应用未导出的记录。
5. [分卷工具](../src/shared/vocabParts.ts)共用 v1 字段校验，按重新编码后每份完整 JSON 的 UTF-8 字节数分卷。原顺序及文件中的重复项不变。单条过大时停止，保留原文件。

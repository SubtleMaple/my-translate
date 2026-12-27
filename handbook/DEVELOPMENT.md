# 新需求开发定位与工作法

先读 [当前状态](CURRENT_STATE.md) 与需求对应的 [业务规则](BUSINESS_RULES.md)。本章给出改动入口，不替代源码与测试。

## 需求定位

| 需求类型 | 首先定位 | 需要联动 | 主要验证入口 |
|---|---|---|---|
| 协议、流式与取消 | [protocol](../src/main/llm/protocol.ts)、[transport](../src/main/llm/transport.ts)、[eventStream](../src/main/llm/eventStream.ts) | [客户端](../src/main/llm/client.ts)、[手机网络](../src/android/network.ts)、Java HTTPS | [modelProtocol](../tests/modelProtocol.test.ts)、[androidNetwork](../tests/androidNetwork.test.ts)、[dictionary](../tests/dictionary.test.ts)、[translateStore](../tests/translateStore.test.ts) |
| 模型切换与费用 | [modelSession](../src/main/services/modelSession.ts)、[preferences](../src/main/application/preferences.ts) | [详情队列](../src/main/services/vocabService.ts)、查词、推荐和精筛 | [modelContinuity](../tests/modelContinuity.test.ts)、[vocabPipeline](../tests/vocabPipeline.test.ts)、[推荐边界](../tests/recommendationBoundaries.test.ts) |
| 详情请求中断 | [串行队列](../src/main/services/vocabService.ts)、[写前标记](../src/main/db/vocabRepo.ts) | 两端持久化与旧 pending 恢复 | [派发检查点](../tests/detailCheckpoint.test.ts)、[队列](../tests/vocabPipeline.test.ts) |
| 词库迁入 | [导入格式](../src/shared/vocabImport.ts)、[导入服务](../src/main/services/vocabImportService.ts) | [追加事务](../src/main/db/importRepo.ts)、[设置页](../src/renderer/src/components/settings/ImportVocabulary.tsx) | [workspace](../tests/workspace.test.ts)、[桌面交互](../tests/electron-workspace.cjs)、手机 vocab-import |
| 离线分卷 | [分卷算法](../src/shared/vocabParts.ts)、[独立界面](../src/transfer/App.tsx) | [构建脚本](../scripts/build-vocab-tool.cjs)、导入格式 | [分卷测试](../tests/vocabParts.test.ts)、`pnpm test:vocab-tool` |
| 学习记录 | [统计查询](../src/main/services/studyService.ts)、[出题条件](../src/main/services/reviewEligibility.ts) | [图表](../src/renderer/src/components/study/StudyCharts.tsx)、[学习入口](../src/renderer/src/components/study/StudyView.tsx) | [workspace](../tests/workspace.test.ts)、[桌面交互](../tests/electron-workspace.cjs) |
| 当日学习明细 | [数据](../src/main/db/studyRepo.ts)、[统计与分页](../src/main/services/studyService.ts) | [明细弹窗](../src/renderer/src/components/study/StudyRecords.tsx) | `pnpm test:workspace`、Android full |
| 选词、短语、词形 | [shared/tokenize](../src/shared/tokenize.ts)、[normalizeWord](../src/main/llm/normalizeWord.ts) | [selection](../src/renderer/src/lib/selection.ts)、[WordChips](../src/renderer/src/components/translate/WordChips.tsx)、vocabRepo/详情生成 | [vocabNormalization.test](../tests/vocabNormalization.test.ts)、[electron-selection](../tests/electron-selection.cjs) |
| 摘录阅读标记 | [readingPages](../src/renderer/src/lib/readingPages.ts)、[readingService](../src/main/services/readingService.ts) | [内存索引与数据库](../src/main/db/readingRepo.ts)、摘录和删除事务 | [readingMarks](../tests/readingMarks.test.ts)、[workspace](../tests/workspace.test.ts) |
| 查词/收藏 | [lookupService](../src/main/services/lookupService.ts)、[lookupStore](../src/renderer/src/stores/lookupStore.ts) | 原词头/推荐义项、查询成功消费、结果缓存、VocabChanged | [lookupStore.test](../tests/lookupStore.test.ts)、[electron-dictionary](../tests/electron-dictionary.cjs) |
| 推荐规则/队列 | [recommendationService](../src/main/services/recommendationService.ts)、[recommendationRepo](../src/main/db/recommendationRepo.ts) | [shared/recommendations](../src/shared/recommendations.ts)、[提示词](../src/main/llm/recommendations.ts)、[store](../src/renderer/src/stores/recommendationStore.ts) / [面板](../src/renderer/src/components/lookup/RecommendationPanel.tsx) | [recommendations.test](../tests/recommendations.test.ts)、[recommendationStore.test](../tests/recommendationStore.test.ts)、[electron-recommendations](../tests/electron-recommendations.cjs) |
| 本地文件与精筛 | [文档提取](../src/renderer/src/lib/corpusFile.ts)、[导入](../src/main/services/recommendations/corpus.ts)、[复筛](../src/main/services/recommendations/preview.ts) | [任务检查点](../src/main/services/recommendations/review.ts)、[推荐状态](../src/renderer/src/stores/recommendationStore.ts) | [corpusDocument](../tests/corpusDocument.test.ts)、[lookupWorkspace](../tests/lookupWorkspace.test.ts)、[交互回归](../tests/electron-lookup-workspace.cjs) |
| 自测/记忆间隔 | [reviewService](../src/main/services/reviewService.ts)、[reviewScheduler](../src/main/services/reviewScheduler.ts) | [reviewSelection](../src/shared/reviewSelection.ts)、[reviewRepo](../src/main/db/reviewRepo.ts)、[ReviewView](../src/renderer/src/components/vocab/ReviewView.tsx) | [review.test](../tests/review.test.ts)、[reviewStore.test](../tests/reviewStore.test.ts)、[electron-review](../tests/electron-review.cjs) |
| 熟悉度/词云/分组 | [vocabViewService](../src/main/services/vocabViewService.ts)、[learning](../src/shared/learning.ts) | [vocabStore](../src/renderer/src/stores/vocabStore.ts)、[VocabView](../src/renderer/src/components/vocab/VocabView.tsx)、[wordCloud](../src/renderer/src/lib/wordCloud.ts) | [learningView.test](../tests/learningView.test.ts)、[wordCloud.test](../tests/wordCloud.test.ts)、[vocabStore.test](../tests/vocabStore.test.ts)、[electron-vocab-visuals](../tests/electron-vocab-visuals.cjs) |
| 词库查询与导航 | [列表与单条投影](../src/main/db/vocabRepo.ts)、[详情面板](../src/renderer/src/components/vocab/VocabEntryPanel.tsx) | [词库状态](../src/renderer/src/stores/vocabStore.ts)、[来源](../src/renderer/src/components/vocab/VocabSources.tsx) | [vocabProjection](../tests/vocabProjection.test.ts)、[vocabInteraction](../tests/vocabInteraction.test.ts)、[导航专项](../tests/electron-vocab-navigation.cjs) |
| 词库增删/备注/迁移 | [databaseSchema](../src/shared/databaseSchema.ts)、[vocabRepo](../src/main/db/vocabRepo.ts) | 两端database/persist、复习清理、推荐排除、展示与来源索引 | 真实SQL测试及双端持久化测试 |
| 导出 | [shared/vocabExport](../src/shared/vocabExport.ts) | [Windows exporter](../src/main/services/vocabExportService.ts)、[Android exporter](../src/android/exporter.ts)、系统保存窗口/URI | [vocabExport.test](../tests/vocabExport.test.ts)、[electron-export](../tests/electron-export.cjs)、Android保存读回 |
| 设置/主题/窗口 | [types](../src/shared/types.ts)、[settingsStore](../src/renderer/src/stores/settingsStore.ts) | 两端settings、[ThemeSync](../src/renderer/src/components/ThemeSync.tsx)、[globals.css](../src/renderer/src/styles/globals.css)、[window](../src/main/window.ts) | 默认值/旧配置回归、深浅/窄窗/手机布局 |
| 多显示器和极简切换 | [窗口布局](../src/main/windowLayout.ts)、[窗口管理](../src/main/window.ts) | 托盘、主窗口显示和恢复事件 | [布局测试](../tests/windowLayout.test.ts)、`pnpm test:electron` |
| 密钥及落盘保护 | [设置校验](../src/shared/settings.ts)、[界面数据](../src/shared/settingsView.ts)、[Windows 存储](../src/main/storage.ts) | [桌面设置](../src/main/settings.ts)、[手机数据库](../src/android/database.ts)、[手机回复](../src/android/delivery.ts) | [写盘失败](../tests/storage.test.ts)、[Electron 真实退出](../tests/electron-storage.cjs)、[Android](../tests/android.test.ts) |
| 长备注与手机桥 | [备注分段](../src/android/noteTransfer.ts)、[二进制编码](../src/android/native.ts) | [应用层](../src/main/application/reading.ts)、[交付](../src/android/delivery.ts) | [备注](../tests/vocabNotes.test.ts)、[二进制](../tests/androidBinary.test.ts)、手机 vocab-import |
| Android宿主能力 | [MainActivity.java](../android/app/src/main/java/com/mytranslate/mobile/MainActivity.java) | [native桥](../src/android/native.ts)、[rendererBridge](../src/android/rendererBridge.ts)、[host](../src/android/host.ts)、构建别名/CSP | [android.test](../tests/android.test.ts)、[SmokeTest.java](../android/tests/SmokeTest.java) |
| 文档交接 | 本手册、[AGENTS](../AGENTS.md)、[README](../README.md) | 当前状态、现行规则与代码链接；本地历史只作补充 | `pnpm docs:check`、`git diff --check` |

## 一次需求的推荐步骤

1. **定位基线**：检查工作区、分支、提交，阅读CURRENT_STATE的待验收项。已有分支有前置工作时写明从哪里继续，不丢弃或假装已合并。
2. **说清行为变化**：明确输入、正常路径、失败/取消、边界与持久化预期；必要时确认产品取舍。先写出应保持的不变量，例如查询不增加摘录count。
3. **划清平台影响**：共享types/UI/LLM/服务/仓储默认按双端影响检查；宿主与文件网络调用核对 [别名表](ARCHITECTURE.md#android)。
4. **契约先行**：类型与频道→preload/handler→平台适配→服务/仓储→store/组件。涉及JSON默认字段或DDL时先确认旧数据路径。
5. **针对性验证**：状态/算法用可注入时钟、seed和mock网络；读写用真实sql.js与可丢弃文件；对应IPC与设备能力用集成验证。
6. **交付与文档**：记录实际命令/结果和未验证范围，更新当前规则与状态，再按授权提交/合并/发布。

## 扩展一个API时

1. 在 [RendererApi](../src/shared/types.ts) 定义窄参数和结果，区分省略、空值、已耗尽和失败。每个跨进程命令都返回 Promise。
2. 在 [IPC 与 COMMANDS](../src/shared/ipc.ts) 增加频道和映射。[preload](../src/preload/index.ts) 按命令表接线，新增事件仍需显式实现订阅和清理。
3. 在 [应用层](../src/main/application/commands.ts) 接入对应模块，同时检验参数个数、类型、长度、标识和当前任务状态。若涉及文件或窗口，应扩展 [HostPorts](../src/main/application/ports.ts) 及两端适配器。服务仅使用公开的端口。
4. [桌面 IPC](../src/main/ipc.ts) 和 [Android 服务](../src/android/service.ts) 使用相同命令表。核对 [参数编码](../src/android/rpc.ts) 与 [存储边界](../src/android/delivery.ts)，长文本用有上限的分块并检查顺序，避免整库跨桥。
5. 更新 store 和界面，确保旧回包不能覆盖新输入。设置项同步默认值、合并校验、传给页面的公开字段和旧配置兼容测试。
6. 新建 `*.test.ts` 即可由 `pnpm test` 发现。新增桌面专项按 `tests/electron-名称.cjs` 命名，由 `pnpm test:desktop` 串行执行。

## 状态与异步的一致性

- `translateStore` 用原文revision和requestId隔离旧翻译、旧摘录回包；复制/粘贴也有输入快照。
- `lookupStore` 以请求ID淘汰旧结果；服务端也取消旧查词。结果ID用于收藏复用，不能让渲染端任意提交一份伪造模型详情。
- 推荐store序号控制异步生成/本地过滤；**普通读取、消费补位、生成批次必须分别处理**，不能因组件挂载而清空未消费队列。
- `reviewStore` 对写操作串行，操作失败先读服务端当前状态；忙碌期间的词库变化排队补拉。幂等仍须由主进程事务保证。
- `vocabStore` 防抖期间也淘汰旧响应；静默刷新保留已加载内容，视图切换不把旧排序回包写回。详情弹窗按ID独立读取，不能仅从筛选结果查找当前详情。
- [settingsStore](../src/renderer/src/stores/settingsStore.ts) 将已保存设置和待办变更分开，串行写入后合并剩余操作。模型配置通过公开视图返回，避免回显旧密钥。多阶段模型操作每次联网前检查模型版本，避免把上个服务处理的材料发给新服务。
- 连接测试的保存、等待及结果由设置状态统一管理。宿主按生效配置合并重复测试，参见[阅读命令](../src/main/application/reading.ts)与[切页及配置变更测试](../tests/providerFlow.test.ts)。
- [长内容滚动区](../src/renderer/src/components/ReadingScroll.tsx)只在内容溢出时加入 Tab 顺序。词库滚动容器为固定工具栏预留位置，避免同时在子项添加重复滚动外边距。小窗真实按键回归见[键盘测试](../tests/electron-keyboard.cjs)。
- SQL 写入通过 [transaction](../src/main/db/sql.ts) 完成。先结束异步工作再进入同步事务，嵌套写入使用保存点。事务内不能导出 sql.js，最外层成功后才标脏和通知。

## UI改动要看哪里

[App](../src/renderer/src/App.tsx) 组织应用生命周期和按需加载的页面。[Navigation](../src/renderer/src/components/Navigation.tsx) 管理桌面快捷键和响应式导航。[TitleBar](../src/renderer/src/components/TitleBar.tsx) 与 [SettingsView](../src/renderer/src/components/settings/SettingsView.tsx) 区分平台操作。测试切换页面后应等待可用控件，不能把「没有加载图标」当成加载完成。

- 桌面最小完整窗口340×420，极简260×140；手机检查触屏目标、软键盘、系统栏、长按粘贴及旧WebView。
- 颜色使用语义CSS变量；配色、深浅色、学习阶段颜色有不同含义，不把它们混为掌握分数。
- 自测答案在揭晓前不渲染；把新元数据放入卡片时检查是否通过标题/ARIA/隐藏DOM泄露答案。
- 长单词/短语/Markdown要换行或滚动；词云未布置词需要明确补充入口；主要评分/操作按钮在小窗应可达。
- 视图条件分支变化后检查恢复/关闭/导出弹窗实例是否重建；测试要按当前选择的格式执行，不能依赖旧实例的本地state。

## 按现有资料排障

| 现象 | 先查什么 |
|---|---|
| 新实例静默退出 | 单实例锁、自己的测试进程是否残留；核对CIM命令行与userData |
| 模型请求一直等/无文本 | 当前provider、thinking预算、取消/超时链路、原生/Node代理配置 |
| Android空白页面 | 服务ready/fatal消息、实际WebView版本、资源白名单/路径、CSP、legacy构建、Java加载日志 |
| 手机上默认查询报错 | JSON RPC是否把undefined当成null；使用decodeArguments |
| 操作成功但重启数据没了 | 使用了哪套profile、markDirty、正常flush、原生AtomicFile错误；不要用强杀当正常退出 |
| 推荐一返回就换词/产生请求 | batchIds/queueIds语义、current/refresh、lookup成功消费、是否把耗尽重置成null |
| 自测重复记次/撤销异常 | session/question/revision、非撤销唯一约束、before快照和交易边界 |
| 发布目录无法清理 | 正在运行的免安装版或文件锁；用独立输出目录，不杀用户进程 |

## 文档更新属于完成条件

新需求影响规则时更新BUSINESS_RULES，接口/模块变动更新ARCHITECTURE/定位表，数据结构变动更新DATA_MODEL，新增测试/工具更新TESTING_RELEASE。CURRENT_STATE记录实际基线与待验收事项；公开CHANGELOG只在发布时更新。

不要把新的结论只追加到本地日志末尾。`pnpm docs:check` 会检查相对链接、大小写、命令和基础版本字段；语义仍需对照代码审查。

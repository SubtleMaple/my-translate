# 架构与调用链

适用基线见 [当前状态](CURRENT_STATE.md)。业务语义见 [BUSINESS_RULES](BUSINESS_RULES.md)，数据结构见 [DATA_MODEL](DATA_MODEL.md)。

## 全局结构

~~~text
React 页面 → Zustand 操作 → window.api（RendererApi）
                              │
                 COMMANDS 允许调用的命令
                 ├─ Windows · contextBridge → ipcMain 校验主窗口
                 └─ Android · rendererBridge → Java → 服务 WebView
                              │
               application/commands · 绑定平台端口
                 ├─ preferences · 设置和窗口
                 ├─ reading · 翻译、词库和文件迁入
                 ├─ dictionary · 查词、推荐和语料
                 └─ reviewService / studyService · 自测和统计
                              │
                 服务 → 仓储或模型客户端
                 ├─ sql.js → 平台持久化
                 └─ 传输接口 → net.fetch 或 Java HTTPS
~~~

[命令表](../src/shared/ipc.ts) 根据 [RendererApi](../src/shared/types.ts) 中返回 Promise 的方法做编译期完整性检查。平台标识和事件订阅单独暴露。两端都从 [commands.ts](../src/main/application/commands.ts) 组装实现，按 [HostPorts](../src/main/application/ports.ts) 注入事件、导出、可选桌面窗口能力。注册时拒绝重复频道。传入参数仍需运行时校验，前端类型无法保证跨进程数据合法。

[App.tsx](../src/renderer/src/App.tsx) 管理应用级监听、导航和页面异常边界。翻译和设置随首屏加载，查词、词库与学习按页加载。页面卸载不会结束由 store 或服务拥有的任务。需要停止的操作应显式取消。两端的生产 UI 共用 [CSP 构建插件](../scripts/renderer-policy.ts)，仅运行本地脚本及 Worker，禁止页面直接联网。词典和旧数据的 Markdown 经 [DictionaryText](../src/renderer/src/components/DictionaryText.tsx) 处理，不执行 HTML、不加载外部图片、不打开外链。

## Windows

- [入口](../src/main/index.ts) 注入 `net.fetch`，验证设置和词库，再打开窗口、托盘及等待生成的详情。读取失败保留原文件。正常退出先保存位置，分别尝试写回词库和设置，失败时允许返回应用。
- [身份与目录](../src/main/identity.ts) 在申请单实例锁之前区分开发、预览与正式应用。开发版默认使用独立的用户数据与浏览器会话目录，可用 `MY_TRANSLATE_USER_DATA` 指定测试位置。打包后忽略该变量。Windows 按打包名称、Android 按包名标识预览版，入口片段 `#preview` 只控制界面标记。
- [窗口](../src/main/window.ts) 和[托盘](../src/main/tray.ts) 管理置顶、透明度、极简和关闭隐藏。禁止导航到新地址及创建子窗口，保留上下文隔离与沙箱，关闭 Node 集成。[布局计算](../src/main/windowLayout.ts) 使用工作区坐标。启动、托盘找回和显示器变化时保留可见的跨屏窗口，必要时收回可操作区域。
- [preload](../src/preload/index.ts) 只暴露受限 API。[桌面适配器](../src/main/ipc.ts) 验证请求来自当前窗口的主框架，并提供保存对话框、事件和窗口操作。业务参数与调用顺序留在应用层。
- [electron.vite.config.ts](../electron.vite.config.ts) 生成 main、preload 和 renderer。[安装包配置](../electron-builder.yml) 包含运行产物、WASM 与图标。[预览配置](../electron-builder.preview.yml) 额外隔离安装标识、应用名和数据目录。主进程外部模块为 sql.js、ts-fsrs 与 norvig-frequencies。界面依赖由 Vite 打入资源，放在 devDependencies。两端的 [构建插件](../scripts/third-party.ts) 生成随包库说明。新增外部模块须同步检查 [包校验](../scripts/verify-package.cjs) 和 [ASAR 冒烟](../tests/package-smoke.cjs)。

## Android

平台入口为 [MainActivity.java](../android/app/src/main/java/com/mytranslate/mobile/MainActivity.java)，包含两个WebView：

| 层 | 入口 | 能力 |
|---|---|---|
| 可见UI | [ui.ts](../src/android/ui.ts) | 复用preload与React；只接收RPC/事件和剪贴板桥；加载mobile.css |
| UI传输 | [rendererBridge.ts](../src/android/rendererBridge.ts) | 用请求ID匹配Promise、订阅事件、超时处理，模拟Electron renderer接口 |
| 隔离服务 | [service.ts](../src/android/service.ts) | 初始化设置/DB，注入nativeFetch，注册同一批业务handlers，恢复详情队列 |
| 服务适配 | [host.ts](../src/android/host.ts)、[delivery.ts](../src/android/delivery.ts) | 注入事件与[手机导出](../src/android/exporter.ts)，区分设置、流事件与词库同步保存 |
| 原生宿主 | MainActivity、[ModelNetwork.java](../android/app/src/main/java/com/mytranslate/mobile/ModelNetwork.java) | 本地资源、文件授权、Keystore、AtomicFile、生命周期、HTTPS 流和取消 |

调用路径：UI `window.api` → `AndroidUI.post` → Java `invokeService` → `handlers` → 业务服务 → `AndroidHost.post` → UI `receiveHost`。服务异常以RPC error返回。

重要构建映射见 [build-android-web.cjs](../scripts/build-android-web.cjs)：

| 原模块 | Android替代 |
|---|---|
| main/db/database.ts、main/db/persist.ts | [android/database.ts](../src/android/database.ts) |
| main/settings.ts | [android/settings.ts](../src/android/settings.ts) |
| node:crypto（当前用到的子集） | [android/crypto.ts](../src/android/crypto.ts) |
| preload中的Electron对象 | rendererBridge.ts，由 [Android Vite配置](../android/vite.config.ts) 替换 |

Android UI 通过 `window.api.platform` 选择手机交互。服务包不依赖桌面 IPC、托盘或文件对话框。给共享代码新增 Node 能力时，必须同时验证 Android 构建映射和实际运行路径。

- [network.ts](../src/android/network.ts) 把Java响应头/字节块/结束/错误转换成Response与ReadableStream；取消请求必须传播到Java线程与连接。
- [rpc.ts](../src/android/rpc.ts) 用 `undefinedArgs` 保留省略参数，避免JSON将数组中undefined变成null。
- [compat.ts](../src/android/compat.ts) 提供旧WebView兼容。服务构建目标Chrome80，WebView<100加载sql.js纯JS构建；现代WebView走WASM。新增Web API不能仅以桌面浏览器可用为依据。
- UI与服务只加载APK内白名单虚拟HTTPS源；UI CSP禁止外部连接，Java网络只接受HTTPS且不自动跟随重定向。详细构建/签名见 [Android说明](../android/README.md)。

## 模型与网络边界

[protocol.ts](../src/main/llm/protocol.ts) 处理 OpenAI 兼容与 Anthropic 的请求、响应和协议差异。[transport.ts](../src/main/llm/transport.ts) 统一请求状态、限额和清理，[eventStream.ts](../src/main/llm/eventStream.ts) 负责流式事件边界。Windows 和 Android 只注入传输实现。保留输入检测、提示词边界及输出检查。

[modelSession.ts](../src/main/services/modelSession.ts) 用内存中的版本标识当前模型。切换实际生效的配置会使旧操作不能自动向新服务发送后续请求，即使随后切回原配置也一样。UI 从 [settingsView.ts](../src/shared/settingsView.ts) 获得已存密钥标记。更换服务地址需显式重填密钥或移除旧密钥。

## 业务模块职责

| 业务 | 服务/算法入口 | UI/状态入口 |
|---|---|---|
| 流式翻译 | [llm/translate.ts](../src/main/llm/translate.ts)、[client.ts](../src/main/llm/client.ts) | [translateStore.ts](../src/renderer/src/stores/translateStore.ts)、[TranslateView.tsx](../src/renderer/src/components/translate/TranslateView.tsx) |
| 位置选择与归一 | [shared/tokenize.ts](../src/shared/tokenize.ts)、[normalizeWord.ts](../src/main/llm/normalizeWord.ts) | [selection.ts](../src/renderer/src/lib/selection.ts)、[WordChips.tsx](../src/renderer/src/components/translate/WordChips.tsx) |
| 词条与详情队列 | [vocabRepo.ts](../src/main/db/vocabRepo.ts)、[vocabService.ts](../src/main/services/vocabService.ts)、[wordDetail.ts](../src/main/llm/wordDetail.ts) | [VocabDetail.tsx](../src/renderer/src/components/vocab/VocabDetail.tsx) |
| 查词/收藏 | [lookupService.ts](../src/main/services/lookupService.ts) | [lookupStore.ts](../src/renderer/src/stores/lookupStore.ts)、[LookupView.tsx](../src/renderer/src/components/lookup/LookupView.tsx) |
| 推荐批次/消费 | [recommendationService.ts](../src/main/services/recommendationService.ts)、[recommendationRepo.ts](../src/main/db/recommendationRepo.ts)、[shared/recommendations.ts](../src/shared/recommendations.ts) | [recommendationStore.ts](../src/renderer/src/stores/recommendationStore.ts)、[RecommendationPanel.tsx](../src/renderer/src/components/lookup/RecommendationPanel.tsx) |
| 自测/FSRS | [reviewService.ts](../src/main/services/reviewService.ts)、[reviewScheduler.ts](../src/main/services/reviewScheduler.ts)、[reviewSelection.ts](../src/shared/reviewSelection.ts) | [reviewStore.ts](../src/renderer/src/stores/reviewStore.ts)、[ReviewView.tsx](../src/renderer/src/components/vocab/ReviewView.tsx) |
| 词库学习视图 | [vocabViewService.ts](../src/main/services/vocabViewService.ts)、[learning.ts](../src/shared/learning.ts) | [vocabStore.ts](../src/renderer/src/stores/vocabStore.ts)、[VocabView.tsx](../src/renderer/src/components/vocab/VocabView.tsx)、[wordCloud.ts](../src/renderer/src/lib/wordCloud.ts) |
| 学习概览 | [studyService.ts](../src/main/services/studyService.ts)、[reviewEligibility.ts](../src/main/services/reviewEligibility.ts) | [StudyView](../src/renderer/src/components/study/StudyView.tsx)、[StudyCharts](../src/renderer/src/components/study/StudyCharts.tsx) |
| 词库迁入 | [格式检查](../src/shared/vocabImport.ts)、[预览和提交](../src/main/services/vocabImportService.ts)、[追加事务](../src/main/db/importRepo.ts) | [ImportVocabulary](../src/renderer/src/components/settings/ImportVocabulary.tsx) |
| 导出 | [vocabExport.ts](../src/shared/vocabExport.ts)、[vocabExportService.ts](../src/main/services/vocabExportService.ts) 及手机导出 | [VocabExportDialog.tsx](../src/renderer/src/components/vocab/VocabExportDialog.tsx) |

## 关键调用链

### 摘词

`WordChips → selectedEntries → window.api.addVocab → normalizeSelections → addNormalizedVocab → enqueueDetail → generateWordDetail → updateVocabDetail → VocabChanged`

[readingPages](../src/renderer/src/lib/readingPages.ts) 在原文变动时重建词序号，按段渲染。服务用同一分词规则重新核对 UTF-16 位置，归一后按词头去重。[readingService](../src/main/services/readingService.ts) 只返回匹配当前原文的已收录位置。详情队列串行执行，可重试。删除、配置变化或收到旧任务的回包时检查目标是否仍有效。

### 查词与推荐

`LookupView → lookupWord/lookupRecommendation → 归一或推荐义项 → generateWordDetail → recordLookup → 返回结果ID`

`recordLookup` 只在详情成功且未取消后执行，负责查词历史与本批推荐消费。收藏用结果ID读取主进程缓存，复用解释。推荐生成、读队列和消费是不同操作，完整状态机见业务手册。

[推荐服务](../src/main/services/recommendationService.ts) 保留调用入口，内部按职责拆分。读写状态见 [snapshot](../src/main/services/recommendations/snapshot.ts)，队列与反馈见 [queue](../src/main/services/recommendations/queue.ts)，联网生成见 [generation](../src/main/services/recommendations/generation.ts)，本地导入、复筛和检查点见 [corpus](../src/main/services/recommendations/corpus.ts)、[preview](../src/main/services/recommendations/preview.ts)、[review](../src/main/services/recommendations/review.ts)。

系统文件先交给[提取器](../src/renderer/src/lib/corpusFile.ts)。DOCX 与 PDF 在独立 Worker 处理，UI 只把有上限的英文词频交给 [本地筛选](../src/main/services/corpusRanking.ts)。手机只接收系统选择的 content URI。

AI 导入复用[模型客户端](../src/main/llm/client.ts)和[词表审校器](../src/main/llm/corpusReview.ts)。导入或继续时绑定当前模型，后续每个单批请求携带任务 ID、已完成位置与模型版本。服务保存检查点，UI 展示可恢复的进度。语料原文留在提取端。

预览通过 `reviewCorpusWords` 或 `removeCorpusWords` 一次提交所选拼写，服务端用当前未消费队列与储备池核对范围。复筛沿用单批 RPC。

预览与推荐页使用同一份页面快照，通过 `window.api.removeCorpusWord` 在主进程或 Android 服务端移除目标，再用返回的快照同步卡片、计数与预览。

### 自测与学习视图

`startReview → 选择队列 → reveal → rate → FSRS.next → 记忆/事件/会话事务 → ReviewChanged`

[共享抽题条件](../src/main/services/reviewEligibility.ts) 供自测与学习页使用。抽题和队列校验用小字段查询，揭晓才向界面返回答案。已完成的评分和撤销通知词库及学习页，重新进入时读取新快照。`studySnapshot` 计算本机日期范围并给出下一次到期或跨日时刻。`studyPage` 按需查询当天明细。两者共用有效事件和排期条件，明细不携带释义和个人笔记。

`queryVocabView` 返回摘要和同一时刻的学习状态，展开时 `getVocabViewEntry` 按 ID 读取详细内容。列表卡头与展开区共用学习状态，详情弹窗使用单词快照。`listVocab` 保留原始词库语义，导出和学习页不互相依赖。

### 离线迁入辅助工具

[构建脚本](../scripts/build-vocab-tool.cjs)把[工具界面](../src/transfer/App.tsx)、样式和[独立 Worker](../src/transfer/split.worker.ts)封装进一个 HTML。该文件用浏览器的 File 和 Blob 能力，离线检查 v1 JSON 并分卷。没有应用命令桥、数据库和模型配置。导入端仍逐卷验证，详见[预览指南](PREVIEW.md#大文件分卷)。

## 契约与状态通知

唯一频道名在 [shared/ipc.ts](../src/shared/ipc.ts)，参数与返回值在 [shared/types.ts](../src/shared/types.ts)。

| 类别 | 主要方法/事件 | 消费者 |
|---|---|---|
| 翻译流 | translate、abortTranslate；chunk/done/error携带requestId | translateStore丢弃旧请求回包 |
| 词库变更 | add/delete/note/detail；VocabChanged | 词库视图、原文已收录索引、查词收藏状态 |
| 学习变更 | rate/undo 后 ReviewChanged | 词库熟悉度、详情弹窗和学习概览 |
| 推荐 | getRecommendations / feedback / preference / abort | 推荐store；查词成功通过仓储消费队列 |
| 平台 | 设置、窗口、导出、Android storage:error 和 storage:restored | 桌面窗口、手机保存通知和恢复后的刷新 |

异步请求需检查请求序号/原文版本/题目revision，不能让旧回包覆盖新输入。取消不能仅隐藏loading，还需传播至实际网络或会话操作边界。

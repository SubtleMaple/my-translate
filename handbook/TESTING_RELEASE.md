# 验证、构建与发布

先确认 [当前状态](CURRENT_STATE.md)。脚本定义以 [package.json](../package.json) 为准，开发环境Node≥20、pnpm 9；Android补充见 [安装/构建说明](../android/README.md)。

## 验证矩阵

| 改动范围 | 至少执行 | 专项/人工补充 |
|---|---|---|
| 仅文档/入口/文档检查器 | `pnpm docs:check`、`git diff --check` | 对照源码检查语义；不重建应用安装包 |
| 纯逻辑、仓储、服务 | `pnpm test`、`pnpm typecheck`、`pnpm build` | 真实sql.js/可注入时钟；共享代码还需Android类型与Web构建 |
| 共享UI/契约/提示词/服务 | 上述 + `pnpm typecheck:android`、`pnpm android:web` | 对应Electron专项；相关Android原生能力测试与手机布局 |
| 翻译/选词/LLM协议 | `pnpm test:electron`、`pnpm test:selection`、`pnpm test:dictionary`中受影响项 | 注入/取消/流式/重复位置；手机触屏与HTTPS桥 |
| 语料导入 | 推荐专项含带压缩流的 PDF、无文字 PDF、分段 DOCX、Markdown、离线刷新、预览与逐词移除 | Android 模拟器另运行 instrumentation 的 corpus 阶段，实际选择 PDF；corpus-provider 阶段直接返回真实文档提供方 URI，验证 WebView 读文件到入池 |
| 推荐队列/反馈 | `pnpm test:recommendations` | 十词逐项消费至0、回退失败、两端重启；禁止额外推荐请求 |
| 自测/FSRS | `pnpm test:review` | 评分幂等、撤销、跨天/短期加练、前面不泄露答案 |
| 熟悉度/词云/排序 | `pnpm test:vocab-visuals` | 未测/时钟回拨、同日多次评分、字体碰撞、窄宽深浅 |
| 导出/文件能力 | `pnpm test:export` | 系统保存窗口、取消、覆盖、URI/真实读回；确认数据未改 |
| 学习概览和明细 | `pnpm test:workspace` | 本地自然日、撤销和加练、到期与新增明细逐项核对、分页和窄窗 |
| 旧词库和分卷 | `pnpm test:vocab-tool`、`pnpm test:workspace` | v1 字段、16 MiB 边界、取消、损坏数据、分卷后逐份迁入和重启，Android 用 `vocab-import` |
| 本地存储 | `pnpm test:storage` | 隔离进程验证正常退出、失败重试、加密密钥及 Windows v5 备份迁入。Windows 此项使用 PowerShell 7 |
| Android Java/网络/存储/构建 | `pnpm typecheck:android`、`pnpm android:preview` 或目标常规 APK 构建 | 实装该 APK，执行对应 instrumentation 和真机验收 |

`pnpm typecheck` 覆盖主进程、渲染层、分卷工具和测试的 TypeScript。`pnpm test:desktop` 仅构建一次，再按顺序执行 [check-desktop.cjs](../scripts/check-desktop.cjs) 检出的 `tests/electron-*.cjs`。存储专项由 Node 启动多个独立 Electron 进程。独立 HTML 分卷工具用另一个测试命令，避免依赖旧构建。

[默认目录回归](../tests/electron-profile.cjs)将应用数据根目录重定向到临时目录，并清除测试覆盖变量，确保开发启动不接触原版。[完整备份回归](../tests/electron-storage.cjs)仅向子进程传入临时 APPDATA，验证旧词库副本、拒绝覆盖以及活动自测和自评记录恢复。两项均不使用真实资料。

逐词审校回归含 40 词中 1 条无效、乱序/缺失/重复编号、预览原词保护与检查点恢复。

预览管理回归覆盖跨页勾选和全选、批量删除、当前候选复筛、失败恢复和审校期间的删除。Android 可在安装当前 APK 的可丢弃模拟器执行 instrumentation 的 `corpus-preview` 阶段。

### 语料精筛质量

`pnpm test` 使用合成词表与双协议 mock 验证归并、难度、严格输出校验、中断与持久化。Electron 推荐专项覆盖选文件、审校进度、预览和点击后生成详情。Android instrumentation 的 `corpus-ai` 阶段在可丢弃模拟器上通过真实文件选择器和测试 HTTPS 模型覆盖这条链路。

需要评估具体服务商时，主动配置环境变量 `CORPUS_API_TYPE`（openai 或 anthropic）、`CORPUS_API_URL`（HTTPS 基址）、`CORPUS_API_KEY` 与 `CORPUS_MODEL`，运行 `pnpm eval:corpus`。它只发送[固定合成词表](../tests/corpus-cases.json)预筛出的候选，并输出 B2 画像下各类误收、漏收和最终词头，可用 PowerShell 的 `Out-File` 将结果留在本地。每次运行会实际调用配置的模型。

## 可复现测试入口

- 文档校验 [check-docs.cjs](../scripts/check-docs.cjs) 仅使用Node内置模块；尚未安装依赖时也可直接执行 `node scripts/check-docs.cjs`。它检查当前手册使用的行内相对链接与ATX标题锚点、pnpm命令、基础版本字段和本机资料依赖，不代替业务语义审查或远端链接可用性检查。
- [tests/run.cjs](../tests/run.cjs) 用esbuild把实际源码和 `*.test.ts` 打包到临时目录后运行Node test，无额外测试框架；Electron对象仅在逻辑测试中适配，SQL用真实sql.js。
- 推荐/复习/词库/导出/前端竞态测试按 [定位表](DEVELOPMENT.md#需求定位) 选择；测试数量随新增用例变化，不以旧日志中的数量当通过标准。
- 注入回归入口是 [dictionary.test.ts](../tests/dictionary.test.ts)、[translateStore.test.ts](../tests/translateStore.test.ts) 及对应模型服务测试；保留L1省略恶意上下文、L2边界、L3输出检查。修改防御文件时核对专项红队样本；本地报告缺失不阻止先运行仓库测试，但未覆盖项须明确列出并获取可共享样本或由维护者补跑，不能把缺失资料当成安全回归全部通过。
- Electron集成使用独立profile和本地mock模型；导出专项只替换保存选择器返回值，实际IPC/SQL/文件写入仍执行。保存窗口本身、真实服务商语义和厂商手机行为仍需相应人工验证。
- 所有测试数据应为合成数据，不能读取真实Key或用户词库来方便造场景。

## Windows冒烟与进程清理

先在一个终端设置独立profile后启动：

```powershell
$env:MY_TRANSLATE_USER_DATA = Join-Path $env:TEMP ('opencode\my-translate-smoke-' + [Guid]::NewGuid().ToString('N'))
pnpm dev
```

记录此次启动的父PID及工作目录，通过 `Get-CimInstance Win32_Process` 核对本项目、本轮进程树与命令行。当前Electron构建通常有4个进程；还要确认窗口已加载、无异常stderr，进程数不能替代交互检查。

- 首选托盘「退出」验证正常flush；Windows关窗只是隐藏到托盘。
- 清理测试实例时仅按已核对的PID操作，不按 `electron.exe` / `My Translate.exe` 名称批量强杀。
- 测持久化需实际复读文件/重启，不能仅检查内存返回值；强杀不执行before-quit。
- 清除当前终端的 `MY_TRANSLATE_USER_DATA` 后才使用正常开发profile。安装版忽略此变量，不拿安装版测试真实用户数据。

## Android设备验证

预览版构建示例

```powershell
pnpm install --frozen-lockfile
pwsh -NoProfile -File scripts/setup-android.ps1
pnpm typecheck:android
pnpm android:web
pnpm android:preview
```

真实脚本：[setup](../scripts/setup-android.ps1)、[web构建](../scripts/build-android-web.cjs)、[APK构建](../scripts/build-android.ps1)、[instrumentation](../scripts/test-android.ps1)。setup/build支持ToolsRoot；test脚本目前使用默认工具根路径，换位置时需核对脚本，不能假定四个脚本都有相同参数。

只使用**可丢弃模拟器**。测试会变更词库、设置、剪贴板及下载目录。先安装当前预览 APK。下例的设备 ID 仅供示范，先用 `devices` 和 `emu avd name` 核对设备。

```powershell
$adb = Join-Path $env:LOCALAPPDATA 'MyTranslateAndroid\tools\platform-tools\platform-tools\adb.exe'
$version = node -p "require('./package.json').version"
$device = 'emulator-5558'
& $adb devices
& $adb -s $device emu avd name
& $adb -s $device install --no-incremental -r "release/reading-workspace/android/My-Translate-Preview-$version.apk"
pwsh -NoProfile -File scripts/test-android.ps1 -Preview -Device $device -Phase all -ResetPreview
```

整套命令在重置前检查模拟器标识、安装路径和已安装 APK 的 SHA256。每个独立场景会清空该模拟器的预览应用数据。只有 `reload` 保留上一步数据，强制重启已保存的模拟器应用。单跑时指定下列阶段，并自行保证独立的初始数据。测试常规包时使用 `pnpm android:apk`，安装常规 APK，单跑时移除 `-Preview`。

| 阶段 | 核对重点 |
|---|---|
| `full` / `reload` | 本机测试 HTTPS、OpenAI 与 Anthropic、SSE 分块、剪贴板、触屏短语、学习明细、加密保存、导出取消与文件读回。新进程核对设置、词条、复习和推荐顺序 |
| `vocab-import` | 系统选择 JSON，取消后检查未写库。用提供方 URI 重选并确认，核对重复词、未完成任务和跨块长备注 |
| `corpus` / `corpus-ai` | 从系统选择器打开真实合成 PDF，分别验证本地入池与测试模型审校、查词 |
| `corpus-preview` / `corpus-provider` | 旧候选复筛与批删、直接使用文档提供方 URI。后者单测解析，不能代替系统选择器 |

核对各阶段 `ANDROID_CHECKS_PASSED` 与退出码。失败时检查当前阶段和本次截图，避免误拿上次结果。测试源码见 [SmokeTest.java](../android/tests/SmokeTest.java)、[MockModel.java](../android/tests/MockModel.java)。模型与临时证书仅供独立 instrumentation 包使用。Android 11 / WebView 83 及 Android 15 / WebView 124 的模拟器结果不覆盖 HarmonyOS 4.2 真机。

## 代理与真实模型

默认测试mock，不产生真实模型费用。真实服务商验证按本次任务需要执行，并说明调用范围。

- Electron `net.fetch` 使用系统网络/代理。
- 独立Node客户端不会自动继承Electron设置；环境代理变量是否生效取决于Node版本与HTTP实现，须用实际小请求确认，不能把设置HTTPS_PROXY等同于网络已验证。
- 手机使用自己的网络；电脑代理不会自动共享给手机。Android只接受HTTPS且不跟随重定向，应填写服务商最终地址。
- 不把某台机器的固定代理端口、Key或测试账户写入手册/测试源码。

## Windows构建与校验

预览包使用 [独立配置](../electron-builder.preview.yml)。`pnpm dist:preview` 构建 NSIS 并校验安装身份、运行文件与资源，输出在 `release/reading-workspace/windows`。同目录附 Windows 迁入脚本及 `SHA256SUMS.txt`，见[预览指南](PREVIEW.md)。离线分卷工具单独执行 `pnpm vocab:tool` 或 `pnpm test:vocab-tool`。`pnpm test:preview` 复核归档后，在临时目录内由 Electron 按打包路径加载该 ASAR 和三份外部资源，检查主进程依赖、隔离设置、数据库、五个页面及两种最小尺寸下的预览标识。仍需在目标电脑验证安装与卸载。

只有构建命令会传入 `--write-manifest` 并生成安装包和初始化脚本的校验文件。复测仅读取既有校验文件并比对两份文件。出现差异时先保留原文件并核对来源，不能通过重写校验文件让复测通过。

常规 Windows 包按以下命令生成

```powershell
pnpm dist
node scripts/verify-package.cjs
pnpm exec electron tests/package-smoke.cjs release
```

默认目录为release，NSIS文件名随根版本变化；[verify-package.cjs](../scripts/verify-package.cjs) 核对asar内应用版本、out运行文件、图标/WASM及FSRS包一致性，并输出安装包SHA256。

旧免安装版占用目录时，保留正在运行的用户应用，选择**新的独立输出目录**。以下 `release/verification-build` 是示例，实际使用前确认没有同名运行实例或需要保留的产物：

```powershell
pnpm build
pnpm exec electron-builder --config.directories.output=release/verification-build --win nsis --x64 --publish never
node scripts/verify-package.cjs release/verification-build
pnpm exec electron tests/package-smoke.cjs release/verification-build
```

打包期间不要让开发任务改写 `out`。冒烟测试在隔离的临时目录加载包内文件，核对常规身份、窗口、数据库与五个页面。它不覆盖 NSIS 安装和卸载。

切换默认构建时，先确认原程序已经从托盘退出。将原 `win-unpacked`、安装包、对应的 `.blockmap` 和 `latest.yml` 作为一组保留在独立回退目录，再移入同一批验证过的新文件。在默认目录重新执行校验和冒烟测试。若需回退，退出后按组恢复旧文件。程序备份不含用户数据，升级前另行备份用户目录，勿用预览词库覆盖原词库。

## Android版本与签名

- 根版本来自package.json；Manifest的versionCode独立递增，变更前用户确认。
- 构建脚本调用 aapt2、javac、D8、zipalign、apksigner。[verify-android.cjs](../scripts/verify-android.cjs) 在签名前比对包名、权限、启动 Activity、Manifest 限制、UI 与服务资源、WASM、CSP 和 DEX 中的测试标记。
- 常规包输出在 `release/android`，预览包在 `release/reading-workspace/android`。使用独立签名目录，核验 APK 签名、版本与 SHA256。正式更新另与历史证书指纹对比。密钥不进仓库，备份和迁机见 [Android 说明](../android/README.md)。
- 仅支持词库 JSON 追加。请保留原应用与原数据，JSON 不包含复习会话或推荐历史。

## Git与发布交接

1. 按授权更新版本与公开CHANGELOG；文档整理不自动继承以前发布授权。
2. 提交前检查status/diff/log，仅纳入预期源码、测试、脚本和手册；排除真实配置、用户DB、私钥和构建产物。
3. UI经用户确认后合并，使用 `--no-ff`；若合并后tree完全相同，可沿用已通过验证，发生新改动则重新选择验证范围。
4. 推送、标签和GitHub Release需本次用户授权；发布后核对远端main、标签目标、Release正式状态、资产大小和digest。
5. 更新CURRENT_STATE，明确源码提交、已发布/本地未推送/待验收状态和实际验证。公开手册只保留可迁移资料，本机报告路径留可选本地日志。

# Android 手机版

普通手机应用，和 Windows 版共用 React、业务服务、提示词、sql.js v5 和 FSRS。版本为 `0.3.0`。常规包名 `com.mytranslate.mobile`，本轮[预览版](../handbook/PREVIEW.md)为 `com.mytranslate.mobile.preview`，可并排安装，两者各自保存数据。无需 Google Play 服务。

开发接手先读 [开发手册](../handbook/README.md) 和 [当前状态](../handbook/CURRENT_STATE.md)；共享模块与平台替换见 [架构](../handbook/ARCHITECTURE.md#android)，完整验证顺序见 [测试手册](../handbook/TESTING_RELEASE.md#android设备验证)。本地APK与公开Windows Release可能使用相同版本号而包含不同提交。

## 安装与使用

1. 将 `release/reading-workspace/android/My-Translate-Preview-0.3.0.apk` 传到手机，核对来源与同目录校验值后用系统文件管理器打开。保留已安装的原应用。
2. 打开「译 · My Translate 预览」，核对标题栏「预览」标识，先试读本地例句。轻点单词，或选「选短语」并依次点首尾两个词，跨段时可跳段。系统返回键优先收起下拉菜单和弹窗。
3. 联网使用前在设置中填写 API 类型、HTTPS Base URL、API Key 和模型，保存后点「测试连接」。手机需自行配置，模型服务可能收费。
4. 在生词本切换列表、词云、分组，导出 JSON 或 CSV 时由系统询问保存位置。学习页展示到期安排与近 28 天记录，可从熟悉度阶段查看对应词。

最低 Android 8（API 26），需要 Chromium 80 或更新版本的系统 WebView。实际自动化覆盖 Android 11 / WebView 83、Android 15 / WebView 124。HarmonyOS 4.2 设备的安装、输入法、字体、后台行为仍需真机验收。请勿把本包当作 HarmonyOS NEXT 原生应用。

手机与 Windows 独立保存数据，不自动同步。设置支持导入旧版 JSON 词库，每份最多 16 MiB。重名词会跳过，尚未完成的详情会暂停。手机需能独立连接服务商，电脑代理不会自动继承。只接受 HTTPS 地址，重定向时改填最终地址。此版本不含跨应用悬浮窗、托盘或窗口透明度。

设置和词库保存在应用私有目录，并使用 Android Keystore 的 AES-GCM 密钥加密。卸载/清除应用数据会移除词库和密钥；请定期导出。JSON/CSV 导出只含词条，沿用 Windows 格式，**不含 API Key 或完整复习会话备份**。

## 构建

Windows 上安装 Node、pnpm 9、JDK 17+、PowerShell 7，然后在仓库根目录运行：

```powershell
pnpm install
pwsh -NoProfile -File scripts/setup-android.ps1
pnpm typecheck
pnpm typecheck:android
pnpm test
pnpm android:preview
```

SDK 默认安装到 `%LOCALAPPDATA%\MyTranslateAndroid\tools`，setup、build 和 test 脚本均支持 `-ToolsRoot`。构建用 aapt2、javac、D8、zipalign、apksigner，无需 Android Studio、Gradle 或 node-gyp。包内没有架构专属原生库。

| 用途 | 命令 | 产物与 SHA256 所在目录 | 签名子目录 |
|---|---|---|---|
| 独立预览 | `pnpm android:preview` | `release/reading-workspace/android/` | `preview-signing` |
| 常规安装 | `pnpm android:apk` | `release/android/` | `signing` |

密钥保存在 `%LOCALAPPDATA%\MyTranslateAndroid` 下的对应子目录，密码由当前 Windows 用户 DPAPI 保护。请另行安全备份签名材料。首次构建可能生成新签名。更新已有安装前务必核对原证书，缺少原签名时使用独立预览。常规构建发现已有 APK 却缺少密钥时会停止。

版本号读取根目录 `package.json`，调整前仍需用户确认。Android 的 `versionCode` 在 Manifest，当前为 300，发布新版时同步递增。测试 APK、测试证书、测试模型不打入交付 APK；交付包不启用 WebView 远程调试，也不声明 debuggable。

## 结构与安全边界

- [MainActivity.java](app/src/main/java/com/mytranslate/mobile/MainActivity.java) 负责宿主、Keystore、原子文件、剪贴板、文档选择和导出。[ModelNetwork.java](app/src/main/java/com/mytranslate/mobile/ModelNetwork.java) 负责 HTTPS、取消及流式响应。
- [ui.ts](../src/android/ui.ts) 通过白名单桥调用共享命令。UI WebView 仅有 RPC 与剪贴板能力。CSP 禁止主动联网、框架和对象加载。
- [service.ts](../src/android/service.ts) 在隔离 WebView 中装配共享用例与平台实现。两层 WebView 仅加载 APK 内白名单路径，禁止混合内容和第三方导航。
- 现代 WebView 使用 sql.js WASM，WebView 100 以下使用同版本纯 JS 构建。迁移只在 [databaseSchema.ts](../src/shared/databaseSchema.ts) 中维护。
- 写入用 `markDirty` 标记，向界面确认或发出变更通知前同步加密保存。失败会报告并重试，原文件保留。保存失败时请让应用保持运行并检查空间。
- JSON RPC 显式保留省略参数。长备注由 [noteTransfer.ts](../src/android/noteTransfer.ts) 分块传送，单条上限 16 MiB（UTF-8），收齐后一次保存。

## 模拟器验证

只在可丢弃的模拟器执行下列命令，测试将写入合成词库与设置。先装当前目标 APK，脚本只自动安装 instrumentation 测试 APK。完整命令见[设备验证](../handbook/TESTING_RELEASE.md#android设备验证)。

```powershell
pwsh -NoProfile -File scripts/test-android.ps1 -Preview -Device emulator-5558 -Phase full
pwsh -NoProfile -File scripts/test-android.ps1 -Preview -Device emulator-5558 -Phase reload
```

`full` 使用隔离 HTTPS 服务验证两种协议、SSE、归一与收藏、复习与撤销、剪贴板、短语选择、系统导出及加密保存。`reload` 在新进程核对保存结果。另有 `corpus`、`corpus-ai`、`corpus-preview`、`corpus-provider` 和 `vocab-import` 阶段。常规包测试去掉 `-Preview`。测试证书仅供独立测试进程使用，截图和报告留在本地。

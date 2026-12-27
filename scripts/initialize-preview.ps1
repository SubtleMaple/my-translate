#requires -Version 7.0
<#
.SYNOPSIS
  从用户选定的 Windows v0.3.0 词库备份初始化从未启动的预览版。
  仅支持本应用的 v5 数据库。启动时仍由应用校验 SQLite 和各业务表。
#>
[CmdletBinding()]
param([string]$BackupFile)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw '仅用于 Windows 预览版。' }
if (![IO.Path]::IsPathFullyQualified($env:APPDATA) -or ![IO.Directory]::Exists($env:APPDATA)) {
  throw '无法确定应用数据目录。'
}
$root = [IO.Path]::GetFullPath($env:APPDATA)
$destination = Join-Path $root 'My Translate Preview'
if (Test-Path -LiteralPath $destination) {
  throw '预览版目录已存在。为保护现有数据，不能执行初始化。请改用应用内的 JSON 迁入。'
}

if (!$PSBoundParameters.ContainsKey('BackupFile')) {
  Add-Type -AssemblyName System.Windows.Forms
  $dialog = [Windows.Forms.OpenFileDialog]::new()
  try {
    $dialog.Title = '选择已退出原版后备份的 my-translate.db，仅限自己的本机副本'
    $dialog.Filter = 'My Translate v5 备份 (my-translate.db)|my-translate.db'
    if ($dialog.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { return }
    $BackupFile = $dialog.FileName
  } finally { $dialog.Dispose() }
}
if ([string]::IsNullOrWhiteSpace($BackupFile)) { throw '请提供词库备份文件。' }
$source = Get-Item -LiteralPath $BackupFile
if ($source -isnot [IO.FileInfo] -or $source.Name -ne 'my-translate.db' -or
    $source.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or $source.FullName.StartsWith('\\')) {
  throw '请选择本机的 my-translate.db 备份，不能使用链接或网络路径。'
}
if ($source.DirectoryName -eq (Join-Path $root 'My Translate')) {
  throw '请先从托盘退出原版并另存词库副本，再选择副本。'
}
foreach ($suffix in '-wal', '-journal', '-shm') {
  if (Test-Path -LiteralPath ($source.FullName + $suffix)) { throw '备份旁有数据库临时文件，请退出原版后重新备份。' }
}

# 在发布目录前检查副本内部页。仅调用 Windows 系统目录中的 SQLite，
# 只读打开，不加载扩展、不创建表、不迁移。应用启动时另行验证完整字段。
function Test-PreviewDatabaseCopy([string]$Path) {
  if (!('MyTranslate.BackupCheck' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[assembly: DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
namespace MyTranslate {
  public static class BackupCheck {
    private const string SQLite = "winsqlite3.dll";
    [DllImport(SQLite, CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_open_v2([MarshalAs(UnmanagedType.LPUTF8Str)] string name, out IntPtr db, int flags, IntPtr vfs);
    [DllImport(SQLite, CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_prepare_v2(IntPtr db, [MarshalAs(UnmanagedType.LPUTF8Str)] string sql, int length, out IntPtr stmt, IntPtr tail);
    [DllImport(SQLite, CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_step(IntPtr stmt);
    [DllImport(SQLite, CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_column_int(IntPtr stmt, int column);
    [DllImport(SQLite, CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_finalize(IntPtr stmt);
    [DllImport(SQLite, CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_close(IntPtr db);

    public static bool Check(string path) {
      const int ReadOnly = 1, Row = 100;
      const string query = @"SELECT
        (SELECT integrity_check FROM pragma_integrity_check LIMIT 1) = 'ok'
        AND (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN
          ('vocabulary','recommendation_analysis','recommendation_candidates','recommendation_history',
           'recommendation_state','review_cards','review_sessions','review_events')) = 8";
      IntPtr db = IntPtr.Zero, stmt = IntPtr.Zero;
      try {
        return sqlite3_open_v2(path, out db, ReadOnly, IntPtr.Zero) == 0
          && sqlite3_prepare_v2(db, query, -1, out stmt, IntPtr.Zero) == 0
          && sqlite3_step(stmt) == Row && sqlite3_column_int(stmt, 0) == 1;
      } finally {
        if (stmt != IntPtr.Zero) sqlite3_finalize(stmt);
        if (db != IntPtr.Zero) sqlite3_close(db);
      }
    }
  }
}
'@
  }
  return [MyTranslate.BackupCheck]::Check($Path)
}

# 打开时排除写入和重命名。仅复制一个数据库文件，不枚举或读取同目录的配置。
$handle = [IO.File]::Open($source.FullName, 'Open', 'Read', 'Read')
$stage = Join-Path $root ('My Translate Preview.initialize-' + [Guid]::NewGuid().ToString('N'))
$copy = Join-Path $stage 'my-translate.db'
$staged = $false
try {
  $header = [byte[]]::new(100)
  if ($handle.Read($header, 0, 100) -ne 100 -or [Text.Encoding]::ASCII.GetString($header, 0, 16) -cne ("SQLite format 3" + [char]0)) {
    throw '无法识别 SQLite 备份。'
  }
  $pageSize = 256 * [int]$header[16] + $header[17]
  if ($pageSize -eq 1) { $pageSize = 65536 }
  $pages = 16777216L * $header[28] + 65536L * $header[29] + 256L * $header[30] + $header[31]
  if ($pageSize -lt 512 -or $pageSize -gt 65536 -or ($pageSize -band ($pageSize - 1)) -or
      $handle.Length -ne $pages * $pageSize) { throw '词库文件长度异常，请使用完整的备份。' }
  if ($header[60] -or $header[61] -or $header[62] -or $header[63] -ne 5) {
    throw '此工具仅支持原版 v5 词库。其他版本请使用 JSON 导入。'
  }

  [IO.Directory]::CreateDirectory($stage) | Out-Null
  $staged = $true
  $stream = [IO.File]::Open($copy, 'CreateNew', 'Write', 'None')
  try {
    $handle.Position = 0
    $handle.CopyTo($stream)
    $stream.Flush($true)
  } finally { $stream.Dispose() }
  $handle.Position = 0
  $checksum = (Get-FileHash -InputStream $handle -Algorithm SHA256).Hash
  if ($checksum -ne (Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash) {
    throw '副本比对失败，未启用新词库。'
  }
  if (!(Test-PreviewDatabaseCopy -Path $copy)) {
    throw '备份损坏或缺少词库表。未启用新词库，请选择完整的原版备份重试。'
  }
  # 同目录原子发布。即使预览版在复制过程中启动，目标已存在也只会失败。
  [IO.Directory]::Move($stage, $destination)
  $staged = $false
} finally {
  $handle.Dispose()
  if ($staged) {
    [IO.File]::Delete($copy)
    [IO.Directory]::Delete($stage, $false)
  }
}
Write-Output '已校验并复制词库。请启动 My Translate Preview 核对词条、复习记录和推荐。原版设置与密钥未迁入。'

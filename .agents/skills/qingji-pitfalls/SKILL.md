---
name: qingji-pitfalls
description: >-
  Known cross-platform technical pitfalls and regression guards for 轻记 (Qingji), covering Android
  SAF, Jianguoyun WebDAV 503 throttling, Android WebView Markdown paste, TipTap autosave flush,
  and table auto-fit formatting. Activate when touching storage, sync, editor paste, autosave,
  Android native plugin, or table layout code.
---

# 轻记跨端技术避坑备忘录

改动以下模块时必须遵守对应防回归守则：

## 1. Android SAF 文件存储（`NotesSafPlugin.kt` / `src/storage.ts`）
- **`.qn` 文件 MIME 类型**：Android SAF 若使用 `application/json` 会自动追加 `.json` 后缀（变成 `.qn.json`），写 `.qn` 必须固定使用 `application/octet-stream`。
- **删除能力**：安卓端通过 `plugin:notes-saf|delete_note` 删除文件，不可调用 macOS 专属的 `trash_note`。

## 2. WebDAV 云同步 & 坚果云 503 限流（`src-tauri/src/webdav.rs` / `src/webdavSync.ts`）
- **禁止冗余 `MKCOL` 风暴**：`test_connection`、`list_remote_files`、`put_remote_file` 必须采用乐观读写（先 `PROPFIND`/`PUT`，仅在 `404`/`409` 时按需 `MKCOL`），否则会瞬间触发坚果云 HTTP 503 限流。
- **温和节流 + 自动退避**：对 `jianguoyun.com` 保持 220ms 请求间隔，复用全局 `reqwest::Client`，遇 `503`/`429` 自动退避重试（`1.5s → 3s → 5s` 或遵循 `Retry-After`）。
- **断点续传清单**：`runWebDavSync` 必须在 `try / finally` 中增量保存 `manifest`，中途断网或限流后已同步文件不重复上传。
- **Rust 依赖注意**：`src-tauri/Cargo.toml` 未直接依赖 `tokio`，异步等待用 `tauri::async_runtime::spawn_blocking`；`quick-xml 0.36` 文本解码用 `e.unescape().unwrap_or_default()`。

## 3. 安卓端 Markdown 粘贴与编辑防丢字（`src/markdownPaste.ts` / `src/EditorPane.tsx` / `src/QABlock.tsx`）
- **不可见空格清洗**：安卓剪贴板常夹带 `\u00A0`（NBSP）与零宽字符 `\u200B`/`\uFEFF`，检测和预处理 Markdown 前必须先归一化为空格/空串。
- **国产输入法兜底**：部分安卓输入法剪贴板栏通过 `beforeinput`（`insertFromPaste` / 多行 `insertText`）注入文本而不触发 `paste` 事件，需保留 `handleAndroidBeforeInputMarkdown` 兜底。
- **退页/切后台防丢字**：`EditorPane` 在 unmount、`visibilitychange(hidden)`、`pagehide` 时必须冲刷防抖队列立即落盘并同步更新 `noteCacheRef`；`QAQuestionRichEditor` 在 `onBlur` 与 unmount 时必须无条件回写。

## 4. 表格智能整理（`src/tableOperations.ts`）
- `YYYY.MM` 等年月日期字符串不能按数字右对齐；窄列（`≤116px`）需优先保护单行显示，避免出现孤字换行。
- 外部编辑器可能并发修改工作区文件，编辑前务必先 `read_file` 确认最新内容。

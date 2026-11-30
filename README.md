# 轻记（Qingji）

> **版权与闭源声明（All Rights Reserved）**  
> 本项目为**非开源商业/私有软件项目**，所有源代码、设计资源与构建配置均受版权保护。未经版权方明确书面授权，禁止任何形式的公开传播、二次分发、反编译或商业使用。仓库仅用于内部开发与私有 CI/CD 跨平台构建。

面向 **macOS、Windows、Linux 与 Android** 的本地优先知识库与复习笔记应用，基于 **Tauri v2 + React 19 + TypeScript + Rust + TipTap** 构建。

---

## 核心特性

### 1. 本地优先与双格式支持
- **`.qn`（v2 压缩/加密容器）**：支持块级富文本结构、版本校验、可选密码锁（ChaCha20-Poly1305 + Argon2）。
- **`.md`（Markdown 互通）**：支持直接打开既有 Markdown 文件夹，提供可视化编辑与源码模式切换，并支持整库导出为 Markdown。
- **附件与安全**：图片自动归档至笔记同级 `assets` 目录，按内容哈希复用并校验相对路径边界；内置本地草稿保险与块级冲突合并。

### 2. 富文本写作与知识组织
- **块级编辑器**：多级标题、无序/有序/任务列表（支持开始与截止日期）、代码块（语法高亮）、表格、Callout 提示块、分栏布局、步骤块、标签页组、页面卡片、LaTeX 公式（KaTeX）、Mermaid 图表与大纲思维导图。
- **闪念（Suiji）**：时间轴快速记录，支持 `#话题` 筛选、待办/图片过滤、日期定位跳转与详情页编辑。
- **全局任务与日历**：跨文档聚合任务（含独立「未归档」任务与折叠分页），日历热力图与 CalDAV 日程同步。

### 3. 主动回忆与复习系统
- **三态复习遮盖**：支持 **记忆胶布**、**高亮文字**、**划线文字** 的「全透明 / 部分遮盖 / 全遮」三态切换，支持悬停变透明与点击逐级揭晓。
- **多视图复盘**：提供 **仅看高亮 / 高亮对照**、**仅看划线 / 划线对照**、**仅看胶布 / 胶布对照**，以及 **QA 问答块与三栏问答对照**。

### 4. 多端同步与移动端
- **云端同步**：内置 WebDAV（含坚果云限流退避适配）与 S3 兼容对象存储同步，支持增量比对与冲突提示。
- **Android 端**：通过原生 SAF（Storage Access Framework）访问本地或云盘提供的目录，支持文件浏览、闪念、任务、日历与轻量复习编辑。

---

## 技术栈

- **前端**：React 19, TypeScript, Vite 7, TipTap v3, KaTeX, Lucide Icons
- **桌面端 / 后端**：Tauri v2, Rust（`reqwest` + `rustls`、`chacha20poly1305`、`argon2`、`flate2`）
- **移动端**：Tauri Android + Kotlin 原生 SAF 插件（`src-tauri/plugins/notes-saf`）

---

## 本地开发与测试

### 环境要求
- Node.js 20+
- Rust stable 工具链
- 对应平台编译依赖（macOS Xcode Command Line Tools；Windows MSVC Build Tools + WebView2；Android 需 JDK 17、Android SDK/NDK）

### 常用命令

```sh
# 安装依赖
npm install

# 类型检查与前端单元测试
npx tsc --noEmit
npm test

# Rust 单元测试
cd src-tauri && cargo test

# 启动桌面端开发模式
npm run tauri -- dev

# 启动 Beta 配置开发模式
npm run beta
```

---

## 多平台打包指南

### 方式一：GitHub Actions 云端自动构建（推荐，无需本机 Windows 环境）
仓库已配置 [`.github/workflows/release.yml`](.github/workflows/release.yml)，支持在 GitHub Actions 中一键构建全平台安装包：
- **Windows (x64)**：`.exe`（NSIS 安装包）与 `.msi`
- **macOS (Apple Silicon `arm64` & Intel `x86_64`)**：`.dmg` 与 `.app.tar.gz`
- **Linux (x64)**：`.AppImage` 与 `.deb`

触发方式：
1. 在 GitHub 仓库的 **Actions → Build & Release (Cross-Platform) → Run workflow** 手动触发；或
2. 推送版本标签（例如 `git tag v0.1.0 && git push github v0.1.0`），会自动生成 **Draft Release** 并附带各平台安装包。

> 请确保在 GitHub 创建的是 **Private（私有）仓库**，避免源码与构建配置公开暴露。

### 方式二：本机打包

```sh
# 构建当前系统桌面端安装包（macOS 生成 .dmg/.app，Windows 生成 .exe/.msi）
npm run tauri -- build

# Android 调试包（arm64）
npm run android:apk

# Android 发布包（arm64，需本机签名文件）
npm run android:release
```

> **Android 签名提示**：`src-tauri/gen/android/keystore.properties` 与 `src-tauri/gen/android/keystore/` 已加入 `.gitignore`，切勿提交到仓库；换机时请妥善离线备份。

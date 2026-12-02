---
name: qnote-release
description: >-
  Build compressed, signed Release packages for QNote  across macOS Apple Silicon (aarch64 DMG),
  macOS Intel (x86_64 DMG), and Android (signed arm64-v8a APK). Activate whenever the user asks to
  release, package, build DMG/APK, or ship a new version.
---

# QNote三端压缩发版流水线

严格按以下顺序执行，不跳过测试与构建门禁。

## 1. 必设环境变量（Android 构建依赖）

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=/Users/san/Library/Android/sdk
export NDK_HOME=/Users/san/Library/Android/sdk/ndk/27.2.12479018
export RUSTUP_DIST_SERVER=https://rsproxy.cn
```

## 2. 门禁校验

在打包前先跑通全部单测与前端生产构建：

```bash
npm test && npm run build
```

## 3. 串联打三端压缩 Release 包

项目已开启体积最优配置（Rust `opt-level = "z"` + `lto = "fat"` + `strip = true`；Vite 去除注释；Android R8 + `isShrinkResources = true` + `localeFilters = zh/en` + `keystore.properties` 自动签名）。

一次性串联构建三端：

```bash
npx tauri build --bundles dmg --target aarch64-apple-darwin && \
npx tauri build --bundles dmg --target x86_64-apple-darwin && \
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
ANDROID_HOME=/Users/san/Library/Android/sdk \
NDK_HOME=/Users/san/Library/Android/sdk/ndk/27.2.12479018 \
npx tauri android build --apk --target aarch64
```

## 4. 产物校验与交付格式

构建完成后用 `ls -lh` 校验包体大小，并用可点击 `file://` 链接向用户汇报以下 3 个产物路径与体积：

- **macOS Apple Silicon (M 系列)**：`src-tauri/target/aarch64-apple-darwin/release/bundle/dmg/QNote_0.1.0_aarch64.dmg`（或 `src-tauri/target/release/bundle/dmg/QNote_0.1.0_aarch64.dmg`）
- **macOS Intel (x64)**：`src-tauri/target/x86_64-apple-darwin/release/bundle/dmg/QNote_0.1.0_x64.dmg`（或 `src-tauri/target/release/bundle/dmg/QNote_0.1.0_x64.dmg`）
- **Android 签名正式版 (arm64-v8a)**：`src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`

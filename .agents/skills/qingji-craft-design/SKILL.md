---
name: qingji-craft-design
description: >-
  Product design taste, UX rules, terminology, and macOS/Android parity standards for 轻记 (Qingji).
  Activate when designing or editing UI components, layouts, interactions, or mobile views.
---

# 轻记产品品味与双端交互铁律

## 1. 审美与架构底线
- **四字原则**：**流畅、简约、克制、轻便**，视觉质感对标 **Craft**。
- **零重型依赖**：优先用项目已有 React + TipTap + Lucide + 纯 CSS/Rust 实现，严禁引入臃肿的 UI 框架或重型第三方库，保证包体极小。
- **本地优先（Local-First）**：所有数据以 `.qn` / `.md` 明文或结构化文件保存在本地目录，绝不阻塞本地读写。

## 2. 统一术语（禁止混用）
- 随手记模块固定称 **「闪念」**，闪念下的追加想法固定称 **「碎碎念」**。
- 安卓端底部导航为 5 项：**文件 · 闪念 · 任务 · 日历 · 我**（个人/设置入口称 **「我」**，不称「设置」）。

## 3. 安卓端商业化交互规范
- **禁止全局左右滑屏切页**：不要在主界面或内容页绑定横向滑屏切换 Tab/返回，避免与左滑删除、表格滚动、工具栏横滑冲突。
- **统一新建入口**：文件、闪念、任务、日历四个主模块统一使用右下角同规格 `.and-fab`「+」悬浮按钮；点「+」弹出的输入面板必须自动聚焦并借助 `visualViewport` 紧贴软键盘顶边。
- **统一删除交互**：移动端列表项（文件、闪念、任务、日程）使用 `SwipeDeleteRow`——从右往左滑出红色「删除」按钮 → 点击弹出「确认删除吗？」二次确认弹窗 → 确认后再删。
- **零闪烁与常驻缓存**：底部主 Tab 常驻挂载（`visitedTabs`），闪念与笔记正文本地内存缓存，二次打开零白屏、零「加载中」闪烁。
- **双端逻辑对齐**：闪念时间轴统一挂在左侧竖轴；点击闪念直达详情页（支持双击编辑、碎碎念与 Craft 分享图）；移动端问答（QA）块采用全宽上下堆叠布局，不挤压正文宽度。

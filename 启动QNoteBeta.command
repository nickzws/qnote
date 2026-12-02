#!/bin/zsh
# QNote Beta 开发模式：前端改动即时热更新，Rust 改动自动重启窗口。
# 双击即可运行；关掉这个终端窗口或按 Ctrl+C 结束。
cd "$(dirname "$0")" || exit 1
echo "== QNote Beta（热更新开发版） =="
echo "前端：Vite HMR    Rust：Tauri auto-rebuild"
echo
npm run beta
code=$?
echo
echo "== 已退出（code=$code）。按任意键关闭窗口 =="
read -k 1 -s

# Codex Bar GNOME Shell Extension

UUID: `codex-bar@huhu.dev`

这是一个纯 GJS 的 GNOME Shell 扩展。

它直接：

- 读取 `~/.codex/auth.json`
- 读取 `~/.codex/config.toml`
- 请求 `https://chatgpt.com/backend-api/wham/usage`
- 在 top bar 显示 `S:xx% W:yy%`
- 点击展开卡片式下拉菜单，显示 Session/Weekly 用量进度条和重置倒计时

本地安装建议直接使用仓库根目录的：

```bash
./scripts/install-local.sh
```

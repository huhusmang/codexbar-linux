# Codex Bar

Codex Bar 是一个纯 GJS 的 GNOME Shell 扩展仓库，用来在 Ubuntu / GNOME 顶栏显示 Codex usage。

扩展本体直接：

1. 读取 `~/.codex/auth.json`
2. 读取 `~/.codex/config.toml`
3. 请求 `GET https://chatgpt.com/backend-api/wham/usage`
4. 在 top bar 显示 `S:xx% W:yy%`
5. 点击展开卡片式下拉菜单，显示 Session/Weekly 用量进度条和重置倒计时

## 本地开发和验证

先确认你已经登录过 `codex`，并且本机存在：

- `~/.codex/auth.json`
- `~/.codex/config.toml` 或默认 ChatGPT backend 配置

本地安装：

```bash
./scripts/install-local.sh
```

然后重新登录 GNOME，会话恢复后启用：

```bash
gnome-extensions enable codex-bar@huhu.dev
```

## 手动本地安装

```bash
UUID="codex-bar@huhu.dev"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"

mkdir -p "$EXT_DIR"
rm -rf "$EXT_DIR"/*
cp -r "gnome-shell-extension/$UUID/"* "$EXT_DIR/"
glib-compile-schemas "$EXT_DIR/schemas"
```

然后重新登录 GNOME，再启用：

```bash
gnome-extensions enable codex-bar@huhu.dev
```

## 调试

```bash
journalctl --user --since '5 minutes ago' --no-pager | grep 'Codex Bar refresh failed'
```

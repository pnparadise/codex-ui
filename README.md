# Codex Web PTY

这是一个通过浏览器使用服务器上 Codex CLI 的网页终端。每个浏览器连接会启动独立的 Codex 进程，并尝试恢复所选工作目录下最近的会话。页面支持终端输入、窗口尺寸自适应和切换服务器工作目录；终端界面资源由项目本地提供，也包含 systemd 开机启动配置。

服务不提供用户登录或权限隔离。连接者能执行的操作取决于服务运行账户及其 Codex CLI 权限。部署安全要求请见下方“安全说明”。

## 界面预览

![Codex Web PTY 主界面](ui.png)

## 启动

需要 Node.js 20+、可用的 `codex` 命令，并在服务器上完成 Codex 登录。

```sh
npm install
npm start
```

浏览器访问 `http://localhost:3000`，远程访问使用服务器 IP。
使用 pnpm 时，项目已通过 `pnpm-workspace.yaml` 允许构建 `node-pty`。如果之前禁止过构建，执行 `pnpm rebuild node-pty` 后再运行 `pnpm start`。

默认监听 `0.0.0.0:3000`，可通过环境变量配置：

默认工作目录为运行账户的主目录（`~`），可通过 `CODEX_CWD` 覆盖为其他目录。

```sh
HOST=127.0.0.1 PORT=8080 CODEX_CWD=/path/to/project CODEX_BIN=codex npm start
```

所有终端资源由本地提供，不依赖 CDN。支持键盘输入、粘贴、终端自适应尺寸和心跳检测；关闭网页或切换目录时清理旧进程。每次连接执行 `codex resume --last --cd <工作目录>`，自动恢复该目录下最近的会话；没有历史会话时由 Codex 创建新会话。

点击“切换”可输入服务器工作目录，提交（或按回车）在该目录重新启动 Codex，旧进程随之关闭。支持绝对路径、`~/`，相对路径以服务默认工作目录为基准；留空使用默认目录。页面会显示实际使用的路径，无效目录会显示错误。浏览器会保存最后成功启动的工作目录，刷新或重新打开网页后自动使用；此记录按浏览器及站点独立保存，浏览器禁用本地存储时仍可正常连接。

## 安全说明

本项目源码可以公开；运行中的服务默认没有鉴权，并监听 `0.0.0.0:3000`。任何能访问该端口的人都可以通过终端输入命令，使用运行服务的操作系统账户、服务器文件和已登录的 Codex CLI 权限。不要将服务直接暴露到公网。

如需远程使用，请先通过 VPN、防火墙白名单或带鉴权的反向代理限制访问，并将服务配置为仅监听受保护的网络接口。systemd 示例以 `root` 运行，因此连接者可使用 root 的系统权限和 Codex 登录状态；仅在可信环境中部署。

## systemd 开机自启动

项目提供通用的 `codex-ui.service` 示例。它以 `root` 运行，假设项目位于 root 家目录下的 `codex-ui` 目录，并通过系统 `PATH` 查找 Node.js 和 Codex CLI。部署前请将项目放到对应目录，确保 root 可以运行 `node`、`codex` 且已完成 Codex 登录；如果安装位置不同，请调整服务中的 `WorkingDirectory` 和 `ExecStart`。

服务单元内容如下，与仓库中的 `codex-ui.service` 一致：

```ini
[Unit]
Description=Codex Web PTY
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=60
StartLimitBurst=10

[Service]
Type=simple
User=root
WorkingDirectory=%h/codex-ui
Environment=HOME=%h
Environment=HOST=0.0.0.0
Environment=PORT=3000
EnvironmentFile=-/etc/default/codex-ui
ExecStart=/usr/bin/env node %h/codex-ui/server.js
Restart=on-failure
RestartSec=5
KillMode=control-group
TimeoutStopSec=20
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

在运行 systemd 的服务器上执行（先停止占用 3000 端口的手动启动实例）：

```sh
sudo install -m 644 ./codex-ui.service /etc/systemd/system/codex-ui.service
sudo systemctl daemon-reload
sudo systemctl enable --now codex-ui.service
sudo systemctl status codex-ui.service --no-pager
```

可选：创建 `/etc/default/codex-ui` 覆盖环境变量，例如：

```sh
HOST=0.0.0.0
PORT=3000
# 可选：设置其他默认工作目录；省略时使用运行账户的主目录（~）
# CODEX_CWD=/path/to/project
```

修改该环境文件后执行 `sudo systemctl restart codex-ui`。修改服务文件后需重新安装并执行 `sudo systemctl daemon-reload`，再重启服务。

```sh
sudo journalctl -u codex-ui -f          # 查看日志
sudo systemctl restart codex-ui        # 重启
sudo systemctl disable --now codex-ui  # 停止并取消开机自启动
```

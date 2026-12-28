# 给一台电脑配置个人 HTTPS 中转

中转负责转发加密消息。此版本只允许一个指定的电脑端接入。它不提供公司中转、共享账号或厂商 API 密钥。需要一台能运行 Node.js 24 的服务器、自己的域名和受信任的 TLS 证书。没有部署经验时，请找可信的管理员完成这一节。

## 一、在 Windows 生成电脑凭据

安装 NOVA Community 后，在当前 Windows 账号的 PowerShell 执行以下命令。只把命令显示的 64 位十六进制摘要带到服务器，不要复制电脑中的凭据文件。

```powershell
$script = Join-Path $env:LOCALAPPDATA 'Programs\NovaCommunity\NOVA\tools\nova\remote-key.ps1'
& $script -Provision
```

如本机策略阻止脚本，请让管理员核对脚本来源和允许的执行方式。更换 Windows 账号或删除本机凭据后要重新配置。

## 二、在服务器启动中转

将 `tools/nova/relay.mjs` 复制到服务器的个人服务目录。用普通用户在同一目录创建 `host.sha256`，内容为上一步的摘要，限制其他用户读取。不要将此文件加入 Git。中转只依赖 Node.js 自带模块。

```sh
node relay.mjs
```

保持服务运行。它只监听服务器本地的 8798 端口。建议由管理员使用服务管理器托管。把一个**独立的 HTTPS 域名**反向代理到该端口。以下是 Caddy 示例，请替换示例域名，不要覆盖现有站点。

```caddy
nova.example.org {
    reverse_proxy 127.0.0.1:8798
}
```

访问 `https://nova.example.org/health` 应显示 `nova-ready`。仅对外提供 HTTPS，不要暴露电脑的本地管理端口。代理需允许至少 45 秒长轮询并保留 Authorization 请求头，不要记录授权头和正文。

## 三、在 Windows 指定域名

```powershell
[Environment]::SetEnvironmentVariable('NOVA_COMMUNITY_RELAY', 'https://nova.example.org', 'User')
```

请替换为实际域名。填写小写 HTTPS 域名，不带末尾斜杠、子路径或查询参数。退出社区版，重新登录 Windows 后打开。电脑会把中转地址放入绑定二维码，手机不用手填。

**更换中转**时先在旧中转在线期间解除绑定，再更换环境变量、重启和重新扫码。若旧服务不可用，在电脑解除本地绑定并检查现有任务。未配置域名时安装包不会自动连接公共服务。

[回到绑定步骤](START.md#2-绑定自己的电脑)

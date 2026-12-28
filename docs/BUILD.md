# 从独立源码构建 NOVA Community

在 Windows x64 使用 Node.js 24.15.0 x64、npm，在仓库根目录运行以下命令。首次构建需要联网下载依赖。

```powershell
npm ci
npm run typecheck
npm test
```

## Windows

准备受信任的 Node.js 官方 Windows x64 发行版、该版本的原始 LICENSE、.NET Framework 4.x 的 64 位 C# 编译器和 Inno Setup 6（预览版使用 6.4.3）。替换以下示例路径。

```powershell
.\tools\nova\windows\build.ps1 -Compiler 'C:\BuildTools\Inno\ISCC.exe' -NodeLicense 'C:\BuildTools\node-v24.15.0\LICENSE'
```

脚本核对 Node 版本、签名与许可文件哈希，构建桌面、托盘、辅助程序和安装器，并测试打包后的模块加载。结果为 `release/nova/NOVA-Setup-2.28.0-x64.exe`，不含发布者签名。分发前请核对第三方许可。

## Android

准备 Android SDK 36、JDK 21，在当前终端配置 JAVA_HOME 和 ANDROID_HOME。先同步前端，再构建。最低 SDK 24。

```powershell
npm run mobile:sync
Set-Location android
.\gradlew.bat :app:assembleDebug
.\gradlew.bat :app:assembleRelease
```

调试包与未签名发布包位于 `android/app/build/outputs/apk/`。发布前使用 Android SDK 的 zipalign、apksigner 和自己的密钥完成对齐、签名及验证。应用标识为 `org.novacommunity.mobile`。正式更新需使用匹配的签名。私钥、密码和本机配置均不随源码提供。

## 可选智能体

每个智能体单独授权。电脑端和手机端的测试不要求所有服务都已登录。个人中转需[单独配置](RELAY.md)。

- **Cursor** 先安装桌面程序及 Cursor Agent，在电脑端完成 Agent 登录和所选目录的信任确认。编辑器历史和 Agent 会话的能力不同。
- **DeepSeek Harness** 使用专用目录。以下为 Windows x64 验证过的组件版本。先核对包来源，再运行安装命令，并按 DSH 的正常流程自行配置账号。该目录名称用于兼容已有安装。

```powershell
npm install --prefix "$env:LOCALAPPDATA\Gartbyte\DeepSeekHarness" --ignore-scripts --save-exact node-win-x64@24.24.0 @deepseek-ai/dsh@0.4.0-rc.1
```

- **Claude Code** 先安装和登录 Claude Code，再根据[适配器说明](https://github.com/agentclientprotocol/claude-agent-acp)安装兼容的 `@agentclientprotocol/claude-agent-acp`。程序识别用户 npm 全局目录 `%APPDATA%\npm\node_modules` 或 `%LOCALAPPDATA%\Gartbyte\ClaudeACP\node_modules` 下该包的 `dist\index.js`。尚未进行真实账号验证。
- **WorkBuddy** 需要可交互的 Windows 桌面。**豆包工作** 只支持检测与启动。

请用空白目录完成第一次测试。不要将实际账号、二维码、设备信息、对话或私有项目打进安装包。

[返回使用指南](START.md)

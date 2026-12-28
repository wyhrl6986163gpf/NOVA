# 第三方声明

## DSH Agent Cockpit

NOVA 的光球工作台与任务可视化设计参考了 [sssjjy/dsh-agent-cockpit](https://github.com/sssjjy/dsh-agent-cockpit)。感谢原作者。Copyright (c) 2026 sssjjy，MIT License。仓库保留了[上游许可证原文](licenses/DSH-Agent-Cockpit.txt)，其中还记录了上游对 dsh-memory-evolve 的致谢。

本预览版通过官方 [DeepSeek Harness ACP](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/acp/acp) 连接 DSH。未随包提供上述工作台插件、记忆模块、第三方账号或模型。NOVA 的 MIT 许可适用于本项目原创部分。各第三方组件保留自己的版权声明和许可。

## 运行和构建组件

- Windows 包使用 Node.js 24.15.0，安装目录附 Node-LICENSE.txt。二维码和加密通信使用 qrcode、pngjs、dijkstrajs 与 jose，保留各自许可。
- 手机端使用 React、Capacitor、Lucide、react-markdown、remark-gfm、jsQR 和 jose。详见 [npm 许可汇总](licenses/npm-notices.txt) 和锁文件。
- Android 使用 AndroidX、Nimbus JOSE + JWT 与 Gradle。Gradle Wrapper 随源码分发，采用 [Apache License 2.0](licenses/Apache-2.0.txt)。部分 Android 依赖的原始声明也保留在 APK 中。
- 使用 [Inno Setup](https://jrsoftware.org/isinfo.php) 打包 Windows 程序。编译器需开发者另行安装，分发安装程序须遵守其[许可](https://jrsoftware.org/files/is/license.txt)。
- Codex、Cursor、DeepSeek Harness、Claude Code、WorkBuddy 和豆包工作分别由相应厂商提供。NOVA 与这些厂商没有官方隶属或背书关系。第三方程序、适配器、API 和账号需另行安装、获取或授权，可能产生费用。

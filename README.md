# NOVA Community

**在安卓手机上管理 Windows 电脑中的 AI 会话。** 按项目找到正在做的事，选择已授权的智能体，查看回复并处理需要你决定的操作。

[**下载 Windows 和 Android 安装包**](https://github.com/wyhrl6986163gpf/NOVA/releases/latest) · [新手图解](docs/START.md) · [配置个人中转](docs/RELAY.md) · [开发与构建](docs/BUILD.md) · [参与贡献](CONTRIBUTING.md) · [MIT 许可](LICENSE)

<img src="docs/images/home28.png" width="30%" alt="中枢与最近任务"> <img src="docs/images/directory28.png" width="30%" alt="不同智能体的会话按项目聚合"> <img src="docs/images/choose28.png" width="30%" alt="选择同一项目中的执行者">

### 2.28.0 社区预览版

Windows 10/11 x64 和 Android。社区版需要自己的 HTTPS 中转，没有内置公共服务，也不继承其他版本的手机绑定。首次尝试建议先看[搭建步骤](docs/RELAY.md)。截图为安装包界面，使用模拟数据，展示效果不代表所有智能体都已通过真实账号测试。

| 智能体 | 会话与项目 | 模型和操作限制 |
| --- | --- | --- |
| Codex | 项目分组、原会话续聊、新建、归档、重命名、置顶 | 模型与推理强度、手机接管、支持的工具审批。被桌面独占时可能需要分支 |
| Cursor | Agent 会话可续聊，编辑器历史只读，可确认后基于历史另开会话 | 已验证 Windows 锁屏下恢复 Agent 会话并收发消息。可切模型、查看和处理支持的工具审批。首次项目可能要在电脑确认信任 |
| DeepSeek Harness | 按目录新建，恢复可用会话的上下文 | 支持模型与推理选项。恢复时旧消息不回放 |
| Claude Code | 通过可选的 Claude Agent ACP 适配器兼容 | 模拟测试通过，尚未用真实账号验证 |
| WorkBuddy | 读取桌面侧栏中的任务、单行文字续聊 | Windows 必须解锁，保持窗口和侧栏可见，目录及模型由电脑决定 |
| 豆包工作 | 检测 Windows 默认安装和运行状态、启动 | 暂无会话读取、发送或模型切换 |

电脑端「偏好设置 → 允许手机管理项目」与 AI 授权相互独立。开启后可在手机「设置 → 项目管理」选盘、新建或选择文件夹，无需安装 Codex。项目由文件夹标识。同一路径的会话在一起，同名不同路径的文件夹分别展示。切换智能体会另外创建对话，既有会话和消息仍属于原来的智能体。相同目录中的文件可互相影响，不要让多个任务同时改同一文件。

### 安装文件

| 文件 | 用途 |
| --- | --- |
| [NOVA-Community-2.28.0-Windows-x64.exe](https://github.com/wyhrl6986163gpf/NOVA/releases/download/v2.28.0/NOVA-Community-2.28.0-Windows-x64.exe) | 桌面安装程序，当前预览包未做 Windows 发布者签名 |
| [NOVA-Community-2.28.0-Android.apk](https://github.com/wyhrl6986163gpf/NOVA/releases/download/v2.28.0/NOVA-Community-2.28.0-Android.apk) | 独立签名的安卓 Release 包 |
| [SHA256SUMS.txt](https://github.com/wyhrl6986163gpf/NOVA/releases/download/v2.28.0/SHA256SUMS.txt) | 核对下载文件完整性 |
| [NOVA-Community-2.28.0-guide.zip](https://github.com/wyhrl6986163gpf/NOVA/releases/download/v2.28.0/NOVA-Community-2.28.0-guide.zip) | 离线图文指南，解压后打开 index.html |

首次使用请先阅读[个人中转配置](docs/RELAY.md)。社区版通过 [GitHub Releases](https://github.com/wyhrl6986163gpf/NOVA/releases) 手动更新。只安装来源可信、校验一致的包。

### 许可与致谢

NOVA 采用 [MIT 许可证](LICENSE)，允许商业使用、修改和再分发。在软件的所有副本或实质性部分中，请保留版权声明和许可声明。第三方组件遵循各自的许可。

感谢 [sssjjy/dsh-agent-cockpit](https://github.com/sssjjy/dsh-agent-cockpit) 对光球工作台设计的启发。上游采用 MIT 许可，已保留[原始声明](licenses/DSH-Agent-Cockpit.txt)。其他依赖详见[第三方说明](THIRD_PARTY_NOTICES.md)。

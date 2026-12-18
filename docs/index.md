# 使用文档

**3.14.5** 改善了小窗口中的阅读体验。重新打开互动面板时，键盘焦点回到可见的操作项。桌面气泡会避开 PageNest 页眉和 WordPress 管理栏。未启用移动端显示的站点会在窗口缩至 782 像素或更窄时关闭尚未确认的条款对话框。见[日常操作](INTERACTIONS.md#日常操作)。

站点可以为角色[配置待机占位图](DEVELOPMENT.md#可选的待机占位图)。这张静态图只在模型加载时显示，不响应点击。模型绘出第一帧后即可在原位互动。若画面一直不动，见[待机占位图排查](TROUBLESHOOTING.md#待机占位图排查)。位置设置见[移动、停靠和复位](INTERACTIONS.md#移动停靠和复位)。第一次使用从安装指南开始；旧版本请查看对应 Release 源码中的文档。

已有的贴图错误提示、手动恢复和 **更多 → 常用互动** 继续可用：按角色选择最多三个入口，只保存在当前浏览器。其余预设仍可从更多区使用，支持取消修改和恢复默认。已有的加载取消、恢复自然状态、后台试播与资源管理保持。使用方法见[互动与偏好指南](INTERACTIONS.md#配置快捷互动)，加载问题见[常见问题与维护](TROUBLESHOOTING.md#贴图错误)。

| 你想做什么 | 阅读入口 |
| --- | --- |
| 下载、安装，准备 Core 与模型 ZIP | [安装与资源准备](INSTALL.md) |
| 换角色、台词、快捷互动、拖动、手机显示 | [互动与偏好指南](INTERACTIONS.md) |
| 处理导入、显示、任务中断或资源问题 | [常见问题与维护](TROUBLESHOOTING.md) |
| 了解素材来源、署名与分发条件 | [发行与许可](DISTRIBUTION.md) |
| 构建插件、接入通知与阅读暂停 | [开发与站点集成](DEVELOPMENT.md) |
| 记录实体设备加载与帧率 | [设备采样与离线汇总](DEVICE_SAMPLING.md) |
| 查看本版和历史更新 | [GitHub Releases](https://github.com/wzf2000/wordpress-live2d-mascot/releases) |

## English entry points

The plugin interface supports **en_US / zh_CN**. In **3.14.5**, reopening **Interact** puts keyboard focus on a visible control. On desktop, speech bubbles stay below the PageNest header and WordPress toolbar. When mobile display is off, narrowing the window to 782 pixels or less dismisses the consent dialog without accepting the terms.

Download the [WordPress installation ZIP](https://github.com/wzf2000/wordpress-live2d-mascot/releases/download/v3.14.5/wordpress-live2d-mascot-3.14.5.zip) to install or upgrade while retaining settings and imported resources. An upgrade requires no manual database changes. For a new installation, administrators supply Core and models separately. Start with [setup and licensing](DISTRIBUTION.md#administrator-setup), then see [interactions](INTERACTIONS.md#loading-and-recovery-english) or [physical-device sampling](DEVICE_SAMPLING.md).

## 项目入口

[项目首页](../README.md) · [下载 3.14.5](https://github.com/wzf2000/wordpress-live2d-mascot/releases/tag/v3.14.5) · [反馈问题](https://github.com/wzf2000/wordpress-live2d-mascot/issues)

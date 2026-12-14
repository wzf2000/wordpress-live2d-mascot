# 使用文档

**3.14.3** 支持单贴图角色并行下载模型和贴图。单贴图角色可由站点[配置渐进式贴图](DEVELOPMENT.md#可选的渐进式贴图)，先显示预览，高清贴图就绪后自动替换。遇到画面一直模糊的情况，见[贴图清晰度排查](TROUBLESHOOTING.md#贴图清晰度排查)。位置设置见[移动、停靠和复位](INTERACTIONS.md#移动停靠和复位)。第一次使用从安装指南开始；旧版本请查看对应 Release 源码中的文档。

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

The plugin interface supports **en_US / zh_CN**. Version **3.14.3** loads single-atlas models and their textures in parallel. Sites can supply an optional low-resolution preview for eligible single-texture characters. The original PNG remains available as a fallback. No re-export, reimport or manual database changes are required for a normal upgrade. Download the [WordPress installation ZIP](https://github.com/wzf2000/wordpress-live2d-mascot/releases/download/v3.14.3/wordpress-live2d-mascot-3.14.3.zip) to install or upgrade while retaining settings and imported resources. Administrators obtain Core and models separately; installation packages contain neither. Start with [setup and licensing](DISTRIBUTION.md#administrator-setup), then see [interactions](INTERACTIONS.md#loading-and-recovery-english) or [physical-device sampling](DEVICE_SAMPLING.md).

## 项目入口

[项目首页](../README.md) · [下载 3.14.3](https://github.com/wzf2000/wordpress-live2d-mascot/releases/tag/v3.14.3) · [反馈问题](https://github.com/wzf2000/wordpress-live2d-mascot/issues)

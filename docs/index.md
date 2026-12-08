# 使用文档

**3.13.5** 将前台静态角色目录外置为带内容哈希的 JSON 文件以减小页面 HTML 体积，并在阅读章节和使用矮横屏书架时自动收起角色。位置设置见[移动、停靠和复位](INTERACTIONS.md#移动停靠和复位)。第一次使用从安装指南开始；旧版本请查看对应 Release 源码中的文档。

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

The plugin interface supports **en_US / zh_CN**. Version **3.13.5** externalizes the static mascot catalog into a content-hashed `uploads/wzf-mascot/catalog-*.json` file to reduce inline HTML size (with automatic inline fallback when uploads are read-only), while continuing to load the PageNest bookshelf first and hide the mascot and its controls while a chapter is open or the shelf is visible in landscape at a height of 782 CSS pixels or less. Your display preference applies again when you leave that view. For edge snapping, administrators choose the site default, and readers can select the default, edge snapping or free positioning for each character under **More → Position and size**. Specific texture errors and manual recovery remain available. Under **More → Quick interaction choices**, choose up to three existing presets for each character, save in this browser, cancel edits or restore the defaults. Other presets remain available in More. Loading cancellation, Restore natural state, draft previews, resource management and administrator-only diagnostics remain available. Download the [WordPress installation ZIP](https://github.com/wzf2000/wordpress-live2d-mascot/releases/download/v3.13.5/wordpress-live2d-mascot-3.13.5.zip) to install or upgrade while retaining settings and imported resources. Administrators obtain Core and models separately; installation packages contain neither. Start with [setup and licensing](DISTRIBUTION.md#administrator-setup), then see [interactions](INTERACTIONS.md#loading-and-recovery-english) or [physical-device sampling](DEVICE_SAMPLING.md).

## 项目入口

[项目首页](../README.md) · [下载 3.13.5](https://github.com/wzf2000/wordpress-live2d-mascot/releases/tag/v3.13.5) · [反馈问题](https://github.com/wzf2000/wordpress-live2d-mascot/issues)

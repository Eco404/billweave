# Changelog

本文件记录 BillWeave 各版本中面向用户的重要变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.1.0] - 2026-07-24

### Added

- 多账本共享记账、成员权限、多人付款、分摊、公摊、负值调整及退款支持。
- 草稿、票据附件、桌面端和移动端账单管理，以及可安装 PWA。
- 余额预览、转账建议、结算批次、相关账单和结算历史。
- superadmin、admin、user 平台权限组，用户管理与账号会话管理。
- 插件安装、升级、启用、停用、配置、WebUI 与持久化运行环境。
- 多票据解析提供方选择、异步解析任务及任务完成事件通知。
- OpenAI-compatible 模型网关、个人和共享提供商、插件授权及用量控制。
- 中英文界面与移动端独立交互布局。
- Alembic 数据库版本控制、旧数据库识别、迁移前备份和启动时自动升级。

### Security

- 模型提供商密钥支持加密保存，插件授权按用户和权限组控制。
- 会话采用 HttpOnly Cookie，并支持退出其他设备。

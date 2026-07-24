# 版本管理与发布

BillWeave 使用语义化版本，Git 标签使用 `vMAJOR.MINOR.PATCH` 格式。

## 版本来源

- 主程序唯一代码版本源：`backend/app/version.py`
- 前端包元数据：`frontend/package.json`、`frontend/package-lock.json`
- 数据库版本：Alembic revision；它与应用版本独立递增
- 插件兼容范围：插件自身 `plugin.json` 中的 `billweave_version`

数据库 revision 不应使用应用版本号命名。一个应用版本可以包含零个或多个数据库迁移，应用启动时会升级到代码所包含的最新 revision。

## 兼容性规则

- `PATCH`：兼容性修复，不主动改变公开插件接口或数据语义
- `MINOR`：向后兼容的新功能；在 `0.x` 阶段可能包含提前声明的插件 API 调整
- `MAJOR`：稳定阶段的不兼容 API、配置或行为变更

插件使用独立版本号。BillWeave 只允许上传同一插件的更高版本，插件作者必须准确维护 `billweave_version` 兼容范围。

## 发布清单

1. 更新 `backend/app/version.py`。
2. 同步 `frontend/package.json` 与 `frontend/package-lock.json` 的项目版本。
3. 将 `CHANGELOG.md` 的 Unreleased 内容归入带日期的新版本。
4. 运行 `python scripts/check_release.py`。
5. 运行 `pytest backend/tests` 和 `cd frontend && npm run build`。
6. 构建并实机验证 Docker 镜像及数据库自动迁移。
7. 提交发布改动，创建带注释标签：`git tag -a vX.Y.Z -m "BillWeave X.Y.Z"`。
8. 推送提交与标签，并使用相同标签创建 GitHub Release。

发布提交和标签应在验证完成后创建，不要给尚未通过测试的提交打正式标签。

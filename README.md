# BillWeave

BillWeave 是一个面向多人、多账本场景的共享记账与结算系统，同时提供桌面网页和适配手机操作的 PWA 界面。

> 当前版本为早期预览版。公开部署前请使用强随机密钥，并自行做好数据目录备份。

## 主要功能

- 多账本记账，支持 owner、manager、editor、viewer 四级账本权限
- 单付款人、多付款人、分摊、公摊、负分摊与退款项目
- 草稿、票据附件、按月账单列表、搜索与消费成员筛选
- 余额预览、转账建议、手动或周期结算、结算历史与撤销
- superadmin、admin、user 平台权限组及用户管理
- 桌面网页与移动端 PWA，移动端提供独立的页面结构和触控交互
- 可安装插件系统，同一能力可由多个插件提供并由用户选择
- OpenAI-compatible 模型提供商、用户与管理员授权、用量限制
- Alembic 数据库版本控制，启动时自动备份并升级旧数据库

票据解析不是 BillWeave 核心镜像的内置能力，需要单独安装解析插件：

- `billweave_plugin_local_receipt_parser`：PDF 文本、Tesseract OCR 与本地规则解析
- `billweave_plugin_llm_receipt_parser`：通过 BillWeave 模型网关调用 LLM 解析

## 技术栈

- 后端：Python 3.13、FastAPI、SQLAlchemy 2、Alembic、APScheduler、SQLite
- 前端：React 18、TypeScript、Vite、Ant Design、TanStack Query
- 部署：多阶段 Docker 镜像；本地文件系统持久化数据库、附件和插件数据

## Docker 部署

### 1. 准备配置

```bash
cp .env.example .env
```

至少应修改以下项目：

```dotenv
BILLWEAVE_SECRET_KEY=<用于会话签名的强随机字符串>
BILLWEAVE_ENCRYPTION_KEY=<用于加密模型密钥的 Fernet key>
```

可以用下面的命令生成 Fernet key：

```bash
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

`BILLWEAVE_ENCRYPTION_KEY` 一旦用于保存模型密钥就必须长期保留；丢失或更换后，已有密钥将无法解密。

### 2. 构建并启动

```bash
docker compose up -d --build
```

打开 `http://localhost:8000`，首次启动时创建唯一的 superadmin 账户。

也可以只构建镜像：

```bash
docker build -t billweave:0.1.0 .
```

### 3. 持久化目录

默认 Compose 配置会挂载以下目录：

| 宿主机目录 | 容器目录 | 内容 |
| --- | --- | --- |
| `data/` | `/app/data` | SQLite 数据库及迁移前备份 |
| `storage/` | `/app/storage` | 票据附件 |
| `plugins/` | `/app/plugins` | 已安装插件代码 |
| `plugin_data/` | `/app/plugin_data` | 插件数据及持久化运行环境 |
| `config/` | `/app/config` | 插件配置 |

升级或重建容器前应同时备份这些目录和 `.env`。不要把这些运行数据提交到 Git 或打进镜像。

## 插件安装

1. 在插件仓库运行 `python scripts/build_plugin.py`。
2. 使用 superadmin 进入“系统设置 > 插件管理”。
3. 上传 `dist/` 中生成的 ZIP，然后手动启用插件。
4. 上传相同插件的更高版本会执行升级；相同或更低版本会被拒绝。

插件以受信任的 Python 代码在 BillWeave 后端进程中运行，拥有与主程序相同的文件和进程权限。只安装来源可信且经过检查的插件。完整接口说明见 [插件系统文档](docs/plugin-system.md)。

## 本地开发

后端：

```bash
python -m venv .venv
source .venv/bin/activate  # Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
uvicorn backend.app.main:app --reload
```

前端：

```bash
cd frontend
npm ci
npm run dev
```

开发服务器默认位于 `http://localhost:5173`，并将 `/api` 转发到 `http://localhost:8000`。

## 测试与构建

```bash
pytest backend/tests
python scripts/check_release.py
cd frontend && npm run build
```

## 数据库升级

应用启动时会在 API 和后台任务运行前执行 Alembic 迁移。SQLite 数据库升级前会在数据库同级的 `backups/` 目录创建一致性备份；未知结构、未知版本、比程序更新的数据库或备份失败都会阻止启动，不会猜测性修改数据。

手动执行升级：

```bash
python -m backend.app.core.migrations
```

开发新迁移：

```bash
alembic revision --autogenerate -m "describe the schema change"
pytest backend/tests
```

自动生成的迁移必须人工检查。更多说明见 [迁移文档](backend/migrations/README)。

## 版本与发布

BillWeave 使用 [语义化版本](https://semver.org/lang/zh-CN/)。主程序版本的唯一代码来源是 `backend/app/version.py`；`frontend/package.json` 和 `frontend/package-lock.json` 必须保持同步。发布前运行 `python scripts/check_release.py`，并在 [CHANGELOG.md](CHANGELOG.md) 中记录面向用户的变更。

当前处于 `0.x` 阶段，插件 API 和数据库结构仍可能发生不兼容变更。详细发布步骤见 [版本管理说明](docs/versioning.md)。

## 安全说明

- 不要在公网部署时继续使用默认 `BILLWEAVE_SECRET_KEY`。
- 建议通过 HTTPS 反向代理提供服务；生产模式的会话 Cookie 会启用 `Secure`。
- 模型提供商密钥属于敏感数据，必须配置稳定的 `BILLWEAVE_ENCRYPTION_KEY`。
- 插件不是沙箱，请把插件 ZIP 视为服务端可执行代码。
- 票据可能包含个人与支付信息。使用外部模型前应确认服务商的数据处理政策。

## Changelog

发布记录见 [CHANGELOG.md](CHANGELOG.md)。

## License

本仓库尚未添加开源许可证。在许可证确定前，源码默认不授予复制、修改或再分发权利。

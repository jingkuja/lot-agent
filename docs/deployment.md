# Lot Agent 单机部署

桌面版和源码开发环境都可直接使用本机 SQLite。需要用容器运行 Web 界面时，可选用本仓库的 [Docker Compose 配置](../docker-compose.yml)。它只启动两个服务。

| 服务 | 职责 | 持久化 |
| --- | --- | --- |
| [server](../Dockerfile) | Node.js 22.23.4 运行 Hono API、Agent 和后台任务，启动时迁移 SQLite | `app_data` 命名卷挂载到 `/app/data` |
| [web](../Dockerfile.web) | Nginx 提供 Web 静态文件，并代理 API、文件和 SSE 流 | 无 |

**旧版升级请先看[旧版数据](#旧版数据)**。首次启动 SQLite 会创建独立的数据库，不会从旧数据库导入聊天记录、凭据和任务。

## 首次启动

在仓库根目录运行以下命令。需要 Docker Engine 和 Docker Compose 插件，首次构建需要联网下载依赖。

```sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

两个服务显示 `healthy` 后，打开 [http://127.0.0.1](http://127.0.0.1)，在「模型设置」中配置供应商和默认模型。可用 `curl -fsS http://127.0.0.1/healthz` 检查 Web 服务，使用 `curl -fsS http://127.0.0.1/api/public/product` 检查代理和 API。

容器内 `LOT_HOST=0.0.0.0` 让 Nginx 能够连接 API。宿主机只发布 Web 端口到 `127.0.0.1`。这是没有账号登录的个人工作台，请勿将入口暴露到局域网或公网。Nginx 对 API 与文件请求检查本地主机名和浏览器来源。访问远程机器上的个人实例时可使用 SSH 转发，例如 `ssh -L 8080:127.0.0.1:80 user@host`，再打开 [http://127.0.0.1:8080](http://127.0.0.1:8080)。

## 可选配置

不创建 `.env` 也可以启动。需要调整配置时，参考 [deploy/.env.example](../deploy/.env.example) 编辑根目录的 `.env`，保留已有密钥。修改后运行 `docker compose up -d`。

- `WEB_PORT` 默认为 `80`。端口冲突时可设为 `8080`，使用 `http://127.0.0.1:8080` 访问。
- `SECRET_MASTER_KEY` 留空时，首次启动会生成 `/app/data/.master-key`。也可在首次启动前自行配置 32 字节主密钥，例如使用 `openssl rand -hex 32` 生成，之后保持不变。切换密钥不会重新加密已存凭据。
- 模型优先在界面中设置。容器内的 `127.0.0.1` 指容器本身。若使用宿主机模型服务，请配置容器可达的地址，并通过 `MODEL_ALLOWED_PRIVATE_HOSTS` 明确允许可信主机。
- `PUBLIC_BASE_URL` 默认留空。需要由供应商下载素材时，请单独规划受控的素材访问方式，宿主机回环地址无法供远端供应商访问。

不要把 `.env`、主密钥、数据库或上传文件加入 Git。查看部署参数时用 `docker compose config --quiet`，完整渲染的配置可能包含密钥。

## 数据和备份

`app_data` 保存 `agent.db`、自动生成的 `.master-key`、上传文件、生成结果、文档和调用回执。单个目录只允许一个服务进程使用，勿扩容 `server` 或让其他实例同时打开同一份数据库。升级和恢复时保持 Compose 项目名一致，切换项目名会指向其他命名卷。

备份前等正在执行的任务结束。先停止服务，再复制整个数据目录，包含隐藏文件与可能存在的 SQLite 日志。以下命令将备份保存到宿主机的独立目录。

```sh
umask 077
backup="$(mktemp -d "$HOME/lot-agent-backup.XXXXXXXX")"
docker compose stop
docker compose cp server:/app/data/. "$backup/"
docker compose start
printf '%s\n' "$backup"
```

确认备份含 `agent.db` 和原主密钥。手工设置的 `SECRET_MASTER_KEY` 需单独保管。将备份放在受控的加密存储中。

恢复时先使用独立项目名和空卷验证。保持服务停止，将备份目录完整恢复到卷内，确保容器用户 `node` 可读写，使用原密钥和兼容的应用镜像。恢复前核对备份后已经提交的付费请求，避免启动过期的待执行任务。结果未知的写入应先在供应商处确认。

## 旧版数据

旧版 PostgreSQL 和 Redis 的 `pg_data`、`redis_data` 命名卷不再被当前 Compose 挂载。旧版 `app_data` 中的文件仍在，单靠文件无法重建会话索引和调用记录。

1. 使用旧版配置核对在途任务，等待完成，备份原数据库、各命名卷、密钥和版本信息。使用旧版 Compose 停止旧服务，确保旧的后台任务进程也已停止。
2. 保留旧卷和原配置。不要执行 `docker compose down -v` 或删除旧卷。新旧版本需要完全隔离时，给新版指定单独的 Compose 项目名，例如 `docker compose -p lot-agent-local up -d --build`，后续命令也使用同一个 `-p` 参数。
3. 在新的工作台确认模型设置、会话和任务行为。需要查阅旧数据时，请使用保留的旧版本和配套备份。新版本不会自动搬迁原有 PostgreSQL 数据，也不会消费旧队列。

## 日常运维

```sh
docker compose logs --tail=100 server web
docker compose stop
docker compose start
docker compose up -d --build
```

升级前备份数据。回退镜像不会撤销 SQLite 迁移，回退前应先确认数据库兼容。若使用[盒子 OTA](../deploy/ota/update.md)，首次切换时还需一并更新基础编排、覆盖文件、启动单元和更新脚本。

| 现象 | 排查方法 |
| --- | --- |
| API 无法启动 | 检查 `docker compose logs server`，确认卷可写、空间充足，且没有其他实例占用数据库 |
| 提示主密钥缺失 | 恢复原来的 `.master-key` 或 `SECRET_MASTER_KEY`，保留现有数据库 |
| 页面返回 403 | 检查是否使用 `127.0.0.1` 或 `localhost`，浏览器请求必须与页面同源 |
| 页面能打开，但无法聊天 | 先检查 `/api/public/product`，再确认默认模型与供应商连接测试结果 |
| 升级后看不到历史记录 | 核对 Compose 项目名和 `app_data` 卷。如从旧版升级，请查看上面的旧版数据说明 |

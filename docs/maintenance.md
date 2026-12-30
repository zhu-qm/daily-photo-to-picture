# 日常入画维护手册

以下操作适用于 Windows 本机的 Git 版本。使用源码压缩包或 Docker 的更新方式见文末。

## 先做一次验收

1. 在平时使用的浏览器和用户配置中打开 [本机工作室](http://127.0.0.1:8766/)，按 Ctrl+F5 刷新。不要清除站点数据。先把分析和绘制方式都选成本地。
2. 使用一张左上角或右上角有独立主体的照片，选择「自然风光」。检查海报中的主体和支撑物是否完整，再用一张宠物照片检查眼睛与前爪。
3. 调整题字、取景和插画大小，点「保存到画廊」。刷新后从画廊重开，检查上下半幅与题字。完成后下载重要作品。
4. 需要实际测试云端时，先设调用次数和预算，选择允许上传的照片。用一次「用 OpenAI 重绘原照和插画 · 2 次」核对画廊中的画作与海报。也可以只对已有画作选择「用 OpenAI 重新画插画」，只请求一次。两条路径都会自动保存成功生成的海报。稍后手动改动题字或取景，应再点「保存到画廊」。

## 保存在哪里

| 内容 | 保存位置 | 如何备份 |
| --- | --- | --- |
| 可编辑的画作、插画、照片副本、题字和取景 | 当前站点的浏览器 IndexedDB | 保留原浏览器配置和站点数据。重要作品另行下载 PNG，原始照片自行保留 |
| 模型和预算配置 | 项目目录下的 `.env` | 单独保存在受保护的位置，不提交 Git |
| 每日用量和短期预留 | 默认 `data/private/usage.sqlite3`，也可配置 `STUDIO_DATA` | 停止服务后备份对应目录。Docker 使用 `usage` 卷 |
| 源码及公开样片 | Git 仓库或源码压缩包 | 更新前记下提交号，保留可用版本 |

**源码包和用量数据库都不含个人画廊。** 下载的 PNG 是扁平成品，无法还原可编辑图层。当前没有跨浏览器的画廊导入功能。换浏览器、切换配置、改端口，或把 `127.0.0.1` 改成 `localhost`，都可能看到空画廊。先切回原来的地址和浏览器检查。

## 日常启动与更新

已安装依赖且未改代码时，在项目目录运行最后一行即可启动。

```powershell
Set-Location -LiteralPath 'D:\daily-photo-to-paintings'
.\.venv\Scripts\python.exe -m uvicorn server.main:app --host 127.0.0.1 --port 8766
```

修改 `.env` 后重启后端。前台服务在其终端按 Ctrl+C 停止。后台服务先确认当前工作已保存、没有正在生成的作品，再核对进程。

```powershell
$listener = Get-NetTCPConnection -LocalPort 8766 -State Listen
Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)" |
  Select-Object ProcessId, ExecutablePath, CommandLine
```

只在确认是本项目的 `uvicorn server.main:app` 后停止对应进程。不要批量关闭所有 Python 进程。端口上已有工作室时，直接打开页面即可。

更新 Git 版本时，先导出要保留的成品，备份配置，停止本机工作室。检查所在分支、改动及当前版本。

```powershell
Set-Location -LiteralPath 'D:\daily-photo-to-paintings'
git status --short --branch
git rev-parse --short HEAD
```

在 `main` 且没有未保存的代码改动时，执行下列命令。若 Git 报分支分叉或本地修改冲突，先保留自己的改动并处理差异。避免强制覆盖。

```powershell
git pull --ff-only origin main
if ($LASTEXITCODE -ne 0) { throw '更新未完成，请检查 Git 提示' }
.\Start-Studio.ps1
```

启动脚本会联网安装锁定的依赖、构建前端并运行服务。仅改前端时执行 `npm.cmd run build`，完成后刷新页面。只改 Python 代码时重启服务。前后端接口一起更新时，两步都要做。

## 费用与故障排查

- `DAILY_CALL_LIMIT` 是每家服务商的每日总次数，包括分析和绘图。设为 0 时不限次数。初次体验可以先用本地分析，按预期绘图次数设上限。
- `OPENAI_DAILY_BUDGET` 启用后，同时填写 `OPENAI_VISION_ESTIMATE` 和 `OPENAI_IMAGE_ESTIMATE` 两个正数。按自己的账单填写，单位为美元。DeepSeek 用对应的 `DEEPSEEK_` 变量，单位为人民币。
- 双步绘图会先在服务端检查两次额度与估算费用。通过后先计第一步，将第二步额度预留给当前任务。额度不足会在第一次模型请求前停止。站点检查依赖本机用量和填写的估价，无法预知服务商余额、故障或最终扣费。
- 第一步失败或浏览器无法保存画作时，不再发出第二次绘图请求。未使用的预留会释放。若浏览器异常关闭，预留最长保留 15 分钟。已向模型发出的尝试仍计数。
- 插画失败时，原海报不变。打开画廊里第一步保存的新画作，点「用这幅画做海报」，只重画插画即可。若插画已生成但画廊保存失败，检查自动下载的插画，在离开页面前导出海报或重试保存。
- 旧版本地插画会在重开草稿时按新算法提炼。旧记录不被覆盖，满意后另存即可。云端插画沿用已有文件。过去从未写入画廊且已随页面关闭而丢失的结果无法补回。

## 更新后自检

在工作室运行时，另开一个 PowerShell 终端，进入项目目录。依次执行，某一步失败时先看该步的报错。

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests
npm.cmd run typecheck
npm.cmd run test:ui
node tests/style-audit.mjs
```

浏览器测试使用隔离的浏览器配置及模拟云端响应，验证保存、恢复、上限、导出等行为。风格检查只走本地流程，结果位于 `.cache/audit`。可用 `CHROME_PATH` 指定浏览器，`STUDIO_URL` 指定服务地址。测试完成后仍应抽查几张真实照片，尤其是小主体、侧脸、强逆光和复杂建筑。

如果更新后发现问题，可用 `git worktree add --detach ..\studio-check 之前记下的提交号` 在独立目录检查旧版。先停止现有服务，再从旧版目录启动。不要同时运行两套付费配置。测试旧版时先用本地模式。

## 其他安装方式

- **源码包**解压到新目录，保留旧目录。停服务后按需复制自己的 `.env` 与用量目录，运行新目录的启动脚本，保持原访问地址。无需复制 `node_modules`、`.next` 或 `.venv`。
- **Docker Compose**在原项目目录更新源码后运行 `docker compose up --build -d`。保留原项目名和用量卷。用 `docker compose logs -f` 检查启动情况。

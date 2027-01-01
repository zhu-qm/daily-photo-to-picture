# 日常入画 · 项目交接

同步轮次 2027-01-01-01

## 现在从哪里继续

**当前功能基线**为 [3ae2884](https://github.com/zhu-qm/daily-photo-to-picture/commit/3ae28847d78e5e1bc22508f710a3dabb4948e8c5)（2027-01-01），已交付按画家选原作与笔法还原。本轮在该基线上将四份交接文档纳入仓库和源码 ZIP，应用代码未变。重开时用实际 Git 状态校正这份快照。通过源码包接手时，可用 ZIP 文件注释中的提交号核对版本。

- **笔法功能已完成**，交接时没有未提交的功能代码。下一项建议是[按画家区分造型和取舍](ROADMAP.md)，还未实施。用户若另有任务，以新任务为准。
- 先读[项目约定](AGENTS.md)、[最近变更](CHANGELOG.md)和[下一步](ROADMAP.md)，按需查下方代码入口。交接不依赖旧对话或私人附件。
- 可先看[六位画家同图对照](docs/artist-studies.jpg)和[选画界面](docs/artist-picker.png)。在「艺术转绘」选湖光山色，分析和绘制均设为本地，保持智能匹配、强度 60、主体保真度 75。在「按画家选」中分别用梵高《有柏树的麦田》和塞尚《圣维克多山》绘制，点「对比版本」检查山体、天空、建筑边线与水面。

## 产品决策

这是个人自部署、接入自己模型密钥的开源工作室，服务日常风景、街景、人像、宠物、美食、建筑和静物。允许无密钥本地使用。审美偏好安静、温暖、有出版物的留白。界面默认暖白画廊，可换松墨书房、印象派。切换主题不得影响作品或导出。

| 环节 | 已确定的行为和原因 |
| --- | --- |
| 转绘 | 每次重画从原照起稿。保留主体、动作和空间关系，按媒材重新取舍细节。用户曾否决只改色、蒙版加纹理以及单列油画按钮。 |
| 画风 | 11 种手选为印象派、中式水墨、文艺复兴、巴洛克、浮世绘、包豪斯、几何抽象、复古未来、厚涂油画、水彩、钢笔速写。自动匹配另含后印象派、现代艺术。包豪斯是画风，界面主题中已换为印象派。 |
| 原作 | 自动从 200 幅中推荐至多三幅，侧重内容、构图、意境。题材不足标为局部。指定画风限制候选，厚涂只取兼容油画，复古未来暂无馆藏。手选优先，可恢复智能匹配、查看原作和画家。 |
| 生活海报 | 以最新的上下分幅需求为准。竖版 3∶4，上下各占 50%。上半幅原照轻调色，下半幅由已完成画作重组为小而居中的插画，保留米白纸感。手绘的不规则只作用于合适的边缘。猫眼、前爪、支撑物和远处小船不可被随意删掉。 |
| 题字 | 中、英、法、日共 22 条有出处的选段。匹配不足可扩大意境范围，允许无字。自动题字不超过 10 字，至多两行。用户自填优先，当前每行最多 32 字。文案与照片及插画协调。 |
| 成品保护 | 改设置只影响下一次生成。成画与海报可有多个版本。云端重绘可能改变位置，原照选区不能直接移植到新画上。画廊保留实际参数和已完成图片。 |

## 从一张照片追到成品

前端为 Next.js 静态导出、React、TypeScript 和 Canvas，FastAPI 同源提供页面与接口。工作台状态集中在 [page.tsx](app/page.tsx)，接口入口在 [main.py](server/main.py)。

| 任务 | 优先查看 |
| --- | --- |
| 上传与分析 | [studio.ts](app/studio.ts) 整理 JPEG 工作副本，[creation.ts](app/creation.ts) 请求 `/api/analyze`。先本地分析，按照片和服务商分别保留结果。切换设置不会直接发起付费分析。 |
| 匹配与选诗 | [scenes.py](server/scenes.py) 用 MobileNet V2 初判，[semantic.py](server/semantic.py) 用 SigLIP 2 比较内容和修正题材。[matching.py](server/matching.py) 的 `rank` 和 `shortlist` 负责基础排序、构图和意境备选。[poems.py](server/poems.py) 管诗库。[references.tsx](app/references.tsx) 展示候选与手选。 |
| 画家笔法 | [catalog.py](server/catalog.py) 装配作者、作品与特征。[brushwork.py](server/brushwork.py) 的 `SCHOOLS` 按画法和作者键选择 `METHODS`，`profile` 用细节比例和局部方向一致性微调笔宽、间距和长度。74 个作者条目含合作署名及画室，95 种作者与媒材组合共用 33 种基础笔法。新增馆藏需核对[来源](SOURCES.md)、[索引](server/index_art.py)和兼容性。 |
| 本地绘制 | [composition.ts](app/composition.ts) 组织色面和方向，[brushwork.ts](app/brushwork.ts) 的 `bearing` 控制笔势，[pigment.ts](app/pigment.ts) 的 `study` 负责绘制，[drawing.ts](app/drawing.ts) 处理钢笔与版画。[focus.tsx](app/focus.tsx) 框选主体，[feedback.tsx](app/feedback.tsx) 管反馈和版本对照。 |
| 云端与导出素材 | [providers.py](server/providers.py) 接两家服务。DeepSeek 返回结构化画法建议，浏览器本地出图。OpenAI 返回完整画作。[painting.py](server/painting.py) 构造整幅、插画和素材包指令并做近似副本检查。已停用千问，旧标识只用于兼容历史数据。 |
| 海报 | [vignette.ts](app/vignette.ts) 从成画提炼插画，[render.ts](app/render.ts) 绘纸张、题字和版式。直接进海报先做本地底稿。云端插画只接收成画图片和画法指令。导出 PNG 为 1200 × 1600 或 2250 × 3000。 |
| 保存与额度 | [studio.ts](app/studio.ts) 串行保存草稿和版本，[backup.ts](app/backup.ts) 校验及合并 ZIP。`server/main.py` 管次数、费用估计和预留。双步绘图先预检、先保存画作，再生成插画。第二步失败保留首幅，可单独重画插画。 |

## 本机运行与交付

- 本机目录为 `D:\daily-photo-to-paintings`，远端仓库为 [zhu-qm/daily-photo-to-picture](https://github.com/zhu-qm/daily-photo-to-picture)。两者名称有差异，先确认工作目录。
- Windows 参考环境为 Node.js 24、Python 3.14。首次运行 `.\Start-Studio.ps1` 会安装依赖、构建并启动。已有服务时先打开 [127.0.0.1:8766](http://127.0.0.1:8766/)。已安装且已构建时，仅在服务未启动时运行下方命令。前端改动后先执行 `npm.cmd run build`，Python 或配置改动后重启本项目服务。

```powershell
.\.venv\Scripts\python.exe -m uvicorn server.main:app --host 127.0.0.1 --port 8766
```

- Docker、环境变量和密钥配置见 [README](README.md)。现有环境保留本机 `.env`。默认用量库为 `data/private/usage.sqlite3`。模型费用预检依赖本站估价，无法确定供应商的实时余额。
- 画廊存在当前浏览器当前站点的 IndexedDB。更换端口、浏览器或域名可能看到空画廊。更新前可导出画廊 ZIP。源码包、画廊备份、重绘素材三者用途不同，详见[维护手册](docs/maintenance.md)。
- 历史交付习惯为本地预览、`daily-photo-to-picture-source.zip` 和 GitHub。仅按当次授权操作。源码包应含本轮四份文档、模型、公开馆藏及测试，排除私有数据和密钥。若用 `git archive`，先确认文档已纳入目标提交。交付时分别报告本机、打包与远端状态。

## 证据和未验证边界

| 证据 | 已知结果 |
| --- | --- |
| [笔法对照](docs/brushwork.md) | `3ae2884` 开发轮报告 48 项后端测试、77 次本地转绘、11 组同画法笔法对照通过，含选画、海报、画廊及恢复验证。固定照片、配色、种子后能测出笔法差异。水彩差异较细微。 |
| [匹配评测](docs/matching.md) | `54aa0a6` 的 60 张浏览器回归照片首选同题材 57 张、前三命中 58 张、同组画家重复 1 次。另取 24 张首选命中 23 张。夜景、山水和弱线索仍有误判。 |
| [风格检查](docs/style-audit.md)与[验证方案](docs/verification.md) | 本地画笔为算法模拟，复杂街景排线仍可能有滤镜感。像素变化只能验证参数生效。云端使用模拟响应验证协议，实际美感、速度和账单未实测。 |

以上归属于标明的开发轮。本次建立交接文档仅核对记录、文件及检查流程。后续变更按影响选测，分别记录实际结果。复测匹配时留意[评测脚本](tests/evaluate_matching.py)读取的是 `docs/semantic-results.csv`，维护手册里提到的 `docs/matching-results.csv` 属于更早的历史对照。两个文件都应保留。

```powershell
.\.venv\Scripts\python.exe -X utf8 -m unittest discover -s tests
npm.cmd run typecheck
npm.cmd run build
.\.venv\Scripts\python.exe -X utf8 tests/evaluate_matching.py --split test
# 用最新构建启动工作室后，在另一终端按需执行
npm.cmd run test:ui
node tests/brushwork.mjs
node tests/style-audit.mjs
```

## 四文档检查

开发收尾时先按 [AGENTS.md](AGENTS.md) 更新，再在项目根目录运行此段 PowerShell。核对四份文档是否齐全、轮次是否一致、日志顶部是否为本轮。最后人工对照实际改动、测试结果和下一步，避免仅改编号。

```powershell
$files = 'AGENTS.md', 'PROJECT_HANDOFF.md', 'CHANGELOG.md', 'ROADMAP.md'
$rounds = foreach ($file in $files) {
    $body = Get-Content -LiteralPath $file -Raw -Encoding utf8 -ErrorAction Stop
    $hits = [regex]::Matches($body, '(?m)^同步轮次 (\d{4}-\d{2}-\d{2}-\d{2,})\r?$')
    if ($hits.Count -ne 1) { throw "$file 缺少唯一的同步轮次" }
    $hits[0].Groups[1].Value
}
if (@($rounds | Sort-Object -Unique).Count -ne 1) { throw '四份文档的轮次不一致' }
$latest = Get-Content -LiteralPath 'CHANGELOG.md' -Encoding utf8 |
    Where-Object { $_ -like '## *' } | Select-Object -First 1
if ($latest -notlike "## $($rounds[0]) · *") { throw '缺少本轮更新日志' }
Write-Output "四份文档已对齐 $($rounds[0])"
```

## 给新会话的第一条消息

> 请接手日常入画。先按根目录 AGENTS.md 读取交接、最新变更和路线图，核对当前代码及未提交改动。用中文概括实际进度、验证边界和优先任务，再处理我本条消息中指定的工作。如果只要求交接，先做只读检查。每轮开发结束主动同步四份文档。

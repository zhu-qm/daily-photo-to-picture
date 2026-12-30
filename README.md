# 日常入画 · Daily Photo to Picture

一个可以自己部署的个人照片艺术工作室。给一张照片寻找相近的馆藏名画，用它的用笔和光色重新作画。还可以把摄影和插画放进同一张生活海报，配一句原诗或自己的题字。

![暖白画廊首页](docs/home.png)

## 先试一张照片

打开[本机工作室](http://127.0.0.1:8766)，上传照片或选择「湖光山色」示例。在「转绘风格」里选「智能匹配」，也可以直接点选 11 种风格中的一种。完成后点「对比原照」拖动滑杆，或点击原作查看画家和笔法。换风格时始终重新读取原照。

可选印象派、中式水墨、文艺复兴、巴洛克、浮世绘、包豪斯、几何抽象、复古未来、厚涂油画、水彩和钢笔速写。下图是用同一张照片逐次导出的本地习作。

![湖景原照与十一种风格的本地绘制结果](docs/styles.jpg)

[逐风格自查与修改前后对照](docs/style-audit.md)涵盖 11 种可选画风和自动匹配中的后印象派、现代艺术。每种都检查了转绘和海报插画。可直接查看[城市](docs/audit-street.jpg)、[湖景](docs/audit-lake.jpg)、[猫](docs/audit-cat.jpg)。

**希望画家根据现场重新取舍和造型时，选择「OpenAI 整幅重绘」。** 本地画笔及 DeepSeek 指导的习作适合预览构图、用色和笔触。浏览器先合并相邻色块，再以不同笔势或版画形状起稿。它保留较多原有构图，部分场景仍会有滤镜感。

| 绘制方式 | 适用需求 | 照片如何变成画 |
| --- | --- | --- |
| OpenAI 整幅重绘 | 让图像模型按流派和参考原作重新取舍细节 | 模型接收原照、可用的参考画与创作指令，直接返回完整画作。构图与细节可能变化 |
| 本地画笔 · 预览 | 无密钥即可体验 | 浏览器从照片提取明暗、轮廓和色彩，根据画法在独立画布上重新绘制 |
| DeepSeek 指导 · 本地预览 | 希望模型辅助配色与运笔 | 视觉模型读取照片和可用参考画，返回调色板、混合强度、笔触大小和方向，浏览器完成习作 |

没有出图 API 时，可点「下载重绘素材」。解压后按编号把 `01-photo.jpg` 和可用的 `02-reference.jpg` 交给支持参考图的绘图工具，再粘贴 `prompt.txt`。压缩包由个人站点在内存里生成，使用当前匹配结果，不触发云端分析或重绘。包中含照片副本，请自行保管。

- **画面分析**可独立选择本地、DeepSeek 或 OpenAI。个人站点的本地分析提取分区色彩、明暗与纹理。为改善内容匹配，可以手选照片题材或使用云端识别。
- **整幅重绘**请配置 `OPENAI_API_KEY`，重启后端，在「绘制方式」选「OpenAI 整幅重绘」。可配合本地或 DeepSeek 分析。调用前请确认照片可以交给所选服务。如果返回图和照片在两个尺度下的纹理几乎完全相同，工作室会提示可能只调了色并保留上一版，不自动重试。服务商仍可能计费。此检查可能漏判或误判，无法衡量艺术质量。
- **名画库**内置 42 幅有明确来源的开放馆藏图。自动模式在全库内比较，手选画风时限定范围。复古未来暂时仅使用流派说明。匹配详情标出局部相似的情况。切换画风始终从原照生成。厚涂油画从印象派和后印象派油画中匹配。钢笔速写借鉴历史笔墨作品的线条组织，实际原作的材料详见馆方记录。
- **诗歌库**包含中文、英语、法语和日语共 22 条有出处的选段。可以切换自动题字的语种，在工作室查看原文和来源。
- **三个主题**为暖白画廊、松墨书房和印象派。主题不改变成品、匹配记录和导出结果。

## 一张生活海报

![湖景、猫与花卉的三张生活海报](docs/posters.jpg)

完成转绘后，选「用这幅画做海报」。也可以直接在「生活海报」上传一张照片，工作室会先绘制本地习作。两种入口都复用当前作品，切换页面不自动调用付费服务。想改变画风，回到艺术转绘，选风格并完成重画后再制作海报。

- **上半幅**只对原照微调亮度、对比度和饱和度。默认保留全幅构图，比例不同的照片在边缘留出暖色衬底。选「铺满并调整取景」后可以拖动照片。
- **下半幅**以转绘成品为底稿，保留完整轮廓、面部明暗、眼神与动作。近景保留主体下方的支撑面，纸张与背景交界处用干笔轻轻收边。插画以画作的明暗和颜色重新组织色面。仅在本地习作与原照对齐时，使用低分辨率原照保护外轮廓。云端整幅绘画可能改变构图，只依据画作提炼插图。遇到轮廓不清的画面，会多保留一些周围场景。可[查看猫的插画海报](docs/cat-poster.jpg)。
- **题字**默认选用与画面匹配的诗句片段或篇名，最多 10 个字符。匹配较弱或画面适合留白时可省略。自填文字优先，最多两行，每行最多 32 个字符。清空可恢复自动选择，也可选「无字版」。出处只显示在工作室。
- **保存与导出**将转绘作品、插画、题字和取景一起保存在本机画廊。导出 PNG 可选 2250 × 3000 或 1200 × 1600 像素，上下两区始终等高。打开旧版本地海报时，浏览器在新草稿中从保存的画作重新提炼插画。题字、取景与旧记录保留，已有云端插画继续使用保存的成品。

配置 OpenAI 后，海报页有两种手动生成方式。已有满意的画作时，点「用 OpenAI 重新画插画」，只发送这幅画，计费一次。当前为本地习作时，也可以选择「用 OpenAI 重绘原照和插画 · 2 次」。第一步发送照片和可用的参考画，将新画作保存到本地画廊。第二步只发送新画作，由模型重新设计小插画。第二步失败会保留当前海报，可以从画廊打开新画作，单独生成插画。两步分别计费，不自动重试。浏览器始终负责上半幅照片、纸张与文字。

## 启动方式

可以直接解压源码包，或通过 Git 下载项目。

```sh
git clone https://github.com/zhu-qm/daily-photo-to-picture.git
cd daily-photo-to-picture
```

### Windows 本机

安装 Node.js 24 和 Python 3.14，解压源码，进入包含本文件的项目目录。首次准备会联网安装 npm、pip 依赖。PowerShell 中运行以下命令。

```powershell
.\Start-Studio.ps1
```

手动安装或本机执行策略限制脚本时，使用下列命令。已完成安装和构建后，再次启动只需最后一行。关闭前台服务按 Ctrl+C。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm.cmd ci
npm.cmd run build
.\.venv\Scripts\python.exe -m uvicorn server.main:app --host 127.0.0.1 --port 8766
```

### macOS 或 Linux

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci
npm run build
.venv/bin/python -m uvicorn server.main:app --host 127.0.0.1 --port 8766
```

### Docker Compose

使用支持可选 env_file 的 Docker Compose。首次启动需下载基础镜像和依赖。项目默认仅向宿主机的 127.0.0.1 开放 8766 端口。

```sh
docker compose up --build -d
docker compose logs -f
docker compose down
```

平时启动用第一行。第二行查看日志，第三行停止服务。修改模型配置后运行 `docker compose up -d --force-recreate`。如部署在私有服务器上，优先用 SSH 转发访问本机端口。站点没有账号和多人鉴权，请勿直接暴露到公网。如使用自己的反向代理，限制访问者并保留 Host 请求头，使用 STUDIO_HOSTS 设置允许的主机名，多个名称以英文逗号分隔。

## 接入自己的 API Key

1. 如果项目里还没有 `.env`，复制 `.env.example` 为 `.env`。保留原有配置文件，切勿提交密钥、包含密钥的截图或网络记录。
2. 使用 DeepSeek 时只需在 `.env` 的 `DEEPSEEK_API_KEY=` 后填写自己的 [DeepSeek API Key](https://platform.deepseek.com/api_keys)。保留 `DEEPSEEK_MODEL=deepseek-flash`。也可以单独或同时配置 `OPENAI_API_KEY`。旧版其他服务的密钥不会用于 DeepSeek。
3. 重启服务，刷新浏览器，在右上角齿轮中选择分析、转绘模型。已配置只表示服务读到了密钥。密钥权限和模型可用性会在实际调用时确认。
4. 只用 DeepSeek 时，把「画面分析」和「艺术转绘」均设为 DeepSeek。上传先在个人站点分析光色。初次点击「DeepSeek 指导习作」会先请求一次场景分析，再请求一次画法建议。使用已分析的照片改换画风，通常只新增一次画法请求。若只想用模型匹配诗句，可在海报页单独点选分析。失效的旧服务选项回到本地模式，请在设置中重新选择。模型失败不会自动请求其他服务商。

| 服务 | 默认分析模型 | 转绘方式 | 转绘请求 |
| --- | --- | --- | --- |
| DeepSeek | deepseek-flash | 模型提供画法，浏览器输出 PNG | [图像理解](https://api-docs.deepseek.com/zh-cn/guides/vision/)和 [JSON 输出](https://api-docs.deepseek.com/zh-cn/guides/json_mode/)，使用 `POST https://api.deepseek.com/chat/completions` |
| OpenAI | gpt-5-mini | gpt-image-2 直接出图 | [图像编辑](https://developers.openai.com/api/docs/guides/image-generation)，multipart 格式 |

转绘时第一张图是照片，有对应馆藏时第二张图是该幅原作。DeepSeek 只返回调色板、混合强度、笔触大小和方向。后端先校验参数，浏览器再将它们用于原照，保留原有轮廓。使用此方式无需 OpenAI 密钥。需要全云端重绘时可选 DeepSeek 做分析、OpenAI 做转绘，照片副本将分别发送至两家服务。

### 用量与隐私

- `DAILY_CALL_LIMIT` 按服务商分别限制每天发出的分析、画法建议或转绘请求总数。0 表示不限制。请求发送前计数，失败或超时也记一次。按站点系统日期结算，计数器存于 data/private/usage.sqlite3 或 Docker 数据卷。
- 可按自己的历史账单填写两种任务的单次估价和日预算。分别以 OPENAI 和 DEEPSEEK 为前缀，后缀使用 VISION_ESTIMATE、IMAGE_ESTIMATE 和 DAILY_BUDGET。DeepSeek 的 IMAGE_ESTIMATE 指一次画法建议的估价。预算启用时两种估价都必须大于 0。当日估算按当前单价乘以次数计算，超过配置值会暂停请求。真实成本以服务商账单为准。
- 上传支持 JPG、PNG、WebP，最大 20 MB。浏览器校正方向并导出无原元数据、长边至多 4096 px 的 JPEG 工作副本。本地分析也会把副本传给你部署的后端。云端分析使用至多 768 px 的副本，DeepSeek 画法建议使用长边至多 1024 px 的照片和参考画，OpenAI 整幅转绘使用长边至多 2048 px 的照片，海报插画精绘使用长边至多 1536 px 的转绘作品。服务商各自的保留政策适用。
- 个人站点不建立持久化照片库。浏览器 IndexedDB 保存照片副本、编辑参数和转绘文件，清除站点数据、切换浏览器、端口或域名都可能让原画廊无法访问。请另存重要成品。切换主题、阅读原作、调节海报、恢复作品均无需调用生成模型。

## 开发与验证

前端使用 Next.js 静态导出、TypeScript 和 CSS，后端 FastAPI 同源托管导出目录。更新前端后重新运行 `npm run build`。更新 Python 模块或 .env 后重启后端。打开网站时如出现 404，请确认先完成构建再启动服务。不要直接双击导出的 HTML。

- `app/page.tsx` 负责工作台，`app/composition.ts` 归并明暗和色块，`app/pigment.ts` 和 `app/drawing.ts` 负责本地绘画，`app/vignette.ts` 负责从画作提炼插画，`app/render.ts` 负责海报排版，`app/studio.ts` 管理 IndexedDB。`server/painting.py` 按画家的用笔、媒材和原照比例准备整幅重绘指令。
- `server/sources.json` 包含馆藏编号、原题、机构链接、许可与图像地址。`server/catalog.py` 保存画法笔记及画家简介，服务启动时自动将图像特征与诗歌索引构建到内存 SQLite 中。扩展时放入有使用依据的 JPG，按相同编号增加来源与笔记，运行测试并重建前端。
- `server/poems.py` 保存原文、出处和匹配标签，`server/matching.py` 负责规则排序，`server/providers.py` 管理两家云端服务。
- 安装依赖后在已激活的虚拟环境中运行 `python -m unittest discover -s tests -v`，以及 `npm run typecheck`。运行网站后用 `npm run test:ui` 进行真实浏览器测试，必要时设置 CHROME_PATH 和 STUDIO_URL。浏览器测试覆盖本地绘制、素材导出和模拟的 DeepSeek 与 OpenAI 响应，测试不调用付费服务。运行 `node tests/style-audit.mjs` 可重新输出 39 组本地转绘与插画，详见[逐风格检查](docs/style-audit.md)。
- [验证范围及云端画质评测方案](docs/verification.md) 记录已验证的能力和待实测的边界。

源码采用 [MIT](LICENSE)。画作、照片、字体和诗歌的来源及使用说明见[素材清单](SOURCES.md)。

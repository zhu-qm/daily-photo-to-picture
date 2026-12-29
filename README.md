# 日常入画 · Daily Photo to Picture

一个可以自己部署的个人照片艺术工作室。给一张照片寻找相近的馆藏名画，用它的用笔和光色重新作画。也可以直接用原照排一张带真实原诗的生活海报。

![暖白画廊首页](docs/home.png)

## 先试一张照片

启动后访问 [本机工作室](http://127.0.0.1:8766)。点击首页的湖景示例，可看到石涛《江南春霭》的匹配理由。点击「生成本地预览」，拖动滑杆对比原照和成画，再查看原作与画家简介。切到「生活海报」，可看到王维《山居秋暝》的圆窗版式。拖动取景、调整缩放，或导出 2250 × 3000 像素 PNG。

- **本地体验**无需模型密钥。个人站点的后端提取分区色彩、明暗与纹理，浏览器根据参考调色板进行笔触和几何处理。可以手选题材帮助匹配。示例照片附有题材提示。此模式不具备云端视觉模型的内容识别和重绘能力。
- **云端模式**可独立选择 OpenAI 或通义千问来理解照片、转绘图像。界面会列出即将调用的服务。先选择一张可以发送给服务商的照片，再点击转绘。支持的具体模型、权限、价格和地区以个人账号为准。
- **名画库**内置 33 幅有明确来源的开放馆藏图。自动模式在全库内比较，手选画风时限定范围。复古未来暂时仅使用流派说明。匹配详情标出局部相似的情况。切换画风始终从原照生成。
- **诗歌库**包含中文、英语、法语和日语共 22 条原文选句。按题材、光线和意境匹配，支持查阅出处、切换语种和无诗版。海报用原照加轻度调色，自动选择圆窗、画册或拱门。手调版式后会保留选择。
- **三个主题**为暖白画廊、松墨书房和印象派。主题不改变成品、匹配记录和导出结果。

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

1. 复制 `.env.example` 为 `.env`。保留原有配置文件，切勿提交密钥、包含密钥的截图或网络记录。
2. 选择一家服务填写密钥。OpenAI 使用 `OPENAI_API_KEY`。阿里云百炼使用 `DASHSCOPE_API_KEY`，填写业务空间 ID 到 `DASHSCOPE_WORKSPACE_ID`，并将 `DASHSCOPE_REGION` 设为 beijing 或 singapore。留空业务空间时使用对应地区的传统 DashScope 域名。
3. 重启服务，刷新浏览器，在右上角齿轮中选择分析、转绘模型。已配置只表示服务读到了密钥。密钥权限和模型可用性会在实际调用时确认。
4. 无密钥或未选云端时可以直接本地体验。已选云端时，上传先在自己的站点分析光色。点击转绘才触发所选的云端分析和编辑。海报页可单独点选云端分析。模型失败不会自动切换服务商或再次扣用次数。

| 服务 | 默认分析模型 | 默认转绘模型 | 转绘请求 |
| --- | --- | --- | --- |
| OpenAI | gpt-5-mini | gpt-image-2 | [图像编辑](https://developers.openai.com/api/docs/guides/image-generation)，multipart 格式 |
| 通义千问 | qwen3-vl-plus | qwen-image-2.1-pro | [百炼兼容接口](https://help.aliyun.com/zh/model-studio/qwen-image-generation-and-editing-api-reference)，JSON 图像数组 |

默认模型可以用配置模板中的模型名变量替换，所选模型需支持相应协议、视觉输入和图像编辑能力。原照始终作为第一张图，有对应馆藏时参考画作为第二张。模型须能返回 Base64 结果。当前没有把单图模型伪装成双图模型的回退逻辑。

### 用量与隐私

- `DAILY_CALL_LIMIT` 按服务商分别限制每天发出的分析与编辑请求总数。0 表示不限制。请求发送前计数，失败或超时也记一次。按站点系统日期结算，计数器存于 data/private/usage.sqlite3 或 Docker 数据卷。
- 可按自己的历史账单填写两种任务的单次估价和日预算。分别以 OPENAI 和 QWEN 为前缀，后缀使用 VISION_ESTIMATE、IMAGE_ESTIMATE 和 DAILY_BUDGET。预算启用时两种估价都必须大于 0。当日估算按当前单价乘以次数计算，超过配置值会暂停请求。真实成本以服务商账单为准。
- 上传支持 JPG、PNG、WebP，最大 20 MB。浏览器校正方向并导出无原元数据、长边至多 4096 px 的 JPEG 工作副本。本地分析也会把副本传给你部署的后端。云端分析使用至多 768 px 的副本，转绘使用至多 2048 px 的副本，服务商各自的保留政策适用。
- 个人站点不建立持久化照片库。浏览器 IndexedDB 保存照片副本、编辑参数和转绘文件，清除站点数据、切换浏览器、端口或域名都可能让原画廊无法访问。请另存重要成品。切换主题、阅读原作、调节海报、恢复作品均无需调用生成模型。

## 开发与验证

前端使用 Next.js 静态导出、TypeScript 和 CSS，后端 FastAPI 同源托管导出目录。更新前端后重新运行 `npm run build`。更新 Python 模块或 .env 后重启后端。打开网站时如出现 404，请确认先完成构建再启动服务。不要直接双击导出的 HTML。

- `app/page.tsx` 负责工作台，`app/render.ts` 负责本地预览及海报排版，`app/studio.ts` 管理 IndexedDB。
- `server/sources.json` 包含馆藏编号、原题、机构链接、许可与图像地址。`server/catalog.py` 保存画法笔记及画家简介，服务启动时自动将图像特征与诗歌索引构建到内存 SQLite 中。扩展时放入有使用依据的 JPG，按相同编号增加来源与笔记，运行测试并重建前端。
- `server/poems.py` 保存原文、出处和匹配标签，`server/matching.py` 负责规则排序，`server/providers.py` 管理两家云端服务。
- 安装依赖后在已激活的虚拟环境中运行 `python -m unittest discover -s tests -v`，以及 `npm run typecheck`。运行网站后用 `npm run test:ui` 进行真实浏览器测试，必要时设置 CHROME_PATH 和 STUDIO_URL。浏览器测试锁定本地模式，模型协议测试使用模拟响应。
- [验证范围及云端画质评测方案](docs/verification.md) 记录已验证的能力和待实测的边界。

源码采用 [MIT](LICENSE)。画作、照片、字体和诗歌的来源及使用说明见[素材清单](SOURCES.md)。

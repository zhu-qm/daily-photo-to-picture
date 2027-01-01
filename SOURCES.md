# 素材与许可

项目的 MIT 许可证覆盖自有程序代码。以下第三方素材各自保留来源和许可。

## 馆藏图像

200 幅作品分别来自[克利夫兰艺术博物馆开放馆藏](https://www.clevelandart.org/open-access)（182 幅）与[大都会艺术博物馆开放馆藏](https://www.metmuseum.org/hubs/open-access)（18 幅）。前者只选取 share_license_status 标注 CC0 的记录，后者只选取 isPublicDomain 为真且带公开图像的记录。

每个 `public/art/编号.jpg` 对应 [server/sources.json](server/sources.json) 中的同一编号。清单保存原文题名、作者、年代、作品类型或媒材、馆方记录、实际图片来源和许可。页面展示的中文标题为本项目译名。画家简介和笔触笔记为本项目整理的简述，画作详情链接到馆方记录。馆方未为本项目背书。

`bauhaus.svg`、`retro.svg` 是本项目的风格示意插画。图标、纸纹和主题装饰与参考原作分开管理。

新增 158 件的原始媒材与来源取自[克利夫兰艺术博物馆开放接口](https://openaccess-api.clevelandart.org/)，清单保存馆方 web 版文件的 SHA-256。新增记录的“技法参考”说明工作室借鉴的画法，艺术家归属与原作媒材以馆方记录为准。

## 本地题材模型

`server/models/mobilenetv2-12-int8.onnx` 来自 [ONNX Model Zoo 的 MobileNet V2](https://github.com/onnx/models/tree/main/validated/vision/classification/mobilenet)。保留原始量化模型及 [Apache 2.0 许可](server/models/LICENSE)，未重新训练。SHA-256 为 `cc028fe6cae7bc11a4ff53cfc9b79c920e8be65ce33a904ec3e2a8f66d77f95f`。项目在推断后将类别归到题材，并依据画面明暗做补充判断。

[SigLIP 2 Base](https://huggingface.co/google/siglip2-base-patch16-224) 的 [ONNX Community 视觉编码器](https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/blob/dedd1e35000301332db9d8d769b3c0f9d5af72ad/onnx/vision_model_int8.onnx)以 `server/models/siglip2-int8.onnx` 保存，文件未修改。模型页标明 [Apache 2.0](server/models/LICENSE)。SHA-256 为 `0dd31785a2713f1113ef2272472165c69d580473dae38d7b47568ac587795e70`。预处理按[对应配置](https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/blob/dedd1e35000301332db9d8d769b3c0f9d5af72ad/preprocessor_config.json)执行。项目本地计算了馆藏向量，并为各题材取开发照片的平均特征方向。没有修改模型权重。

## 测试及示例照片

本项目使用 [Unsplash 许可](https://unsplash.com/license) 的照片作为工作室示例和回归测试素材。以下为原图服务地址。照片不随源码改授 MIT 许可。

| 文件 | 来源与用途 |
| --- | --- |
| lake.jpg | [湖畔小屋](https://images.unsplash.com/photo-1470770841072-f978cf4d019e) |
| street.jpg | [城市天际线](https://images.unsplash.com/photo-1477959858617-67f85cf4f1df) |
| cat.jpg | [猫](https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba) |
| flowers.jpg | [花卉](https://images.unsplash.com/photo-1490750967868-88aa4486c946) |
| portrait.jpg | [人像测试](https://images.unsplash.com/photo-1534528741775-53994a69daeb) |
| food.jpg | [餐食测试](https://images.unsplash.com/photo-1512621776951-a57141f2eefd) |
| architecture.jpg | [建筑测试](https://images.unsplash.com/photo-1487958449943-2429e8be8625) |

[画家选择界面](docs/artist-picker.png)展示项目馆藏。[六幅用笔对照](docs/artist-studies.jpg)由项目本地画笔根据湖景样片绘制，用于展示绘制效果。作者与用笔的对应和参数由项目根据现有画法笔记设计。

[候选原作界面](docs/references.jpg)使用湖畔小屋样片和项目自带馆藏。[上一版匹配对照图](docs/matching.jpg)并排展示上述四张已有样片及清单中的参考原作。[评测清单](tests/scenes.json)和[补充清单](tests/extra-scenes.json)列出 Unsplash 照片编号与测试副本的 SHA-256。[评测脚本](tests/evaluate_matching.py)包含对应访问地址和缩图参数。仓库只增加测试特征、标签与排名，不额外分发这批测试照片。

[本地习作对照图](docs/styles.jpg) 使用项目自带的湖景示例和工作室逐项导出的本地画作。[城市暮色](public/samples/street-impasto.png) 采用 `street.jpg` 和[单独的创作指令](docs/impasto-prompt.txt)，由内置图像生成工具制作，保留用于比对测试。

[生活海报预览](docs/posters.jpg)由工作室用上述湖景、猫、花卉三张样片在本地生成。首页的 `lake-poster.jpg` 和 `flowers-poster.jpg` 为对应的单张海报。 [猫的海报](docs/cat-poster.jpg)对应其中的 `cat.jpg`，由本地转绘作品生成。

[逐风格检查](docs/style-audit.md)的三张新旧对照图用项目内已有的湖景、城市与猫的照片，分别通过旧版和新版浏览器本地画笔及海报插画流程绘制。

水彩参考包含萨金特的[《多洛米蒂山谷》](https://www.metmuseum.org/art/collection/search/12150)与霍默的[《百慕大的花园与平房》](https://www.metmuseum.org/art/collection/search/11121)等。钢笔速写参考梵高的[《圣玛丽镇的街道》](https://www.metmuseum.org/art/collection/search/336318)、[《麦田》](https://www.metmuseum.org/art/collection/search/335537)和[《祖阿夫兵》](https://www.metmuseum.org/art/collection/search/335536)。原作使用过苇笔、羽毛笔或混合媒材，网站借用其线条节奏和明暗组织来画钢笔速写。

## 诗句与字体

[选句表](server/poems.py)逐条记录语种、作者、篇名、原文与查阅地址。中文依据维基文库所列唐诗版本，按汉语习惯简体展示、按诗行断开。《早发白帝城》的“啼不住”采用所引页面注明的异文。《过故人庄》随版本作“开筵”。日文选自[《芭蕉俳句全集》](https://ja.wikisource.org/wiki/芭蕉俳句全集)，保留原文用字。法文选自阿波利奈尔的诗集，英文选句链接原始语种的可读版本。只引用短句，全文通过出处访问。跨地区再发布前请核对当地使用条件。

Noto Serif SC、Noto Serif JP、Ma Shan Zheng、Cormorant Garamond 通过 Fontsource 本地打包，许可文件保存在 [public/licenses](public/licenses)。图标使用 [Lucide](https://lucide.dev/license)。画廊备份使用 [zip.js](public/licenses/zip-js.txt) 读写 ZIP，使用 [Zod](public/licenses/zod.txt) 校验数据。其他依赖及版本见 package-lock.json 和 requirements.txt。

---
name: tokenhub-image
description: Generate and edit images with TokenHub's gpt-image-2.5-sunburst. Use for TokenHub image requests or when the user invokes tokenhub-image to create an image from text, retouch an attachment, or use one or more reference images. 支持 TokenHub 生图、修图和多图参考。
---

# TokenHub 图片

使用 [scripts/tokenhub_image.py](scripts/tokenhub_image.py) 提交请求。脚本从运行环境读取 `NEW_API_KEY`，并请求固定的 TokenHub 接口和模型。缺少密钥时，请用户在客户端的密钥设置或运行环境中配置 `NEW_API_KEY`。

## 执行步骤

1. 只有文字描述时使用 `generate`。需要修改、参考或融合图片时使用 `edit`，按用户提供的顺序逐个传入 `--image`，支持 1 至 5 张 PNG 或 JPEG。先取得当前任务中用户选定的附件文件路径，缺少参考图时请用户补充。提示词中保留原始语言、图片顺序、要改的内容和需要保留的细节。提示词和参考图会发送到 TokenHub。
2. 在用户的工作目录运行脚本，使用技能目录下 `scripts/tokenhub_image.py` 的绝对路径。把提示词和文件路径作为独立参数传入，按当前 shell 的规则转义。默认输出 1 张 `1024x1024` 的图片。用户明确指定时可传入 `--size`、`--n` 或 `--output-dir`。脚本需要 Python 3.8 或更新版本，Windows 也可用 `py -3`。
3. 等待原请求结束。成功后读取 stdout 的 `images` 数组，用客户端支持的方式展示图片，并给出每张图的本地 `path` 或 HTTPS `url`。Base64 图片默认保存在工作目录的 `output/tokenhub-images/`。如果实际返回张数少于用户请求的张数，告知用户已经返回的张数。超时或断线时说明结果可能仍在处理，由用户决定是否再次提交，以免重复扣费。

```bash
python3 /path/to/tokenhub-image/scripts/tokenhub_image.py generate --prompt '黄昏的锦鲤池，浮世绘风格'
python3 /path/to/tokenhub-image/scripts/tokenhub_image.py edit --prompt '保留第一张图的主体，参考第二张图的水彩风格，换成淡蓝色天空' \
  --image './原图.jpg' --image './水彩参考.png'
```

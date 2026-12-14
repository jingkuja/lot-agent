# TokenHub 图片技能

用一句话创建新图，或上传参考图进行修图。模型预设为 `gpt-image-2.5-sunburst`，默认生成 1 张 `1024x1024` 的图片。

## 安装与使用

1. 解压 `tokenhub-image.zip`，将 `tokenhub-image` 文件夹添加到支持 Agent Skills 的客户端。客户端运行环境需要 Python 3.8 或更新版本，并且能访问 `https://tokenhub.wetok.ai`。
2. 在客户端的环境变量或密钥设置中添加 `NEW_API_KEY`，填入自己的 TokenHub API Key。
3. 在对话中说出需求。修图时附上要修改或参考的 PNG、JPEG 图片，最多 5 张。

- **生图**　用 `tokenhub-image` 生成一张黄昏的锦鲤池，浮世绘风格。
- **修图**　用 `tokenhub-image` 把第一张图改成水彩画，参考第二张图的配色，保留第一张图的构图。

如果通过 Bash 或 Zsh 启动客户端，可以先在同一个终端执行下列命令，输入 Key 并回车，然后启动客户端。输入时 Key 会隐藏。

```bash
read -rs NEW_API_KEY
export NEW_API_KEY
```

技能会把提示词和选定的参考图发送给 TokenHub。TokenHub 返回的 Base64 图片存放在当前工作目录的 `output/tokenhub-images/`，返回链接时可直接打开查看。

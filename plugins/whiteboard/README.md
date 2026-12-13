[t3code-plugins](../../README.md) / [中文目录](../../README.zh-CN.md)

# Sketch Attachments · 白板附件

Sketch a flow or layout beside the composer and send it as a PNG.

在输入框旁画流程或布局，直接作为 PNG 附件发送。

![Sketch Attachments · component test with synthetic data](../../docs/images/whiteboard.png)

## Upstream comparison · 原版对照

T3 Code v0.1.14 already has [image attachments](https://github.com/pingdotgg/t3code/blob/v0.1.14/apps/web/src/components/chat/ComposerAttachmentStrip.tsx). Draw shapes and annotations in the composer and send the result as a PNG attachment.

原版已有图片附件。输入框内画图、加标注，生成 PNG 附件。 [全部对照](../../docs/upstream.md#中文对照)

## Try it

Open the composer’s plus menu and choose 白板. Draw two boxes, connect them with an arrow and add labels. Insert the sketch and inspect the attachment before sending. Undo, redo and erase are supported.

从输入框加号选择白板，画两个矩形，用箭头连接，再写标签。可撤销、重做和擦除。插入后先预览附件，再决定是否发送。

## Access and limits

The normal composer gets the sketch tool. Bot and Council reuse the drawing code in their own composers. Choose an image-capable model for analysis.

此插件为普通输入框增加白板。Bot 与群聊各自复用绘图组件，识图需要支持图片的模型。

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.2. Install only `whiteboard` in a separate v0.1.14 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

```sh
node kit.mjs plan ../host whiteboard
node kit.mjs install ../host whiteboard
node kit.mjs remove ../host whiteboard
```

Run the removal line only when you want to uninstall. Restart the development app after changing plugins.

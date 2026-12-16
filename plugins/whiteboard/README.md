[t3code-plugins](../../README.md) · [简体中文](README.zh-CN.md)

# Sketch Attachments

Sketch a flow or layout beside the composer and send it as a PNG.

![Sketch Attachments · component test with synthetic data](../../docs/images/en/whiteboard.png)

## Upstream comparison

T3 Code v0.1.16 already has [image attachments](https://github.com/pingdotgg/t3code/blob/v0.1.16/apps/web/src/components/chat/ComposerAttachmentStrip.tsx). Draw shapes and annotations in the composer and send the result as a PNG attachment.

## Try it

Open the composer’s plus menu and choose Whiteboard. Draw two boxes, connect them with an arrow and add labels. Insert the sketch and inspect the attachment before sending. Undo, redo and erase are supported.

## Access and limits

The normal composer gets the sketch tool. Bot and Council reuse the drawing code in their own composers. Choose an image-capable model for analysis.

## Ask your agent

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.6. Install only `whiteboard` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

From the plugin repository, preview the changes. These commands assume the adjacent `host` checkout from the [installation guide](../../INSTALL.md).

```sh
node kit.mjs plan ../host whiteboard
```

Review the preview, then install and check the result. Restart the development app.

```sh
node kit.mjs install ../host whiteboard
node kit.mjs status ../host
```

To uninstall later, stop the dev server and run this separately.

```sh
node kit.mjs remove ../host whiteboard
```

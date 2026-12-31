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

> Follow [INSTALL.md](../../INSTALL.md) from mnsgdhr/t3code-plugins at v0.1.8. Install only `whiteboard` in a separate v0.1.16 source checkout. Show me the diff and the verification result. Leave accounts, real data and OS permissions untouched.

Follow the [installation guide](../../INSTALL.md#agent-checklist) to clone both repositories. Run these commands from the folder containing `t3code-plugins` and `host`. Preview the changes first.

```sh
node t3code-plugins/kit.mjs plan host whiteboard
```

Review the plan. Install and check the result from the same directory.

```sh
node t3code-plugins/kit.mjs install host whiteboard
node t3code-plugins/kit.mjs status host
```

Check that `plugins` includes `whiteboard` and `changes` is empty before starting the development app.

To uninstall, stop the dev server and return to the folder containing both repositories.

```sh
node t3code-plugins/kit.mjs remove host whiteboard
```

import type { useGT } from "gt-react";

export function groupChatTitle(
  chat: { readonly title: string; readonly topic: string },
  gt: ReturnType<typeof useGT>,
) {
  return !chat.topic.trim() && chat.title === "新群聊" ? gt`New group chat` : chat.title;
}

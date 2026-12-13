import { groupChatTitle } from "./groupChatTitle";
import {
  type ContextMenuSource,
  type EnvironmentId,
  type PivotGroupChatSummary,
} from "@t3tools/contracts";
import { useLocation, useRouter } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, PlusIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { contextMenuSourceOf } from "~/contextMenuSource";
import { readLocalApi } from "~/localApi";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSidebarMobile } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export interface SidebarGroupChatSectionProps {
  readonly environmentId: EnvironmentId | null;
  readonly chats: ReadonlyArray<PivotGroupChatSummary>;
}

export function SidebarGroupChatSection(props: SidebarGroupChatSectionProps) {
  const gt = useGT();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [expanded, setExpanded] = useState(true);
  const locationSearch = useLocation({
    select: (loc) => ({
      pathname: loc.pathname,
      chatId:
        typeof (loc.search as Record<string, unknown> | undefined)?.chatId === "string"
          ? ((loc.search as Record<string, unknown>).chatId as string)
          : null,
    }),
  });

  const deleteCmd = useAtomCommand(serverEnvironment.pivotGroupChatDelete, {
    label: "pivot group chat delete",
  });

  const openGroupChat = (chatId?: string) => {
    if (isMobile) setOpenMobile(false);
    void router.navigate({
      to: "/group-chat",
      search: {
        ...(chatId ? { chatId } : { create: "1" }),
        ...(props.environmentId ? { environmentId: props.environmentId } : {}),
      },
    });
  };

  const handleRowContextMenu = (
    chat: PivotGroupChatSummary,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => {
    const api = readLocalApi();
    if (!api || !props.environmentId) return;
    const envId = props.environmentId;
    void api.contextMenu
      .show(
        [
          { id: "open", label: gt`Open group chat` },
          { id: "delete", label: gt`Delete group chat`, destructive: true },
        ],
        position,
        source,
      )
      .then((clicked) => {
        if (clicked === "open") {
          openGroupChat(chat.chatId);
          return;
        }
        if (clicked === "delete") {
          void deleteCmd({ environmentId: envId, input: { chatId: chat.chatId } }).catch(
            (err: unknown) => {
              toastManager.add({
                type: "error",
                title: gt`Could not delete group chat`,
                description: err instanceof Error ? err.message : String(err),
              });
            },
          );
        }
      })
      .catch(() => {});
  };

  return (
    <div data-testid="sidebar-group-chat-section" className="mb-2 px-0.5">
      <div className="flex items-center justify-between gap-1 rounded-lg px-1.5 py-1">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-2xs font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground"
        >
          {expanded ? (
            <ChevronDownIcon className="size-3 shrink-0" />
          ) : (
            <ChevronRightIcon className="size-3 shrink-0" />
          )}
          <UsersIcon className="size-3.5 shrink-0 text-pivot-accent" />
          <span className="truncate">
            <T>Group chat</T>
          </span>
          {props.chats.length > 0 ? (
            <span className="ml-0.5 rounded bg-sidebar-control-surface px-1 text-3xs text-sidebar-foreground/80">
              {props.chats.length}
            </span>
          ) : null}
        </button>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                data-testid="sidebar-group-chat-new"
                aria-label={gt`Start a new discussion`}
                onClick={() => openGroupChat()}
                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-sidebar-muted-foreground transition hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
              >
                <PlusIcon className="size-3.5" />
              </button>
            }
          />
          <TooltipPopup>
            <T>Start a new discussion</T>
          </TooltipPopup>
        </Tooltip>
      </div>

      {expanded ? (
        props.chats.length === 0 ? (
          <button
            type="button"
            onClick={() => openGroupChat()}
            className="mt-0.5 w-full cursor-pointer rounded-lg border border-dashed border-border/70 px-2.5 py-1.5 text-left text-2xs text-sidebar-muted-foreground transition hover:border-border hover:text-sidebar-foreground"
          >
            <T>+ Start a multi-agent discussion</T>
          </button>
        ) : (
          <div className="mt-0.5 space-y-0.5">
            {props.chats.slice(0, 8).map((chat) => {
              const isActive =
                locationSearch.pathname === "/group-chat" && locationSearch.chatId === chat.chatId;
              const isRunning = chat.status === "running" || chat.status === "synthesizing";
              return (
                <button
                  key={chat.chatId}
                  type="button"
                  onClick={() => openGroupChat(chat.chatId)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleRowContextMenu(
                      chat,
                      { x: e.clientX, y: e.clientY },
                      contextMenuSourceOf(e.nativeEvent),
                    );
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition",
                    isActive
                      ? "bg-sidebar-row-active text-sidebar-foreground font-medium"
                      : "text-sidebar-foreground/85 hover:bg-sidebar-row-hover",
                  )}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        isRunning
                          ? "bg-primary"
                          : chat.status === "completed"
                            ? "bg-success"
                            : chat.status === "stopped"
                              ? "bg-warning"
                              : "bg-muted-foreground/45",
                      )}
                    />
                    <span className="truncate">{groupChatTitle(chat, gt)}</span>
                  </span>
                  <span className="shrink-0 text-3xs text-sidebar-muted-foreground">
                    <T>
                      <Var>{chat.currentRound}</Var>/<Var>{chat.maxRounds}</Var>
                    </T>
                  </span>
                </button>
              );
            })}
          </div>
        )
      ) : null}
    </div>
  );
}

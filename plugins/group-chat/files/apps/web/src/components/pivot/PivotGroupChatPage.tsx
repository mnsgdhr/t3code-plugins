import { groupChatTitle } from "./groupChatTitle";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type PivotGroupChatCreateInput } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ArrowLeftIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { useProjects, useThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { PivotGroupChatCreateDialog } from "./PivotGroupChatCreateDialog";
import { PivotGroupChatPanel } from "./PivotGroupChatPanel";

export function PivotGroupChatPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const search = useSearch({ from: "/_chat/group-chat" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const threadShells = useThreadShells();

  const targetEnvId = search.environmentId ?? primaryEnvironmentId;
  const activeChatId = search.chatId ?? null;
  const [createDialogDismissed, setCreateDialogDismissed] = useState(false);
  const [forceCreateOpen, setForceCreateOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  if (search.create !== "1" && createDialogDismissed) {
    setCreateDialogDismissed(false);
  }
  const createDialogOpen = forceCreateOpen || (search.create === "1" && !createDialogDismissed);

  const chatQuery = useEnvironmentQuery(
    targetEnvId && activeChatId
      ? serverEnvironment.pivotGroupChatSubscribe({
          environmentId: targetEnvId,
          input: { chatId: activeChatId },
        })
      : null,
  );
  const createCmd = useAtomCommand(serverEnvironment.pivotGroupChatCreate, {
    label: "pivot group chat create",
  });

  const activeChat = chatQuery.data?.chat ?? null;
  const resolvedProjectId = activeChat?.projectId ?? search.projectId ?? null;
  const resolvedProject = resolvedProjectId
    ? (projects.find((p) => String(p.id) === resolvedProjectId) ?? null)
    : null;
  const resolvedSourceThreadId = activeChat?.sourceThreadId ?? search.fromThreadId ?? null;
  const resolvedSourceThread = resolvedSourceThreadId
    ? (threadShells.find((t) => String(t.id) === resolvedSourceThreadId) ?? null)
    : null;

  const setDialogOpen = (open: boolean) => {
    setForceCreateOpen(open);
    if (!open) {
      setCreateDialogDismissed(true);
      if (search.create === "1") {
        void navigate({
          to: "/group-chat",
          search: {
            ...(activeChatId ? { chatId: activeChatId } : {}),
            ...(search.environmentId ? { environmentId: search.environmentId } : {}),
            ...(search.projectId ? { projectId: search.projectId } : {}),
            ...(search.fromThreadId ? { fromThreadId: search.fromThreadId } : {}),
          },
          replace: true,
        });
      }
    } else {
      setCreateDialogDismissed(false);
    }
  };

  const handleDialogCreate = async (input: PivotGroupChatCreateInput) => {
    if (!targetEnvId) return;
    setIsCreating(true);
    const result = await createCmd({ environmentId: targetEnvId, input }).finally(() => {
      setIsCreating(false);
    });
    if (result._tag !== "Success") {
      throw new Error(
        errorDisplayMessage(squashAtomCommandFailure(result)) ??
          gt`Could not start the chat. Check the models and try again.`,
      );
    }
    setForceCreateOpen(false);
    setCreateDialogDismissed(true);
    void navigate({
      to: "/group-chat",
      search: {
        chatId: result.value.chat.chatId,
        environmentId: targetEnvId,
      },
      replace: true,
    });
  };

  return (
    <SidebarInset className="flex h-full min-h-0 flex-col">
      <WorkspacePageHeader electron={isElectron}>
        <div className="flex w-full min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Back to thread`}
              onClick={() => navigateToMainApp()}
            >
              <ArrowLeftIcon className="size-4" />
            </Button>
            <WorkspaceBreadcrumb ariaLabel={gt`Group chat`}>
              <WorkspaceBreadcrumbItem>
                <WorkspaceBreadcrumbText>
                  <T>Group chat</T>
                </WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbItem>
              {activeChat ? (
                <>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem>
                    <WorkspaceBreadcrumbText className="max-w-64 truncate font-medium text-foreground">
                      {groupChatTitle(activeChat, gt)}
                    </WorkspaceBreadcrumbText>
                  </WorkspaceBreadcrumbItem>
                </>
              ) : null}
            </WorkspaceBreadcrumb>
            {activeChat ? (
              <div className="hidden items-center gap-1.5 sm:flex">
                <Badge variant="outline" size="sm">
                  {activeChat.mode === "deep" ? <T>Code review</T> : <T>Quick discussion</T>}
                </Badge>
                <Badge variant="secondary" size="sm">
                  <T>Round <Var>{activeChat.currentRound}</Var>/<Var>{activeChat.maxRounds}</Var></T>
                </Badge>
              </div>
            ) : null}
          </div>

          <Button type="button" size="xs" variant="default" onClick={() => setDialogOpen(true)}>
            <PlusIcon className="size-3.5" />
            <T>Start discussion</T>
          </Button>
        </div>
      </WorkspacePageHeader>

      <PivotGroupChatPanel
        variant="page"
        environmentId={targetEnvId}
        chatId={activeChatId}
        projectId={resolvedProjectId}
        projectTitle={resolvedProject?.title ?? null}
        sourceThreadId={resolvedSourceThreadId}
        sourceThreadTitle={resolvedSourceThread?.title ?? null}
        onOpenCreateDialog={() => setDialogOpen(true)}
        onSelectChatId={(nextChatId) => {
          void navigate({
            to: "/group-chat",
            search: {
              ...(nextChatId ? { chatId: nextChatId } : { create: "1" }),
              ...(targetEnvId ? { environmentId: targetEnvId } : {}),
            },
          });
        }}
        onAfterSendBackToMainThread={(chat) => {
          if (!chat.sourceThreadId || !targetEnvId) return;
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams({
              environmentId: targetEnvId,
              threadId: chat.sourceThreadId as never,
            }),
          });
        }}
      />

      <PivotGroupChatCreateDialog
        open={createDialogOpen}
        environmentId={targetEnvId}
        projectId={resolvedProjectId}
        projectTitle={resolvedProject?.title ?? null}
        sourceThreadId={resolvedSourceThreadId}
        sourceThreadTitle={resolvedSourceThread?.title ?? null}
        isSubmitting={isCreating}
        onOpenChange={setDialogOpen}
        onCreate={handleDialogCreate}
      />
    </SidebarInset>
  );
}

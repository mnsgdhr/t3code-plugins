import { groupChatTitle } from "./groupChatTitle";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type PivotAssistantAttachment,
  type PivotAssistantAttachmentInput,
  type PivotGroupChatAggregateModelStats,
  type PivotGroupChatCreateInput,
  type PivotGroupChatDetail,
  type PivotGroupChatFinalReport,
  type PivotGroupChatMember,
  type PivotGroupChatMessage,
  ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  BarChart3Icon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardCopyIcon,
  ClockIcon,
  DownloadIcon,
  FileCheck2Icon,
  FileTextIcon,
  GavelIcon,
  Maximize2Icon,
  MessageSquarePlusIcon,
  PanelRightIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ScaleIcon,
  ScrollTextIcon,
  SquareIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import ChatMarkdown from "../ChatMarkdown";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { PivotGroupChatComposer } from "./PivotGroupChatComposer";
import { PivotGroupChatQuickCreate } from "./PivotGroupChatCreateDialog";

const COLOR_BADGE_MAP: Readonly<Record<string, string>> = {
  sky: "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-300",
  violet: "border-violet-500/40 bg-violet-500/10 text-violet-600 dark:text-violet-300",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  emerald: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  rose: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  cyan: "border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
  orange: "border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-300",
  indigo: "border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
};

function memberBadgeClass(colorToken: string | undefined): string {
  return (colorToken && COLOR_BADGE_MAP[colorToken]) ?? COLOR_BADGE_MAP.sky!;
}

function sanitizeExternalUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/api/pivot/assistant/")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    ) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function formatReportForMainThread(
  chat: PivotGroupChatDetail,
  report: PivotGroupChatFinalReport,
  gt: ReturnType<typeof useGT>,
): string {
  const topicText = chat.topic.trim() || chat.title;
  const lines = [
    `${gt`Group discussion`} · ${report.title}`,
    `${gt`Discussion topic`} · ${topicText}`,
    `${gt`Outcome`} · ${report.outcome === "consensus" ? gt`Unanimous agreement` : gt`Decision needed`} · ${gt`Rounds`} ${chat.currentRound}`,
    "",
    report.recommendedPlanMarkdown,
  ];
  if (report.outcome === "diverged" && report.humanDecisionQuestions.length > 0) {
    lines.push(
      "",
      gt`Continue with my final decisions below.`,
      ...report.humanDecisionQuestions.map((q, i) => `${i + 1}. ${q} -> [${gt`Enter decision here`}]`),
    );
  }
  return lines.join("\n");
}

function groupChatError(message: string, gt: ReturnType<typeof useGT>) {
  const [title, ...details] = message.split("\n");
  if (title !== "Model verification failed. Check the models below and retry.") return message;
  const lines = details.map((line) => {
    const [source, reply] = line.split(" returned an unexpected verification reply. ", 2);
    if (!source || reply === undefined) return line;
    const models = source.replace(/\bSupervisor(?= \()/, gt`Supervisor`);
    return gt`${{ models }} returned an unexpected verification reply. ${{ reply }}`;
  });
  return [gt`Model verification failed. Check the models below and retry.`, ...lines].join("\n");
}

function formatSpeakerStatus(chat: PivotGroupChatDetail, gt: ReturnType<typeof useGT>): string {
  const activeIds = chat.activeSpeakerMemberIds;
  if (chat.status === "synthesizing" || activeIds.includes("synthesizer")) {
    return gt`Preparing the report…`;
  }
  if (activeIds.includes("supervisor")) {
    return gt`Supervisor reviewing new evidence…`;
  }
  if (activeIds.length > 1) {
    return gt`Agents are answering independently…`;
  }
  if (activeIds.length === 1) {
    const member = chat.members.find((m) => m.id === activeIds[0]);
    return member ? gt`Waiting for ${{ name: member.displayName }}…` : gt`Discussion in progress…`;
  }
  if (chat.status === "running") return gt`Discussion in progress…`;
  if (chat.status === "paused") {
    return chat.lastError && /额度|quota/i.test(chat.lastError)
      ? gt`Quota exhausted · Checking for availability`
      : gt`Paused`;
  }
  if (chat.status === "completed") return gt`Consensus reached`;
  if (chat.status === "stopped") {
    if (chat.stopReason === "stalled") return gt`No new evidence · Decision needed`;
    if (chat.stopReason === "max_rounds") return gt`Round limit reached · Decision needed`;
    return gt`Stopped · Decision needed`;
  }
  if (chat.status === "error") return gt`Run failed`;
  return gt`Waiting for the first question`;
}

function buildClientFallbackTranscript(
  chat: PivotGroupChatDetail,
  messages: ReadonlyArray<PivotGroupChatMessage>,
  gt: ReturnType<typeof useGT>,
): string {
  const lines = [
    `# ${gt`Discussion transcript`} · ${groupChatTitle(chat, gt)}`,
    "",
    `- ${gt`Topic`} · ${chat.topic || gt`Unspecified`}`,
    `- ${gt`Rounds`} · ${chat.currentRound}/${chat.maxRounds}`,
    "",
  ];
  for (const msg of messages) {
    if (msg.kind === "final_report") continue;
    const modelTag = msg.modelSelection
      ? ` [${String(msg.modelSelection.instanceId)} / ${msg.modelSelection.model}]`
      : "";
    lines.push(`### ${gt`Round ${{ round: msg.round }}`} · ${msg.senderLabel}${modelTag} (${msg.createdAt})`);
    lines.push("", msg.content || gt`No text`, "");
  }
  return lines.join("\n");
}

function downloadMarkdownFile(filename: string, content: string) {
  if (typeof document === "undefined") return;
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function ReportCard(props: {
  readonly chat: PivotGroupChatDetail;
  readonly messages: ReadonlyArray<PivotGroupChatMessage>;
  readonly report: PivotGroupChatFinalReport;
  readonly environmentId: EnvironmentId | null;
  readonly projectCwd: string | undefined;
  readonly onCopyMarkdown: (text: string) => void;
  readonly onSendBackToMainThread: (report: PivotGroupChatFinalReport) => void;
}) {
  const gt = useGT();
  const [showAttribution, setShowAttribution] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const isConsensus = props.report.outcome === "consensus";
  const memberStats = props.report.memberStats ?? [];
  const finalPlanItems = props.report.finalPlanItems ?? [];
  const memberNameById = new Map(props.chat.members.map((m) => [m.id, m.displayName] as const));
  const totalRateSum =
    Math.round(memberStats.reduce((sum, s) => sum + s.adoptionRatePercent, 0) * 10) / 10;
  const totalPlanItems = memberStats[0]?.totalFinalPlanItems ?? finalPlanItems.length;
  const transcriptText =
    props.report.transcriptMarkdown ?? buildClientFallbackTranscript(props.chat, props.messages, gt);

  return (
    <div
      className={`rounded-xl border p-3.5 shadow-xs ${
        isConsensus ? "border-success/45 bg-success/[0.06]" : "border-warning/45 bg-warning/[0.06]"
      }`}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {isConsensus ? (
            <CheckCircle2Icon className="size-4 text-success" />
          ) : (
            <ScaleIcon className="size-4 text-warning" />
          )}
          <span className="text-sm font-semibold text-foreground">{props.report.title}</span>
          <Badge variant={isConsensus ? "secondary" : "outline"} size="sm">
            {isConsensus ? <T>Consensus reached</T> : <T>Disagreement · Decision needed</T>}
          </Badge>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => props.onCopyMarkdown(props.report.recommendedPlanMarkdown)}
          >
            <ClipboardCopyIcon className="size-3.5" />
            <T>Copy text</T>
          </Button>
          {props.chat.sourceThreadId && props.environmentId ? (
            <Button
              type="button"
              size="xs"
              variant="default"
              onClick={() => props.onSendBackToMainThread(props.report)}
            >
              <ArrowUpRightIcon className="size-3.5" />
              <T>Send to main thread</T>
            </Button>
          ) : null}
        </div>
      </div>

      {props.report.summary ? (
        <div className="mb-2.5 min-w-0 overflow-hidden text-xs text-muted-foreground">
          <ChatMarkdown
            text={props.report.summary}
            previewMarkdownFences
            cwd={props.projectCwd}
            environmentId={props.environmentId ?? undefined}
            className="text-xs leading-relaxed"
          />
        </div>
      ) : null}

      {props.report.recommendedPlanMarkdown ? (
        <div className="mb-2.5 min-w-0 overflow-x-auto rounded-lg border border-border/70 bg-background/85 p-3 text-xs">
          <ChatMarkdown
            text={props.report.recommendedPlanMarkdown}
            previewMarkdownFences
            cwd={props.projectCwd}
            environmentId={props.environmentId ?? undefined}
            className="text-xs leading-relaxed"
          />
        </div>
      ) : null}

      {props.report.humanDecisionQuestions.length > 0 ? (
        <div className="mb-2.5 rounded-lg border border-primary/35 bg-primary/[0.06] p-2.5">
          <div className="mb-1 text-xs font-medium text-foreground">
            <T>Decisions needed</T>
          </div>
          <ol className="list-decimal space-y-1 pl-4 text-xs text-foreground/90">
            {Array.from(new Set(props.report.humanDecisionQuestions)).map((q) => (
              <li key={q}>
                <ChatMarkdown
                  text={q}
                  previewMarkdownFences
                  cwd={props.projectCwd}
                  environmentId={props.environmentId ?? undefined}
                  className="text-xs leading-relaxed"
                />
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {props.report.consensusPoints.length > 0 ? (
        <div className="mb-2 rounded-lg border border-border/70 bg-background/70 p-2.5">
          <div className="mb-1 text-xs font-medium text-foreground">
            <T>Points of agreement</T>
          </div>
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-foreground/90">
            {Array.from(new Set(props.report.consensusPoints)).map((point) => (
              <li key={point}>
                <ChatMarkdown
                  text={point}
                  previewMarkdownFences
                  cwd={props.projectCwd}
                  environmentId={props.environmentId ?? undefined}
                  className="text-xs leading-relaxed"
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {props.report.unresolvedIssues.length > 0 ? (
        <div className="mb-2.5 rounded-lg border border-warning/35 bg-background/80 p-2.5">
          <div className="mb-1.5 text-xs font-medium text-foreground">
            <T>Open questions and disagreements</T>
          </div>
          <div className="space-y-1.5">
            {props.report.unresolvedIssues.map((issue) => (
              <div
                key={issue.topic}
                className="rounded-md border border-border/60 bg-card/60 p-2 text-xs"
              >
                <div className="mb-1 font-medium text-foreground">{issue.topic}</div>
                <div className="space-y-1">
                  {Object.entries(issue.positions).map(([who, pos]) => (
                    <div key={who} className="flex items-start gap-2 text-muted-foreground">
                      <span className="shrink-0 font-medium text-foreground">{who}:</span>
                      <div className="min-w-0 flex-1">
                        <ChatMarkdown
                          text={pos}
                          previewMarkdownFences
                          cwd={props.projectCwd}
                          environmentId={props.environmentId ?? undefined}
                          className="text-xs leading-relaxed"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {memberStats.length > 0 ? (
        <div className="mb-2.5 rounded-lg border border-border/75 bg-background/85 p-2.5">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <BarChart3Icon className="size-3.5 text-pivot-accent" />
              <T>Agent and model statistics</T>
            </div>
            <span className="text-3xs text-muted-foreground">
              <T>Final proposals <Var>{totalPlanItems}</Var> · Combined acceptance <Var>{totalRateSum}</Var>% (first proposals and ties count, endorsements do not)</T>
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-2xs">
              <thead>
                <tr className="border-b border-border/70 text-muted-foreground">
                  <th className="py-1 pr-2 font-medium">
                    <T>Agent / model</T>
                  </th>
                  <th className="px-1.5 py-1 text-right font-medium">
                    <T>First proposal accepted</T>
                  </th>
                  <th className="px-1.5 py-1 text-right font-medium">
                    <T>Later acceptance</T>
                  </th>
                  <th className="px-1.5 py-1 text-right font-medium">
                    <T>Opposed</T>
                  </th>
                  <th className="px-1.5 py-1 text-right font-medium">
                    <T>Held position</T>
                  </th>
                  <th className="px-1.5 py-1 text-right font-medium">
                    <T>Revised and agreed</T>
                  </th>
                  <th className="px-1.5 py-1 text-right font-medium">
                    <T>None accepted</T>
                  </th>
                  <th className="py-1 pl-1.5 text-right font-medium">
                    <T>Acceptance</T>
                  </th>
                </tr>
              </thead>
              <tbody>
                {memberStats.map((stat) => (
                  <tr
                    key={stat.memberId}
                    className="border-b border-border/40 text-foreground/90 last:border-b-0"
                  >
                    <td className="py-1.5 pr-2">
                      <div className="font-medium">{stat.displayName}</div>
                      <div className="text-3xs text-muted-foreground">
                        {stat.providerInstanceId} / {stat.model}
                      </div>
                    </td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">
                      {stat.firstProposalAdoptedCount}
                    </td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">
                      {stat.followUpSuggestionsAdoptedCount}
                    </td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">
                      {stat.proposalsRejectedCount}
                    </td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">
                      {stat.heldPreviousPositionCount}
                    </td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">
                      {stat.concededToOtherCount}
                    </td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">
                      {stat.zeroAdoptedCount}
                    </td>
                    <td className="py-1.5 pl-1.5 text-right font-semibold tabular-nums">
                      {stat.adoptionRatePercent}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {finalPlanItems.length > 0 ? (
        <div className="mb-2.5 rounded-lg border border-border/70 bg-background/75 text-xs">
          <button
            type="button"
            onClick={() => setShowAttribution((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between px-2.5 py-2 font-medium text-foreground hover:bg-card/50"
          >
            <span>
              <T>Proposal attribution (<Var>{finalPlanItems.length}</Var>)</T>
            </span>
            {showAttribution ? (
              <ChevronDownIcon className="size-3.5 text-muted-foreground" />
            ) : (
              <ChevronRightIcon className="size-3.5 text-muted-foreground" />
            )}
          </button>
          {showAttribution ? (
            <div className="space-y-1.5 border-t border-border/60 p-2.5">
              {finalPlanItems.map((entry) => (
                <div
                  key={`${entry.stage}:${entry.firstProposerMemberIds.join(",")}:${entry.item}`}
                  className="flex flex-col gap-1 rounded-md border border-border/50 bg-card/60 px-2.5 py-1.5 text-2xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 text-foreground/95">
                      <ChatMarkdown
                        text={entry.item}
                        previewMarkdownFences
                        cwd={props.projectCwd}
                        environmentId={props.environmentId ?? undefined}
                        className="text-2xs leading-relaxed"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {entry.introducedRound !== undefined ? (
                        <Badge variant="outline" size="sm">
                          R{entry.introducedRound}
                        </Badge>
                      ) : null}
                      <Badge variant="outline" size="sm">
                        {entry.stage === "initial" ? <T>First</T> : <T>Later</T>}
                      </Badge>
                      {entry.firstProposerMemberIds.map((pid) => (
                        <Badge key={pid} variant="secondary" size="sm">
                          {memberNameById.get(pid) ?? pid}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  {entry.evidence ? (
                    <p className="text-3xs text-muted-foreground">{entry.evidence}</p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="rounded-lg border border-border/70 bg-background/75 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-0.5 text-left font-medium text-foreground hover:text-pivot-accent"
          >
            {showTranscript ? (
              <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <ScrollTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span>
              <T>Full discussion transcript</T>
            </span>
          </button>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => props.onCopyMarkdown(transcriptText)}
            >
              <ClipboardCopyIcon className="size-3" />
              <T>Copy transcript</T>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() =>
                downloadMarkdownFile(
                  `${props.chat.title || "group-chat"}-transcript.md`,
                  transcriptText,
                )
              }
            >
              <DownloadIcon className="size-3" />
              <T>Export .md</T>
            </Button>
          </div>
        </div>
        {showTranscript ? (
          <div className="max-h-96 min-w-0 overflow-x-auto overflow-y-auto border-t border-border/60 p-3">
            <ChatMarkdown
              text={transcriptText}
              previewMarkdownFences
              lineBreaks
              cwd={props.projectCwd}
              environmentId={props.environmentId ?? undefined}
              className="text-xs leading-relaxed"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ModelLeaderboardSection(props: {
  readonly rows: ReadonlyArray<PivotGroupChatAggregateModelStats>;
  readonly defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(props.defaultExpanded ?? false);
  if (props.rows.length === 0) return null;
  return (
    <div className="rounded-xl border border-border/75 bg-card/55 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 font-medium text-foreground hover:bg-card/80"
      >
        <span className="flex items-center gap-1.5">
          <BarChart3Icon className="size-3.5 text-pivot-accent" />
          <T>Historical totals (<Var>{props.rows.length}</Var> agent and model pairs)</T>
        </span>
        {expanded ? (
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        ) : (
          <ChevronRightIcon className="size-3.5 text-muted-foreground" />
        )}
      </button>
      {expanded ? (
        <div className="overflow-x-auto border-t border-border/60 p-2.5">
          <table className="w-full border-collapse text-left text-2xs">
            <thead>
              <tr className="border-b border-border/70 text-muted-foreground">
                <th className="py-1 pr-2 font-medium">
                  <T>Agent / model</T>
                </th>
                <th className="px-1.5 py-1 text-right font-medium">
                  <T>Sessions</T>
                </th>
                <th className="px-1.5 py-1 text-right font-medium">
                  <T>First proposal accepted</T>
                </th>
                <th className="px-1.5 py-1 text-right font-medium">
                  <T>Later acceptance</T>
                </th>
                <th className="px-1.5 py-1 text-right font-medium">
                  <T>Opposed</T>
                </th>
                <th className="px-1.5 py-1 text-right font-medium">
                  <T>Held position</T>
                </th>
                <th className="px-1.5 py-1 text-right font-medium">
                  <T>Revised and agreed</T>
                </th>
                <th className="px-1.5 py-1 text-right font-medium">
                  <T>None accepted</T>
                </th>
                <th className="py-1 pl-1.5 text-right font-medium">
                  <T>Mean acceptance</T>
                </th>
              </tr>
            </thead>
            <tbody>
              {props.rows.map((row) => (
                <tr
                  key={`${row.providerInstanceId}:${row.model}`}
                  className="border-b border-border/40 text-foreground/90 last:border-b-0"
                >
                  <td className="py-1.5 pr-2 font-medium">{row.displayLabel}</td>
                  <td className="px-1.5 py-1.5 text-right tabular-nums">{row.chatCount}</td>
                  <td className="px-1.5 py-1.5 text-right tabular-nums">
                    {row.firstProposalAdoptedCount}
                  </td>
                  <td className="px-1.5 py-1.5 text-right tabular-nums">
                    {row.followUpSuggestionsAdoptedCount}
                  </td>
                  <td className="px-1.5 py-1.5 text-right tabular-nums">
                    {row.proposalsRejectedCount}
                  </td>
                  <td className="px-1.5 py-1.5 text-right tabular-nums">
                    {row.heldPreviousPositionCount}
                  </td>
                  <td className="px-1.5 py-1.5 text-right tabular-nums">
                    {row.concededToOtherCount}
                  </td>
                  <td className="px-1.5 py-1.5 text-right tabular-nums">{row.zeroAdoptedCount}</td>
                  <td className="py-1.5 pl-1.5 text-right font-semibold tabular-nums">
                    {row.averageAdoptionRatePercent}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function LedgerContent(props: { readonly chat: PivotGroupChatDetail }) {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <UsersIcon className="size-3.5" />
          <T>Members and status</T>
        </div>
        <div className="space-y-1.5">
          {props.chat.members.map((member) => {
            const isSpeaking = props.chat.activeSpeakerMemberIds.includes(member.id);
            return (
              <div
                key={member.id}
                className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                  isSpeaking
                    ? "border-primary/60 bg-primary/10"
                    : "border-border/70 bg-background/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-foreground">{member.displayName}</span>
                  <Badge variant="outline" size="sm">
                    {member.modelSelection.model}
                  </Badge>
                </div>
              </div>
            );
          })}
          <div
            className={`rounded-lg border px-2.5 py-1.5 text-xs ${
              props.chat.activeSpeakerMemberIds.includes("supervisor")
                ? "border-primary/60 bg-primary/10"
                : "border-border/70 bg-background/60"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">
                <T>Supervisor</T>
              </span>
              <Badge variant="outline" size="sm">
                {props.chat.supervisor.modelSelection.model}
              </Badge>
            </div>
            <p className="mt-1 text-2xs text-muted-foreground">
              <T>Idle rounds <Var>{props.chat.stagnantRounds}</Var>/<Var>{props.chat.stagnantLimit}</Var></T>
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-2 border-t border-border/60 pt-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <FileCheck2Icon className="size-3.5" />
          <T>Agreement tracker</T>
        </div>
        {props.chat.ledger ? (
          <div className="space-y-2.5 text-xs">
            <div>
              <div className="mb-1 text-2xs font-medium text-success">
                <T>Agreed (<Var>{props.chat.ledger.consensusPoints.length}</Var>)</T>
              </div>
              {props.chat.ledger.consensusPoints.length > 0 ? (
                <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                  {Array.from(new Set(props.chat.ledger.consensusPoints)).map((pt) => (
                    <li key={pt}>{pt}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">
                  <T>None yet</T>
                </p>
              )}
            </div>
            <div>
              <div className="mb-1 text-2xs font-medium text-warning">
                <T>Open disagreements (<Var>{props.chat.ledger.unresolvedIssues.length}</Var>)</T>
              </div>
              {props.chat.ledger.unresolvedIssues.length > 0 ? (
                <div className="space-y-1.5">
                  {props.chat.ledger.unresolvedIssues.map((issue) => (
                    <div
                      key={issue.topic}
                      className="rounded-md border border-border/70 bg-background/70 p-2"
                    >
                      <div className="font-medium text-foreground">{issue.topic}</div>
                      <div className="mt-1 space-y-0.5 text-2xs text-muted-foreground">
                        {Object.entries(issue.positions).map(([who, pos]) => (
                          <div key={who}>
                            <span className="font-medium text-foreground">{who}:</span> {pos}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground">
                  <T>No unresolved disagreements</T>
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            <T>The tracker updates after the supervisor reviews round one.</T>
          </p>
        )}
      </div>
    </div>
  );
}

export interface PivotGroupChatPanelProps {
  readonly variant: "panel" | "page";
  readonly environmentId: EnvironmentId | null;
  readonly chatId: string | null;
  readonly projectId: string | null;
  readonly projectTitle: string | null;
  readonly sourceThreadId: string | null;
  readonly sourceThreadTitle: string | null;
  readonly onSelectChatId: (chatId: string | null, title?: string) => void;
  readonly onOpenCreateDialog?: (() => void) | undefined;
  readonly onOpenInFullPage?: (() => void) | undefined;
  readonly onAfterSendBackToMainThread?: ((chat: PivotGroupChatDetail) => void) | undefined;
}

export function PivotGroupChatPanel(props: PivotGroupChatPanelProps) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const navigate = useNavigate();
  const projects = useProjects();
  const threadShells = useThreadShells();

  const targetEnvId = props.environmentId;
  const activeChatId = props.chatId;
  const isPanel = props.variant === "panel";

  const [showLedger, setShowLedger] = useState(props.variant === "page");
  const [showContext, setShowContext] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [isValidatingModels, setIsValidatingModels] = useState(false);
  const [actionError, setActionError] = useState<{ chatId: string; message: string } | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{
    readonly url: string;
    readonly name: string;
  } | null>(null);

  const listQuery = useEnvironmentQuery(
    targetEnvId
      ? serverEnvironment.pivotGroupChatSubscribeList({ environmentId: targetEnvId, input: {} })
      : null,
  );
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
  const pauseCmd = useAtomCommand(serverEnvironment.pivotGroupChatPause, {
    label: "pivot group chat pause",
  });
  const resumeCmd = useAtomCommand(serverEnvironment.pivotGroupChatResume, {
    label: "pivot group chat resume",
  });
  const stopAndReportCmd = useAtomCommand(serverEnvironment.pivotGroupChatStopAndReport, {
    label: "pivot group chat stop and report",
  });
  const interjectCmd = useAtomCommand(serverEnvironment.pivotGroupChatInterject, {
    label: "pivot group chat interject",
  });

  const chats = listQuery.data?.chats ?? [];
  const modelLeaderboard = listQuery.data?.modelLeaderboard ?? [];
  const activeSnapshot = chatQuery.data ?? null;
  const activeChat = activeSnapshot?.chat ?? null;
  const activeMessages = activeSnapshot?.messages ?? [];

  const memberById = new Map<string, PivotGroupChatMember>(
    (activeChat?.members ?? []).map((m) => [m.id, m] as const),
  );

  const resolvedProjectId = activeChat?.projectId ?? props.projectId;
  const resolvedProject = resolvedProjectId
    ? (projects.find((p) => String(p.id) === resolvedProjectId) ?? null)
    : null;
  const resolvedProjectTitle = resolvedProject?.title ?? props.projectTitle;
  const resolvedSourceThreadId = activeChat?.sourceThreadId ?? props.sourceThreadId;
  const resolvedSourceThread = resolvedSourceThreadId
    ? (threadShells.find((t) => String(t.id) === resolvedSourceThreadId) ?? null)
    : null;
  const resolvedSourceThreadTitle = resolvedSourceThread?.title ?? props.sourceThreadTitle;

  const handleCreate = async (input: PivotGroupChatCreateInput) => {
    if (!targetEnvId) return;
    setIsMutating(true);
    const result = await createCmd({ environmentId: targetEnvId, input }).finally(() => {
      setIsMutating(false);
    });
    if (result._tag !== "Success") {
      throw new Error(
        errorDisplayMessage(squashAtomCommandFailure(result)) ??
          gt`Could not start the chat. Check the models and try again.`,
      );
    }
    props.onSelectChatId(result.value.chat.chatId, result.value.chat.title);
  };

  const runActionCommand = async (
    action: () => Promise<AtomCommandResult<unknown, unknown>>,
    errorTitle: string,
    options?: { readonly validatesModels?: boolean },
  ) => {
    if (!targetEnvId || !activeChatId) return;
    setIsMutating(true);
    setActionError(null);
    if (options?.validatesModels) setIsValidatingModels(true);
    try {
      const result = await action();
      if (result._tag === "Failure") {
        setActionError({
          chatId: activeChatId,
          message: errorDisplayMessage(squashAtomCommandFailure(result)) ?? errorTitle,
        });
      }
    } catch (err) {
      setActionError({ chatId: activeChatId, message: errorDisplayMessage(err) ?? errorTitle });
    }
    setIsMutating(false);
    if (options?.validatesModels) setIsValidatingModels(false);
  };

  const handleSend = async (input: {
    readonly text: string;
    readonly attachments: readonly PivotAssistantAttachmentInput[];
  }): Promise<boolean> => {
    if (!targetEnvId || !activeChatId) return false;
    if (!input.text.trim() && input.attachments.length === 0) return false;
    const fallbackError = gt`Could not send`;
    const willValidate =
      activeChat !== null &&
      activeChat.status !== "running" &&
      activeChat.status !== "synthesizing";
    setIsMutating(true);
    if (willValidate) setIsValidatingModels(true);
    setActionError(null);
    let ok = false;
    try {
      const result = await interjectCmd({
        environmentId: targetEnvId,
        input: {
          chatId: activeChatId,
          ...(input.text.trim() ? { text: input.text.trim() } : {}),
          ...(input.attachments.length > 0 ? { attachments: [...input.attachments] } : {}),
          resumeDiscussion: true,
        },
      });
      if (result._tag === "Success") {
        ok = true;
      } else {
        setActionError({
          chatId: activeChatId,
          message: errorDisplayMessage(squashAtomCommandFailure(result)) ?? fallbackError,
        });
      }
    } catch (err) {
      setActionError({ chatId: activeChatId, message: errorDisplayMessage(err) ?? fallbackError });
    }
    setIsMutating(false);
    if (willValidate) setIsValidatingModels(false);
    return ok;
  };

  const handleCopyMarkdown = (text: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(() => {
        toastManager.add({ type: "success", title: gt`Markdown report copied` });
      });
    }
  };

  const handleSendBackToMainThread = (report: PivotGroupChatFinalReport) => {
    if (!activeChat?.sourceThreadId || !targetEnvId) return;
    const threadId = ThreadId.make(activeChat.sourceThreadId);
    const ref = scopeThreadRef(targetEnvId, threadId);
    useComposerDraftStore.getState().setPrompt(ref, formatReportForMainThread(activeChat, report, gt));
    toastManager.add({
      type: "success",
      title: isPanel ? gt`Discussion summary added to the main composer` : gt`Report added to the main composer`,
    });
    props.onAfterSendBackToMainThread?.(activeChat);
  };

  const handleOpenBackingThread = (backingThreadId: string) => {
    if (!targetEnvId) return;
    const ref = scopeThreadRef(targetEnvId, ThreadId.make(backingThreadId));
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
    });
  };

  const renderMessageAttachments = (atts: readonly PivotAssistantAttachment[]) => {
    if (atts.length === 0) return null;
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        {atts.map((att) => {
          const safeUrl = sanitizeExternalUrl(att.url);
          if (att.kind === "image" && safeUrl) {
            return (
              <button
                key={att.id}
                type="button"
                onClick={() => setLightboxImage({ url: safeUrl, name: att.name })}
                aria-label={att.name}
                className="block cursor-pointer overflow-hidden rounded-xl border border-border bg-card transition hover:border-pivot-accent/60"
              >
                <img src={safeUrl} alt={att.name} className="max-h-36 max-w-52 object-contain" />
              </button>
            );
          }
          if (safeUrl) {
            return (
              <a
                key={att.id}
                href={safeUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-2xs text-foreground hover:border-pivot-accent/60"
              >
                <FileTextIcon className="size-3.5 text-muted-foreground" />
                <span className="max-w-44 truncate font-medium">{att.name}</span>
                <span className="text-muted-foreground">
                  {formatAttachmentSize(att.sizeBytes, messages, locale)}
                </span>
              </a>
            );
          }
          return (
            <span
              key={att.id}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-2xs text-foreground"
            >
              <FileTextIcon className="size-3.5 text-muted-foreground" />
              <span className="max-w-44 truncate font-medium">{att.name}</span>
              <span className="text-muted-foreground">
                {formatAttachmentSize(att.sizeBytes, messages, locale)}
              </span>
            </span>
          );
        })}
      </div>
    );
  };

  const renderMessageItem = (msg: PivotGroupChatMessage) => {
    if (msg.kind === "final_report") {
      return null;
    }

    if (msg.kind === "supervisor_verdict" && msg.verdict) {
      const v = msg.verdict;
      return (
        <div
          key={msg.id}
          className="my-1.5 rounded-xl border border-border/80 bg-muted/35 p-2.5 text-xs"
        >
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <GavelIcon className="size-3.5 text-muted-foreground" />
              <T>Round <Var>{msg.round}</Var> · Supervisor review</T>
              <Badge size="sm" variant={v.decision === "consensus" ? "secondary" : "outline"}>
                {v.decision === "consensus" ? (
                  <T>Consensus</T>
                ) : v.decision === "stop_stalled" ? (
                  <T>Stopped after idle rounds</T>
                ) : (
                  <T>Continue to round <Var>{msg.round + 1}</Var></T>
                )}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-1 text-3xs">
              <Badge
                variant={v.noveltyAssessment.hasNewArguments ? "secondary" : "outline"}
                size="sm"
              >
                <T>New ideas</T>: {v.noveltyAssessment.hasNewArguments ? "✓" : "✗"}
              </Badge>
              <Badge
                variant={v.noveltyAssessment.hasNewEvidence ? "secondary" : "outline"}
                size="sm"
              >
                <T>New evidence</T>: {v.noveltyAssessment.hasNewEvidence ? "✓" : "✗"}
              </Badge>
              <Badge
                variant={v.noveltyAssessment.hasPositionShift ? "secondary" : "outline"}
                size="sm"
              >
                <T>Position changed</T>: {v.noveltyAssessment.hasPositionShift ? "✓" : "✗"}
              </Badge>
            </div>
          </div>
          <div className="min-w-0 overflow-hidden text-foreground/90">
            <ChatMarkdown
              text={v.reason}
              previewMarkdownFences
              lineBreaks
              cwd={resolvedProject?.workspaceRoot}
              environmentId={targetEnvId ?? undefined}
              className="text-xs leading-relaxed"
            />
          </div>
          {v.nextRoundFocus ? (
            <div className="mt-1.5 min-w-0 overflow-hidden rounded-md border border-border/60 bg-background/70 px-2 py-1 text-muted-foreground">
              <span className="font-medium text-foreground">
                <T>Next focus</T>
              </span>
              <ChatMarkdown
                text={v.nextRoundFocus}
                previewMarkdownFences
                lineBreaks
                cwd={resolvedProject?.workspaceRoot}
                environmentId={targetEnvId ?? undefined}
                className="text-xs leading-relaxed"
              />
            </div>
          ) : null}
        </div>
      );
    }

    if (msg.kind === "user") {
      return (
        <div
          key={msg.id}
          className="rounded-xl border border-primary/35 bg-primary/[0.06] p-3 text-xs"
        >
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-semibold text-foreground">{msg.senderLabel}</span>
            {msg.round > 0 ? (
              <Badge variant="outline" size="sm">
                <T>Interjection in round <Var>{msg.round}</Var></T>
              </Badge>
            ) : (
              <Badge variant="outline" size="sm">
                <T>Question</T>
              </Badge>
            )}
          </div>
          {msg.content ? (
            <div className="min-w-0 overflow-hidden text-xs text-foreground/95">
              <ChatMarkdown
                text={msg.content}
                previewMarkdownFences
                lineBreaks
                cwd={resolvedProject?.workspaceRoot}
                environmentId={targetEnvId ?? undefined}
                className="text-xs leading-relaxed"
              />
            </div>
          ) : null}
          {msg.attachments && msg.attachments.length > 0
            ? renderMessageAttachments(msg.attachments)
            : null}
        </div>
      );
    }

    if (msg.kind === "system") {
      const isQuotaNotice = /额度|quota/i.test(msg.content);
      return (
        <div
          key={msg.id}
          className={cn(
            "rounded-lg border px-3 py-2 text-xs",
            isQuotaNotice
              ? "border-warning/45 bg-warning/10 text-foreground"
              : "border-destructive/40 bg-destructive/10 text-destructive",
          )}
        >
          <span className="font-medium">{msg.senderLabel}: </span>
          {msg.content}
        </div>
      );
    }

    const member = msg.memberId ? memberById.get(msg.memberId) : undefined;
    return (
      <div key={msg.id} className="rounded-xl border border-border/80 bg-card/70 p-3 text-xs">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-2xs font-semibold ${memberBadgeClass(member?.colorToken)}`}
            >
              {msg.senderLabel}
            </span>
            {msg.modelSelection ? (
              <Badge variant="outline" size="sm">
                {msg.modelSelection.model}
              </Badge>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" size="sm">
              <T>Round <Var>{msg.round}</Var></T>
            </Badge>
            {msg.backingThreadId ? (
              <button
                type="button"
                onClick={() => handleOpenBackingThread(msg.backingThreadId!)}
                className="cursor-pointer text-2xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                <T>Review details</T>
              </button>
            ) : null}
          </div>
        </div>
        <div className="min-w-0 overflow-x-auto text-xs text-foreground">
          <ChatMarkdown
            text={msg.content}
            previewMarkdownFences
            cwd={resolvedProject?.workspaceRoot}
            environmentId={targetEnvId ?? undefined}
            className="text-xs leading-relaxed"
          />
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <Dialog
        open={lightboxImage !== null}
        onOpenChange={(open) => {
          if (!open) setLightboxImage(null);
        }}
      >
        {lightboxImage ? (
          <DialogPopup className="max-w-3xl">
            <DialogHeader>
              <DialogTitle>{lightboxImage.name}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <img
                src={lightboxImage.url}
                alt={lightboxImage.name}
                className="max-h-[75vh] w-full rounded-lg object-contain"
              />
            </DialogPanel>
          </DialogPopup>
        ) : null}
      </Dialog>

      {isPanel ? (
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border/70 bg-card/40 px-3 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {chats.length > 0 ? (
              <select
                aria-label={gt`Switch group chat`}
                value={activeChatId ?? ""}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    props.onSelectChatId(null);
                    return;
                  }
                  const found = chats.find((c) => c.chatId === val);
                  props.onSelectChatId(val, found?.title);
                }}
                className="h-7 min-w-0 max-w-44 flex-1 truncate rounded-md border border-border bg-background px-2 text-xs text-foreground"
              >
                <option value="">{gt`+ New group chat`}</option>
                {chats.map((chat) => (
                  <option key={chat.chatId} value={chat.chatId}>
                    {groupChatTitle(chat, gt)} ({chat.currentRound}/{chat.maxRounds})
                  </option>
                ))}
              </select>
            ) : (
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <UsersIcon className="size-3.5 text-pivot-accent" />
                <T>Multi-agent chat</T>
              </span>
            )}
            {activeChat ? (
              <Badge variant="secondary" size="sm">
                {activeChat.currentRound}/{activeChat.maxRounds}
              </Badge>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {activeChat?.status === "running" ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={isMutating}
                onClick={() =>
                  void runActionCommand(
                    () =>
                      pauseCmd({
                        environmentId: targetEnvId!,
                        input: { chatId: activeChat.chatId },
                      }),
                    gt`Could not pause group chat`,
                  )
                }
              >
                <PauseIcon className="size-3" />
                <T>Pause</T>
              </Button>
            ) : null}

            {activeChat && (activeChat.status === "paused" || activeChat.status === "error") ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={isMutating}
                onClick={() =>
                  void runActionCommand(
                    () =>
                      resumeCmd({
                        environmentId: targetEnvId!,
                        input: { chatId: activeChat.chatId },
                      }),
                    gt`Could not resume group chat`,
                    { validatesModels: true },
                  )
                }
              >
                <PlayIcon className="size-3" />
                <T>Resume</T>
              </Button>
            ) : null}

            {activeChat &&
            (activeChat.status === "running" || activeChat.status === "paused") &&
            activeChat.currentRound > 0 ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={isMutating}
                onClick={() =>
                  void runActionCommand(
                    () =>
                      stopAndReportCmd({
                        environmentId: targetEnvId!,
                        input: { chatId: activeChat.chatId },
                      }),
                    gt`Could not prepare report`,
                  )
                }
              >
                <SquareIcon className="size-3" />
                <T>Report</T>
              </Button>
            ) : null}

            {activeChat ? (
              <Button
                type="button"
                size="icon-xs"
                variant={showLedger ? "secondary" : "ghost"}
                aria-label={gt`Toggle agreement tracker`}
                onClick={() => setShowLedger((v) => !v)}
              >
                <PanelRightIcon className="size-3.5" />
              </Button>
            ) : null}

            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label={gt`New group chat`}
              onClick={() => props.onSelectChatId(null)}
            >
              <PlusIcon className="size-3.5" />
            </Button>

            {props.onOpenInFullPage ? (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Open full screen`}
                onClick={props.onOpenInFullPage}
              >
                <Maximize2Icon className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {!activeChat ? (
        <div className="scrollbar-gutter-both flex-1 overflow-y-auto p-4 sm:p-5">
          {isPanel ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-border/80 bg-card/60 p-3.5">
                <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-foreground">
                  <UsersIcon className="size-4 text-pivot-accent" />
                  <T>Quick setup</T>
                </div>
                <p className="mb-3 text-2xs text-muted-foreground">
                  <T>Choose agents and models, then share a message, image, file or sketch.</T>
                </p>
                <PivotGroupChatQuickCreate
                  compact
                  environmentId={targetEnvId}
                  projectId={resolvedProjectId}
                  projectTitle={resolvedProjectTitle}
                  sourceThreadId={resolvedSourceThreadId}
                  sourceThreadTitle={resolvedSourceThreadTitle}
                  isSubmitting={isMutating}
                  onCreate={handleCreate}
                />
              </div>

              {chats.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-2xs font-medium text-muted-foreground">
                    <T>Recent group chats (<Var>{chats.length}</Var>)</T>
                  </div>
                  <div className="space-y-1.5">
                    {chats.slice(0, 8).map((chat) => (
                      <button
                        key={chat.chatId}
                        type="button"
                        onClick={() => props.onSelectChatId(chat.chatId, chat.title)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/50 px-3 py-2 text-left text-xs transition hover:border-primary/45 hover:bg-card"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-foreground">{groupChatTitle(chat, gt)}</div>
                          {chat.topic ? (
                            <div className="truncate text-2xs text-muted-foreground">
                              {chat.topic}
                            </div>
                          ) : null}
                        </div>
                        <Badge variant="outline" size="sm">
                          {chat.currentRound}/{chat.maxRounds}
                        </Badge>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <ModelLeaderboardSection rows={modelLeaderboard} />
            </div>
          ) : (
            <div className="mx-auto max-w-4xl space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border/80 bg-card/60 p-5">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-base font-semibold text-foreground">
                    <UsersIcon className="size-5 text-pivot-accent" />
                    <T>Agent Council</T>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    <T>Choose models and send a question or attachment. A supervisor guides the discussion and summarizes the evidence.</T>
                  </p>
                </div>
                {props.onOpenCreateDialog ? (
                  <Button type="button" onClick={props.onOpenCreateDialog}>
                    <MessageSquarePlusIcon className="size-4" />
                    <T>Create group chat</T>
                  </Button>
                ) : null}
              </div>

              {chats.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    <T>Past discussions (<Var>{chats.length}</Var>)</T>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {chats.map((chat) => (
                      <button
                        key={chat.chatId}
                        type="button"
                        onClick={() => props.onSelectChatId(chat.chatId, chat.title)}
                        className="flex cursor-pointer flex-col items-start gap-1.5 rounded-xl border border-border/80 bg-card/50 p-3.5 text-left transition hover:border-primary/45 hover:bg-card"
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-foreground">
                            {groupChatTitle(chat, gt)}
                          </span>
                          <Badge variant="outline" size="sm">
                            <T>Round <Var>{chat.currentRound}</Var>/<Var>{chat.maxRounds}</Var></T>
                          </Badge>
                        </div>
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {chat.topic || gt`Waiting for a question`}
                        </p>
                        <div className="flex items-center gap-2 text-2xs text-muted-foreground">
                          <Badge variant="secondary" size="sm">
                            {chat.mode === "deep" ? <T>Code review</T> : <T>Quick discussion</T>}
                          </Badge>
                          <span>
                            <T>Members <Var>{chat.memberCount}</Var></T>
                          </span>
                          <span>·</span>
                          <span>{chat.status}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <ModelLeaderboardSection rows={modelLeaderboard} defaultExpanded />
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col">
            <div
              className={cn(
                "scrollbar-gutter-both flex-1 space-y-3 overflow-y-auto",
                isPanel ? "p-3" : "px-4 py-4 sm:px-6",
              )}
            >
              <div className={cn("space-y-3", isPanel ? "" : "mx-auto max-w-4xl")}>
                {isPanel && showLedger ? (
                  <div className="rounded-xl border border-border/80 bg-card/50 p-3">
                    <LedgerContent chat={activeChat} />
                  </div>
                ) : null}

                {activeChat.contextSnapshot ? (
                  <div className="rounded-xl border border-border/70 bg-muted/25 text-xs">
                    <button
                      type="button"
                      onClick={() => setShowContext((v) => !v)}
                      className="flex w-full cursor-pointer items-center justify-between px-3 py-2 font-medium text-muted-foreground hover:text-foreground"
                    >
                      <span>
                        <T>Main thread context</T>
                      </span>
                      <span>{showContext ? <T>Collapse</T> : <T>Expand</T>}</span>
                    </button>
                    {showContext ? (
                      <pre className="max-h-64 overflow-y-auto border-t border-border/60 px-3 py-2 whitespace-pre-wrap font-mono text-2xs text-muted-foreground">
                        {activeChat.contextSnapshot}
                      </pre>
                    ) : null}
                  </div>
                ) : null}

                {activeChat.status === "idle" && activeMessages.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border/80 bg-card/50 p-4 text-xs">
                    <div className="mb-2 flex items-center gap-2 font-semibold text-foreground">
                      <UsersIcon className="size-4 text-pivot-accent" />
                      <T>Send a message to check the models and start the discussion</T>
                    </div>
                    <p className="mb-3 text-2xs text-muted-foreground">
                      <T>Agents check the evidence and consider alternatives. When they disagree, the supervisor summarizes the options for your decision.</T>
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {activeChat.members.map((m) => (
                        <span
                          key={m.id}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-2xs font-medium ${memberBadgeClass(m.colorToken)}`}
                        >
                          <span>{m.displayName}</span>
                          <span className="opacity-70">({m.modelSelection.model})</span>
                        </span>
                      ))}
                      <Badge variant="outline" size="sm">
                        <T>Supervisor · <Var>{activeChat.supervisor.modelSelection.model}</Var></T>
                      </Badge>
                    </div>
                  </div>
                ) : null}

                {activeMessages.map(renderMessageItem)}

                {isValidatingModels ? (
                  <div role="status" className="text-xs text-muted-foreground">
                    <T>Checking participant and supervisor models…</T>
                  </div>
                ) : null}

                {actionError?.chatId === activeChat.chatId ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs break-words whitespace-pre-wrap text-destructive"
                  >
                    {groupChatError(actionError.message, gt)}
                  </div>
                ) : null}

                {activeChat.status === "running" || activeChat.status === "synthesizing" ? (
                  <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/[0.05] px-3 py-2 text-xs text-muted-foreground">
                    <span className="size-2 rounded-full bg-primary" />
                    <span>{formatSpeakerStatus(activeChat, gt)}</span>
                  </div>
                ) : null}

                {activeChat.status === "paused" &&
                activeChat.lastError &&
                /额度|quota/i.test(activeChat.lastError) ? (
                  <div className="flex items-start gap-2 rounded-xl border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-foreground">
                    <ClockIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-medium">
                        <T>Paused for model quota. Checking for availability automatically.</T>
                      </div>
                      <div className="text-2xs text-muted-foreground">{activeChat.lastError}</div>
                    </div>
                  </div>
                ) : null}

                {activeChat.finalReport ? (
                  <ReportCard
                    chat={activeChat}
                    messages={activeMessages}
                    report={activeChat.finalReport}
                    environmentId={targetEnvId}
                    projectCwd={resolvedProject?.workspaceRoot}
                    onCopyMarkdown={handleCopyMarkdown}
                    onSendBackToMainThread={handleSendBackToMainThread}
                  />
                ) : null}
              </div>
            </div>

            <div
              className={cn(
                "border-t border-border/70 bg-card/30",
                isPanel ? "p-2.5" : "px-4 py-3 sm:px-6",
              )}
            >
              <PivotGroupChatComposer
                compact={isPanel}
                disabled={activeChat.status === "synthesizing"}
                isSending={isMutating}
                placeholder={
                  activeChat.status === "idle" && activeMessages.length === 0
                    ? gt`Ask a question or attach an image, file or sketch…`
                    : gt`Add a message, file or sketch, or ask a follow-up…`
                }
                onSend={handleSend}
              />
            </div>
          </div>

          {!isPanel && showLedger ? (
            <aside className="hidden w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border/70 bg-card/30 p-4 lg:flex">
              <LedgerContent chat={activeChat} />
            </aside>
          ) : null}
        </div>
      )}
    </div>
  );
}

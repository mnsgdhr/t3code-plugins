import { type EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { pullRequestFilterProjects } from "@t3tools/client-runtime/pull-request-project-filter";
import type {
  EnvironmentId,
  IssueListInput,
  IssueListState,
  IssueRef,
  ProjectId,
  PullRequestListInput,
  PullRequestListState,
  PullRequestRef,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  Link2Icon,
  MessageSquareIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { IssueDetailPanel } from "~/components/issue/IssueDetailPanel";
import { issueListTargets } from "~/components/issue/issuesSearch.logic";
import {
  IssueGlyph,
  IssueStateGlyph,
  issueTrackerPresentation,
} from "~/components/issue/issuePresentation";
import { PullRequestDetailPanel } from "~/components/pullRequest/PullRequestDetailPanel";
import { PullRequestMarkdownPanelContext } from "~/components/pullRequest/PullRequestMarkdown";
import type { EnvironmentPullRequestEntry } from "~/components/pullRequest/pullRequestList.logic";
import {
  PULL_REQUEST_ROW_NUMBER_CLASS,
  PullRequestRowAuthor,
  PullRequestRowGlyph,
} from "~/components/pullRequest/PullRequestListRow";
import { PullRequestLabelChip } from "~/components/pullRequest/pullRequestPresentation";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { RelativeTime } from "~/components/RelativeTime";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { PULL_REQUESTS_PANEL_REF } from "~/rightPanelStore";
import { useProjects } from "~/state/entities";
import {
  useEnvironments,
  useIssuesSupported,
  usePullRequestsSupported,
} from "~/state/environments";
import { issueEnvironment, useIssueList } from "~/state/issues";
import { pullRequestEnvironment, usePullRequestHostList } from "~/state/pullRequests";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";

import {
  buildPrIssueLinkGraph,
  hubIssueKey,
  hubPrKey,
  type LinkedIssueMatch,
  type LinkedPrMatch,
  type ObservedPrBodyRefs,
  type ObservedTrackerPrLink,
  type PrIssueLinkReason,
} from "./prIssueCorrelation.logic";

type HubStateFilter = "open" | "closed" | "all";

type HubActiveDetail =
  | {
      readonly kind: "pr";
      readonly environmentId: EnvironmentId;
      readonly reference: PullRequestRef;
      readonly listEntry: EnvironmentPullRequestEntry | null;
    }
  | {
      readonly kind: "issue";
      readonly environmentId: EnvironmentId;
      readonly reference: IssueRef;
      readonly listEntry: EnvironmentIssueEntry | null;
    };

const LIST_LIMIT = 50;

function getHubShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

function projectScopeKey(environmentId: EnvironmentId, projectId: ProjectId): string {
  return `${environmentId}:${projectId}`;
}

function scrollLinkedElement(attribute: "data-hub-pr-key" | "data-hub-issue-key", value: string) {
  if (typeof document === "undefined") return;
  const selectorValue =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(value)
      : value.replace(/"/g, '\\"');
  const node = document.querySelector(`[${attribute}="${selectorValue}"]`);
  if (node instanceof HTMLElement) {
    node.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function reasonBadgeLabel(reason: PrIssueLinkReason, gt: ReturnType<typeof useGT>): string {
  switch (reason) {
    case "tracker":
      return gt`Linked by tracker`;
    case "closes":
      return gt`Closing reference`;
    case "key":
      return gt`Matching ID`;
    case "mentions":
      return gt`Mention`;
    case "branch":
      return gt`Branch name`;
  }
}

export function PivotPrIssueHubPage() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const allProjects = useProjects();
  const pullRequestsSupported = usePullRequestsSupported();
  const issuesSupported = useIssuesSupported();

  const [stateFilter, setStateFilter] = useState<HubStateFilter>("open");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>("all");
  const [onlyLinked, setOnlyLinked] = useState(false);
  const [hoveredPrKey, setHoveredPrKey] = useState<string | null>(null);
  const [hoveredIssueKey, setHoveredIssueKey] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<HubActiveDetail | null>(null);

  const debouncedQuery = useDebouncedValue(searchQuery.trim(), 250);

  const prCapableEnvs = environments
    .filter((env) => env.serverConfig !== null)
    .toSorted((left, right) => left.environmentId.localeCompare(right.environmentId));
  const issueCapableEnvs = environments
    .filter((env) => env.serverConfig?.environment.capabilities.issues === true)
    .toSorted((left, right) => left.environmentId.localeCompare(right.environmentId));

  const environmentLabels = new Map(
    environments.map((env) => [env.environmentId, env.label] as const),
  );
  const workspaceProjects = allProjects.filter((project) => !project.isScratch);
  const filterProjects = pullRequestFilterProjects(
    workspaceProjects.map((project) => ({ ...project, repositoryIdentity: null })),
    environmentLabels,
  );

  const selectedProject =
    selectedProjectKey === "all"
      ? null
      : (filterProjects.find(
          (project) => projectScopeKey(project.environmentId, project.id) === selectedProjectKey,
        ) ?? null);

  const prState: PullRequestListState = stateFilter;
  const issueState: IssueListState = stateFilter;

  const prTargets = prCapableEnvs
    .filter(
      (env) => selectedProject === null || env.environmentId === selectedProject.environmentId,
    )
    .map((env) => {
      const input: PullRequestListInput = {
        state: prState,
        involvement: "all",
        limit: LIST_LIMIT,
        ...(selectedProject ? { projectId: selectedProject.id } : {}),
        ...(debouncedQuery ? { query: debouncedQuery } : {}),
      };
      return { environmentId: env.environmentId, input };
    });

  const prList = usePullRequestHostList(prTargets);

  const hiddenProjectsForIssues =
    selectedProject === null
      ? undefined
      : filterProjects
          .filter(
            (project) => projectScopeKey(project.environmentId, project.id) !== selectedProjectKey,
          )
          .map((project) => [project.environmentId, project.id] as const);

  const issueListInput: IssueListInput = {
    state: issueState,
    involvement: "all",
    limit: LIST_LIMIT,
    ...(debouncedQuery ? { query: debouncedQuery } : {}),
  };

  const issueTargets =
    issueCapableEnvs.length === 0
      ? []
      : issueListTargets(
          issueCapableEnvs.map((env) => env.environmentId),
          filterProjects,
          hiddenProjectsForIssues,
          issueListInput,
        );

  const issueList = useIssueList(issueTargets);

  // Inspect live details of whichever PR or Issue is currently open so tracker & body links light up immediately.
  const activePrDetailQuery = useEnvironmentQuery(
    activeDetail?.kind === "pr"
      ? pullRequestEnvironment.detail({
          environmentId: activeDetail.environmentId,
          input: { ...activeDetail.reference, allowStale: false },
        })
      : null,
  );
  const activeIssueDetailQuery = useEnvironmentQuery(
    activeDetail?.kind === "issue"
      ? issueEnvironment.detail({
          environmentId: activeDetail.environmentId,
          input: activeDetail.reference,
        })
      : null,
  );

  const rawPrs = prList.data?.entries ?? [];
  const rawIssues: EnvironmentIssueEntry[] = issueList.answers.flatMap(([environmentId, answer]) =>
    answer.entries.map((entry) => ({ ...entry, environmentId })),
  );

  const scopedPrs = selectedProject
    ? rawPrs.filter(
        (pr) =>
          pr.environmentId === selectedProject.environmentId && pr.projectId === selectedProject.id,
      )
    : rawPrs;

  const scopedIssues = selectedProject
    ? rawIssues.filter(
        (issue) =>
          issue.environmentId === selectedProject.environmentId &&
          issue.projectId === selectedProject.id,
      )
    : rawIssues;

  const lowerQuery = searchQuery.trim().toLowerCase();
  const visiblePrs = lowerQuery
    ? scopedPrs.filter(
        (pr) =>
          pr.title.toLowerCase().includes(lowerQuery) ||
          `#${pr.number}`.includes(lowerQuery) ||
          String(pr.number).includes(lowerQuery) ||
          pr.headBranch.toLowerCase().includes(lowerQuery) ||
          pr.repository.toLowerCase().includes(lowerQuery) ||
          (pr.author?.login.toLowerCase().includes(lowerQuery) ?? false),
      )
    : scopedPrs;

  const visibleIssues = lowerQuery
    ? scopedIssues.filter(
        (issue) =>
          issue.title.toLowerCase().includes(lowerQuery) ||
          issue.displayKey.toLowerCase().includes(lowerQuery) ||
          issue.key.toLowerCase().includes(lowerQuery) ||
          issue.scope.toLowerCase().includes(lowerQuery) ||
          (issue.author?.login.toLowerCase().includes(lowerQuery) ?? false),
      )
    : scopedIssues;

  const observedTrackerLinks: ObservedTrackerPrLink[] =
    activeDetail?.kind === "issue" && activeIssueDetailQuery.data
      ? activeIssueDetailQuery.data.linkedPullRequests.map((link) => ({
          issueKey: hubIssueKey({
            environmentId: activeDetail.environmentId,
            projectId: activeDetail.reference.projectId,
            scope: activeDetail.reference.scope,
            key: activeDetail.reference.key,
          }),
          repository: link.repository,
          prNumber: link.number,
          closesIssue: link.closesIssue,
        }))
      : [];

  const observedPrBodies: ObservedPrBodyRefs[] =
    activeDetail?.kind === "pr" && activePrDetailQuery.data?.body
      ? [
          {
            prKey: hubPrKey({
              environmentId: activeDetail.environmentId,
              ...activeDetail.reference,
            }),
            body: activePrDetailQuery.data.body,
          },
        ]
      : [];

  const linkGraph = buildPrIssueLinkGraph({
    pullRequests: visiblePrs,
    issues: visibleIssues,
    observedTrackerLinks,
    observedPrBodies,
  });

  const displayPrs = onlyLinked
    ? visiblePrs.filter((pr) => linkGraph.linkedPrKeys.has(hubPrKey(pr)))
    : visiblePrs;
  const displayIssues = onlyLinked
    ? visibleIssues.filter((issue) => linkGraph.linkedIssueKeys.has(hubIssueKey(issue)))
    : visibleIssues;

  const activePrKey =
    activeDetail?.kind === "pr"
      ? hubPrKey({
          environmentId: activeDetail.environmentId,
          ...activeDetail.reference,
        })
      : null;
  const activeIssueKey =
    activeDetail?.kind === "issue"
      ? hubIssueKey({
          environmentId: activeDetail.environmentId,
          projectId: activeDetail.reference.projectId,
          scope: activeDetail.reference.scope,
          key: activeDetail.reference.key,
        })
      : null;

  const focusPrKey = hoveredPrKey ?? activePrKey;
  const focusIssueKey = hoveredIssueKey ?? activeIssueKey;

  const highlightedIssueKeys = new Set<string>();
  const highlightedPrKeys = new Set<string>();
  if (focusPrKey) {
    for (const match of linkGraph.issuesByPrKey.get(focusPrKey) ?? []) {
      highlightedIssueKeys.add(match.issueKey);
    }
  }
  if (focusIssueKey) {
    for (const match of linkGraph.prsByIssueKey.get(focusIssueKey) ?? []) {
      highlightedPrKeys.add(match.prKey);
    }
  }

  const prKeyByEntry = new Map(visiblePrs.map((pr) => [hubPrKey(pr), pr] as const));
  const issueKeyByEntry = new Map(
    visibleIssues.map((issue) => [hubIssueKey(issue), issue] as const),
  );
  const showMultiRepo = selectedProject === null && filterProjects.length > 1;
  const isRefreshing = prList.isPending || issueList.isPending;

  const handleRefresh = () => {
    prList.refresh();
    issueList.refresh();
  };

  const handleOpenPr = (pr: EnvironmentPullRequestEntry, scrollCorrelated = true) => {
    const key = hubPrKey(pr);
    setActiveDetail({
      kind: "pr",
      environmentId: pr.environmentId,
      reference: {
        projectId: pr.projectId,
        repository: pr.repository,
        number: pr.number,
        host: pr.host,
      },
      listEntry: pr,
    });
    if (scrollCorrelated) {
      const firstIssue = linkGraph.issuesByPrKey.get(key)?.[0];
      if (firstIssue) {
        scrollLinkedElement("data-hub-issue-key", firstIssue.issueKey);
      }
    }
  };

  const handleOpenIssue = (issue: EnvironmentIssueEntry, scrollCorrelated = true) => {
    const key = hubIssueKey(issue);
    setActiveDetail({
      kind: "issue",
      environmentId: issue.environmentId,
      reference: {
        projectId: issue.projectId,
        tracker: issue.tracker,
        host: issue.host,
        scope: issue.scope,
        key: issue.key,
      },
      listEntry: issue,
    });
    if (scrollCorrelated) {
      const firstPr = linkGraph.prsByIssueKey.get(key)?.[0];
      if (firstPr) {
        scrollLinkedElement("data-hub-pr-key", firstPr.prKey);
      }
    }
  };

  const selectedProjectLabel = selectedProject ? selectedProject.title : gt`All projects`;

  return (
    <SidebarInset className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <WorkspacePageHeader electron={isElectron} className="shrink-0">
        <WorkspaceBreadcrumb ariaLabel={gt`PRs & Issues`}>
          <WorkspaceBreadcrumbItem>
            <PullRequestGlyph.pullRequest aria-hidden className="size-4 text-muted-foreground" />
            <span>
              <T>PRs & Issues</T>
            </span>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>

        <div className="ml-auto flex items-center gap-2">
          <Badge variant="outline">
            <T>
              PR <Var>{displayPrs.length}</Var>
            </T>
          </Badge>
          <Badge variant="outline">
            <T>
              Issue <Var>{displayIssues.length}</Var>
            </T>
          </Badge>
          <Badge variant={linkGraph.totalLinkedPairs > 0 ? "info" : "outline"}>
            <Link2Icon className="size-3" />
            <T>Linked pairs · <Var>{linkGraph.totalLinkedPairs}</Var></T>
          </Badge>
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-testid="hub-refresh-btn"
            aria-label={gt`Refresh PRs and issues`}
            onClick={handleRefresh}
          >
            <RefreshIcon size="sm" refreshing={isRefreshing} />
            <T>Refresh</T>
          </Button>
        </div>
      </WorkspacePageHeader>

      {/* Unified Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card/40 px-4 py-2.5">
        <div className="flex min-w-56 flex-1 max-w-md items-center gap-2">
          <SearchIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            data-testid="hub-search-input"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={gt`Search titles, IDs, branches or authors…`}
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
          {(
            [
              { value: "open", label: gt`Open` },
              { value: "closed", label: gt`Closed` },
              { value: "all", label: gt`All` },
            ] as const
          ).map((item) => (
            <Button
              key={item.value}
              type="button"
              size="xs"
              variant={stateFilter === item.value ? "secondary" : "ghost"}
              data-testid={`hub-state-${item.value}`}
              onClick={() => setStateFilter(item.value)}
            >
              {item.label}
            </Button>
          ))}
        </div>

        {filterProjects.length > 1 ? (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  data-testid="hub-project-filter"
                />
              }
            >
              <span className="max-w-36 truncate">{selectedProjectLabel}</span>
              <ChevronDownIcon className="size-3.5 opacity-70" />
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuItem onClick={() => setSelectedProjectKey("all")}>
                <span className="flex w-full items-center justify-between gap-2">
                  <span>
                    <T>All projects</T>
                  </span>
                  {selectedProjectKey === "all" ? <CheckIcon className="size-3.5" /> : null}
                </span>
              </MenuItem>
              {filterProjects.map((project) => {
                const key = projectScopeKey(project.environmentId, project.id);
                return (
                  <MenuItem key={key} onClick={() => setSelectedProjectKey(key)}>
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="truncate">{project.title}</span>
                      {selectedProjectKey === key ? <CheckIcon className="size-3.5" /> : null}
                    </span>
                  </MenuItem>
                );
              })}
            </MenuPopup>
          </Menu>
        ) : null}

        <Button
          type="button"
          size="xs"
          variant={onlyLinked ? "default" : "outline"}
          data-testid="hub-filter-linked"
          onClick={() => setOnlyLinked((prev) => !prev)}
        >
          <Link2Icon className="size-3.5" />
          <T>Linked only</T>
        </Button>
      </div>

      {/* Main Split Board + Inline Detail Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          data-testid="pr-issue-hub-board"
          className="grid min-h-0 min-w-0 flex-1 grid-cols-1 divide-y divide-border overflow-hidden lg:grid-cols-2 lg:divide-x lg:divide-y-0"
        >
          {/* Left Column: Pull Requests */}
          <section
            data-testid="hub-pr-column"
            className="flex min-h-0 flex-col overflow-hidden bg-background"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border/80 bg-card/30 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <PullRequestGlyph.pullRequest aria-hidden className="size-4 text-pivot-accent" />
                <h2 className="text-xs font-semibold tracking-wide text-foreground">
                  <T>Pull Requests</T>
                </h2>
                <Badge variant="outline">{displayPrs.length}</Badge>
              </div>
              {prList.isPending ? <Spinner size="sm" tone="muted" /> : null}
            </div>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
              {!pullRequestsSupported && displayPrs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  <T>No connected host supports pull requests in this workspace.</T>
                </div>
              ) : displayPrs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  {prList.isPending ? (
                    <T>Loading pull requests…</T>
                  ) : onlyLinked ? (
                    <T>No linked pull requests match. Turn off Linked only to see all results.</T>
                  ) : (
                    <T>No matching pull requests.</T>
                  )}
                </div>
              ) : (
                displayPrs.map((pr) => {
                  const key = hubPrKey(pr);
                  const linkedIssues: ReadonlyArray<LinkedIssueMatch> =
                    linkGraph.issuesByPrKey.get(key) ?? [];
                  const isSelected = activePrKey === key;
                  const isLinkedHighlight = highlightedPrKeys.has(key);

                  return (
                    <div
                      key={key}
                      data-testid="hub-pr-row"
                      data-hub-pr-key={key}
                      onMouseEnter={() => setHoveredPrKey(key)}
                      onMouseLeave={() =>
                        setHoveredPrKey((current) => (current === key ? null : current))
                      }
                      className={cn(
                        "rounded-xl border p-3 transition",
                        isSelected
                          ? "border-pivot-accent bg-pivot-accent/12 ring-1 ring-pivot-accent/45"
                          : isLinkedHighlight
                            ? "border-pivot-accent/70 bg-pivot-accent/8 ring-1 ring-pivot-accent/35"
                            : "border-border/80 bg-card/60 hover:border-border hover:bg-card",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenPr(pr)}
                        className="flex w-full cursor-pointer items-start gap-2.5 text-left"
                      >
                        <PullRequestRowGlyph
                          state={pr.state}
                          isDraft={pr.isDraft}
                          mergeability={pr.mergeability}
                          baseBranch={pr.baseBranch}
                          className="mt-0.5"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 text-xs font-medium leading-snug text-foreground">
                              <span className={cn(PULL_REQUEST_ROW_NUMBER_CLASS, "mr-1.5")}>
                                #{pr.number}
                              </span>
                              <span>{pr.title}</span>
                            </div>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-muted-foreground">
                            <PullRequestRowAuthor actor={pr.author} />
                            <span className="max-w-44 truncate rounded bg-muted/60 px-1.5 py-0.5 font-mono text-foreground/80">
                              {pr.headBranch}
                            </span>
                            {showMultiRepo ? (
                              <span className="truncate">{pr.repository}</span>
                            ) : null}
                            <span className="ml-auto shrink-0 tabular-nums">
                              <RelativeTime timestamp={pr.updatedAt} />
                            </span>
                          </div>
                        </div>
                      </button>

                      {linkedIssues.length > 0 ? (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
                          <span className="inline-flex items-center gap-1 text-2xs text-pivot-accent">
                            <Link2Icon className="size-3" />
                            <T>Linked issues</T>
                          </span>
                          {linkedIssues.map((match) => (
                            <Button
                              key={match.issueKey}
                              type="button"
                              size="xs"
                              variant="outline"
                              data-testid="hub-pr-linked-issue-chip"
                              onClick={() => {
                                handleOpenIssue(match.issue, false);
                                scrollLinkedElement("data-hub-issue-key", match.issueKey);
                              }}
                            >
                              <span>{match.issue.displayKey}</span>
                              <span className="text-muted-foreground">
                                · {reasonBadgeLabel(match.reason, gt)}
                              </span>
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Right Column: Issues */}
          <section
            data-testid="hub-issue-column"
            className="flex min-h-0 flex-col overflow-hidden bg-background"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border/80 bg-card/30 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <IssueGlyph.issue aria-hidden className="size-4 text-success" />
                <h2 className="text-xs font-semibold tracking-wide text-foreground">
                  <T>Issues</T>
                </h2>
                <Badge variant="outline">{displayIssues.length}</Badge>
              </div>
              {issueList.isPending ? <Spinner size="sm" tone="muted" /> : null}
            </div>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
              {!issuesSupported && displayIssues.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  <T>No issue tracker is connected to this workspace.</T>
                </div>
              ) : displayIssues.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  {issueList.isPending ? (
                    <T>Loading issues…</T>
                  ) : onlyLinked ? (
                    <T>No linked issues match. Turn off Linked only to see all results.</T>
                  ) : (
                    <T>No matching issues.</T>
                  )}
                </div>
              ) : (
                displayIssues.map((issue) => {
                  const key = hubIssueKey(issue);
                  const linkedPrs: ReadonlyArray<LinkedPrMatch> =
                    linkGraph.prsByIssueKey.get(key) ?? [];
                  const isSelected = activeIssueKey === key;
                  const isLinkedHighlight = highlightedIssueKeys.has(key);
                  const tracker = issueTrackerPresentation(issue.tracker);

                  return (
                    <div
                      key={key}
                      data-testid="hub-issue-row"
                      data-hub-issue-key={key}
                      onMouseEnter={() => setHoveredIssueKey(key)}
                      onMouseLeave={() =>
                        setHoveredIssueKey((current) => (current === key ? null : current))
                      }
                      className={cn(
                        "rounded-xl border p-3 transition",
                        isSelected
                          ? "border-pivot-accent bg-pivot-accent/12 ring-1 ring-pivot-accent/45"
                          : isLinkedHighlight
                            ? "border-pivot-accent/70 bg-pivot-accent/8 ring-1 ring-pivot-accent/35"
                            : "border-border/80 bg-card/60 hover:border-border hover:bg-card",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenIssue(issue)}
                        className="flex w-full cursor-pointer items-start gap-2.5 text-left"
                      >
                        <span className="mt-0.5 shrink-0">
                          <IssueStateGlyph state={issue.state} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium leading-snug text-foreground">
                            <span className={cn(PULL_REQUEST_ROW_NUMBER_CLASS, "mr-1.5")}>
                              {issue.displayKey}
                            </span>
                            <span>{issue.title}</span>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
                            <PullRequestRowAuthor actor={issue.author} />
                            <span className="inline-flex items-center gap-1">
                              <tracker.Icon aria-hidden className="size-3" />
                            </span>
                            {showMultiRepo ? <span className="truncate">{issue.scope}</span> : null}
                            {issue.labels.slice(0, 2).map((label) => (
                              <PullRequestLabelChip key={label.name} label={label} />
                            ))}
                            {issue.commentCount > 0 ? (
                              <span className="inline-flex items-center gap-0.5 tabular-nums">
                                <MessageSquareIcon aria-hidden className="size-3" />
                                {issue.commentCount}
                              </span>
                            ) : null}
                            <span className="ml-auto shrink-0 tabular-nums">
                              <RelativeTime timestamp={issue.updatedAt} />
                            </span>
                          </div>
                        </div>
                      </button>

                      {linkedPrs.length > 0 ? (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
                          <span className="inline-flex items-center gap-1 text-2xs text-pivot-accent">
                            <Link2Icon className="size-3" />
                            <T>Linked PRs</T>
                          </span>
                          {linkedPrs.map((match) => (
                            <Button
                              key={match.prKey}
                              type="button"
                              size="xs"
                              variant="outline"
                              data-testid="hub-issue-linked-pr-chip"
                              onClick={() => {
                                handleOpenPr(match.pr, false);
                                scrollLinkedElement("data-hub-pr-key", match.prKey);
                              }}
                            >
                              <span>
                                <T>
                                  PR #<Var>{match.pr.number}</Var>
                                </T>
                              </span>
                              <span className="text-muted-foreground">
                                · {reasonBadgeLabel(match.reason, gt)}
                              </span>
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>

        {/* Inline Right Detail Drawer */}
        {activeDetail !== null ? (
          <aside
            data-testid="hub-detail-drawer"
            className="flex min-h-0 w-[min(560px,46vw)] shrink-0 flex-col border-l border-border bg-background"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-card/50 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
                {activeDetail.kind === "pr" ? (
                  <>
                    <PullRequestGlyph.pullRequest
                      aria-hidden
                      className="size-4 text-pivot-accent"
                    />
                    <span className="truncate">
                      <T>
                        PR #<Var>{activeDetail.reference.number}</Var>
                      </T>
                    </span>
                  </>
                ) : (
                  <>
                    <IssueGlyph.issue aria-hidden className="size-4 text-success" />
                    <span className="truncate">
                      <T>
                        Issue #<Var>{activeDetail.reference.key}</Var>
                      </T>
                    </span>
                  </>
                )}
              </div>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                data-testid="hub-detail-close"
                aria-label={gt`Close details`}
                onClick={() => setActiveDetail(null)}
              >
                <XIcon className="size-3.5" />
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              <PullRequestMarkdownPanelContext value={PULL_REQUESTS_PANEL_REF}>
                {activeDetail.kind === "pr" ? (
                  <PullRequestDetailPanel
                    key={`${activeDetail.environmentId}:${activeDetail.reference.projectId}:${activeDetail.reference.repository}#${activeDetail.reference.number}`}
                    environmentId={activeDetail.environmentId}
                    shortcutsEnabled={false}
                    getShortcutContext={getHubShortcutContext}
                    reference={activeDetail.reference}
                    listEntry={activeDetail.listEntry}
                    onClose={() => setActiveDetail(null)}
                    onSelectPullRequest={(reference) => {
                      const matched = prKeyByEntry.get(
                        hubPrKey({
                          environmentId: activeDetail.environmentId,
                          projectId: reference.projectId,
                          repository: reference.repository,
                          number: reference.number,
                        }),
                      );
                      setActiveDetail({
                        kind: "pr",
                        environmentId: activeDetail.environmentId,
                        reference,
                        listEntry: matched ?? null,
                      });
                    }}
                    onActed={(_action, phase) => {
                      if (phase === "done") handleRefresh();
                    }}
                  />
                ) : (
                  <IssueDetailPanel
                    key={`${activeDetail.environmentId}:${activeDetail.reference.scope}#${activeDetail.reference.key}`}
                    environmentId={activeDetail.environmentId}
                    reference={activeDetail.reference}
                    listEntry={activeDetail.listEntry}
                    onSelectPullRequest={(reference) => {
                      const matched = prKeyByEntry.get(
                        hubPrKey({
                          environmentId: activeDetail.environmentId,
                          projectId: reference.projectId,
                          repository: reference.repository,
                          number: reference.number,
                        }),
                      );
                      setActiveDetail({
                        kind: "pr",
                        environmentId: activeDetail.environmentId,
                        reference,
                        listEntry: matched ?? null,
                      });
                    }}
                    onSelectIssue={(reference) => {
                      const candidateKey = hubIssueKey({
                        environmentId: activeDetail.environmentId,
                        projectId: reference.projectId,
                        scope: reference.scope,
                        key: reference.key,
                      });
                      setActiveDetail({
                        kind: "issue",
                        environmentId: activeDetail.environmentId,
                        reference,
                        listEntry: issueKeyByEntry.get(candidateKey) ?? null,
                      });
                    }}
                  />
                )}
              </PullRequestMarkdownPanelContext>
            </div>
          </aside>
        ) : null}
      </div>
    </SidebarInset>
  );
}

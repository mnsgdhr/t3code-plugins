import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";

import type { EnvironmentPullRequestEntry } from "../pullRequest/pullRequestList.logic";

export type PrIssueLinkReason = "tracker" | "closes" | "mentions" | "branch" | "key";

export interface ObservedTrackerPrLink {
  readonly issueKey: string;
  readonly repository: string;
  readonly prNumber: number;
  readonly closesIssue: boolean;
}

export interface ObservedPrBodyRefs {
  readonly prKey: string;
  readonly body: string;
}

export interface LinkedIssueMatch {
  readonly issueKey: string;
  readonly issue: EnvironmentIssueEntry;
  readonly reason: PrIssueLinkReason;
}

export interface LinkedPrMatch {
  readonly prKey: string;
  readonly pr: EnvironmentPullRequestEntry;
  readonly reason: PrIssueLinkReason;
}

export interface PrIssueLinkGraph {
  readonly issuesByPrKey: ReadonlyMap<string, ReadonlyArray<LinkedIssueMatch>>;
  readonly prsByIssueKey: ReadonlyMap<string, ReadonlyArray<LinkedPrMatch>>;
  readonly linkedPrKeys: ReadonlySet<string>;
  readonly linkedIssueKeys: ReadonlySet<string>;
  readonly totalLinkedPairs: number;
}

const REASON_PRIORITY: Readonly<Record<PrIssueLinkReason, number>> = {
  tracker: 5,
  closes: 4,
  key: 3,
  mentions: 2,
  branch: 1,
};

const CLOSING_KEYWORD_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s*#(\d+)\b/gi;
const HASH_MENTION_RE = /(?:^|[^\w/])#(\d+)\b/g;
const BRANCH_NUMBER_RE =
  /(?:^|[/_-])(?:issue[s]?[/_-]?|fix[/_-]?|feat[/_-]?|bug[/_-]?|gh[/_-]?)?(\d{1,6})(?=$|[/_-])/gi;
const NON_NUMERIC_TRACKER_KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/i;

export function hubPrKey(
  pr: Pick<EnvironmentPullRequestEntry, "environmentId" | "projectId" | "repository" | "number">,
): string {
  return `${pr.environmentId}:${pr.projectId}:${pr.repository.toLowerCase()}#${pr.number}`;
}

export function hubIssueKey(
  issue: Pick<EnvironmentIssueEntry, "environmentId" | "projectId" | "scope" | "key">,
): string {
  return `${issue.environmentId}:${issue.projectId}:${issue.scope.toLowerCase()}#${issue.key.toLowerCase()}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsTrackerKey(haystack: string, key: string): boolean {
  if (!haystack) return false;
  const escaped = escapeRegExp(key);
  const pattern = new RegExp(`(?:^|[^a-zA-Z0-9])${escaped}(?:$|[^a-zA-Z0-9])`, "i");
  return pattern.test(haystack);
}

function extractClosingNumbers(text: string): ReadonlySet<string> {
  const result = new Set<string>();
  CLOSING_KEYWORD_RE.lastIndex = 0;
  let match = CLOSING_KEYWORD_RE.exec(text);
  while (match !== null) {
    if (match[1]) result.add(match[1]);
    match = CLOSING_KEYWORD_RE.exec(text);
  }
  return result;
}

function extractHashNumbers(text: string): ReadonlySet<string> {
  const result = new Set<string>();
  HASH_MENTION_RE.lastIndex = 0;
  let match = HASH_MENTION_RE.exec(text);
  while (match !== null) {
    if (match[1]) result.add(match[1]);
    match = HASH_MENTION_RE.exec(text);
  }
  return result;
}

function extractBranchNumbers(branch: string): ReadonlySet<string> {
  const result = new Set<string>();
  BRANCH_NUMBER_RE.lastIndex = 0;
  let match = BRANCH_NUMBER_RE.exec(branch);
  while (match !== null) {
    if (match[1]) {
      const normalized = String(Number.parseInt(match[1], 10));
      if (normalized !== "0" && normalized !== "NaN") result.add(normalized);
    }
    match = BRANCH_NUMBER_RE.exec(branch);
  }
  return result;
}

export function buildPrIssueLinkGraph({
  pullRequests,
  issues,
  observedTrackerLinks = [],
  observedPrBodies = [],
}: {
  readonly pullRequests: ReadonlyArray<EnvironmentPullRequestEntry>;
  readonly issues: ReadonlyArray<EnvironmentIssueEntry>;
  readonly observedTrackerLinks?: ReadonlyArray<ObservedTrackerPrLink>;
  readonly observedPrBodies?: ReadonlyArray<ObservedPrBodyRefs>;
}): PrIssueLinkGraph {
  const prByKey = new Map<string, EnvironmentPullRequestEntry>();
  const prsByRepoAndNumber = new Map<string, EnvironmentPullRequestEntry[]>();
  for (const pr of pullRequests) {
    const pKey = hubPrKey(pr);
    prByKey.set(pKey, pr);
    const repoNumKey = `${pr.repository.toLowerCase()}#${pr.number}`;
    const list = prsByRepoAndNumber.get(repoNumKey) ?? [];
    list.push(pr);
    prsByRepoAndNumber.set(repoNumKey, list);
  }

  const issueByKey = new Map<string, EnvironmentIssueEntry>();
  const issuesByScopeAndKey = new Map<string, EnvironmentIssueEntry[]>();
  const nonNumericIssuesByProject = new Map<string, EnvironmentIssueEntry[]>();
  for (const issue of issues) {
    const iKey = hubIssueKey(issue);
    issueByKey.set(iKey, issue);
    const scopeKey = `${issue.scope.toLowerCase()}#${issue.key.toLowerCase()}`;
    const scopedList = issuesByScopeAndKey.get(scopeKey) ?? [];
    scopedList.push(issue);
    issuesByScopeAndKey.set(scopeKey, scopedList);

    if (NON_NUMERIC_TRACKER_KEY_RE.test(issue.key)) {
      const projectKey = `${issue.environmentId}:${issue.projectId}`;
      const projectList = nonNumericIssuesByProject.get(projectKey) ?? [];
      projectList.push(issue);
      nonNumericIssuesByProject.set(projectKey, projectList);
    }
  }

  const prBodyByKey = new Map<string, string>();
  for (const entry of observedPrBodies) {
    const prev = prBodyByKey.get(entry.prKey) ?? "";
    prBodyByKey.set(entry.prKey, prev ? `${prev}\n${entry.body}` : entry.body);
  }

  const pairReasons = new Map<
    string,
    { prKey: string; issueKey: string; reason: PrIssueLinkReason }
  >();

  const recordPair = (prKey: string, issueKey: string, reason: PrIssueLinkReason) => {
    const pairId = `${prKey}=>${issueKey}`;
    const existing = pairReasons.get(pairId);
    if (!existing || REASON_PRIORITY[reason] > REASON_PRIORITY[existing.reason]) {
      pairReasons.set(pairId, { prKey, issueKey, reason });
    }
  };

  // 1. Authoritative tracker links (from GitHub/Linear/GitLab IssueDetail.linkedPullRequests)
  for (const link of observedTrackerLinks) {
    if (!issueByKey.has(link.issueKey)) continue;
    const matchedPrs =
      prsByRepoAndNumber.get(`${link.repository.toLowerCase()}#${link.prNumber}`) ?? [];
    for (const pr of matchedPrs) {
      recordPair(hubPrKey(pr), link.issueKey, "tracker");
    }
  }

  // 2. Scan PR title, branch, and observed body against same-repo numeric issues & same-project keys
  for (const pr of pullRequests) {
    const pKey = hubPrKey(pr);
    const repoLower = pr.repository.toLowerCase();
    const extraBody = prBodyByKey.get(pKey) ?? "";
    const combinedText = extraBody ? `${pr.title}\n${extraBody}` : pr.title;

    for (const issueNum of extractClosingNumbers(combinedText)) {
      const matchedIssues = issuesByScopeAndKey.get(`${repoLower}#${issueNum}`) ?? [];
      for (const issue of matchedIssues) {
        recordPair(pKey, hubIssueKey(issue), "closes");
      }
    }

    for (const issueNum of extractHashNumbers(combinedText)) {
      const matchedIssues = issuesByScopeAndKey.get(`${repoLower}#${issueNum}`) ?? [];
      for (const issue of matchedIssues) {
        recordPair(pKey, hubIssueKey(issue), "mentions");
      }
    }

    for (const issueNum of extractBranchNumbers(pr.headBranch)) {
      const matchedIssues = issuesByScopeAndKey.get(`${repoLower}#${issueNum}`) ?? [];
      for (const issue of matchedIssues) {
        recordPair(pKey, hubIssueKey(issue), "branch");
      }
    }

    const projectKey = `${pr.environmentId}:${pr.projectId}`;
    const trackerIssues = nonNumericIssuesByProject.get(projectKey) ?? [];
    for (const issue of trackerIssues) {
      const textWithBranch = `${combinedText}\n${pr.headBranch}`;
      if (containsTrackerKey(textWithBranch, issue.key)) {
        recordPair(pKey, hubIssueKey(issue), "key");
      }
    }
  }

  // 3. Reverse #pr.number mentions inside Issue titles (same repository)
  for (const issue of issues) {
    const iKey = hubIssueKey(issue);
    const scopeLower = issue.scope.toLowerCase();
    for (const num of extractHashNumbers(issue.title)) {
      const matchedPrs = prsByRepoAndNumber.get(`${scopeLower}#${num}`) ?? [];
      for (const pr of matchedPrs) {
        recordPair(hubPrKey(pr), iKey, "mentions");
      }
    }
  }

  const issuesByPrKey = new Map<string, LinkedIssueMatch[]>();
  const prsByIssueKey = new Map<string, LinkedPrMatch[]>();
  const linkedPrKeys = new Set<string>();
  const linkedIssueKeys = new Set<string>();

  for (const { prKey, issueKey, reason } of pairReasons.values()) {
    const pr = prByKey.get(prKey);
    const issue = issueByKey.get(issueKey);
    if (!pr || !issue) continue;

    linkedPrKeys.add(prKey);
    linkedIssueKeys.add(issueKey);

    const issueMatches = issuesByPrKey.get(prKey) ?? [];
    issueMatches.push({ issueKey, issue, reason });
    issuesByPrKey.set(prKey, issueMatches);

    const prMatches = prsByIssueKey.get(issueKey) ?? [];
    prMatches.push({ prKey, pr, reason });
    prsByIssueKey.set(issueKey, prMatches);
  }

  return {
    issuesByPrKey,
    prsByIssueKey,
    linkedPrKeys,
    linkedIssueKeys,
    totalLinkedPairs: pairReasons.size,
  };
}

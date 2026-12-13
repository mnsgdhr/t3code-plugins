import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  SourceControlProviderKind,
} from "@t3tools/contracts";
import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentPullRequestEntry } from "../pullRequest/pullRequestList.logic";
import { buildPrIssueLinkGraph, hubIssueKey, hubPrKey } from "./prIssueCorrelation.logic";

const ENV_ID = EnvironmentId.make("env-local");
const PROJ_A = ProjectId.make("proj-a");
const PROJ_B = ProjectId.make("proj-b");

function makePr(
  overrides: Partial<EnvironmentPullRequestEntry> & {
    readonly number: number;
    readonly title: string;
  },
): EnvironmentPullRequestEntry {
  return {
    environmentId: ENV_ID,
    provider: SourceControlProviderKind.make("github"),
    host: "github.com",
    projectId: PROJ_A,
    projectTitle: "repo-a",
    repository: "acme/repo-a",
    url: `https://github.com/acme/repo-a/pull/${overrides.number}`,
    author: { login: "alice", name: "Alice", avatarUrl: null },
    headBranch: `feat/pr-${overrides.number}`,
    baseBranch: "main",
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    additions: 10,
    deletions: 2,
    createdAt: "2026-11-28T00:00:00Z",
    updatedAt: "2026-11-28T01:00:00Z",
    viewerReviewRequested: false,
    labels: [],
    ...overrides,
  };
}

function makeIssue(
  overrides: Partial<EnvironmentIssueEntry> & {
    readonly key: string;
    readonly title: string;
  },
): EnvironmentIssueEntry {
  return {
    environmentId: ENV_ID,
    tracker: IssueTrackerKind.make("github"),
    host: "github.com",
    projectId: PROJ_A,
    projectTitle: "repo-a",
    scope: "acme/repo-a",
    displayKey: `#${overrides.key}`,
    url: `https://github.com/acme/repo-a/issues/${overrides.key}`,
    author: { login: "bob", name: "Bob", avatarUrl: null },
    state: { category: "open", name: "open" },
    createdAt: "2026-11-27T00:00:00Z",
    updatedAt: "2026-11-27T01:00:00Z",
    closedAt: null,
    assignees: [],
    labels: [],
    commentCount: 0,
    ...overrides,
  };
}

describe("buildPrIssueLinkGraph", () => {
  it("links closing keywords in PR title only within matching repository", () => {
    const pr = makePr({ number: 12, title: "Fix auth callback (Fixes #42)" });
    const issueSameRepo = makeIssue({ key: "42", title: "Auth callback fails" });
    const issueOtherRepo = makeIssue({
      projectId: PROJ_B,
      projectTitle: "repo-b",
      scope: "acme/repo-b",
      key: "42",
      title: "Unrelated #42 in repo-b",
    });

    const graph = buildPrIssueLinkGraph({
      pullRequests: [pr],
      issues: [issueSameRepo, issueOtherRepo],
    });

    const pKey = hubPrKey(pr);
    const sameKey = hubIssueKey(issueSameRepo);
    const otherKey = hubIssueKey(issueOtherRepo);

    expect(graph.totalLinkedPairs).toBe(1);
    expect(graph.issuesByPrKey.get(pKey)?.map((m) => [m.issueKey, m.reason])).toEqual([
      [sameKey, "closes"],
    ]);
    expect(graph.prsByIssueKey.get(sameKey)?.map((m) => m.prKey)).toEqual([pKey]);
    expect(graph.linkedIssueKeys.has(otherKey)).toBe(false);
  });

  it("links PR branch numbers against existing issues and ignores unmatched numbers", () => {
    const pr = makePr({
      number: 55,
      title: "Harden token refresh",
      headBranch: "fix/108-auth-token-2026",
    });
    const issue108 = makeIssue({ key: "108", title: "Token refresh race" });

    const graph = buildPrIssueLinkGraph({
      pullRequests: [pr],
      issues: [issue108],
    });

    expect(graph.issuesByPrKey.get(hubPrKey(pr))?.map((m) => [m.issue.key, m.reason])).toEqual([
      ["108", "branch"],
    ]);
  });

  it("matches non-numeric tracker keys such as Linear ENG-77 within the same project", () => {
    const pr = makePr({
      number: 80,
      title: "ENG-77 support dark scrollbars",
      headBranch: "feat/eng-77-scrollbars",
    });
    const linearIssue = makeIssue({
      tracker: IssueTrackerKind.make("linear"),
      host: "linear.app",
      scope: "ENG",
      key: "ENG-77",
      displayKey: "ENG-77",
      title: "Support dark scrollbars",
    });

    const graph = buildPrIssueLinkGraph({
      pullRequests: [pr],
      issues: [linearIssue],
    });

    expect(graph.issuesByPrKey.get(hubPrKey(pr))?.map((m) => [m.issue.key, m.reason])).toEqual([
      ["ENG-77", "key"],
    ]);
  });

  it("combines observed tracker links and PR body references with proper priority", () => {
    const prFromTracker = makePr({
      number: 301,
      title: "Refactor session router",
      headBranch: "refactor/router",
    });
    const prFromBody = makePr({
      number: 302,
      title: "Add unit coverage",
      headBranch: "test/coverage",
    });
    const issueA = makeIssue({ key: "91", title: "Router cleanup" });
    const issueB = makeIssue({ key: "99", title: "Missing test cases" });

    const graph = buildPrIssueLinkGraph({
      pullRequests: [prFromTracker, prFromBody],
      issues: [issueA, issueB],
      observedTrackerLinks: [
        {
          issueKey: hubIssueKey(issueA),
          repository: "acme/repo-a",
          prNumber: 301,
          closesIssue: true,
        },
      ],
      observedPrBodies: [
        {
          prKey: hubPrKey(prFromBody),
          body: "Automated follow-up.\nCloses #99",
        },
      ],
    });

    expect(graph.totalLinkedPairs).toBe(2);
    expect(graph.prsByIssueKey.get(hubIssueKey(issueA))?.map((m) => m.reason)).toEqual(["tracker"]);
    expect(graph.prsByIssueKey.get(hubIssueKey(issueB))?.map((m) => m.reason)).toEqual(["closes"]);
  });
});

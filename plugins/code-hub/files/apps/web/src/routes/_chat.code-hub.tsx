import { createFileRoute } from "@tanstack/react-router";

import { PivotPrIssueHubPage } from "../components/pivot/PivotPrIssueHubPage";

export const Route = createFileRoute("/_chat/code-hub")({
  component: PivotPrIssueHubPage,
});

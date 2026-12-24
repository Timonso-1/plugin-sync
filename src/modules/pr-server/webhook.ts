import { getModuleConfig } from "../config";
import { findRepo } from "./policy";
import { findPullNumbers } from "./github";
import { enqueuePrDelete, enqueuePrDeploy } from "./service";
import { findPrServer } from "./store";

interface PullRequestEvent {
  action?: string;
  number?: number;
  repository?: { full_name?: string };
}

interface WorkflowRunEvent {
  action?: string;
  repository?: { full_name?: string };
  workflow_run?: {
    event?: string;
    conclusion?: string | null;
    head_branch?: string | null;
    pull_requests?: { number: number }[];
  };
}

/** Übersetzt Ereignisse in Aufgaben. Alle Prüfungen (Fork, Account, Commit) macht die Aufgabe selbst über die API. */
export async function handlePrEvent(name: string, event: unknown): Promise<boolean> {
  return name === "pull_request"
    ? onPullRequest(event as PullRequestEvent)
    : name === "workflow_run" && onWorkflowRun(event as WorkflowRunEvent);
}

async function onPullRequest({ action, number, repository }: PullRequestEvent): Promise<boolean> {
  const repo = repository?.full_name;
  if (!repo || !Number.isInteger(number)) return false;
  if (action === "closed") {
    // Auch bei abgeschaltetem Modul, sonst bliebe der Server liegen
    const row = await findPrServer(repo, number!);
    if (!row || row.status === "deleted") return false;
    await enqueuePrDelete(row, "closed");
    return true;
  }
  // Beim Wiederöffnen gibt es oft schon ein fertiges Artefakt. Bei neuen Commits meldet sich workflow_run.
  if (action !== "reopened") return false;
  const config = await getModuleConfig("pr-server");
  if (!config.enabled || !findRepo(config, repo)) return false;
  await enqueuePrDeploy(repo, number!);
  return true;
}

async function onWorkflowRun({ action, repository, workflow_run: run }: WorkflowRunEvent): Promise<boolean> {
  const repo = repository?.full_name;
  if (!repo || action !== "completed" || run?.event !== "pull_request" || run.conclusion !== "success") return false;
  const config = await getModuleConfig("pr-server");
  if (!config.enabled || !findRepo(config, repo)) return false;

  let numbers = (run.pull_requests ?? []).map((pull) => pull.number);
  if (!numbers.length && run.head_branch) numbers = await findPullNumbers(repo, run.head_branch);
  for (const number of numbers) await enqueuePrDeploy(repo, number);
  return numbers.length > 0;
}

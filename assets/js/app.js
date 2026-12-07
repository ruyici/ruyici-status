import {currentFreshness, loadSnapshot} from "./data.js";

const byId = (id) => document.getElementById(id);
const healthValues = ["healthy", "in_progress", "warning", "critical", "unavailable", "unknown"];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function externalLink(url, label) {
  if (!url) return element("span", "muted", label);
  const link = element("a", "external-link", label);
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function dateTime(value) {
  if (!value) return "unavailable";
  return new Intl.DateTimeFormat(undefined, {dateStyle: "medium", timeStyle: "short", timeZone: "UTC"}).format(new Date(value)) + " UTC";
}

function duration(seconds) {
  if (seconds === null || seconds === undefined) return "unavailable";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function statusClass(value) {
  return healthValues.includes(value) ? value.replace("_", "-") : "unknown";
}

function setSignal(prefix, state, detail) {
  byId(`${prefix}-state`).textContent = state.replace("_", " ").toUpperCase();
  byId(`${prefix}-detail`).textContent = detail;
  byId(`${prefix}-lamp`).className = `lamp ${statusClass(state)}`;
}

function overallHealth(latest) {
  const states = latest.projects.map((project) => project.health);
  if (states.includes("critical")) return "critical";
  if (states.includes("warning") || latest.monitor.status === "degraded") return "warning";
  if (states.includes("unavailable") || latest.monitor.status === "unavailable") return "unavailable";
  if (states.includes("in_progress")) return "in_progress";
  return states.every((state) => state === "healthy") ? "healthy" : "unknown";
}

function renderRun(run) {
  const row = element("div", "run-row");
  const identity = element("div", "run-identity");
  identity.append(element("span", `status-tag ${statusClass(run.conclusion || run.status)}`, run.conclusion || run.status));
  identity.append(externalLink(run.external_url, `${run.name} #${run.external_id}.${run.attempt}`));
  row.append(identity);

  const details = element("div", "run-details");
  details.append(element("span", "mono", run.revision ? run.revision.slice(0, 9) : "no revision"));
  details.append(element("span", "", run.branch || "branch unavailable"));
  details.append(element("span", "", run.completed_at === null ? "completion time unavailable" : dateTime(run.completed_at)));
  details.append(element("span", "", run.duration_seconds === null ? "duration unavailable" : duration(run.duration_seconds)));
  row.append(details);
  return row;
}

function renderWorkflow(workflow) {
  const block = element("section", "workflow");
  const heading = element("div", "workflow-heading");
  const title = element("div");
  title.append(element("span", `status-tag ${statusClass(workflow.health)}`, workflow.health));
  title.append(externalLink(workflow.external_url, workflow.name));
  heading.append(title);
  heading.append(element("span", "workflow-provider", workflow.provider.replace("_", " ")));
  block.append(heading);

  const telemetry = element("div", "telemetry");
  telemetry.append(element("span", "", `COLLECTION ${workflow.last_collection_status.toUpperCase()}`));
  telemetry.append(element("span", "", `LAST POLL ${dateTime(workflow.last_collection_at)}`));
  telemetry.append(element("span", "", workflow.repository || "repository unavailable"));
  block.append(telemetry);

  const runs = element("div", "runs");
  runs.append(element("p", "run-label", "RECENT RUNS"));
  if (workflow.runs.length === 0) runs.append(element("p", "empty-copy", "No recent runs supplied."));
  workflow.runs.forEach((run) => runs.append(renderRun(run)));
  block.append(runs);
  return block;
}

function renderProjects(latest) {
  const target = byId("projects");
  target.replaceChildren();
  latest.projects.forEach((project, index) => {
    const article = element("article", "project");
    const header = element("header", "project-heading");
    header.append(element("span", "project-ordinal", String(index + 1).padStart(2, "0")));
    const name = element("h3");
    name.append(externalLink(project.project_url, project.name));
    header.append(name);
    header.append(element("span", `health-readout ${statusClass(project.health)}`, project.health.replace("_", " ")));
    article.append(header);
    const workflows = element("div", "workflow-list");
    project.workflows.forEach((workflow) => workflows.append(renderWorkflow(workflow)));
    article.append(workflows);
    target.append(article);
  });
}

function metric(label, value) {
  const item = element("div", "history-metric");
  item.append(element("span", "label", label));
  item.append(element("strong", "", String(value)));
  return item;
}

function renderHistory(history) {
  const target = byId("history");
  target.replaceChildren();
  const unavailable = history.windows.every((window) => window.coverage.state === "unavailable");
  const partial = !unavailable && history.windows.some((window) => window.coverage.state !== "complete");
  byId("history-warning").textContent = unavailable
    ? "HISTORY UNAVAILABLE: no historical observations can be reported. Zero values in the transport are placeholders, not observed counts."
    : partial
      ? "PARTIAL COVERAGE: counts below reflect only collected records. They are not complete trend statistics; charts are intentionally suppressed."
      : "Coverage is complete for the supplied windows.";
  byId("history-warning").className = `coverage-warning${unavailable ? " unavailable" : partial ? " warning" : ""}`;
  history.windows.forEach((window) => {
    const article = element("article", "history-window");
    const heading = element("header");
    heading.append(element("strong", "window-days", `${window.days} DAYS`));
    heading.append(element("span", `status-tag ${window.coverage.state === "complete" ? "healthy" : window.coverage.state}`, `${window.coverage.state} coverage`));
    article.append(heading);
    if (window.coverage.state === "unavailable") {
      article.append(element("p", "empty-copy", "Historical observations unavailable for this window."));
      target.append(article);
      return;
    }
    const grid = element("div", "metric-grid");
    grid.append(metric("observed runs", window.overall.run_count));
    grid.append(metric("successes", window.overall.success_count));
    grid.append(metric("failures", window.overall.failure_count));
    grid.append(metric("cancelled", window.overall.cancelled_count));
    article.append(grid);
    article.append(element("p", "coverage-range", `Observed ${dateTime(window.coverage.covered_from)} to ${dateTime(window.coverage.covered_through)}`));
    target.append(article);
  });
}

function render({latest, incidents, history}) {
  byId("snapshot-id").textContent = latest.snapshot_id.slice(0, 8);
  byId("generated-at").textContent = dateTime(latest.generated_at);
  byId("example-banner").hidden = ![latest, incidents, history].some((document) => document.data_kind === "illustrative_example");

  const overall = overallHealth(latest);
  setSignal("overall", overall, `${latest.summary.project_count} projects under observation`);
  setSignal("monitor", latest.monitor.status === "degraded" ? "warning" : latest.monitor.status, `${latest.monitor.successful_collection_count} collected / ${latest.monitor.failed_collection_count} failed`);
  const collectionFreshness = currentFreshness(latest.collection_freshness);
  const snapshotFreshness = currentFreshness({...latest.snapshot_freshness, reference_at: latest.generated_at});
  setSignal("collection", collectionFreshness.state, `Age ${duration(collectionFreshness.ageSeconds)}`);
  setSignal("snapshot", snapshotFreshness.state, `Age ${duration(snapshotFreshness.ageSeconds)} / generated ${dateTime(latest.generated_at)}`);

  byId("incidents-capability").textContent = latest.capabilities.incidents.toUpperCase();
  byId("incidents-capability").className = `capability ${latest.capabilities.incidents}`;
  byId("incidents-note").textContent = incidents.evaluation.state === "unavailable"
    ? "Incident evaluation is unavailable. Empty collections do not mean zero incidents."
    : `${incidents.active.total_count} active incident${incidents.active.total_count === 1 ? "" : "s"}.`;
  byId("history-capability").textContent = latest.capabilities.history.toUpperCase();
  byId("history-capability").className = `capability ${latest.capabilities.history}`;
  byId("history-note").textContent = latest.capabilities.history === "partial"
    ? "Historical records are incomplete; displayed counts are observed samples only."
    : `Historical coverage is ${latest.capabilities.history}.`;
  byId("project-summary").textContent = `${latest.summary.healthy_project_count} healthy / ${latest.summary.critical_project_count} critical`;

  renderProjects(latest);
  renderHistory(history);
  byId("loading").hidden = true;
  byId("unavailable").hidden = true;
  byId("dashboard").hidden = false;
}

async function start() {
  const hasDashboard = !byId("dashboard").hidden;
  if (!hasDashboard) byId("dashboard").hidden = true;
  byId("unavailable").hidden = true;
  byId("loading").hidden = hasDashboard;
  const result = await loadSnapshot();
  if (result.ok) {
    render(result.data);
    return;
  }
  byId("loading").hidden = true;
  byId("fault-message").textContent = result.error;
  const fault = byId("unavailable");
  fault.querySelector(".eyebrow").textContent = hasDashboard ? "REFRESH ERROR" : "DATA INTERLOCK";
  fault.querySelector("h2").textContent = hasDashboard ? "Refresh failed" : "Status unavailable";
  fault.hidden = false;
}

byId("retry").addEventListener("click", start);
start();

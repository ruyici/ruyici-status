export const SCHEMA_VERSION = "1.1.0";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isString = (value) => typeof value === "string" && value.length > 0;
const isNullableString = (value) => value === null || typeof value === "string";
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isNonNegativeInteger = (value) => Number.isInteger(value) && value >= 0;
const isTimestamp = (value) => isString(value) && value.endsWith("Z") && !Number.isNaN(Date.parse(value));
const isUuid = (value) => isString(value) && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const isDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().startsWith(value);
};
const isNullableTimestamp = (value) => value === null || isTimestamp(value);
const isNullableHttpsUrl = (value) => {
  if (value === null) return true;
  if (!isString(value) || value.length > 2048 || /\s/.test(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
};
const oneOf = (values) => (value) => values.includes(value);
const health = oneOf(["healthy", "in_progress", "warning", "critical", "unavailable", "unknown"]);
const executionStatus = oneOf(["queued", "in_progress", "completed", "unknown"]);
const conclusion = oneOf(["success", "failure", "cancelled", "skipped", "timed_out", "neutral", "action_required", "unknown", null]);

function requireKeys(value, keys) {
  return isObject(value) && keys.every((key) => Object.hasOwn(value, key));
}

function validFreshness(value) {
  if (!requireKeys(value, ["state", "reference_at", "age_seconds", "stale_after_seconds"])) return false;
  if (!oneOf(["fresh", "stale", "unknown"])(value.state) || !Number.isInteger(value.stale_after_seconds) || value.stale_after_seconds < 1) return false;
  return value.state === "unknown"
    ? value.reference_at === null && value.age_seconds === null
    : isTimestamp(value.reference_at) && isNonNegativeInteger(value.age_seconds);
}

export function currentFreshness(value, now = Date.now()) {
  if (value.reference_at === null) return {state: "unknown", ageSeconds: null};
  const currentTime = now instanceof Date ? now.valueOf() : now;
  const ageSeconds = Math.max(0, Math.floor((currentTime - Date.parse(value.reference_at)) / 1000));
  if (!Number.isFinite(ageSeconds)) return {state: "unknown", ageSeconds: null};
  return {state: ageSeconds >= value.stale_after_seconds ? "stale" : "fresh", ageSeconds};
}

function validExecution(value, keys) {
  if (!requireKeys(value, keys) || !executionStatus(value.status) || !conclusion(value.conclusion)) return false;
  if (!isNullableTimestamp(value.started_at) || !isNullableTimestamp(value.completed_at)) return false;
  if (value.duration_seconds !== null && !isNonNegativeInteger(value.duration_seconds)) return false;
  if (value.status === "completed") return value.conclusion !== null && isTimestamp(value.completed_at);
  if (["queued", "in_progress"].includes(value.status)) return value.conclusion === null && value.completed_at === null && value.duration_seconds === null;
  return true;
}

function validStep(step) {
  const keys = ["number", "name", "status", "conclusion", "started_at", "completed_at", "duration_seconds"];
  return validExecution(step, keys) && Number.isInteger(step.number) && step.number >= 1 && isString(step.name);
}

function validJob(job) {
  const keys = ["id", "external_id", "name", "status", "conclusion", "started_at", "completed_at", "duration_seconds", "external_url", "failed_steps"];
  return validExecution(job, keys)
    && isString(job.id) && isString(job.external_id) && isString(job.name)
    && isNullableHttpsUrl(job.external_url)
    && Array.isArray(job.failed_steps) && job.failed_steps.every(validStep);
}

function validRun(run) {
  const keys = ["id", "external_id", "attempt", "name", "status", "conclusion", "completion_time_state", "branch", "revision", "created_at", "started_at", "completed_at", "updated_at", "duration_seconds", "external_url", "jobs"];
  if (!requireKeys(run, keys) || !isString(run.id) || !isString(run.external_id) || !isString(run.name) || !Number.isInteger(run.attempt) || run.attempt < 1) return false;
  if (!executionStatus(run.status) || !conclusion(run.conclusion) || !oneOf(["provider_reported", "unavailable"])(run.completion_time_state)) return false;
  if (!isTimestamp(run.created_at) || !isTimestamp(run.updated_at) || !isNullableTimestamp(run.started_at) || !isNullableTimestamp(run.completed_at)) return false;
  if (!isNullableString(run.branch) || !isNullableString(run.revision) || !isNullableHttpsUrl(run.external_url) || !Array.isArray(run.jobs) || !run.jobs.every(validJob)) return false;
  if (run.duration_seconds !== null && !isNonNegativeInteger(run.duration_seconds)) return false;
  if (run.status === "completed" && !isString(run.conclusion)) return false;
  if (run.completion_time_state === "provider_reported" && !isTimestamp(run.completed_at)) return false;
  if (run.completion_time_state === "unavailable" && (run.completed_at !== null || run.duration_seconds !== null)) return false;
  if (["queued", "in_progress"].includes(run.status) && (run.conclusion !== null || run.completion_time_state !== "unavailable" || run.completed_at !== null || run.duration_seconds !== null)) return false;
  return true;
}

function validWorkflow(workflow) {
  const keys = ["id", "name", "health", "provider", "repository", "external_url", "last_collection_at", "last_collection_status", "last_new_run_at", "runs"];
  return requireKeys(workflow, keys)
    && isString(workflow.id) && isString(workflow.name)
    && health(workflow.health)
    && oneOf(["github_actions", "jenkins"])(workflow.provider)
    && isNullableString(workflow.repository) && workflow.repository !== ""
    && isNullableHttpsUrl(workflow.external_url)
    && isNullableTimestamp(workflow.last_collection_at) && isNullableTimestamp(workflow.last_new_run_at)
    && oneOf(["success", "error", "never"])(workflow.last_collection_status)
    && Array.isArray(workflow.runs) && workflow.runs.every(validRun);
}

function validLatest(value) {
  const keys = ["schema_version", "snapshot_id", "data_kind", "generated_at", "capabilities", "monitor", "collection_freshness", "snapshot_freshness", "summary", "projects"];
  if (!requireKeys(value, keys) || !isObject(value.capabilities) || !isObject(value.monitor) || !isObject(value.summary) || !Array.isArray(value.projects)) return false;
  if (!oneOf(["available", "unavailable"])(value.capabilities.incidents) || !oneOf(["complete", "partial", "unavailable"])(value.capabilities.history)) return false;
  if (!requireKeys(value.monitor, ["status", "last_cycle_started_at", "last_cycle_completed_at", "enabled_workflow_count", "successful_collection_count", "failed_collection_count"])) return false;
  if (!oneOf(["healthy", "degraded", "unavailable"])(value.monitor.status) || !isNullableTimestamp(value.monitor.last_cycle_started_at) || !isNullableTimestamp(value.monitor.last_cycle_completed_at)) return false;
  if (![value.monitor.enabled_workflow_count, value.monitor.successful_collection_count, value.monitor.failed_collection_count].every(isNonNegativeInteger)) return false;
  if (!validFreshness(value.collection_freshness) || !validFreshness(value.snapshot_freshness)) return false;
  const summaryCounts = ["project_count", "healthy_project_count", "in_progress_project_count", "warning_project_count", "critical_project_count", "unavailable_project_count", "unknown_project_count"];
  if (!summaryCounts.every((key) => isNonNegativeInteger(value.summary[key]))) return false;
  if (value.capabilities.incidents === "unavailable" ? value.summary.active_incident_count !== null : !isNonNegativeInteger(value.summary.active_incident_count)) return false;
  if (!value.projects.every((project) => requireKeys(project, ["id", "name", "health", "project_url", "workflows"])
    && isString(project.id) && isString(project.name) && health(project.health) && isNullableHttpsUrl(project.project_url)
    && Array.isArray(project.workflows) && project.workflows.length > 0
    && project.workflows.every(validWorkflow))) return false;
  const healthCounts = Object.fromEntries(["healthy", "in_progress", "warning", "critical", "unavailable", "unknown"].map((state) => [state, value.projects.filter((project) => project.health === state).length]));
  const workflowCount = value.projects.reduce((count, project) => count + project.workflows.length, 0);
  return value.summary.project_count === value.projects.length
    && Object.entries(healthCounts).every(([state, count]) => value.summary[`${state}_project_count`] === count)
    && value.monitor.enabled_workflow_count === workflowCount
    && value.monitor.enabled_workflow_count === value.monitor.successful_collection_count + value.monitor.failed_collection_count;
}

function validIncident(item, resolved) {
  const keys = ["id", "type", "severity", "status", "project_id", "project_name", "workflow_id", "workflow_name", "run_id", "job_id", "first_detected_at", "last_observed_at", "resolved_at", "observation_count", "summary", "external_url"];
  if (!requireKeys(item, keys) || ![item.id, item.project_id, item.project_name, item.workflow_id, item.workflow_name, item.summary].every(isString)) return false;
  if (!oneOf(["workflow_failure", "workflow_timeout", "workflow_stale", "monitoring_data_unavailable"])(item.type) || !oneOf(["warning", "critical"])(item.severity)) return false;
  if (!isNullableString(item.run_id) || !isNullableString(item.job_id) || !isTimestamp(item.first_detected_at) || !isTimestamp(item.last_observed_at) || !isNullableHttpsUrl(item.external_url) || !Number.isInteger(item.observation_count) || item.observation_count < 1) return false;
  return resolved
    ? item.status === "resolved" && isTimestamp(item.resolved_at)
    : oneOf(["detected", "active"])(item.status) && item.resolved_at === null;
}

function validIncidentCollection(value, resolved) {
  return requireKeys(value, ["total_count", "returned_count", "items"])
    && isNonNegativeInteger(value.total_count) && isNonNegativeInteger(value.returned_count)
    && Array.isArray(value.items) && value.returned_count === value.items.length && value.returned_count <= value.total_count
    && value.items.every((item) => validIncident(item, resolved));
}

function validIncidents(value) {
  if (!requireKeys(value, ["schema_version", "snapshot_id", "data_kind", "generated_at", "evaluation", "active", "recently_resolved"])) return false;
  if (!requireKeys(value.evaluation, ["state", "last_evaluated_at"]) || !oneOf(["available", "unavailable"])(value.evaluation.state) || !isNullableTimestamp(value.evaluation.last_evaluated_at)) return false;
  if (value.evaluation.state === "available" && !isTimestamp(value.evaluation.last_evaluated_at)) return false;
  if (!validIncidentCollection(value.active, false) || !validIncidentCollection(value.recently_resolved, true) || !isTimestamp(value.recently_resolved.since)) return false;
  return value.evaluation.state !== "unavailable"
    || (value.active.total_count === 0 && value.active.returned_count === 0 && value.active.items.length === 0
      && value.recently_resolved.total_count === 0 && value.recently_resolved.returned_count === 0 && value.recently_resolved.items.length === 0);
}

function validMetrics(value) {
  const countKeys = ["run_count", "eligible_run_count", "success_count", "failure_count", "timed_out_count", "cancelled_count", "other_count"];
  if (!requireKeys(value, ["sample_quality", ...countKeys, "success_rate", "average_duration_seconds", "p95_duration_seconds"])
    || !oneOf(["no_data", "insufficient", "sufficient"])(value.sample_quality)
    || !countKeys.every((key) => isNonNegativeInteger(value[key]))
    || !(value.success_rate === null || (isNumber(value.success_rate) && value.success_rate >= 0 && value.success_rate <= 1))
    || !(value.average_duration_seconds === null || isNonNegativeInteger(value.average_duration_seconds))
    || !(value.p95_duration_seconds === null || isNonNegativeInteger(value.p95_duration_seconds))) return false;
  const eligible = value.success_count + value.failure_count + value.timed_out_count;
  const expectedRate = eligible === 0 ? null : Math.round(value.success_count / eligible * 10000) / 10000;
  return value.eligible_run_count === eligible
    && value.run_count === eligible + value.cancelled_count + value.other_count
    && value.success_rate === expectedRate;
}

function validMetricsQuality(metrics, minimumSampleSize) {
  const expected = metrics.eligible_run_count === 0 ? "no_data" : metrics.eligible_run_count < minimumSampleSize ? "insufficient" : "sufficient";
  return metrics.sample_quality === expected;
}

function validProjectHistory(project, minimumSampleSize) {
  if (!requireKeys(project, ["project_id", "project_name", "metrics", "daily"]) || !isString(project.project_id) || !isString(project.project_name) || !validMetrics(project.metrics) || !validMetricsQuality(project.metrics, minimumSampleSize) || !Array.isArray(project.daily)) return false;
  return project.daily.every((day) => requireKeys(day, ["date", "metrics"])
    && isDate(day.date)
    && validMetrics(day.metrics) && validMetricsQuality(day.metrics, minimumSampleSize));
}

function validHistory(value) {
  if (!requireKeys(value, ["schema_version", "snapshot_id", "data_kind", "generated_at", "timezone", "windows"]) || value.timezone !== "UTC" || !Array.isArray(value.windows) || value.windows.length !== 2) return false;
  const days = new Set(value.windows.map((window) => window.days));
  return days.has(7) && days.has(30) && value.windows.every((window) => {
    if (!requireKeys(window, ["days", "starts_at", "ends_at", "coverage", "minimum_sample_size", "overall", "projects"])) return false;
    if (!oneOf([7, 30])(window.days) || !isTimestamp(window.starts_at) || !isTimestamp(window.ends_at) || !Number.isInteger(window.minimum_sample_size) || window.minimum_sample_size < 1 || !validMetrics(window.overall) || !validMetricsQuality(window.overall, window.minimum_sample_size) || !Array.isArray(window.projects) || !window.projects.every((project) => validProjectHistory(project, window.minimum_sample_size))) return false;
    if (!requireKeys(window.coverage, ["state", "covered_from", "covered_through", "all_attempts_enumerated"])
      || !oneOf(["complete", "partial", "unavailable"])(window.coverage.state)
      || !isNullableTimestamp(window.coverage.covered_from) || !isNullableTimestamp(window.coverage.covered_through)
      || typeof window.coverage.all_attempts_enumerated !== "boolean") return false;
    if (window.coverage.state === "complete" && (!isTimestamp(window.coverage.covered_from) || !isTimestamp(window.coverage.covered_through) || !window.coverage.all_attempts_enumerated)) return false;
    if (window.coverage.state === "unavailable" && (window.coverage.covered_from !== null || window.coverage.covered_through !== null || window.coverage.all_attempts_enumerated || !metricsAreEmpty(window.overall) || !window.projects.every(projectHistoryIsEmpty))) return false;
    if (window.projects.length > 0) {
      const countKeys = ["run_count", "eligible_run_count", "success_count", "failure_count", "timed_out_count", "cancelled_count", "other_count"];
      if (!countKeys.every((key) => window.overall[key] === window.projects.reduce((sum, project) => sum + project.metrics[key], 0))) return false;
    }
    return true;
  });
}

function metricsAreEmpty(metrics) {
  return metrics.sample_quality === "no_data"
    && metrics.run_count === 0 && metrics.eligible_run_count === 0
    && metrics.success_count === 0 && metrics.failure_count === 0
    && metrics.timed_out_count === 0 && metrics.cancelled_count === 0 && metrics.other_count === 0
    && metrics.success_rate === null && metrics.average_duration_seconds === null && metrics.p95_duration_seconds === null;
}

function projectHistoryIsEmpty(project) {
  return metricsAreEmpty(project.metrics) && project.daily.every((day) => metricsAreEmpty(day.metrics));
}

export function validateSnapshot(latest, incidents, history) {
  const documents = [latest, incidents, history];
  if (!documents.every(isObject)) return {ok: false, error: "One or more data files are not JSON objects."};
  if (!documents.every((document) => document.schema_version === SCHEMA_VERSION)) return {ok: false, error: `All data files must use schema version ${SCHEMA_VERSION}.`};
  if (!documents.every((document) => isUuid(document.snapshot_id) && isTimestamp(document.generated_at) && oneOf(["live", "illustrative_example"])(document.data_kind))) return {ok: false, error: "Snapshot identity or generation metadata is malformed."};
  if (!documents.every((document) => document.snapshot_id === latest.snapshot_id)) return {ok: false, error: "Data files belong to different snapshots."};
  if (!documents.every((document) => document.generated_at === latest.generated_at)) return {ok: false, error: "Data files have different generation times."};
  if (!documents.every((document) => document.data_kind === latest.data_kind)) return {ok: false, error: "Data files have different data kinds."};
  if (!validLatest(latest) || !validIncidents(incidents) || !validHistory(history)) return {ok: false, error: "The snapshot is incomplete or structurally unsafe to display."};
  const latestProjectIds = latest.projects.map((project) => project.id);
  if (new Set(latestProjectIds).size !== latestProjectIds.length) return {ok: false, error: "Latest project identities are not unique."};
  const latestProjects = new Map(latest.projects.map((project) => [project.id, project.name]));
  for (const window of history.windows) {
    const historyIds = window.projects.map((project) => project.project_id);
    const transportsProjects = window.coverage.state !== "unavailable" || historyIds.length > 0;
    if (new Set(historyIds).size !== historyIds.length
      || (transportsProjects && (historyIds.length !== latestProjectIds.length || !historyIds.every((id) => latestProjects.has(id))))) {
      return {ok: false, error: "History project identities do not match the latest snapshot."};
    }
  }
  if (latest.capabilities.incidents !== incidents.evaluation.state) return {ok: false, error: "Incident capability metadata is inconsistent."};
  const coverageStates = new Set(history.windows.map((window) => window.coverage.state));
  const expectedHistory = coverageStates.size === 1 && coverageStates.has("complete") ? "complete" : coverageStates.size === 1 && coverageStates.has("unavailable") ? "unavailable" : "partial";
  if (latest.capabilities.history !== expectedHistory) return {ok: false, error: "History capability metadata is inconsistent."};
  if (latest.summary.active_incident_count !== (incidents.evaluation.state === "available" ? incidents.active.total_count : null)) return {ok: false, error: "Incident summary metadata is inconsistent."};
  return {ok: true, data: {latest, incidents, history}};
}

export async function loadSnapshot(fetcher = fetch) {
  const paths = ["./data/latest.json", "./data/incidents.json", "./data/history.json"];
  try {
    const responses = await Promise.all(paths.map((path) => fetcher(path, {cache: "no-store"})));
    if (responses.some((response) => !response.ok)) return {ok: false, error: "One or more snapshot files could not be loaded."};
    const documents = await Promise.all(responses.map((response) => response.json()));
    return validateSnapshot(...documents);
  } catch {
    return {ok: false, error: "Snapshot data is missing or malformed. Serve this directory over HTTP and try again."};
  }
}

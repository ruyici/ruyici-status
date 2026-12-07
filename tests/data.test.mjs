import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {currentFreshness, validateSnapshot, loadSnapshot} from "../assets/js/data.js";

const root = new URL("../", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, root), "utf8"));
const emptyMetrics = () => ({sample_quality: "no_data", run_count: 0, eligible_run_count: 0, success_count: 0, failure_count: 0, timed_out_count: 0, cancelled_count: 0, other_count: 0, success_rate: null, average_duration_seconds: null, p95_duration_seconds: null});

const fixtures = async () => {
  const documents = await Promise.all([readJson("data/latest.json"), readJson("data/incidents.json"), readJson("data/history.json")]);
  for (const window of documents[2].windows) {
    window.projects = documents[0].projects.map((project, index) => ({
      project_id: project.id,
      project_name: project.name,
      metrics: index === 0 ? structuredClone(window.overall) : emptyMetrics(),
      daily: [],
    }));
  }
  return documents;
};

const nestedFixtures = async () => {
  const documents = await fixtures();
  const run = documents[0].projects[0].workflows[0].runs[0];
  run.jobs = [{
    id: "github-actions:pytorch:job:1",
    external_id: "job-1",
    name: "build",
    status: "completed",
    conclusion: "failure",
    started_at: "2026-11-23T23:02:00Z",
    completed_at: "2026-11-24T01:12:00Z",
    duration_seconds: 7800,
    external_url: "https://github.com/RuyiAI-Stack/pytorch/actions/jobs/1",
    failed_steps: [{
      number: 3,
      name: "test",
      status: "completed",
      conclusion: "failure",
      started_at: "2026-11-24T00:00:00Z",
      completed_at: "2026-11-24T01:12:00Z",
      duration_seconds: 4320,
    }],
  }];
  return documents;
};

test("placeholder snapshot passes structural and coherence guards", async () => {
  const result = validateSnapshot(...await fixtures());
  assert.equal(result.ok, true);
});

test("rejects a schema version mismatch", async () => {
  const [latest, incidents, history] = await fixtures();
  history.schema_version = "1.0.0";
  const result = validateSnapshot(latest, incidents, history);
  assert.equal(result.ok, false);
  assert.match(result.error, /schema version/);
});

test("rejects mismatched snapshot identities and generation times", async () => {
  const [latest, incidents, history] = await fixtures();
  incidents.snapshot_id = "22222222-2222-4222-8222-222222222222";
  assert.match(validateSnapshot(latest, incidents, history).error, /different snapshots/);
  incidents.snapshot_id = latest.snapshot_id;
  history.generated_at = "2026-11-24T10:01:00Z";
  assert.match(validateSnapshot(latest, incidents, history).error, /different generation times/);
});

test("rejects mismatched data kinds", async () => {
  const [latest, incidents, history] = await fixtures();
  incidents.data_kind = latest.data_kind === "live" ? "illustrative_example" : "live";
  assert.match(validateSnapshot(latest, incidents, history).error, /different data kinds/);
});

test("requires strict UUID snapshot identities", async () => {
  const documents = await fixtures();
  for (const document of documents) document.snapshot_id = "not-a-uuid";
  assert.match(validateSnapshot(...documents).error, /identity/);
});

test("rejects malformed nested structures", async () => {
  const [latest, incidents, history] = await fixtures();
  latest.projects[0].workflows[0].runs = "unsafe";
  const result = validateSnapshot(latest, incidents, history);
  assert.equal(result.ok, false);
  assert.match(result.error, /structurally unsafe/);
});

test("rejects unsafe snapshot-provided links", async () => {
  const [latest, incidents, history] = await fixtures();
  latest.projects[0].project_url = "javascript:alert(1)";
  assert.equal(validateSnapshot(latest, incidents, history).ok, false);

  const credentials = await fixtures();
  credentials[0].projects[0].project_url = "https://github.com@example.invalid/repository";
  assert.equal(validateSnapshot(...credentials).ok, false);
});

test("accepts real nested job and failed-step shapes", async () => {
  assert.equal(validateSnapshot(...await nestedFixtures()).ok, true);
});

test("recursively rejects malicious and malformed nested executions", async () => {
  const documents = await nestedFixtures();
  documents[0].projects[0].workflows[0].runs[0].jobs[0].external_url = "javascript:alert(1)";
  assert.equal(validateSnapshot(...documents).ok, false);

  const lifecycle = await nestedFixtures();
  const step = lifecycle[0].projects[0].workflows[0].runs[0].jobs[0].failed_steps[0];
  step.status = "in_progress";
  assert.equal(validateSnapshot(...lifecycle).ok, false);

  const missing = await nestedFixtures();
  delete missing[0].projects[0].workflows[0].runs[0].jobs[0].failed_steps[0].number;
  assert.equal(validateSnapshot(...missing).ok, false);
});

test("rejects run completion lifecycle violations", async () => {
  const documents = await fixtures();
  const run = documents[0].projects[0].workflows[0].runs[0];
  run.status = "in_progress";
  assert.equal(validateSnapshot(...documents).ok, false);
});

test("rejects project, workflow, and monitor count inconsistencies", async () => {
  const summary = await fixtures();
  summary[0].summary.healthy_project_count = 2;
  assert.equal(validateSnapshot(...summary).ok, false);

  const monitor = await fixtures();
  monitor[0].monitor.enabled_workflow_count = 3;
  assert.equal(validateSnapshot(...monitor).ok, false);
});

test("validates incident evaluation, nested records, and counts", async () => {
  const unavailable = await fixtures();
  unavailable[1].active.returned_count = 1;
  assert.equal(validateSnapshot(...unavailable).ok, false);

  const available = await fixtures();
  available[0].capabilities.incidents = "available";
  available[0].summary.active_incident_count = 1;
  available[1].evaluation = {state: "available", last_evaluated_at: available[1].generated_at};
  available[1].active = {total_count: 1, returned_count: 1, items: [{
    id: "incident-1",
    type: "workflow_failure",
    severity: "critical",
    status: "active",
    project_id: "pytorch",
    project_name: "PyTorch",
    workflow_id: "pytorch-ci-riscv64",
    workflow_name: "PyTorch RISC-V CI",
    run_id: "run-1",
    job_id: null,
    first_detected_at: available[1].generated_at,
    last_observed_at: available[1].generated_at,
    resolved_at: null,
    observation_count: 1,
    summary: "Build failed",
    external_url: "https://example.com/incidents/1",
  }]};
  assert.equal(validateSnapshot(...available).ok, true);
  available[1].active.items[0].external_url = "data:text/html,bad";
  assert.equal(validateSnapshot(...available).ok, false);
});

test("rejects invalid recursive history metrics and quality", async () => {
  const counts = await fixtures();
  counts[2].windows[0].overall.eligible_run_count = 8;
  assert.equal(validateSnapshot(...counts).ok, false);

  const quality = await fixtures();
  quality[2].windows[0].overall.sample_quality = "insufficient";
  assert.equal(validateSnapshot(...quality).ok, false);

  const nested = await fixtures();
  const window = nested[2].windows[0];
  window.projects = [{project_id: "rust", project_name: "Rust", metrics: structuredClone(window.overall), daily: [{date: "2026-11-24", metrics: structuredClone(window.overall)}]}];
  window.projects[0].daily[0].metrics.success_rate = 2;
  assert.equal(validateSnapshot(...nested).ok, false);
});

test("requires the exact history capability relation", async () => {
  const documents = await fixtures();
  for (const window of documents[2].windows) {
    window.coverage = {state: "complete", covered_from: window.starts_at, covered_through: window.ends_at, all_attempts_enumerated: true};
  }
  assert.equal(validateSnapshot(...documents).ok, false);
  documents[0].capabilities.history = "complete";
  assert.equal(validateSnapshot(...documents).ok, true);
});

test("requires complete and partial history to identify every latest project", async () => {
  const missing = await fixtures();
  missing[2].windows[0].projects.pop();
  assert.match(validateSnapshot(...missing).error, /History project identities/);

  const duplicate = await fixtures();
  duplicate[2].windows[0].projects.push(structuredClone(duplicate[2].windows[0].projects[0]));
  duplicate[2].windows[0].projects[1].project_id = duplicate[2].windows[0].projects[0].project_id;
  duplicate[2].windows[0].projects[1].project_name = duplicate[2].windows[0].projects[0].project_name;
  assert.match(validateSnapshot(...duplicate).error, /History project identities/);
});

test("requires unavailable history to contain no observations", async () => {
  const documents = await fixtures();
  documents[0].capabilities.history = "unavailable";
  for (const window of documents[2].windows) {
    window.coverage = {state: "unavailable", covered_from: null, covered_through: null, all_attempts_enumerated: false};
    window.overall = {sample_quality: "no_data", run_count: 0, eligible_run_count: 0, success_count: 0, failure_count: 0, timed_out_count: 0, cancelled_count: 0, other_count: 0, success_rate: null, average_duration_seconds: null, p95_duration_seconds: null};
    window.projects = [];
  }
  assert.equal(validateSnapshot(...documents).ok, true);
  documents[2].windows[0].projects = documents[0].projects.map((project) => ({project_id: project.id, project_name: project.name, metrics: emptyMetrics(), daily: []}));
  assert.equal(validateSnapshot(...documents).ok, true);
  documents[2].windows[0].projects[0].metrics.run_count = 1;
  assert.equal(validateSnapshot(...documents).ok, false);
  documents[2].windows[0].projects = [];
  documents[2].windows[0].overall.average_duration_seconds = 1;
  assert.equal(validateSnapshot(...documents).ok, false);
});

test("derives freshness from a deterministic current time", () => {
  const freshness = {state: "fresh", reference_at: "2026-11-24T10:00:00Z", age_seconds: 0, stale_after_seconds: 7200};
  assert.deepEqual(currentFreshness(freshness, Date.parse("2026-11-24T11:59:59Z")), {state: "fresh", ageSeconds: 7199});
  assert.deepEqual(currentFreshness(freshness, new Date("2026-11-24T12:00:00Z")), {state: "stale", ageSeconds: 7200});
  assert.deepEqual(currentFreshness({...freshness, reference_at: null}, Date.parse("2026-11-24T12:00:00Z")), {state: "unknown", ageSeconds: null});
});

test("loadSnapshot handles failed and malformed responses", async () => {
  const failed = await loadSnapshot(async () => ({ok: false}));
  assert.equal(failed.ok, false);
  const malformed = await loadSnapshot(async () => ({ok: true, json: async () => { throw new Error("bad json"); }}));
  assert.equal(malformed.ok, false);
});

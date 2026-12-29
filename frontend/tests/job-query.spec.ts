import { expect, test } from "@playwright/test";
import {
  asksForBackground,
  composeJobQuery,
  jobIdCondition,
  jobViewOf,
  serverCondition,
  viewCondition,
  withoutBackgroundSteps,
} from "../src/panels/jobs/jobQuery";
import { parseSearchExpression } from "../src/searchExpression";

const NOBODY = { me: null, staged: [] };

test("a tab in the address picks its view, anything else shows all jobs", () => {
  expect(jobViewOf("failed")).toBe("failed");
  expect(jobViewOf(null)).toBe("all");
  expect(jobViewOf("something-old")).toBe("all");
});

test("every view asks in the job search language", () => {
  for (const view of ["failed", "running", "scheduled"] as const) {
    const condition = viewCondition(view, NOBODY);
    expect(condition, view).not.toBeNull();
    expect(parseSearchExpression(condition ?? "").error, view).toBeNull();
  }
  expect(viewCondition("all", NOBODY)).toBeNull();
  expect(viewCondition("approvals", NOBODY)).toBeNull();
  expect(viewCondition("mine", { me: "9f1c", staged: [] })).toBe(
    "actor_id = 9f1c",
  );
  // The order of the jobs must not look like another search.
  expect(viewCondition("staged", { me: null, staged: ["b", "a"] })).toBe(
    jobIdCondition(["a", "b"]),
  );
  expect(serverCondition("v 1")).toBe('target = "v 1"');
  expect(parseSearchExpression(withoutBackgroundSteps()).error).toBeNull();
});

test("what a person types keeps its meaning beside the filters", () => {
  expect(composeJobQuery("", [null])).toBe("");
  expect(composeJobQuery(" status = failed ", [null])).toBe(" status = failed ");
  expect(composeJobQuery("", ["a = b"])).toBe("a = b");
  // "or" must not reach over the filter, and a comment must end somewhere.
  const query = composeJobQuery("failed || running # today", ["type = backup"]);
  expect(query).toBe("(failed || running # today\n) && (type = backup)");
  expect(parseSearchExpression(query).error).toBeNull();
});

test("a search for a hidden kind of job, or for an ID, finds it", () => {
  for (const typed of [
    "runtime_config",
    "type = file_transfer_chunk",
    "network status",
    '"config sync"',
    "status = failed && type in [network_status]",
    "id = 9f1c22ab-0000-4000-8000-000000000001",
    "9f1c22ab",
    "file_transfer*",
  ]) {
    expect(asksForBackground(typed), typed).toBe(true);
  }
  for (const typed of [
    "",
    "status = failed",
    "fra-02",
    "type = shell_argv",
    "target = nyc-web-01 && created_at >= now-24h",
    "actor not in [alice]",
    "# network_status",
  ]) {
    expect(asksForBackground(typed), typed).toBe(false);
  }
});

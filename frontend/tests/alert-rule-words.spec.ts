import { expect, test } from "@playwright/test";
import {
  checkLine,
  checkWords,
  timeWords,
} from "../src/panels/alerts/checkWords";
import { newCheck, type CheckDraft } from "../src/panels/alerts/ruleDraft";

function check(over: Partial<CheckDraft>): CheckDraft {
  return { ...newCheck("cpu"), ...over };
}

test("the shipped checks read as sentences", () => {
  const ongoing = {
    clear: "",
    clearHold: { kind: "for", seconds: 60 },
    hold: { kind: "for", seconds: 120 },
    kind: "state",
  } as const;
  const once = {
    clear: "",
    clearHold: { kind: "now" },
    closeAfter: 604_800,
    hold: { kind: "now" },
    kind: "occurrence",
  } as const;
  for (const [over, when, clears] of [
    [
      {
        clear: "",
        clearHold: { kind: "now" },
        when: "cpu.utilization_ratio >= 0.75 && cpu.utilization_ratio < 0.90",
      },
      "CPU use is at least 75% and below 90% for 5 min",
      "Clears as soon as it is no longer true",
    ],
    [
      {
        clear: "",
        clearHold: { kind: "now" },
        when: "memory.available_ratio <= 0.20 && memory.available_ratio > 0.10",
      },
      "Free memory is above 10% and at most 20% for 5 min",
      "Clears as soon as it is no longer true",
    ],
    [
      { ...ongoing, source: "agent.status", when: "evidence.status = never" },
      "Server has never connected for 2 min",
      "Clears after 1 min back to normal",
    ],
    [
      {
        ...ongoing,
        source: "agent.status",
        when: "evidence.status in [disconnected, stale]",
      },
      "Server is disconnected or not responding for 2 min",
      "Clears after 1 min back to normal",
    ],
    [
      { ...ongoing, source: "tunnel.adapter", when: "evidence.adapter.success = false" },
      "Tunnel check fails for 2 min",
      "Clears after 1 min back to normal",
    ],
    [
      {
        ...once,
        source: "job.terminal",
        when: 'evidence.status in [canceled, rejected, failed, agent_timeout, control_timeout] && !(evidence.command_type in ["*backup*", "*restore*", "*agent_update*"])',
      },
      "Job fails, times out, gives no answer, is stopped or is not started, except backup, restore and agent update jobs",
      "Closes by itself after 7 days",
    ],
    [
      { ...once, source: "backup.failure", when: "evidence.status = execution_failed" },
      "Backup fails",
      "Closes by itself after 7 days",
    ],
  ] as Array<[Partial<CheckDraft>, string, string]>) {
    const words = checkWords(check(over));
    expect(words.when).toBe(when);
    expect(words.clears).toBe(clears);
    expect(words.whenText).toBeNull();
    expect(words.clearsText).toBeNull();
  }
});

test("a calmer clear condition is part of the sentence", () => {
  const words = checkWords(newCheck("cpu"));
  expect(words.when).toBe("CPU use is at least 90% for 5 min");
  expect(words.clears).toBe("Clears when CPU use is below 75% for 2 min");
  expect(checkWords(newCheck("connection")).clears).toBe(
    "Clears when server is online for 1 min",
  );
});

test("counting says what is counted", () => {
  const hold = { kind: "times", times: 3, within: 3_600 } as const;
  expect(checkLine({ ...newCheck("backup"), hold })).toBe(
    "Backup fails 3 times within 1 h on the same server",
  );
  expect(checkLine({ ...newCheck("backup"), countAcross: "all", hold })).toBe(
    "Backup fails 3 times within 1 h in total",
  );
  // Jobs do not belong to one server, whatever was chosen before.
  expect(
    checkLine({
      ...newCheck("job"),
      hold,
      when: 'evidence.status = failed && evidence.command_type in ["shell_argv"]',
    }),
  ).toBe('Job fails, only "Command" jobs, 3 times within 1 h in total');
});

test("a condition without plain words is shown as it is stored", () => {
  const text = "cpu.utilization_ratio >= 0.9 || cpu.load_1 > 8";
  const words = checkWords(
    check({ clear: "cpu.load_1 / 2 < 1", when: text }),
  );
  expect(words.when).toBeNull();
  expect(words.whenText).toBe(text);
  expect(words.hold).toBe("for 5 min");
  expect(words.clearsText).toBe("cpu.load_1 / 2 < 1");
  expect(checkLine(check({ when: text }))).toBe(`${text} for 5 min`);
});

test("lengths of time are never rounded", () => {
  for (const [seconds, words] of [
    [1, "1 s"],
    [90, "1 min 30 s"],
    [300, "5 min"],
    [5_400, "1 h 30 min"],
    [3_661, "1 h 1 min 1 s"],
    [86_400, "1 day"],
    [604_800, "7 days"],
  ] as const) {
    expect(timeWords(seconds)).toBe(words);
  }
});

import type { Page } from "@playwright/test";
import { createHash } from "node:crypto";
import {
  evaluateSearchExpression,
  parseSearchExpression,
} from "../../src/searchExpression";
import type { ServerJobRecord } from "../../src/types";
import { fileTransferSourceArtifacts } from "./jobSessionFixtures";

type StoredFile = {
  client: string | null;
  created_at: string;
  domain: string;
  id: string;
  object: string;
  /** Still used by the backup history, so a clean-up leaves it alone. */
  protected: boolean;
  size: number;
  status: string;
};

const DOMAINS: Record<string, readonly string[]> = {
  backup_artifact: ["backup_artifact"],
  file_transfer: ["file_transfer_handoff", "file_transfer_source"],
  job_output: ["job_output"],
};

/** The order the control plane puts the kinds in, whatever was asked. */
const ORDER = ["job_output", "file_transfer", "backup_artifact"];

/** PostgreSQL prints whole-hour offsets short, which no RFC 3339 parser reads. */
const databaseTime = (iso: string) =>
  iso.replace("T", " ").replace(/(\.\d+)?Z$/, "+00");

function storedFiles(): StoredFile[] {
  const file = (
    index: number,
    domain: string,
    created: string,
    rest: Partial<StoredFile> = {},
  ): StoredFile => {
    const id = `5700f11e-0000-4000-8000-${String(index).padStart(12, "0")}`;
    return {
      client: "agent-sfo-01",
      created_at: databaseTime(created),
      domain,
      id,
      object: `${domain.replaceAll("_", "-")}/${id}`,
      protected: false,
      size: index * 1_500_000,
      status: "active",
      ...rest,
    };
  };
  const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  return [
    ...fileTransferSourceArtifacts.map((source) =>
      file(1, "file_transfer_source", source.created_at, {
        client: null,
        id: source.id,
        object: source.object_key,
        size: source.size_bytes,
        status: source.status,
      }),
    ),
    file(2, "job_output", "2026-03-04T08:12:00Z"),
    file(3, "job_output", "2026-04-18T21:40:00Z", { client: "agent-fra-02" }),
    file(4, "job_output", "2026-04-19T06:00:00Z", { status: "delete_failed" }),
    file(5, "job_output", recent),
    file(6, "file_transfer_handoff", "2026-05-02T11:30:00Z"),
    file(7, "backup_artifact", "2026-02-11T03:00:00Z", {
      object: "backups/762d35/7.tar",
    }),
    file(8, "backup_artifact", "2026-05-20T03:00:00Z", {
      object: "backups/762d35/8.tar",
      protected: true,
    }),
  ];
}

type Question = {
  confirmed?: boolean;
  domains: string[];
  expression: string;
  preview_hash?: string;
};

class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

/**
 * Stored files and their clean-ups. Runs outside the page so that the question
 * is answered by the same expression rules the console uses.
 */
export async function installStoredFilesMock(page: Page) {
  let files = storedFiles();
  const jobs: ServerJobRecord[] = [];

  function matching({ domains, expression }: Question): StoredFile[] {
    if (domains.length === 0) {
      throw new Refused(400, "artifact_cleanup_domains_required");
    }
    if (domains.some((domain) => !DOMAINS[domain])) {
      throw new Refused(400, "artifact_cleanup_domain_invalid");
    }
    if (!expression.trim()) {
      throw new Refused(400, "artifact_cleanup_expression_required");
    }
    const parsed = parseSearchExpression(expression);
    if (parsed.error) {
      throw new Refused(400, "artifact_cleanup_expression_invalid");
    }
    // The control plane cannot order the time of a file, see databaseTime.
    if (/artifact\.created_at\s*[<>]/.test(expression)) return [];
    const wanted = domains.flatMap((domain) => DOMAINS[domain]);
    return files.filter(
      (file) =>
        wanted.includes(file.domain) &&
        evaluateSearchExpression(parsed.expression, {
          all: [],
          fields: {
            "artifact.client": file.client ? [file.client] : [],
            "artifact.created_at": [file.created_at],
            "artifact.domain": [file.domain],
            "artifact.object": [file.object],
            "artifact.size": [file.size],
            "artifact.status": [file.status],
          },
        }),
    );
  }

  const hashOf = (matched: readonly StoredFile[]) =>
    createHash("sha256")
      .update(matched.map((file) => `${file.id}:${file.object}`).join("\n"))
      .digest("hex");
  const bytes = (matched: readonly StoredFile[]) =>
    matched.reduce((sum, file) => sum + file.size, 0);

  function preview(question: Question) {
    const matched = matching(question).sort((left, right) =>
      left.created_at.localeCompare(right.created_at),
    );
    const kept = matched.filter((file) => file.protected);
    return {
      domains: ORDER.filter((domain) => question.domains.includes(domain)),
      expression: question.expression.trim(),
      full_list_download_url: null,
      matched_bytes: bytes(matched),
      matched_count: matched.length,
      newest_created_at: matched.at(-1)?.created_at ?? null,
      oldest_created_at: matched[0]?.created_at ?? null,
      preview_hash: hashOf(matched),
      reference_protected_count: kept.length,
      representative_objects: matched.slice(0, 20).map((file) => ({
        created_at: file.created_at,
        domain: file.domain,
        id: file.id,
        object_key: file.object,
        reason: file.protected ? "Reference protected by backup request" : null,
        reference_protected: file.protected,
        size_bytes: file.size,
        status: file.status,
      })),
      retained_count: matched.length - kept.length,
    };
  }

  function create(question: Question): ServerJobRecord {
    if (!question.confirmed) {
      throw new Refused(409, "artifact_cleanup_confirmation_required");
    }
    const answer = preview(question);
    if (answer.preview_hash !== question.preview_hash) {
      throw new Refused(409, "artifact_cleanup_preview_hash_mismatch");
    }
    const job: ServerJobRecord = {
      canceled_at: null,
      completed_at: null,
      created_at: databaseTime(new Date().toISOString()),
      created_by: "99999999-aaaa-4bbb-8ccc-000000000001",
      deleted_bytes: 0,
      deleted_count: 0,
      error: null,
      expression: answer.expression,
      id: `81818181-2222-4333-8444-${String(jobs.length + 1).padStart(12, "0")}`,
      job_type: "artifact_cleanup",
      matched_bytes: answer.matched_bytes,
      matched_count: answer.matched_count,
      metadata: { domains: answer.domains },
      preview_hash: answer.preview_hash,
      started_at: null,
      status: "queued",
    };
    jobs.unshift(job);
    return job;
  }

  /** The worker takes queued jobs a little later: on the next read. */
  function work() {
    for (const job of jobs.filter((entry) => entry.status === "queued")) {
      const matched = matching({
        domains: (job.metadata as { domains: string[] }).domains,
        expression: job.expression ?? "",
      });
      const deleted = matched.filter((file) => !file.protected);
      files = files.filter((file) => !deleted.includes(file));
      const now = databaseTime(new Date().toISOString());
      Object.assign(job, {
        completed_at: now,
        deleted_bytes: bytes(deleted),
        deleted_count: deleted.length,
        metadata: {
          ...(job.metadata as object),
          skipped_count: matched.length - deleted.length,
        },
        started_at: now,
        status: "completed",
      } satisfies Partial<ServerJobRecord>);
    }
  }

  function cancel(id: string, confirmed: boolean): ServerJobRecord {
    if (!confirmed) {
      throw new Refused(409, "server_job_cancel_requires_confirmation");
    }
    const job = jobs.find((entry) => entry.id === id);
    if (job?.status !== "queued") {
      throw new Refused(404, "server_job_not_found_or_not_queued");
    }
    return Object.assign(job, {
      canceled_at: databaseTime(new Date().toISOString()),
      status: "canceled",
    } satisfies Partial<ServerJobRecord>);
  }

  await page.route(/\/api\/v1\/server-jobs(?:[/?].*)?$/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const answer = () => {
      if (request.method() === "GET") {
        const now = jobs.map((job) => ({ ...job }));
        work();
        return { body: now, status: 200 };
      }
      const body = request.postDataJSON() as Question;
      if (path.endsWith("/artifact-cleanup/preview")) {
        return { body: preview(body), status: 200 };
      }
      if (path.endsWith("/artifact-cleanup")) {
        return { body: create(body), status: 202 };
      }
      const id = path.split("/").at(-2) ?? "";
      return { body: cancel(id, body.confirmed === true), status: 200 };
    };
    try {
      const { body, status } = answer();
      await route.fulfill({ json: body, status });
    } catch (refused) {
      if (!(refused instanceof Refused)) throw refused;
      await route.fulfill({
        json: { error: refused.code },
        status: refused.status,
      });
    }
  });
}

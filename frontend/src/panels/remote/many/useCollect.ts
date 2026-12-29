import { useCallback, useEffect, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { errorText } from "../../../errorText";
import { targetIsFinal } from "../../../jobLabels";
import { allFinal } from "../../../jobResults";
import { sendPatiently, SHORT_PATIENCE_MS } from "../../../patientRequest";
import type { PrivilegeMaterial } from "../../../privilege";
import {
  freezeRun,
  jobRequest,
  signAgain,
  type FrozenRun,
} from "../../../runRequest";
import { nothingToRunText, planRun, serverCount } from "../../../runTargets";
import { selectorExpressionForClientIds } from "../../../searchExpression";
import type {
  AgentView,
  CreateJobRequest,
  CreateJobResponse,
  JobOperation,
} from "../../../types";
import { decodeOutputPreview } from "../../../utils";
import { cancelQuietly, createQuietJob, loadAllOutputs } from "../remoteApi";
import {
  countOperation,
  readFolderSize,
  type FolderSize,
} from "./folderSize";
import { manyFilesOperation, type ManyFilesForm } from "./manyFilesForm";

/** Counting is quick; a server that needs longer is busy with something else. */
const COUNT_LIMIT_SECS = 20;

/** Servers that cannot be asked for the folder, and those that can. */
export type HeldCollection = {
  form: ManyFilesForm;
  large: { clientId: string; size: FolderSize }[];
  maxTimeoutSecs: number;
  others: AgentView[];
  /** They did not say how many files there are. */
  silent: string[];
};

type State = {
  error: string | null;
  held: HeldCollection | null;
  step: "counting" | "idle" | "sending";
};

const IDLE: State = { error: null, held: null, step: "idle" };

/**
 * Reads the same path from many servers. Nothing changes there, so nothing is
 * confirmed, but the files are counted first: see folderSize.ts for why.
 */
export function useCollect(
  onAccepted: (job: CreateJobResponse, run: FrozenRun) => void,
) {
  const { dashboard, privilege } = useConsole();
  const [state, setState] = useState<State>(IDLE);
  const generation = useRef(0);
  const latest = useRef({ dashboard, onAccepted, privilege });
  latest.current = { dashboard, onAccepted, privilege };

  /** Ends what is being prepared. Call it whenever the form changes. */
  const close = useCallback(() => {
    generation.current += 1;
    setState(IDLE);
  }, []);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  /** Runs one attempt; a newer one, or a change to the form, makes it stale. */
  async function attempt(
    work: (material: PrivilegeMaterial, current: () => boolean) => Promise<void>,
  ) {
    generation.current += 1;
    const mine = generation.current;
    const current = () => generation.current === mine;
    setState({ ...IDLE, step: "counting" });
    try {
      const material = await latest.current.privilege.ensure(
        "to read files on servers",
      );
      if (!current()) return;
      if (material) await work(material, current);
      else setState(IDLE);
    } catch (error) {
      if (current()) setState({ ...IDLE, error: errorText(error) });
    }
  }

  async function send(
    form: ManyFilesForm,
    maxTimeoutSecs: number,
    servers: AgentView[],
    selectorExpression: string,
    material: PrivilegeMaterial,
  ) {
    setState({ ...IDLE, step: "sending" });
    const run = await freeze(
      await manyFilesOperation(form),
      maxTimeoutSecs,
      servers,
      selectorExpression,
      material,
    );
    const job = await start(run, material, latest.current.dashboard.createJob);
    setState(IDLE);
    latest.current.onAccepted(job, run);
  }

  const collect = (
    form: ManyFilesForm,
    selectorExpression: string,
    maxTimeoutSecs: number,
  ) =>
    attempt(async (material, current) => {
      const { targets } = await latest.current.dashboard.resolveJobTargets({
        selector_expression: selectorExpression,
      });
      // A server that is away cannot be counted, so it cannot be asked either.
      const plan = planRun(targets, { leaveOutOffline: true });
      const nothing = nothingToRunText(plan);
      if (nothing) throw new Error(nothing);
      const servers = plan.submitted;
      const sizes = await countFiles(
        latest.current.dashboard,
        await freeze(
          countOperation(form.path, form.followLinks),
          COUNT_LIMIT_SECS,
          servers,
          selectorExpression,
          material,
        ),
        material,
      );
      if (!current()) return;
      const large = servers.flatMap(({ id }) => {
        const size = sizes.get(id);
        return size && !size.fits ? [{ clientId: id, size }] : [];
      });
      const silent = servers.flatMap(({ id }) => (sizes.has(id) ? [] : [id]));
      if (large.length === 0 && silent.length === 0) {
        await send(form, maxTimeoutSecs, servers, selectorExpression, material);
        return;
      }
      setState({
        ...IDLE,
        held: {
          form,
          large,
          maxTimeoutSecs,
          others: servers.filter(({ id }) => sizes.get(id)?.fits),
          silent,
        },
      });
    });

  /** Goes on with the servers whose answer will arrive. */
  const collectFromOthers = ({ form, maxTimeoutSecs, others }: HeldCollection) =>
    attempt((material) =>
      send(
        form,
        maxTimeoutSecs,
        others,
        selectorExpressionForClientIds(others.map(({ id }) => id)),
        material,
      ),
    );

  return { ...state, close, collect, collectFromOthers };
}

function freeze(
  operation: JobOperation,
  maxTimeoutSecs: number,
  servers: AgentView[],
  selectorExpression: string,
  privilegeMaterial: PrivilegeMaterial,
): Promise<FrozenRun> {
  return freezeRun({
    forceUnprivileged: false,
    maxTimeoutSecs,
    operation,
    privilegeMaterial,
    selectorExpression,
    servers,
    stages: null,
  });
}

/** A signature counts once, so every attempt after the first signs again. */
function start(
  run: FrozenRun,
  material: PrivilegeMaterial,
  create: (request: CreateJobRequest) => Promise<CreateJobResponse>,
): Promise<CreateJobResponse> {
  let signed: FrozenRun | null = run;
  return sendPatiently(async () => {
    const next = signed ?? (await signAgain(run, material));
    signed = null;
    return create(jobRequest(next));
  }, SHORT_PATIENCE_MS);
}

/** How many files there are, by server. Who does not answer is not in it. */
async function countFiles(
  {
    apiToken,
    loadJobTargets,
  }: Pick<
    ReturnType<typeof useConsole>["dashboard"],
    "apiToken" | "loadJobTargets"
  >,
  run: FrozenRun,
  material: PrivilegeMaterial,
): Promise<Map<string, FolderSize>> {
  const { job_id: jobId } = await start(run, material, (request) =>
    createQuietJob(apiToken, request),
  );
  // A little longer than the servers have, for the answers to arrive.
  const until = Date.now() + (COUNT_LIMIT_SECS + 5) * 1_000;
  for (;;) {
    const targets = await loadJobTargets(jobId).catch(() => null);
    if (targets && allFinal(targets, run.servers.length)) break;
    if (Date.now() >= until) {
      // A server that is busy must not count later, when nobody asks.
      if (!targets?.every(({ status }) => targetIsFinal(status))) {
        cancelQuietly(apiToken, jobId, "count_given_up").catch(() => undefined);
      }
      break;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 400));
  }
  const sizes = new Map<string, FolderSize>();
  for (const output of await loadAllOutputs(apiToken, jobId, "stdout")) {
    const size = readFolderSize(decodeOutputPreview(output.data_base64));
    if (size) sizes.set(output.client_id, size);
  }
  return sizes;
}

/** "Collect from the other 3 servers" */
export function othersText({ others }: HeldCollection): string {
  return `Collect from the other ${serverCount(others.length)}`;
}

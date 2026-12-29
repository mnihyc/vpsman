import { useServers } from "../../console/navigation";
import type {
  PolicyDryRunRequest,
  PolicyDryRunResponse,
  PolicyDryRunRulePreview,
} from "../../types";
import { Notice } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { lowerFirst, upperFirst } from "./checkWords";

const NAMES_SHOWN = 200;

/** What the rule finds at this moment, before anyone saves it. */
export function RuleCheckResult({
  request,
  response,
}: {
  request: PolicyDryRunRequest;
  response: PolicyDryRunResponse;
}) {
  const { name } = useServers();
  const covered = response.matched_vps;
  if (response.matched_vps_count === 0) {
    return (
      <Notice tone="warn">
        No server matches this selection now. The rule waits until one does.
      </Notice>
    );
  }
  const several = request.rules.length > 1;
  const lines = request.rules.flatMap((check, index) => {
    const preview = response.rule_previews[index];
    return preview && check.enabled !== false
      ? [{ check, words: resultWords(preview, check.evidence_source) }]
      : [];
  });
  return (
    <div aria-live="polite" className="alertResult">
      {several ? (
        <ul>
          {lines.map(({ check, words }, index) => (
            <li key={check.id ?? index}>
              <strong>{check.name}:</strong> {lowerFirst(words)}
            </li>
          ))}
        </ul>
      ) : (
        lines.map(({ words }) => <p key={words}>{words}</p>)
      )}
      <Disclosure
        label={`Covers ${count(response.matched_vps_count, "server")}`}
      >
        <p className="alertServerNames">
          {covered.slice(0, NAMES_SHOWN).map(name).join(", ")}
          {covered.length > NAMES_SHOWN &&
            ` and ${covered.length - NAMES_SHOWN} more`}
        </p>
      </Disclosure>
    </div>
  );
}

function resultWords(preview: PolicyDryRunRulePreview, source: string): string {
  if (preview.preview_mode === "prospective") {
    return "Counts from the moment the rule is saved, not for the past.";
  }
  const thing = source.startsWith("tunnel.") ? "tunnel" : "server";
  const found =
    preview.true_count === 0
      ? `Not true for any ${thing} now.`
      : `Already true for ${count(preview.true_count, thing)}.`;
  return preview.incomplete_count === 0
    ? found
    : `${found} ${upperFirst(count(preview.incomplete_count, thing))} ${preview.incomplete_count === 1 ? "has" : "have"} not reported this yet.`;
}

function count(amount: number, thing: string): string {
  return `${amount.toLocaleString("en")} ${thing}${amount === 1 ? "" : "s"}`;
}

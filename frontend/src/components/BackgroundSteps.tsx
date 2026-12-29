import { HelpTip, Switch } from "../ui/controls";

/** The same choice, in the same words, wherever jobs are listed. */
export function BackgroundSteps({
  onChange,
  shown,
}: {
  onChange: (shown: boolean) => void;
  shown: boolean;
}) {
  return (
    <span className="switchWithHelp">
      <Switch
        checked={shown}
        label="Show background steps"
        onChange={onChange}
      />
      <HelpTip label="background steps">
        Folders you opened, parts of file transfers, checks and settings that
        were applied. Settings that failed are always listed.
      </HelpTip>
    </span>
  );
}

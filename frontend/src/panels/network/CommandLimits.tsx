import { TextInput } from "../../ui/controls";

/** "Stops after 30 s and keeps 16384 bytes of output", below a command. */
export function CommandLimits({
  command,
  onOutputChange,
  onTimeoutChange,
  output,
  timeout,
}: {
  /** What the command is called on the form. */
  command: string;
  onOutputChange: (value: string) => void;
  onTimeoutChange: (value: string) => void;
  output: string;
  timeout: string;
}) {
  return (
    <div className="netSentence">
      <span aria-hidden>Stops after</span>
      <TextInput
        aria-label={`Time limit of ${command}`}
        inputMode="numeric"
        onChange={(event) => onTimeoutChange(event.target.value)}
        placeholder="10"
        unit="s"
        value={timeout}
      />
      <span aria-hidden>and keeps</span>
      <TextInput
        aria-label={`Output kept of ${command}`}
        inputMode="numeric"
        onChange={(event) => onOutputChange(event.target.value)}
        placeholder="16384"
        unit="bytes"
        value={output}
      />
      <span aria-hidden>of output</span>
    </div>
  );
}

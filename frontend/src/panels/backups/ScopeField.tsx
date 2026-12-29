import { useState } from "react";
import {
  BACKUP_PRESETS,
  BACKUP_SIZE_LIMIT_TEXT,
  presetIncluded,
  togglePreset,
  type BackupScopeDraft,
} from "../../backups/backupScope";
import { Checkbox, Field, TextArea } from "../../ui/controls";
import { Disclosure } from "../../ui/page";
import "../../ui/pages/backups.css";

/** What to back up: usual choices first, then any file or folder. */
export function ScopeField({
  error,
  onChange,
  scope,
}: {
  error?: string;
  onChange: (scope: BackupScopeDraft) => void;
  scope: BackupScopeDraft;
}) {
  // Taller for long lists, but it does not grow under the cursor.
  const [rows] = useState(() =>
    Math.min(12, Math.max(6, scope.paths.split("\n").length + 1)),
  );
  return (
    <div className="bakScope">
      <div aria-label="Usual choices" className="bakPresets" role="group">
        {BACKUP_PRESETS.map((preset) => (
          <Checkbox
            checked={presetIncluded(preset, scope.paths)}
            hint={preset.description}
            key={preset.id}
            label={preset.label}
            onChange={() => onChange(togglePreset(scope, preset))}
          />
        ))}
        <Checkbox
          checked={scope.includeAgentSettings}
          hint="The agent's configuration file, with the key of the server"
          label="Agent settings"
          onChange={(includeAgentSettings) =>
            onChange({ ...scope, includeAgentSettings })
          }
        />
      </div>
      <Field
        error={error}
        hint={`One per line. At most ${BACKUP_SIZE_LIMIT_TEXT}: a server with more than that makes no backup`}
        label="Files and folders"
      >
        <TextArea
          code
          onChange={(event) => onChange({ ...scope, paths: event.target.value })}
          placeholder="/etc/nginx"
          rows={rows}
          spellCheck={false}
          value={scope.paths}
        />
      </Field>
      <Disclosure
        label="Missing paths and links"
        summary={`${scope.skipMissing ? "Skipped when missing" : "Fails when a path is missing"}, links ${scope.followSymlinks ? "followed" : "not followed"}`}
      >
        <div className="bakPresets">
          <Checkbox
            checked={scope.skipMissing}
            hint="Otherwise a server where one of them is missing makes no backup"
            label="Skip paths a server does not have"
            onChange={(skipMissing) => onChange({ ...scope, skipMissing })}
          />
          <Checkbox
            checked={scope.followSymlinks}
            hint="Backs up what a link points to"
            label="Follow symbolic links"
            onChange={(followSymlinks) =>
              onChange({ ...scope, followSymlinks })
            }
          />
        </div>
      </Disclosure>
    </div>
  );
}

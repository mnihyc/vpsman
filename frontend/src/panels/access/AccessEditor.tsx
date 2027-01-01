import { Checkbox, ChoiceCards, Field, TextInput } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { useLastOf } from "../../useLastOf";
import { withRole, type AccessDraft, type AccessProblems } from "./accessDraft";
import {
  defaultPermissions,
  defaultSignInDays,
  EVERYTHING,
  PERMISSION_AREAS,
  ROLES,
  unnamedPermissions,
  withPermission,
  type Role,
} from "./permissions";

export function AccessEditor({
  disabled,
  draft,
  onChange,
  problems,
}: {
  disabled?: boolean;
  draft: AccessDraft;
  onChange: (draft: AccessDraft) => void;
  problems: AccessProblems;
}) {
  const longAdminSignIn =
    draft.role === "admin" && Number(draft.days) > defaultSignInDays("admin");
  const lastChosen = useLastOf(
    draft.chosen,
    draft.chosen === null ? "role" : "own",
  );

  /** What was ticked before the role decided is still ticked afterwards. */
  function ownPermissions(): string[] {
    const chosen =
      lastChosen("own") ??
      // "Everything" cannot be taken apart; start with all areas.
      defaultPermissions(draft.role === "admin" ? "operator" : draft.role);
    return chosen.filter(
      (permission) => draft.role === "admin" || permission !== EVERYTHING,
    );
  }

  return (
    <div className="stack">
      <ChoiceCards
        label="Role"
        onChange={(role) => onChange(withRole(draft, role))}
        options={ROLES.map((role) => ({ ...role, disabled }))}
        value={draft.role as Role}
      />
      <Checkbox
        checked={draft.chosen !== null}
        disabled={disabled}
        hint="Otherwise the account gets what its role is meant for."
        label="Choose permissions one by one"
        onChange={(own) =>
          onChange({ ...draft, chosen: own ? ownPermissions() : null })
        }
      />
      {draft.chosen !== null && (
        <PermissionTable
          disabled={disabled}
          onChange={(chosen) => onChange({ ...draft, chosen })}
          permissions={draft.chosen}
        />
      )}
      {problems.permissions && (
        <Notice tone="bad">{problems.permissions}</Notice>
      )}
      <Field
        error={problems.days}
        hint={
          longAdminSignIn
            ? "Longer than 30 days is not recommended for admins."
            : "After that long without use, the password is needed again. Counts from the next sign-in."
        }
        label="Stay signed in for"
      >
        <TextInput
          disabled={disabled}
          inputMode="numeric"
          name="session_days"
          onChange={(event) => onChange({ ...draft, days: event.target.value })}
          unit="days"
          value={draft.days}
        />
      </Field>
    </div>
  );
}

function PermissionTable({
  disabled,
  onChange,
  permissions,
}: {
  disabled?: boolean;
  onChange: (permissions: string[]) => void;
  permissions: readonly string[];
}) {
  const unnamed = unnamedPermissions(permissions);
  return (
    <table className="accPermissions">
      <thead>
        <tr>
          <th scope="col">Area</th>
          <th scope="col">View</th>
          <th scope="col">Change</th>
        </tr>
      </thead>
      <tbody>
        {PERMISSION_AREAS.map((area) => (
          <tr key={area.label}>
            <th scope="row">{area.label}</th>
            {(["view", "change"] as const).map((kind) => {
              const scope = area[kind];
              return (
                <td key={kind}>
                  {scope !== null && (
                    <label className="accTick">
                      <input
                        aria-label={`${area.label}: ${kind}`}
                        checked={permissions.includes(scope)}
                        disabled={disabled}
                        onChange={(event) =>
                          onChange(
                            withPermission(
                              permissions,
                              area,
                              kind,
                              event.target.checked,
                            ),
                          )
                        }
                        type="checkbox"
                      />
                    </label>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
        {permissions.includes(EVERYTHING) && (
          <ExtraPermission
            disabled={disabled}
            label="Everything else"
            onRemove={() =>
              onChange(permissions.filter((scope) => scope !== EVERYTHING))
            }
          />
        )}
        {unnamed.map((permission) => (
          <ExtraPermission
            disabled={disabled}
            key={permission}
            label={permission}
            onRemove={() =>
              onChange(permissions.filter((scope) => scope !== permission))
            }
          />
        ))}
      </tbody>
    </table>
  );
}

/** Granted elsewhere, for example with the CLI. It is kept unless cleared. */
function ExtraPermission({
  disabled,
  label,
  onRemove,
}: {
  disabled?: boolean;
  label: string;
  onRemove: () => void;
}) {
  return (
    <tr>
      <th scope="row">
        <span className="code">{label}</span>
      </th>
      <td>
        <label className="accTick">
          <input
            aria-label={label}
            checked
            disabled={disabled}
            onChange={onRemove}
            type="checkbox"
          />
        </label>
      </td>
      <td />
    </tr>
  );
}

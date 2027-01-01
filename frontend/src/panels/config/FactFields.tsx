import { useId, type ReactNode } from "react";
import { Field } from "../../ui/controls";
import { Disclosure } from "../../ui/page";
import { vpsRuleDefinition, type VpsRuleKey } from "../../vpsRules";
import { FactInput } from "./FactInput";
import { FACT_GROUPS, factLabel } from "./trafficFacts";
import { factText } from "./trafficLook";
import type { ServerFactsForm } from "./useServerFacts";

/** The eleven facts in the order people think about a plan. */
export function FactGroups({
  className,
  isSet,
  problem,
  render,
}: {
  /** How the fields of one group are laid out. */
  className: string;
  /** Whether a value is there, to say what the folded group holds. */
  isSet: (key: VpsRuleKey) => boolean;
  problem: (key: VpsRuleKey) => boolean;
  render: (key: VpsRuleKey) => ReactNode;
}) {
  const [plan, traffic, rare] = FACT_GROUPS;
  const set = rare.keys.filter(isSet);
  const wrong = rare.keys.some(problem);
  return (
    <div className="cfgGroups">
      {[plan, traffic].map((group) => (
        <FieldGroup key={group.title} title={group.title}>
          <div className={className}>{group.keys.map(render)}</div>
        </FieldGroup>
      ))}
      <Disclosure
        daily="config.moreFacts"
        label={rare.title}
        needed={wrong}
        summary={
          set.length > 0 ? `${set.map(factLabel).join(", ")} set` : "Nothing set"
        }
      >
        <div className={className}>{rare.keys.map(render)}</div>
      </Disclosure>
    </div>
  );
}

/** A named group of fields, also for people who cannot see the heading. */
export function FieldGroup({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) {
  const id = useId();
  return (
    <div aria-labelledby={id} className="cfgGroup" role="group">
      <h2 id={id}>{title}</h2>
      {children}
    </div>
  );
}

/** The form for one server: every field shows what is saved now. */
export function ServerFactFields({
  clientId,
  form,
}: {
  clientId: string;
  form: ServerFactsForm;
}) {
  return (
    <FactGroups
      className="cfgForm"
      isSet={(key) => Boolean(form.saved[key])}
      problem={(key) => Boolean(form.errors[key])}
      render={(key) => {
        const label = factLabel(key);
        const before = form.saved[key]?.value_raw ?? null;
        return (
          <Field
            error={form.errors[key]}
            help={vpsRuleDefinition(key)?.help}
            hint={
              form.edited.includes(key)
                ? `Was: ${factText(key, before)}`
                : undefined
            }
            key={key}
            label={label}
          >
            <FactInput
              clientId={clientId}
              label={label}
              name={key}
              onChange={(text) => form.type(key, text)}
              onLeave={() => form.tidy(key)}
              optional
              other={(name) => form.fields[name]}
              value={form.fields[key]}
            />
          </Field>
        );
      }}
    />
  );
}

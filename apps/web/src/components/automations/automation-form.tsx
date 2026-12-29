'use client';

import {
  AUTOMATION_TRIGGERS,
  TEAM_ACTIONS,
  type AutomationAction,
  type AutomationActionType,
  type AutomationTrigger,
} from '@kasuwa/shared-types';
import { automationSchema } from '@kasuwa/validators';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { ApiError } from '@/lib/api';
import {
  ACTION_LABELS,
  TRIGGER_LABELS,
  newAction,
  unitOf,
  type AutomationDraft,
} from '@/lib/automations';
import { toOptions } from '@/lib/labels';
import { ActionFields } from './action-fields';
import { ConditionFields, newCondition } from './condition-fields';

const MAX = 5;
const UNIT_OPTIONS = [
  { value: '1', label: 'minutes' },
  { value: '60', label: 'hours' },
  { value: '1440', label: 'days' },
];

interface Props {
  initial: AutomationDraft;
  submitLabel: string;
  onSubmit: (draft: AutomationDraft) => Promise<unknown>;
}

/** Entries get a key, because removing one must not mix up the fields of the others. */
const keyed = <T,>(value: T) => ({ key: crypto.randomUUID(), value });

export function AutomationForm({ initial, submitLabel, onSubmit }: Props) {
  const { business } = useBusiness();
  const [name, setName] = useState(initial.name);
  const [trigger, setTrigger] = useState<AutomationTrigger>(initial.trigger);
  const [unit, setUnit] = useState(unitOf(initial.delayMinutes));
  const [delay, setDelay] = useState(String(initial.delayMinutes / unit));
  const [conditions, setConditions] = useState(() => initial.conditions.map(keyed));
  const [actions, setActions] = useState(() => initial.actions.map(keyed));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const { subject, waits } = AUTOMATION_TRIGGERS[trigger];
  const types = toOptions(ACTION_LABELS).filter(
    ({ value }) => subject !== 'product' || TEAM_ACTIONS.includes(value as AutomationActionType),
  );

  const save = useMutation({ mutationFn: onSubmit });
  const show = (issues: { path: string; message: string }[]) => {
    // Lists show the problem of an entry above its fields.
    const entries = issues.map(({ path, message }): [string, string] => [
      path.split('.').slice(0, 2).join('.'),
      message,
    ]);
    setProblems(Object.fromEntries(entries.reverse()));
  };
  function submit() {
    const draft: AutomationDraft = {
      name,
      trigger,
      delayMinutes: Math.round(Number(delay || 0) * unit),
      conditions: conditions.map((c) => c.value),
      actions: actions.map((a) => a.value),
    };
    save.reset();
    const checked = automationSchema.safeParse(draft);
    if (!checked.success) {
      show(checked.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      return;
    }
    setProblems({});
    save.mutate(draft, {
      onError: (error) => {
        if (error instanceof ApiError) show(error.details);
      },
    });
  }
  const problem = (path: string) =>
    problems[path] && <Notice tone="error">{problems[path]}</Notice>;

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Panel title="When">
        <div className="space-y-4">
          <TextField
            label="Name"
            maxLength={80}
            value={name}
            error={problems.name}
            onChange={(e) => setName(e.target.value)}
          />
          <SelectField
            label="What starts it?"
            options={toOptions(TRIGGER_LABELS)}
            value={trigger}
            onChange={(e) => setTrigger(e.target.value as AutomationTrigger)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={waits ? 'After how long?' : 'Wait before the first action'}
              type="number"
              min={0}
              value={delay}
              error={problems.delayMinutes}
              onChange={(e) => setDelay(e.target.value)}
            />
            <SelectField
              label="Unit"
              options={UNIT_OPTIONS}
              value={String(unit)}
              onChange={(e) => setUnit(Number(e.target.value))}
            />
          </div>
          <p className="text-muted text-sm">
            Messages after a waiting time are sent between 8:00 and 20:00. A customer gets at most 3
            automatic messages a day, and none after writing STOP.
          </p>
        </div>
      </Panel>

      {subject !== 'product' && (
        <Panel title="Only if" description="Optional. All conditions must be true.">
          <div className="space-y-4">
            {conditions.map(({ key, value }, i) => (
              <div key={key} role="group" aria-label={`Condition ${i + 1}`} className="space-y-2">
                {problem(`conditions.${i}`)}
                <ConditionFields
                  condition={value}
                  forOrders={subject === 'order'}
                  currency={business.currency}
                  onChange={(changed) =>
                    setConditions(
                      conditions.map((c) => (c.key === key ? { key, value: changed } : c)),
                    )
                  }
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConditions(conditions.filter((c) => c.key !== key))}
                >
                  Remove condition
                </Button>
              </div>
            ))}
            {conditions.length < MAX && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setConditions([...conditions, keyed(newCondition('tag'))])}
              >
                Add condition
              </Button>
            )}
          </div>
        </Panel>
      )}

      <Panel title="Then" description="The actions run in this order.">
        <div className="space-y-5">
          {actions.map(({ key, value }, i) => {
            const change = (changed: AutomationAction) =>
              setActions(actions.map((a) => (a.key === key ? { key, value: changed } : a)));
            return (
              <div
                key={key}
                role="group"
                aria-label={`Action ${i + 1}`}
                className="border-line space-y-4 rounded-lg border p-4"
              >
                {problem(`actions.${i}`)}
                <SelectField
                  label={`Action ${i + 1}`}
                  options={
                    types.some((t) => t.value === value.type)
                      ? types
                      : [{ value: value.type, label: ACTION_LABELS[value.type] }, ...types]
                  }
                  value={value.type}
                  onChange={(e) => change(newAction(e.target.value as AutomationActionType))}
                />
                <ActionFields action={value} trigger={trigger} onChange={change} />
                {actions.length > 1 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setActions(actions.filter((a) => a.key !== key))}
                  >
                    Remove action
                  </Button>
                )}
              </div>
            );
          })}
          {actions.length < MAX && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setActions([...actions, keyed(newAction('notify'))])}
            >
              Add action
            </Button>
          )}
        </div>
      </Panel>
      {Object.keys(problems).length > 0 && (
        <Notice tone="error">Some fields need your attention.</Notice>
      )}
      {save.error && Object.keys(problems).length === 0 && (
        <Notice tone="error">{save.error.message}</Notice>
      )}
      {save.isSuccess && <Notice>Automation saved.</Notice>}
      <Button type="submit" pending={save.isPending}>
        {submitLabel}
      </Button>
    </form>
  );
}

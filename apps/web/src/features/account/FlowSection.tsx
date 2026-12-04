import { useEffect, useState, type SyntheticEvent } from 'react';
import { Button, Stack, Text } from '../../design-system';
import { submitFlow, type Flow } from '../../lib/kratos';
import { FlowInputs, initialValues, submitNodes, visibleInputs } from '../auth/flowUi';
import { flowErrors, outcomeOf, SECTION_GROUPS, type Outcome, type SectionName } from './settingsFlow';

const LABELS: Record<SectionName, { fields: Record<string, string>; submit: string }> = {
  // Kratos labels both forms' button "Save" and the password field "Password": say what they do
  profile: { fields: {}, submit: 'Save details' },
  password: { fields: { password: 'New password' }, submit: 'Change password' },
};

/** One Kratos settings method (profile traits or password) rendered from the flow's nodes of that group. */
export function FlowSection({ flow, section, onOutcome, testId, hint }: { flow: Flow; section: SectionName; onOutcome: (o: Outcome, section: SectionName) => void; testId: string; hint?: string }) {
  const groups = [...SECTION_GROUPS[section]];
  const [values, setValues] = useState<Record<string, unknown>>(() => initialValues(flow, groups));
  const [busy, setBusy] = useState(false);
  const [netError, setNetError] = useState<string | null>(null);

  // a new flow (after save / error / restart) brings fresh prefilled traits and a new csrf token
  useEffect(() => {
    setValues((old) => ({ ...initialValues(flow, groups), ...(section === 'profile' ? Object.fromEntries(Object.entries(old).filter(([k]) => k.startsWith('traits.'))) : {}) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow.id, flow.state]);

  const inputs = visibleInputs(flow, groups);
  const submit = submitNodes(flow, groups)[0];
  const errors = flowErrors(flow);

  const onSubmit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setNetError(null);
    try {
      const r = await submitFlow(flow, { ...values, method: String(submit?.attributes.value ?? section) });
      onOutcome(outcomeOf(r), section);
    } catch (err) {
      setNetError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} noValidate data-testid={testId}>
      <Stack gap={4}>
        {hint ? (
          <Text size="sm" tone="muted">
            {hint}
          </Text>
        ) : null}
        {errors.map((m) => (
          <Text key={m} size="sm" tone="danger" role="alert">
            {m}
          </Text>
        ))}
        {netError ? (
          <Text size="sm" tone="danger" role="alert">
            {netError}
          </Text>
        ) : null}
        <FlowInputs nodes={inputs} values={values} onChange={(name, value) => setValues((v) => ({ ...v, [name]: value }))} disabled={busy} labels={LABELS[section].fields} />
        <Button type="submit" size="lg" block loading={busy} data-testid={`${testId}-submit`}>
          {LABELS[section].submit}
        </Button>
      </Stack>
    </form>
  );
}

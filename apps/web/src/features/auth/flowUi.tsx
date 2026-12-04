// Rendering helpers for Kratos flows shared by the auth pages and the settings page.
import type { ReactNode } from 'react';
import { Field, Input, Text } from '../../design-system';
import type { Flow, UiNode, UiText } from '../../lib/kratos';

export function nodeLabel(node: UiNode): string {
  return node.meta.label?.text ?? node.attributes.name ?? '';
}

export function FlowMessages({ list }: { list: UiText[] | undefined }): ReactNode {
  return (list ?? []).map((m) => (
    <Text key={m.id + m.text} size="sm" tone={m.type === 'error' ? 'danger' : m.type === 'success' ? 'success' : 'muted'} role={m.type === 'error' ? 'alert' : m.type === 'success' ? 'status' : undefined}>
      {m.text}
    </Text>
  ));
}

const isSubmit = (n: UiNode) => n.type === 'input' && (n.attributes.type === 'submit' || n.attributes.type === 'button');

/** Visible inputs of a flow (optionally only some node groups; `default` = csrf is always hidden). */
export function visibleInputs(flow: Flow, groups?: string[]): UiNode[] {
  return flow.ui.nodes.filter((n) => n.type === 'input' && n.attributes.type !== 'hidden' && !isSubmit(n) && (!groups || groups.includes(n.group)));
}

export function submitNodes(flow: Flow, groups?: string[]): UiNode[] {
  return flow.ui.nodes.filter((n) => isSubmit(n) && (!groups || groups.includes(n.group)));
}

/** Initial form values from a flow: hidden fields (csrf, prefilled identifier) and prefilled traits. */
export function initialValues(flow: Flow, groups?: string[]): Record<string, unknown> {
  const v: Record<string, unknown> = {};
  for (const n of flow.ui.nodes) {
    const a = n.attributes;
    if (groups && n.group !== 'default' && !groups.includes(n.group)) continue;
    if (n.type === 'input' && a.name && a.type !== 'submit' && a.type !== 'button' && a.value !== undefined && a.value !== null) v[a.name] = a.value;
  }
  return v;
}

export function FlowInputs({ nodes, values, onChange, disabled, labels }: { nodes: UiNode[]; values: Record<string, unknown>; onChange: (name: string, value: string) => void; disabled?: boolean; /** override Kratos' generic labels, by field name */ labels?: Record<string, string> }) {
  return nodes.map((n) => {
    const a = n.attributes;
    const name = a.name!;
    return (
      <Field key={name} label={labels?.[name] ?? nodeLabel(n)} error={n.messages.find((m) => m.type === 'error')?.text} hint={n.messages.find((m) => m.type !== 'error')?.text}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            name={name}
            type={a.type ?? 'text'}
            required={a.required}
            disabled={a.disabled || disabled}
            pattern={a.pattern}
            maxLength={a.maxlength}
            autoComplete={a.autocomplete}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            invalid={invalid}
            aria-describedby={describedBy}
            value={String(values[name] ?? '')}
            onChange={(e) => onChange(name, e.target.value)}
          />
        )}
      </Field>
    );
  });
}

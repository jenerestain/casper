// Pure helpers for the settings page (kept free of React so they are unit-testable).
import type { Flow, SubmitResult } from '../../lib/kratos';

export const SECTION_GROUPS = { profile: ['profile'], password: ['password'] } as const;
export type SectionName = keyof typeof SECTION_GROUPS;

/** What the page should do after a settings submission. */
export type Outcome =
  | { kind: 'saved'; flow: Flow } // Kratos accepted the change (flow.state === 'success')
  | { kind: 'invalid'; flow: Flow } // field errors: re-render with the returned flow
  | { kind: 'reauth' } // privileged session too old: send the user through login?refresh=true
  | { kind: 'restart' } // flow expired / csrf: start a new one
  | { kind: 'goto'; to: string };

export function outcomeOf(r: SubmitResult): Outcome {
  switch (r.kind) {
    case 'flow':
      return r.flow.state === 'success' ? { kind: 'saved', flow: r.flow } : { kind: 'invalid', flow: r.flow };
    case 'reauth':
      return { kind: 'reauth' };
    case 'restart':
      return { kind: 'restart' };
    case 'redirect':
      return { kind: 'goto', to: r.to };
    case 'done':
      return { kind: 'restart' };
  }
}

/** Does this section have anything to show in the flow (e.g. no password method configured)? */
export function hasSection(flow: Flow, section: SectionName): boolean {
  return flow.ui.nodes.some((n) => (SECTION_GROUPS[section] as readonly string[]).includes(n.group));
}

/** Error messages on the flow itself (not on a field). */
export function flowErrors(flow: Flow): string[] {
  return (flow.ui.messages ?? []).filter((m) => m.type === 'error').map((m) => m.text);
}

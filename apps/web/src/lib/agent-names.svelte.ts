/**
 * Names of the user's agents by ID (from the `agent` records in the personal space), kept for
 * before they're loaded: members and assignees show them until the agent's own profile arrives.
 */

import { getSealedItem, onLocalSealer, setSealedItem } from './sealed-local';

const KEY = 'ensydo:agent-names';

function read(): Record<string, string> {
  try {
    // Sealed (sealed-local.ts): none until the storage key has loaded.
    return JSON.parse(getSealedItem(KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export const agentNames = $state<{ byId: Record<string, string> }>({ byId: read() });
onLocalSealer(() => {
  if (!Object.keys(agentNames.byId).length) agentNames.byId = read();
});

export function setAgentNames(byId: Record<string, string>) {
  agentNames.byId = byId;
  setSealedItem(KEY, JSON.stringify(byId));
}

export function forgetAgentNames() {
  agentNames.byId = {};
  setSealedItem(KEY, null);
}

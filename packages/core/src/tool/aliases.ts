/**
 * Canonical tool names and compatibility aliases.
 *
 * Tool discovery used to be split across get_api_tools / api_tool_search /
 * api_tool_detail even though all three cover every tool source. Keep the old
 * names executable for historical model messages, but only expose the new
 * family to the model and UI.
 */
export const TOOL_NAME_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  get_api_tools: 'tool_list',
  api_tool_search: 'tool_search',
  api_tool_detail: 'tool_detail',
});

export function canonicalToolName(name: string): string {
  const raw = String(name || '').trim();
  return TOOL_NAME_ALIASES[raw] || raw;
}

export function isLegacyToolName(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOOL_NAME_ALIASES, String(name || '').trim());
}

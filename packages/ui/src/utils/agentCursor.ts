import obsidianSrc from '../assets/agent-cursors/obsidian.svg';
import iceSrc from '../assets/agent-cursors/ice.svg';
import silverSrc from '../assets/agent-cursors/silver.svg';
import amberSrc from '../assets/agent-cursors/amber.svg';

export const agentCursorOptions = [
  { id: 'obsidian', name: '曜石', src: obsidianSrc, accent: '#111827' },
  { id: 'ice', name: '冰蓝', src: iceSrc, accent: '#1677ff' },
  { id: 'silver', name: '银羽', src: silverSrc, accent: '#334155' },
  { id: 'amber', name: '琥珀', src: amberSrc, accent: '#8a6100' },
] as const;

export type AgentCursorVariant = (typeof agentCursorOptions)[number]['id'];

export const DEFAULT_AGENT_CURSOR_VARIANT: AgentCursorVariant = 'ice';

export function getAgentCursorOption(variant: AgentCursorVariant = DEFAULT_AGENT_CURSOR_VARIANT) {
  return agentCursorOptions.find(option => option.id === variant) ?? agentCursorOptions[0];
}

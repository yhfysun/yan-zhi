// 插件图标解析：将清单中的图标名（lucide 命名）映射为组件
import { Brush, GitBranch, Palette, LayoutGrid, Puzzle, FolderOpen, Server, Shield, ShoppingCart, Settings as SettingsIcon } from 'lucide-vue-next';

const map: Record<string, unknown> = {
  GitBranch,
  Palette,
  LayoutGrid,
  Puzzle,
  FolderOpen,
  Server,
  ops: Server,
  // 安全工作台（sec-lab）
  shield: Shield,
  // 店铺运营（shop-ops）
  shop: ShoppingCart,
  Brush,
  Settings: SettingsIcon,
};

/** 按图标名解析为组件，未登记回退拼图图标 */
export function resolvePluginIcon(name: string): unknown {
  return map[name] || Puzzle;
}

import type { Component } from 'vue';
import {
  Aim,
  Box,
  ChatDotRound,
  Connection,
  Cpu,
  DataAnalysis,
  EditPen,
  Film,
  Grid,
  Histogram,
  Lock,
  MagicStick,
  Monitor,
  Platform,
  Reading,
  Shop,
  ShoppingCart,
  Star,
  Suitcase,
  VideoCamera,
  VideoPlay,
} from '@element-plus/icons-vue';

export const MODE_ICONS: Record<string, Component> = {
  Aim,
  Box,
  ChatDotRound,
  Connection,
  Cpu,
  DataAnalysis,
  EditPen,
  Film,
  Grid,
  Histogram,
  Lock,
  MagicStick,
  Monitor,
  Platform,
  Reading,
  Shop,
  ShoppingCart,
  Star,
  Suitcase,
  VideoCamera,
  VideoPlay,
};

export function resolveModeIcon(name?: string): Component {
  return MODE_ICONS[name || ''] || ChatDotRound;
}

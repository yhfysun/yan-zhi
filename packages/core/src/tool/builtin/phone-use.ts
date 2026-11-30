import type { McpCallResult } from '../../mcp/client';
import type { BuiltInTool } from '../types';

abstract class PhoneUseTool implements BuiltInTool {
  abstract name: string;
  abstract description: string;
  inputSchema: Record<string, unknown> = { type: 'object', properties: {} };
  readsExternalState = false;

  async execute(): Promise<McpCallResult> {
    return {
      content: [{ type: 'text', text: `${this.name} must be executed by the mobile native bridge.` }],
      isError: true,
    };
  }
}

export class PhoneStatusTool extends PhoneUseTool {
  name = 'phone_status';
  description = '读取 Android 无障碍手机操作能力状态。只读；未连接时返回原因和系统设置入口提示。';
  readsExternalState = true;
}

export class PhoneObserveTool extends PhoneUseTool {
  name = 'phone_observe';
  description =
    '读取当前 Android 前台页面的无障碍控件树，返回可点击、可输入、可滚动控件的 ref、文字、坐标和当前 revision。'
    + '敏感页面会直接标记 blocked，模型不得尝试绕过。页面变化后重新观察，不要凭旧 ref 连续盲点。';
  readsExternalState = true;
  inputSchema = {
    type: 'object',
    properties: {
      maxNodes: { type: 'number', description: '最多返回多少个控件，默认 220，最大 400。' },
    },
  };
}

export class PhoneTapTool extends PhoneUseTool {
  name = 'phone_tap';
  description =
    '点击当前 Android 页面控件。优先传 phone_observe 返回的 ref；只有树不可用时才传 x/y 坐标。'
    + '系统权限页、安装器、密码框、验证码、支付、转账、下单和登录授权不会被自动点击。';
  inputSchema = {
    type: 'object',
    properties: {
      ref: { type: 'string', description: 'phone_observe 返回的控件 ref，例如 n12。' },
      x: { type: 'number', description: '没有 ref 时才使用的屏幕 x 坐标。' },
      y: { type: 'number', description: '没有 ref 时才使用的屏幕 y 坐标。' },
    },
  };
}

export class PhoneTypeTool extends PhoneUseTool {
  name = 'phone_type';
  description =
    '向当前 Android 页面的输入框写入文字。优先传 phone_observe 返回的 editable ref；'
    + '密码框会被拒绝，验证码和登录仍需用户接管。成功必须由下一次 phone_observe 复核。';
  inputSchema = {
    type: 'object',
    properties: {
      ref: { type: 'string', description: '输入框 ref；不传时使用当前已聚焦输入框。' },
      text: { type: 'string', description: '要写入的文字。' },
    },
    required: ['text'],
  };
}

export class PhoneScrollTool extends PhoneUseTool {
  name = 'phone_scroll';
  description = '滚动当前 Android 页面或指定可滚动控件。每次只滚一屏，随后重新 phone_observe。';
  inputSchema = {
    type: 'object',
    properties: {
      ref: { type: 'string', description: '可选的滚动容器 ref。' },
      direction: {
        type: 'string',
        enum: ['up', 'down', 'left', 'right'],
        description: '滚动方向。',
      },
    },
    required: ['direction'],
  };
}

export class PhoneBackTool extends PhoneUseTool {
  name = 'phone_back';
  description = '执行一次 Android 系统返回。只在需要退出当前页面或收起键盘时使用。';
}

export class PhoneHomeTool extends PhoneUseTool {
  name = 'phone_home';
  description = '回到 Android 桌面。用于结束当前视觉上下文，不会停止急停状态。';
}

export class PhoneOpenAppTool extends PhoneUseTool {
  name = 'phone_open_app';
  description = '按 Android 包名启动一个已安装 App。遇到登录、验证码、权限和支付页面必须交还用户。';
  inputSchema = {
    type: 'object',
    properties: {
      packageName: { type: 'string', description: '完整 Android 包名，例如 com.tencent.mm。' },
    },
    required: ['packageName'],
  };
}

export class PhoneListAppsTool extends PhoneUseTool {
  name = 'phone_list_apps';
  description = '列出可启动的 Android App 名称与包名，只读。用户不清楚包名时先调用本工具。';
  readsExternalState = true;
}

export class PhoneStopTool extends PhoneUseTool {
  name = 'phone_stop';
  description = '立即冻结手机自动操作。模型可以停止，但不能自行恢复；恢复必须由用户在手机设置页点击。';
}

export class PhoneBackgroundObserveTool extends PhoneUseTool {
  name = 'phone_background_observe';
  description = '读取后台虚拟屏当前 App 的无障碍控件树。仅在用户已启动后台虚拟屏后可用；敏感页面同样阻断。';
  readsExternalState = true;
  inputSchema = {
    type: 'object',
    properties: {
      maxNodes: { type: 'number', description: '最多返回多少个控件，默认 220，最大 400。' },
    },
  };
}

export class PhoneBackgroundTapTool extends PhoneUseTool {
  name = 'phone_background_tap';
  description = '点击后台虚拟屏控件。必须使用 phone_background_observe 返回的 ref，禁止坐标盲点。';
  inputSchema = {
    type: 'object',
    properties: {
      ref: { type: 'string' },
    },
    required: ['ref'],
  };
}

export class PhoneBackgroundTypeTool extends PhoneUseTool {
  name = 'phone_background_type';
  description = '向后台虚拟屏输入框写入文字。密码、登录、验证码和支付目标会被原生拒绝。';
  inputSchema = {
    type: 'object',
    properties: {
      ref: { type: 'string' },
      text: { type: 'string' },
    },
    required: ['text'],
  };
}

export class PhoneBackgroundScrollTool extends PhoneUseTool {
  name = 'phone_background_scroll';
  description = '滚动后台虚拟屏当前页面或指定控件，动作后重新观察。';
  inputSchema = {
    type: 'object',
    properties: {
      ref: { type: 'string' },
      direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
    },
    required: ['direction'],
  };
}

export class PhoneBackgroundBackTool extends PhoneUseTool {
  name = 'phone_background_back';
  description = '在后台虚拟屏发送一次系统返回。';
}

export class PhoneBackgroundOpenAppTool extends PhoneUseTool {
  name = 'phone_background_open_app';
  description = '在已启动的后台虚拟屏打开一个非敏感 App。';
  inputSchema = {
    type: 'object',
    properties: {
      packageName: { type: 'string' },
    },
    required: ['packageName'],
  };
}

export class PhoneBackgroundStopTool extends PhoneUseTool {
  name = 'phone_background_stop';
  description = '停止后台虚拟屏并释放后台 App。只收紧执行范围，不会恢复急停。';
}

export const PHONE_USE_TOOL_CLASSES = [
  PhoneStatusTool,
  PhoneObserveTool,
  PhoneTapTool,
  PhoneTypeTool,
  PhoneScrollTool,
  PhoneBackTool,
  PhoneHomeTool,
  PhoneOpenAppTool,
  PhoneListAppsTool,
  PhoneStopTool,
  PhoneBackgroundObserveTool,
  PhoneBackgroundTapTool,
  PhoneBackgroundTypeTool,
  PhoneBackgroundScrollTool,
  PhoneBackgroundBackTool,
  PhoneBackgroundOpenAppTool,
  PhoneBackgroundStopTool,
] as const;

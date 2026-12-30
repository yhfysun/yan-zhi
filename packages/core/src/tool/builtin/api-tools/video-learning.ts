import type { ToolDefinition } from '../../types';
import type { ApiModuleName } from './index';

/** 视频学习台能力（问题账本 #8）：让大模型能调用帧识别、字幕转写、生成思维导图。 */
export function registerVideoLearningTools(m: Map<ApiModuleName, ToolDefinition[]>) {
  m.set('video-learning', [
    {
      name: 'video_frame_analyze',
      description:
        '识别视频课画面帧：本地 OCR 出板书/PPT 文字，并用默认模型补一段不超过 150 字的讲解。' +
        '图片来自当前工作目录下的帧截图（path）或 base64（image，支持 data: 前缀）。' +
        '与视频课工作台「看懂这一帧」按钮同一实现，不上传云端图像。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '本地图片路径（相对工作目录或绝对路径），与 image 二选一' },
          image: { type: 'string', description: '图片 base64（可带 data:image/...;base64, 前缀）' },
          question: { type: 'string', description: '可选，针对这一帧的追问' },
          atSec: { type: 'number', description: '可选，该帧在视频中的秒数，用于讲解措辞' },
        },
        required: [],
      },
    },
    {
      name: 'video_transcribe',
      description:
        '给视频课生成/查询字幕轨（本地 whisper，与视频课工作台「字幕」页签同一套任务与缓存）。' +
        'action=start 启动异步任务（返回 jobId，再以 action=status 轮询）；action=get 直接读已落盘字幕；' +
        'action=status 查任务进度。url 支持 B站/学习平台原页、音视频直链或本地文件。' +
        '★ 本机未装 whisper / yt-dlp 时任务会返回真实报错与安装指引，不伪装成功。',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['start', 'status', 'get'], description: '默认 start' },
          url: { type: 'string', description: '视频原页链接、音视频直链或本地文件路径（start/get 必填）' },
          part: { type: 'string', description: '可选，分 P 编号' },
          jobId: { type: 'string', description: 'action=status 时必填，start 返回的 jobId' },
          model: { type: 'string', enum: ['base', 'small', 'medium'], description: 'whisper 模型，默认 small' },
          language: { type: 'string', description: '语言代码，默认 zh' },
        },
        required: [],
      },
    },
    {
      name: 'video_mindmap',
      description:
        '把视频课笔记/要点整理成 ```mind 导图大纲围栏（可直接贴进视频课笔记或写入文件，编辑态会渲染成可编辑导图画布）。' +
        '自动清理 ⏱ 时间戳与列表语法，保留标题与缩进层级。返回 {outline, fence, nodeCount}。',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '导图中心主题；留空默认「视频课」' },
          notes: { type: 'string', description: '笔记正文（markdown 或纯文本行）' },
          maxNodes: { type: 'number', description: '最多保留多少个要点节点（1~200，默认 60）' },
        },
        required: [],
      },
    },
  ]);
}

import type {
  ChatChunk,
  DeltaToolCall,
  Message,
  TokenUsageDetail,
  ToolCall,
} from '@yan-zhi/shared';
import {
  readWithIdleTimeout,
  resolveStreamReadTimeout,
  type StreamTimeoutOptions,
} from './stream.js';

export interface GeminiRequestOptions {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  tools?: unknown[];
  toolChoice?: 'auto' | 'required' | 'none' | { type: 'function'; name: string };
  responseFormat?: { type: 'json_object' | 'json_schema'; json_schema?: unknown };
}

function toolCallName(tc: any): string {
  return String(tc?.function?.name || tc?.toolName || tc?.name || '');
}

function toolCallArgs(tc: any): unknown {
  const raw = tc?.function?.arguments ?? tc?.arguments;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw || '{}'); } catch { return {}; }
  }
  return raw && typeof raw === 'object' ? raw : {};
}

/** 内部消息 → Gemini contents / systemInstruction。 */
export function toGeminiRequest(
  messages: Message[],
  options: GeminiRequestOptions = {},
): Record<string, unknown> {
  const systemParts: Array<Record<string, unknown>> = [];
  const contents: Array<Record<string, unknown>> = [];
  const toolNameById = new Map<string, string>();

  for (const message of messages) {
    if (message.role === 'system') {
      if (message.content) systemParts.push({ text: message.content });
      continue;
    }

    if (message.role === 'tool') {
      const id = message.toolCallId || String((message as any).tool_call_id || '');
      const name = toolNameById.get(id) || 'tool_response';
      let response: unknown = message.content || '';
      try { response = JSON.parse(String(message.content || '')); } catch { /* keep text */ }
      contents.push({
        role: 'user',
        parts: [{
          functionResponse: {
            name,
            response: response && typeof response === 'object' ? response : { result: response },
          },
        }],
      });
      continue;
    }

    const parts: Array<Record<string, unknown>> = [];
    if (message.content) parts.push({ text: message.content });
    for (const image of message.imageParts || []) {
      if (image?.base64) {
        parts.push({ inlineData: { mimeType: image.mime || 'image/jpeg', data: image.base64 } });
      }
    }
    const toolCalls = message.toolCalls || ((message as any).tool_calls as ToolCall[] | undefined) || [];
    for (const toolCall of toolCalls) {
      const name = toolCallName(toolCall);
      if (!name) continue;
      if (toolCall.id) toolNameById.set(toolCall.id, name);
      parts.push({ functionCall: { name, args: toolCallArgs(toolCall) } });
    }
    if (!parts.length) continue;
    contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts });
  }

  const body: Record<string, unknown> = { contents };
  if (systemParts.length) body.system_instruction = { parts: systemParts };

  const toolDeclarations = (options.tools || []).map((raw: any) => {
    const fn = raw?.function || raw || {};
    if (!fn.name) return null;
    return {
      name: String(fn.name),
      ...(fn.description ? { description: String(fn.description) } : {}),
      ...(fn.parameters ? { parameters: fn.parameters } : {}),
    };
  }).filter(Boolean);
  if (toolDeclarations.length) {
    body.tools = [{ functionDeclarations: toolDeclarations }];
    const choice = options.toolChoice;
    if (choice) {
      if (choice === 'none') {
        body.tool_config = { functionCallingConfig: { mode: 'NONE' } };
      } else if (choice === 'required') {
        body.tool_config = { functionCallingConfig: { mode: 'ANY' } };
      } else if (typeof choice === 'object' && choice.name) {
        body.tool_config = {
          functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [choice.name] },
        };
      }
    }
  }

  const generationConfig: Record<string, unknown> = {};
  if (options.temperature !== undefined) generationConfig.temperature = options.temperature;
  if (options.topP !== undefined) generationConfig.topP = options.topP;
  if (options.maxTokens !== undefined) generationConfig.maxOutputTokens = options.maxTokens;
  if (options.responseFormat?.type === 'json_object') {
    generationConfig.responseMimeType = 'application/json';
  } else if (options.responseFormat?.type === 'json_schema') {
    generationConfig.responseMimeType = 'application/json';
    if (options.responseFormat.json_schema) {
      generationConfig.responseJsonSchema = options.responseFormat.json_schema;
    }
  }
  if (Object.keys(generationConfig).length) body.generation_config = generationConfig;
  return body;
}

export function normalizeGeminiUsage(raw: unknown): TokenUsageDetail {
  const u = (raw || {}) as Record<string, unknown>;
  const number = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  const prompt = number(u.promptTokenCount ?? u.prompt_token_count);
  const cachedRaw = number(u.cachedContentTokenCount ?? u.cached_content_token_count);
  const cached = Math.min(cachedRaw, prompt);
  const output = number(u.candidatesTokenCount ?? u.candidates_token_count);
  const thoughts = number(u.thoughtsTokenCount ?? u.thoughts_token_count);
  return {
    inputTokens: Math.max(0, prompt - cached),
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
    outputTokens: output,
    ...(thoughts ? { reasoningTokens: thoughts } : {}),
  };
}

function geminiFinishReason(value: unknown, hasToolCalls: boolean): string | undefined {
  const reason = String(value || '').toUpperCase();
  if (!reason) return undefined;
  if (hasToolCalls) return 'tool_calls';
  if (reason === 'STOP' || reason === 'FINISH_REASON_STOP') return 'stop';
  if (reason === 'MAX_TOKENS' || reason === 'FINISH_REASON_MAX_TOKENS') return 'length';
  if (['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(reason)) {
    return 'content_filter';
  }
  return 'stop';
}

function partsToDelta(
  parts: unknown,
  startIndex = 0,
): Pick<NonNullable<ChatChunk['delta']>, 'content' | 'reasoningContent' | 'toolCalls'> {
  let content = '';
  let reasoningContent = '';
  const toolCalls: DeltaToolCall[] = [];
  let callIndex = startIndex;
  if (!Array.isArray(parts)) return {};
  for (const part of parts as any[]) {
    if (typeof part?.text === 'string') {
      if (part.thought === true) reasoningContent += part.text;
      else content += part.text;
    }
    if (part?.functionCall) {
      const name = String(part.functionCall.name || '');
      if (!name) continue;
      toolCalls.push({
        id: `gemini_call_${callIndex}_${name}`,
        index: callIndex,
        type: 'function',
        function: { name, arguments: JSON.stringify(part.functionCall.args || {}) },
      });
      callIndex++;
    }
  }
  return {
    ...(content ? { content } : {}),
    ...(reasoningContent ? { reasoningContent } : {}),
    ...(toolCalls.length ? { toolCalls } : {}),
  };
}

export function geminiResponseToChunk(data: any): ChatChunk {
  const candidate = data?.candidates?.[0];
  const delta = partsToDelta(candidate?.content?.parts);
  const hasTools = !!delta.toolCalls?.length;
  const usageRaw = data?.usageMetadata;
  return {
    delta,
    finishReason: geminiFinishReason(candidate?.finishReason ?? data?.promptFeedback?.blockReason, hasTools),
    usage: usageRaw
      ? {
          promptTokens: Number(usageRaw.promptTokenCount) || 0,
          completionTokens: Number(usageRaw.candidatesTokenCount) || 0,
          cachedTokens: Number(usageRaw.cachedContentTokenCount) || 0,
          cacheReported: typeof usageRaw.cachedContentTokenCount === 'number',
          detail: normalizeGeminiUsage(usageRaw),
        }
      : undefined,
  };
}

export async function* parseGeminiSSE(
  stream: ReadableStream<Uint8Array>,
  opts?: StreamTimeoutOptions,
): AsyncIterable<ChatChunk> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let receivedFirstByte = false;
  let terminated = false;
  let callIndex = 0;
  try {
    while (true) {
      const timeout = resolveStreamReadTimeout(opts, receivedFirstByte);
      const { done, value } = await readWithIdleTimeout(reader, timeout.timeoutMs, timeout.timeoutError);
      if (done) break;
      receivedFirstByte = true;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const raw = trimmed.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const json = JSON.parse(raw);
          const chunk = geminiResponseToChunk(json);
          if (chunk.delta?.toolCalls?.length) {
            for (const call of chunk.delta.toolCalls) call.index = callIndex++;
          }
          if (chunk.finishReason) terminated = true;
          yield chunk;
        } catch { /* skip malformed SSE frame */ }
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (!terminated) yield { terminated: false };
}

function geminiPartsFromChunk(delta: ChatChunk['delta']): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = [];
  if (delta?.content) parts.push({ text: delta.content });
  if (delta?.reasoningContent) parts.push({ text: delta.reasoningContent, thought: true });
  for (const call of delta?.toolCalls || []) {
    const name = call.function?.name;
    if (!name) continue;
    let args: unknown = {};
    try { args = JSON.parse(call.function?.arguments || '{}'); } catch { args = {}; }
    parts.push({ functionCall: { name, args } });
  }
  return parts;
}

export function chunkToGeminiResponse(chunk: ChatChunk, model = ''): Record<string, unknown> {
  const parts = geminiPartsFromChunk(chunk.delta);
  const hasTools = parts.some((part) => !!part.functionCall);
  const finishMap: Record<string, string> = {
    stop: 'STOP',
    length: 'MAX_TOKENS',
    tool_calls: 'STOP',
    content_filter: 'SAFETY',
  };
  const usage = chunk.usage?.detail;
  const prompt = Number(chunk.usage?.promptTokens) || (usage?.inputTokens || 0) + (usage?.cacheReadTokens || 0);
  const completion = Number(chunk.usage?.completionTokens) || usage?.outputTokens || 0;
  return {
    candidates: [{
      index: 0,
      content: { role: 'model', parts: parts.length ? parts : [{ text: '' }] },
      ...(chunk.finishReason
        ? { finishReason: hasTools ? 'STOP' : (finishMap[chunk.finishReason] || 'STOP') }
        : {}),
    }],
    ...(model ? { modelVersion: model } : {}),
    ...(usage || prompt || completion
      ? {
          usageMetadata: {
            promptTokenCount: prompt,
            candidatesTokenCount: completion,
            totalTokenCount: prompt + completion,
            ...(usage?.cacheReadTokens ? { cachedContentTokenCount: usage.cacheReadTokens } : {}),
          },
        }
      : {}),
  };
}

/** Gemini 外部客户端请求 → 言智内部 Message[] + 聊天参数。 */
export function fromGeminiRequest(body: unknown): {
  messages: Message[];
  options: GeminiRequestOptions;
} {
  const input = (body || {}) as Record<string, any>;
  const messages: Message[] = [];
  const now = Date.now();
  const systemTexts: string[] = [];
  const systemParts = input.systemInstruction?.parts ?? input.system_instruction?.parts;
  if (Array.isArray(systemParts)) {
    for (const part of systemParts) if (typeof part?.text === 'string') systemTexts.push(part.text);
  }
  if (systemTexts.length) {
    messages.push({
      id: 'gemini_system',
      conversationId: '',
      role: 'system',
      content: systemTexts.join('\n\n'),
      createdAt: now,
    });
  }

  let messageIndex = 0;
  const toolCallNames = new Map<string, string>();
  for (const content of Array.isArray(input.contents) ? input.contents : []) {
    const role = content?.role === 'model' ? 'assistant' : 'user';
    let text = '';
    const imageParts: Array<{ mime: string; base64: string }> = [];
    const toolCalls: ToolCall[] = [];
    const toolResponses: Array<{ id: string; name: string; result: unknown }> = [];
    for (const part of Array.isArray(content?.parts) ? content.parts : []) {
      if (typeof part?.text === 'string') text += part.text;
      const data = part?.inlineData ?? part?.inline_data;
      if (data?.data) imageParts.push({ mime: String(data.mimeType ?? data.mime_type ?? 'image/jpeg'), base64: String(data.data) });
      if (part?.functionCall) {
        const name = String(part.functionCall.name || '');
        const id = `gemini_in_${messageIndex}_${name}`;
        if (name) {
          toolCallNames.set(name, id);
          toolCalls.push({
            id, messageId: `gemini_${messageIndex}`, toolName: name,
            arguments: part.functionCall.args || {},
          });
        }
      }
      if (part?.functionResponse) {
        const name = String(part.functionResponse.name || '');
        toolResponses.push({
          id: toolCallNames.get(name) || `gemini_response_${messageIndex}`,
          name,
          result: part.functionResponse.response || {},
        });
      }
    }
    const id = `gemini_${messageIndex++}`;
    if (text || imageParts.length || toolCalls.length) {
      messages.push({
        id, conversationId: '', role, content: text,
        ...(imageParts.length ? { imageParts } : {}),
        ...(toolCalls.length ? { toolCalls } : {}),
        createdAt: now,
      } as Message);
    }
    for (const response of toolResponses) {
      messages.push({
        id: `gemini_tool_${messageIndex++}`,
        conversationId: '', role: 'tool',
        content: JSON.stringify(response.result),
        toolCallId: response.id,
        createdAt: now,
      });
    }
  }

  const config = input.generationConfig ?? input.generation_config ?? {};
  const tools = (Array.isArray(input.tools) ? input.tools : []).flatMap((tool: any) => {
    const declarations = tool?.functionDeclarations ?? tool?.function_declarations ?? [];
    return Array.isArray(declarations) ? declarations.map((fn: any) => ({
      type: 'function',
      function: {
        name: fn.name,
        ...(fn.description ? { description: fn.description } : {}),
        ...(fn.parameters ? { parameters: fn.parameters } : {}),
      },
    })) : [];
  });
  const callingConfig = input.toolConfig?.functionCallingConfig
    ?? input.tool_config?.function_calling_config
    ?? {};
  const mode = String(callingConfig.mode || '').toUpperCase();
  const allowed = callingConfig.allowedFunctionNames ?? callingConfig.allowed_function_names;
  const toolChoice: GeminiRequestOptions['toolChoice'] = mode === 'NONE'
    ? 'none'
    : mode === 'ANY'
      ? (Array.isArray(allowed) && allowed.length === 1
          ? { type: 'function', name: String(allowed[0]) }
          : 'required')
      : 'auto';

  return {
    messages,
    options: {
      ...(config.temperature !== undefined ? { temperature: Number(config.temperature) } : {}),
      ...(config.topP !== undefined || config.top_p !== undefined
        ? { topP: Number(config.topP ?? config.top_p) }
        : {}),
      ...(config.maxOutputTokens !== undefined || config.max_output_tokens !== undefined
        ? { maxTokens: Number(config.maxOutputTokens ?? config.max_output_tokens) }
        : {}),
      ...(tools.length ? { tools, toolChoice } : {}),
      ...(config.responseMimeType === 'application/json' || config.response_mime_type === 'application/json'
        ? { responseFormat: { type: 'json_object' as const } }
        : {}),
    },
  };
}

export function geminiApiRoot(baseUrl: string): string {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  return /\/v1(?:beta)?(?:\d+)?$/i.test(base) ? base : `${base}/v1beta`;
}

export function geminiModelUrl(baseUrl: string, modelId: string, stream: boolean): string {
  const root = geminiApiRoot(baseUrl);
  const model = String(modelId || '').replace(/^models\//, '').replace(/^\/+/, '');
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  return `${root}/models/${encodeURIComponent(model)}:${action}`;
}

export function geminiModelsUrl(baseUrl: string): string {
  return `${geminiApiRoot(baseUrl)}/models`;
}

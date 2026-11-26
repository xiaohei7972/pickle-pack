import { nextItemId, resolveCustomerName, normalizeAliasMap } from './parser.js';

export const AI_PRESETS = {
  deepseek: {
    label: 'DeepSeek 多模态（deepseek-flash，推荐·性价比最高）',
    apiUrl: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-flash',
  },
  qwen: {
    label: '通义千问 Qwen-VL（阿里云百炼）',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    model: 'qwen-vl-max',
  },
  siliconflow: {
    label: '硅基流动 SiliconFlow（Qwen2.5-VL）',
    apiUrl: 'https://api.siliconflow.cn/v1/chat/completions',
    model: 'Qwen/Qwen2.5-VL-72B-Instruct',
  },
  doubao: {
    label: '火山引擎豆包 Vision（需填写接入点 Model ID）',
    apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    model: 'doubao-1-5-vision-pro-32k-250115',
  },
  gemini: {
    label: 'Google Gemini（OpenAI 兼容接口）',
    apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-2.5-flash',
  },
  custom: {
    label: '自定义 OpenAI 兼容接口',
    apiUrl: '',
    model: '',
  },
};

export async function fetchProxyStatus() {
  try {
    const res = await fetch('/api/ai-status');
    if (!res.ok) return { proxyAvailable: false, hasServerKey: false, requiresPasscode: false };
    const data = await res.json();
    return {
      proxyAvailable: Boolean(data.proxyAvailable),
      hasServerKey: Boolean(data.hasServerKey),
      requiresPasscode: Boolean(data.requiresPasscode),
    };
  } catch {
    return { proxyAvailable: false, hasServerKey: false, requiresPasscode: false };
  }
}

export function buildVisionSystemPrompt({ dishes = [], aliases = [] }) {
  const dishList = dishes.length ? dishes.join('、') : '酸菜、酸豆角、海带丝、海带结、黄酸笋、白酸笋、榨菜、萝卜干、水发木耳、辣萝卜、鲜海草、梅菜、腌芥菜、杂脆、辣瓜丁';
  const aliasLines = aliases
    .filter((a) => a.short && a.full)
    .map((a) => `- 「${a.short}」=> 「${a.full}」`)
    .join('\n');

  return `你是一个腌制食品与海带批发配送行业的专业录单助手。
你的任务是将用户提供的【微信聊天订单文字】或【手写备货单照片】精准解析为结构化 JSON 订单数组。

常见菜品词典：
${dishList}

${aliasLines ? `客户简称映射表（识别到简称时请直接替换为右侧全称）：\n${aliasLines}\n` : ''}
重要业务规则（务必仔细看）：
1. 如果是手写备货汇总纸：左侧通常是打印好的固定菜品名，右侧用“+”号分隔多个客户的要货量；每个数字上方常常手写着1~2个字的客户简称/符号（例如“五”“习”“友”“山”“卓”“齐”“台”“3”等），数字后面可能紧跟着规格或包装备注（例如“切好”“包”“包丝”“舍”“四川”“丝”“片”）。请逐项拆开，不要合并不同客户！
2. 如果数字后写的是“包”，单位记为“包”；如果没写单位，默认单位为“斤”。
3. 如果某个手写客户简称不在映射表中，直接原样保留该手写文字作为 customer，并将 uncertain 设为 true，方便人工复核。
4. 只返回纯 JSON 对象，不要包含 Markdown 代码块或任何多余解释，严格遵循以下格式：
{
  "items": [
    {
      "customer": "客户名或手写简称",
      "dish": "菜品名",
      "quantity": 10,
      "unit": "斤",
      "spec": "规格备注，没有则为空字符串",
      "uncertain": false
    }
  ],
  "notes": "如果有字迹极模糊或需要人工重点核对的地方写在这里，没有则为空字符串"
}`;
}

function extractJsonBlock(text) {
  const trimmed = String(text || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('AI 返回内容中未找到有效 JSON');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

export async function parseWithAI({
  apiUrl,
  apiKey,
  passcode = '',
  model,
  text = '',
  imageDataUrl = '',
  dishes = [],
  aliases = [],
  useLocalProxy = true,
  hasServerKey = false,
}) {
  if (!model) {
    throw new Error('请先在「词典与设置」中填写模型名称（推荐 deepseek-flash）');
  }
  if (!apiKey && !hasServerKey) {
    throw new Error('请先在「词典与设置」中填写 API Key（或在 Cloudflare Workers 配置 DEEPSEEK_API_KEY）');
  }
  if (!apiUrl && !hasServerKey) {
    throw new Error('请先在「词典与设置」中填写 AI 接口地址');
  }
  if (!text.trim() && !imageDataUrl) {
    throw new Error('请输入文字或上传订单图片后再使用 AI 解析');
  }

  const userContent = [];
  if (text.trim()) {
    userContent.push({
      type: 'text',
      text: `请解析以下订单内容：\n${text.trim()}`,
    });
  } else {
    userContent.push({
      type: 'text',
      text: '请仔细识别这张订单/手写备货单图片，把每一项都拆分出来并返回 JSON。',
    });
  }

  if (imageDataUrl) {
    userContent.push({
      type: 'image_url',
      image_url: { url: imageDataUrl },
    });
  }

  const payload = {
    model,
    temperature: 0.1,
    messages: [
      { role: 'system', content: buildVisionSystemPrompt({ dishes, aliases }) },
      { role: 'user', content: userContent },
    ],
  };

  let response;
  if (useLocalProxy) {
    try {
      const proxyRes = await fetch('/api/ai-parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiUrl, apiKey, passcode, payload }),
      });
      if (proxyRes.status !== 404 && proxyRes.status !== 405) {
        response = proxyRes;
      }
    } catch {
      response = null;
    }
  }

  if (!response) {
    if (!apiKey) {
      throw new Error('当前页面未检测到云端代理，请在「词典与设置」中填写 API Key');
    }
    response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });
  }

  if (!response.ok) {
    const errText = await response.text();
    let detail = errText.slice(0, 240);
    try {
      const errJson = JSON.parse(errText);
      if (errJson?.error) {
        detail = typeof errJson.error === 'string' ? errJson.error : errJson.error.message || detail;
      }
    } catch {
      // keep raw snippet
    }
    throw new Error(`AI 接口报错 (${response.status})：${detail}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('AI 接口返回为空，请检查模型名称是否正确');
  }

  const parsed = extractJsonBlock(content);
  const aliasMap = normalizeAliasMap(aliases);
  const items = (parsed.items || []).map((row) => ({
    id: nextItemId(),
    customer: resolveCustomerName(row.customer || '未识别客户', aliasMap),
    dish: String(row.dish || '未识别菜品').trim(),
    quantity: Number(row.quantity) || 0,
    unit: String(row.unit || '斤').trim(),
    spec: String(row.spec || '').trim(),
    bags: 1,
    packed: false,
    delivered: false,
    uncertain: Boolean(row.uncertain),
  }));

  const warnings = [];
  if (parsed.notes) warnings.push(`AI 提示：${parsed.notes}`);
  return { items, warnings };
}

import { DEFAULT_DISHES } from './parser.js';

const KEYS = {
  items: 'pph_current_items_v1',
  rawText: 'pph_raw_text_v1',
  dishes: 'pph_dishes_v1',
  aliases: 'pph_aliases_v1',
  customerOrder: 'pph_customer_order_v1',
  printConfig: 'pph_print_config_v1',
  aiConfig: 'pph_ai_config_v1',
  history: 'pph_history_v1',
  textSize: 'pph_text_size_v1',
};

export const DEFAULT_PRINT_CONFIG = {
  mode: 'thermal', // 'thermal' | 'a4'
  widthMm: 50,
  heightMm: 30,
  a4Cols: 3,
  sortBy: 'dish', // 'dish' | 'customer'
  showDish: true,
  showBagIndex: true,
  showDate: true,
  onlyUnpacked: false,
  fontScale: 100,
};

export const DEFAULT_AI_CONFIG = {
  preset: 'deepseek',
  apiUrl: 'https://api.deepseek.com/chat/completions',
  apiKey: '',
  passcode: '',
  model: 'deepseek-flash',
};

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return structuredClone(fallback);
    return JSON.parse(raw);
  } catch {
    return structuredClone(fallback);
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('localStorage 保存失败:', err);
  }
}

export const store = {
  loadItems: () => loadJson(KEYS.items, []),
  saveItems: (items) => saveJson(KEYS.items, items),

  loadRawText: () => localStorage.getItem(KEYS.rawText) || '',
  saveRawText: (text) => localStorage.setItem(KEYS.rawText, text || ''),

  loadDishes: () => loadJson(KEYS.dishes, DEFAULT_DISHES),
  saveDishes: (dishes) => saveJson(KEYS.dishes, dishes),

  loadAliases: () =>
    loadJson(KEYS.aliases, [
      { short: '二', full: '二食堂' },
      { short: '海', full: '海软' },
    ]),
  saveAliases: (aliases) => saveJson(KEYS.aliases, aliases),

  loadCustomerOrder: () => loadJson(KEYS.customerOrder, []),
  saveCustomerOrder: (order) => saveJson(KEYS.customerOrder, order),

  loadPrintConfig: () => ({ ...DEFAULT_PRINT_CONFIG, ...loadJson(KEYS.printConfig, DEFAULT_PRINT_CONFIG) }),
  savePrintConfig: (cfg) => saveJson(KEYS.printConfig, cfg),

  loadAiConfig: () => ({ ...DEFAULT_AI_CONFIG, ...loadJson(KEYS.aiConfig, DEFAULT_AI_CONFIG) }),
  saveAiConfig: (cfg) => saveJson(KEYS.aiConfig, cfg),

  loadHistory: () => loadJson(KEYS.history, []),
  saveHistory: (list) => saveJson(KEYS.history, list.slice(0, 60)),

  loadTextSize: () => localStorage.getItem(KEYS.textSize) || 'large',
  saveTextSize: (size) => localStorage.setItem(KEYS.textSize, size || 'large'),
};

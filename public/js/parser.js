export const DEFAULT_DISHES = [
  '酸菜',
  '酸豆角',
  '海带丝',
  '海带结',
  '黄酸笋',
  '酸笋丝',
  '包装酸笋丝',
  '白酸笋',
  '白酸笋片',
  '酸瓜',
  '榨菜',
  '萝卜干',
  '水发木耳',
  '辣萝卜',
  '鲜海草',
  '梅菜',
  '腌芥菜',
  '杂脆',
  '辣瓜丁',
];

export const SAMPLE_WECHAT_TEXT =
  '凤凰岛：海带结2斤，洲际宿舍：海带丝10斤，海带结3斤，酸菜14斤，一办：酸豆角8斤，司法：酸豆角6斤，希尔顿：酸菜10斤，海带丝4斤，崖城：酸菜2斤，酸豆角6斤，酸笋丝8斤，铂尔曼：酸豆角6斤，亚龙湾：海带丝8斤，高尔夫：包装酸笋丝20斤，海带丝6斤，白酸笋片4斤，酸瓜3斤，鹿回头：酸菜20斤，海软：酸菜30斤，酸笋丝20斤，海带丝15斤，城建；海带结2斤，二食堂：酸菜4斤，酸笋丝4斤，酸豆角2斤';

const UNIT_PATTERN = '(?:公斤|市斤|斤|kg|KG|Kg|g|G|克|包|袋|份|箱|件|盒|桶|瓶|把|个)';
const ITEM_QTY_RE = new RegExp(`^(.+?)\\s*(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})(.*)$`);
const HAS_QTY_RE = new RegExp(`\\d+(?:\\.\\d+)?\\s*${UNIT_PATTERN}`);
const INLINE_ITEM_RE = new RegExp(
  `([^\\s\\d,，、;；]+?)\\s*(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})(?:[（(]([^）)]+)[）)])?`,
  'g'
);

let idCounter = 1;
export function nextItemId() {
  return `item_${Date.now().toString(36)}_${idCounter++}`;
}

export function normalizeAliasMap(aliases = {}) {
  const map = new Map();
  if (Array.isArray(aliases)) {
    for (const entry of aliases) {
      if (entry && entry.short && entry.full) {
        map.set(entry.short.trim(), entry.full.trim());
      }
    }
  } else if (aliases && typeof aliases === 'object') {
    for (const [k, v] of Object.entries(aliases)) {
      if (k.trim() && String(v).trim()) {
        map.set(k.trim(), String(v).trim());
      }
    }
  }
  return map;
}

export function resolveCustomerName(name, aliasMap) {
  const cleaned = String(name || '')
    .replace(/^[•·\-*#\d.\s、]+/, '')
    .replace(/(?:明天要|明日要|需要|下单|订货|送货|要货|要)$/, '')
    .trim();
  if (!cleaned) return '';
  return aliasMap.get(cleaned) || cleaned;
}

function cleanSpec(rawSpec) {
  return String(rawSpec || '')
    .replace(/^[\s（(【\[]+/, '')
    .replace(/[\s）)】\]]+$/, '')
    .trim();
}

function parseSingleItemChunk(chunk, customer, warnings) {
  const text = chunk.trim();
  if (!text) return [];

  // Check if the chunk has multiple space-separated items (e.g. "酸菜10斤 海带丝4斤")
  const allMatches = [...text.matchAll(INLINE_ITEM_RE)];
  if (allMatches.length > 1) {
    const results = [];
    for (const m of allMatches) {
      const dish = m[1].trim();
      const quantity = parseFloat(m[2]);
      const unit = m[3];
      const spec = cleanSpec(m[4]);
      if (dish && Number.isFinite(quantity)) {
        results.push({
          id: nextItemId(),
          customer,
          dish,
          quantity,
          unit,
          spec,
          bags: 1,
          packed: false,
          delivered: false,
          uncertain: false,
        });
      }
    }
    return results;
  }

  const match = text.match(ITEM_QTY_RE);
  if (match) {
    let dish = match[1].trim();
    const quantity = parseFloat(match[2]);
    const unit = match[3];
    let spec = cleanSpec(match[4]);

    // Extract parenthetical note embedded inside dish name, e.g. "酸菜(切好)10斤"
    const parenInDish = dish.match(/^(.+?)[（(]([^）)]+)[）)]$/);
    if (parenInDish) {
      dish = parenInDish[1].trim();
      spec = [cleanSpec(parenInDish[2]), spec].filter(Boolean).join(' ');
    }

    if (dish && Number.isFinite(quantity)) {
      return [
        {
          id: nextItemId(),
          customer,
          dish,
          quantity,
          unit,
          spec,
          bags: 1,
          packed: false,
          delivered: false,
          uncertain: false,
        },
      ];
    }
  }

  // Fallback: "酸菜 15 切好" (no explicit unit, defaults to 斤)
  const looseMatch = text.match(/^([\u4e00-\u9fa5A-Za-z]+?)\s*(\d+(?:\.\d+)?)\s*(.*)$/);
  if (looseMatch) {
    const dish = looseMatch[1].trim();
    const quantity = parseFloat(looseMatch[2]);
    const spec = cleanSpec(looseMatch[3]);
    if (dish && Number.isFinite(quantity)) {
      return [
        {
          id: nextItemId(),
          customer,
          dish,
          quantity,
          unit: '斤',
          spec,
          bags: 1,
          packed: false,
          delivered: false,
          uncertain: true,
        },
      ];
    }
  }

  warnings.push(`未能自动识别片段：「${text}」（当前客户：${customer || '未指定'}）`);
  return [];
}

/**
 * Parse WeChat order text into structured packing items.
 * Handles:
 * - Single-line comma-separated format with `：` / `:` / `；` / `;` customer prefixes
 * - Multi-line format where customer name is on its own line or prefixed with spaces
 * - Mixed punctuation, multiple items per customer, and specs/notes
 */
export function parseWeChatOrder(rawText, options = {}) {
  const aliasMap = normalizeAliasMap(options.aliases);
  const warnings = [];
  const items = [];

  if (!rawText || !rawText.trim()) {
    return { items, warnings };
  }

  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u3000/g, ' ')
    .trim();

  // Split by newlines first, then split clauses by Chinese/English commas and enumeration marks
  const rawLines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let currentCustomer = '';

  for (const line of rawLines) {
    // Skip pure date/greeting lines like "2026-11-27" or "明天的单："
    if (/^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?$/.test(line)) {
      continue;
    }

    const clauses = line
      .split(/[，,、]+/)
      .map((c) => c.trim())
      .filter(Boolean);

    for (const clause of clauses) {
      // Check for customer separator: `：`, `:`, `；`, `;`
      // Only treat `；` / `;` as a customer prefix if the left side does NOT already look like an item with quantity
      const sepMatch = clause.match(/^([^：:;；]+)([：:;；])(.*)$/);
      if (sepMatch) {
        const left = sepMatch[1].trim();
        const sep = sepMatch[2];
        const right = sepMatch[3].trim();
        const leftHasQty = HAS_QTY_RE.test(left);

        if (!leftHasQty) {
          const resolved = resolveCustomerName(left, aliasMap);
          if (resolved) {
            currentCustomer = resolved;
          }
          if (right) {
            // Right side might still contain `;`-separated items
            const subParts = right
              .split(/[;；]+/)
              .map((s) => s.trim())
              .filter(Boolean);
            for (const sub of subParts) {
              items.push(...parseSingleItemChunk(sub, currentCustomer || '未命名客户', warnings));
            }
          }
          continue;
        } else if (sep === '；' || sep === ';') {
          // Semicolon between two items: "酸菜10斤；海带丝4斤"
          const subParts = clause
            .split(/[;；]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          for (const sub of subParts) {
            items.push(...parseSingleItemChunk(sub, currentCustomer || '未命名客户', warnings));
          }
          continue;
        }
      }

      // Check space-separated "客户名 菜品10斤 菜品2斤" at start of clause
      if (!HAS_QTY_RE.test(clause)) {
        // Pure text with no numbers -> treat as customer name header (e.g. multi-line format)
        const resolved = resolveCustomerName(clause, aliasMap);
        if (resolved) {
          currentCustomer = resolved;
        }
        continue;
      }

      const spaceParts = clause.split(/\s+/).filter(Boolean);
      if (spaceParts.length >= 2 && !/\d/.test(spaceParts[0]) && HAS_QTY_RE.test(spaceParts.slice(1).join(' '))) {
        const maybeCustomer = spaceParts[0];
        // Heuristic: if first word is not a known dish name (or starts with alias), treat as customer
        const knownDishes = new Set(options.dishes || DEFAULT_DISHES);
        if (!knownDishes.has(maybeCustomer)) {
          currentCustomer = resolveCustomerName(maybeCustomer, aliasMap);
          const rest = spaceParts.slice(1).join(' ');
          items.push(...parseSingleItemChunk(rest, currentCustomer || '未命名客户', warnings));
          continue;
        }
      }

      items.push(...parseSingleItemChunk(clause, currentCustomer || '未命名客户', warnings));
    }
  }

  return { items, warnings };
}

/**
 * Group items by dish for batch weighing & packing.
 */
export function summarizeByDish(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.dish.trim() || '未命名菜品';
    if (!groups.has(key)) {
      groups.set(key, {
        dish: key,
        items: [],
        unitTotals: new Map(),
        totalBags: 0,
        packedCount: 0,
      });
    }
    const g = groups.get(key);
    g.items.push(item);
    const unit = item.unit || '斤';
    g.unitTotals.set(unit, Number(((g.unitTotals.get(unit) || 0) + Number(item.quantity || 0)).toFixed(2)));
    g.totalBags += Math.max(1, Number(item.bags || 1));
    if (item.packed) g.packedCount += 1;
  }

  return [...groups.values()].map((g) => ({
    ...g,
    totalDisplay: [...g.unitTotals.entries()].map(([u, v]) => `${v}${u}`).join(' + '),
  }));
}

/**
 * Group items by customer for vehicle loading & delivery verification.
 */
export function summarizeByCustomer(items, customerOrder = []) {
  const groups = new Map();
  for (const item of items) {
    const key = item.customer.trim() || '未命名客户';
    if (!groups.has(key)) {
      groups.set(key, {
        customer: key,
        items: [],
        totalBags: 0,
        packedCount: 0,
        deliveredCount: 0,
      });
    }
    const g = groups.get(key);
    g.items.push(item);
    g.totalBags += Math.max(1, Number(item.bags || 1));
    if (item.packed) g.packedCount += 1;
    if (item.delivered) g.deliveredCount += 1;
  }

  const list = [...groups.values()];
  if (customerOrder.length > 0) {
    const idxMap = new Map(customerOrder.map((c, i) => [c, i]));
    list.sort((a, b) => {
      const ia = idxMap.has(a.customer) ? idxMap.get(a.customer) : 9999;
      const ib = idxMap.has(b.customer) ? idxMap.get(b.customer) : 9999;
      return ia - ib;
    });
  }
  return list;
}

/**
 * Expand order items into individual physical bag labels with customer bag numbering (e.g. 1/3, 2/3, 3/3).
 */
export function buildLabels(items, { sortBy = 'dish', onlyUnpacked = false, filterCustomer = '', filterDish = '' } = {}) {
  // First compute total bags per customer across ALL items so "1/3" stays accurate even when filtering
  const customerTotals = new Map();
  const customerRunning = new Map();
  for (const item of items) {
    const c = item.customer.trim() || '未命名客户';
    const bags = Math.max(1, Number(item.bags || 1));
    customerTotals.set(c, (customerTotals.get(c) || 0) + bags);
  }

  // Assign stable bagIndex/bagTotal per customer
  const allLabels = [];
  for (const item of items) {
    const c = item.customer.trim() || '未命名客户';
    const bags = Math.max(1, Number(item.bags || 1));
    const totalForCustomer = customerTotals.get(c) || bags;

    for (let b = 1; b <= bags; b++) {
      const idx = (customerRunning.get(c) || 0) + 1;
      customerRunning.set(c, idx);

      const perBagQty =
        bags > 1 ? `${Number((Number(item.quantity) / bags).toFixed(2))}${item.unit}（共${item.quantity}${item.unit}分${bags}袋）` : `${item.quantity}${item.unit}`;

      allLabels.push({
        labelId: `${item.id}_b${b}`,
        itemId: item.id,
        customer: c,
        dish: item.dish,
        quantity: item.quantity,
        unit: item.unit || '斤',
        qtyText: perBagQty,
        spec: item.spec || '',
        bagIndex: idx,
        customerTotalBags: totalForCustomer,
        packed: Boolean(item.packed),
      });
    }
  }

  let filtered = allLabels;
  if (onlyUnpacked) filtered = filtered.filter((l) => !l.packed);
  if (filterCustomer) filtered = filtered.filter((l) => l.customer === filterCustomer);
  if (filterDish) filtered = filtered.filter((l) => l.dish === filterDish);

  if (sortBy === 'dish') {
    const dishOrder = new Map();
    for (const item of items) {
      if (!dishOrder.has(item.dish)) dishOrder.set(item.dish, dishOrder.size);
    }
    filtered = [...filtered].sort((a, b) => (dishOrder.get(a.dish) ?? 999) - (dishOrder.get(b.dish) ?? 999));
  } else if (sortBy === 'customer') {
    const custOrder = new Map();
    for (const item of items) {
      if (!custOrder.has(item.customer)) custOrder.set(item.customer, custOrder.size);
    }
    filtered = [...filtered].sort((a, b) => {
      const diff = (custOrder.get(a.customer) ?? 999) - (custOrder.get(b.customer) ?? 999);
      return diff !== 0 ? diff : a.bagIndex - b.bagIndex;
    });
  }

  return filtered;
}

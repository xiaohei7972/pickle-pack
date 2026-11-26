import {
  DEFAULT_DISHES,
  SAMPLE_WECHAT_TEXT,
  nextItemId,
  parseWeChatOrder,
  summarizeByDish,
  summarizeByCustomer,
  buildLabels,
} from './parser.js';
import { AI_PRESETS, fetchProxyStatus, parseWithAI } from './ai-vision.js';
import { store } from './store.js';
import {
  formatTodayLabel,
  escapeHtml,
  renderLabelCardHtml,
  applyDynamicPrintStyles,
  generateTsplCommands,
  exportOrderCsv,
} from './printer.js';

const state = {
  activeTab: 'input',
  packView: 'dish', // 'dish' | 'customer'
  items: store.loadItems(),
  dishes: store.loadDishes(),
  aliases: store.loadAliases(),
  customerOrder: store.loadCustomerOrder(),
  printConfig: store.loadPrintConfig(),
  aiConfig: store.loadAiConfig(),
  textSize: store.loadTextSize(),
  proxyStatus: { proxyAvailable: false, hasServerKey: false, requiresPasscode: false },
  history: store.loadHistory(),
  filterDish: '',
  filterCustomer: '',
  imageDataUrl: '',
  warnings: [],
};

const $ = (id) => document.getElementById(id);

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function persistItems() {
  store.saveItems(state.items);
  renderAll();
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${tabName}`);
  });
  renderAll();
}

function renderStats() {
  const dishes = summarizeByDish(state.items);
  const customers = summarizeByCustomer(state.items, state.customerOrder);
  const totalBags = state.items.reduce((sum, it) => sum + Math.max(1, Number(it.bags || 1)), 0);
  const packedItems = state.items.filter((it) => it.packed).length;

  $('stat-customers').textContent = customers.length;
  $('stat-dishes').textContent = dishes.length;
  $('stat-bags').textContent = totalBags;
  $('badge-pack').textContent = `${packedItems}/${state.items.length}`;
  $('badge-print').textContent = totalBags;
}

function renderWarnings() {
  const box = $('parse-warnings');
  if (!state.warnings.length) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  box.innerHTML = `
    <strong>⚠️ 请人工核对以下提示：</strong>
    <ul>${state.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
  `;
}

function renderOrderTable() {
  const tbody = $('order-tbody');
  const totalBags = state.items.reduce((s, i) => s + Math.max(1, Number(i.bags || 1)), 0);
  $('table-summary').textContent = `共 ${state.items.length} 条明细 · 预计 ${totalBags} 袋`;

  if (!state.items.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state">还没有订单，粘贴微信文字点「本地极速解析」，或点击右上角「填入示例单」试试看</td></tr>`;
    return;
  }

  tbody.innerHTML = state.items
    .map(
      (item) => `
      <tr data-id="${escapeHtml(item.id)}" class="${item.uncertain ? 'row-uncertain' : ''}">
        <td><input type="text" data-field="customer" value="${escapeHtml(item.customer)}" /></td>
        <td><input type="text" data-field="dish" value="${escapeHtml(item.dish)}" /></td>
        <td><input type="number" step="0.1" min="0" data-field="quantity" value="${escapeHtml(item.quantity)}" /></td>
        <td><input type="text" data-field="unit" value="${escapeHtml(item.unit)}" /></td>
        <td><input type="text" data-field="spec" placeholder="切好/包/丝..." value="${escapeHtml(item.spec)}" /></td>
        <td><input type="number" min="1" max="50" data-field="bags" value="${Math.max(1, Number(item.bags || 1))}" /></td>
        <td><button class="btn btn-danger-ghost btn-sm" data-action="delete">删</button></td>
      </tr>
    `
    )
    .join('');
}

function renderPackingView() {
  const container = $('pack-cards-container');
  const progWrap = $('pack-progress-bar-wrap');

  if (!state.items.length) {
    progWrap.hidden = true;
    container.innerHTML = `<div class="card empty-state" style="grid-column:1/-1">暂无订单数据，请先在「1. 录单解析」中导入微信订单或手写单。</div>`;
    return;
  }

  progWrap.hidden = false;
  const total = state.items.length;
  const doneCount =
    state.packView === 'dish'
      ? state.items.filter((i) => i.packed).length
      : state.items.filter((i) => i.delivered).length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;

  const allFinished = total > 0 && doneCount === total;
  $('pack-progress-label').textContent =
    state.packView === 'dish'
      ? allFinished
        ? `🎉 全部打包完成！（共 ${total} 项）`
        : `打包分装进度：已打 ${doneCount} / ${total} 项`
      : allFinished
      ? `🎉 全部装车核对完成！（共 ${total} 项）`
      : `装车配送核对：已装 ${doneCount} / ${total} 项`;
  $('pack-progress-pct').textContent = `${pct}%`;
  $('pack-progress-fill').style.width = `${pct}%`;
  progWrap.classList.toggle('progress-complete', allFinished);

  if (state.packView === 'dish') {
    const groups = summarizeByDish(state.items);
    container.innerHTML = groups
      .map((g) => {
        const allDone = g.packedCount === g.items.length;
        return `
          <article class="pack-card ${allDone ? 'all-done' : ''}">
            <div class="pack-card-head">
              <div>
                <h3 class="pack-card-title">${escapeHtml(g.dish)}</h3>
                <div class="pack-sub">共 ${g.totalBags} 袋 · 已打 <strong>${g.packedCount}/${g.items.length}</strong></div>
              </div>
              <div class="pack-head-right">
                <div class="pack-total">${escapeHtml(g.totalDisplay)}</div>
                <button class="btn btn-secondary btn-sm" data-print-dish="${escapeHtml(g.dish)}">🏷️ 打此菜标</button>
              </div>
            </div>
            <div class="pack-items">
              ${g.items
                .map((it) => {
                  const specTags = [it.spec, Number(it.bags) > 1 ? `分${it.bags}袋` : ''].filter(Boolean);
                  return `
                    <div class="pack-row ${it.packed ? 'checked' : ''}" data-toggle-pack="${escapeHtml(it.id)}">
                      <div class="pack-row-left">
                        <span class="pack-check">${it.packed ? '✓' : ''}</span>
                        <div>
                          <div class="pack-row-main">${escapeHtml(it.customer)}</div>
                          ${
                            specTags.length
                              ? `<div class="pack-spec-wrap">${specTags
                                  .map((t) => `<span class="pack-row-spec">${escapeHtml(t)}</span>`)
                                  .join('')}</div>`
                              : ''
                          }
                        </div>
                      </div>
                      <div class="pack-row-right">
                        <div class="pack-row-qty">${escapeHtml(it.quantity)}${escapeHtml(it.unit)}</div>
                        <span class="status-pill ${it.packed ? 'done' : 'todo'}">${it.packed ? '已打 ✓' : '点我打勾'}</span>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </article>
        `;
      })
      .join('');
  } else {
    const groups = summarizeByCustomer(state.items, state.customerOrder);
    container.innerHTML = groups
      .map((g, idx) => {
        const allDone = g.deliveredCount === g.items.length;
        return `
          <article class="pack-card ${allDone ? 'all-done' : ''}">
            <div class="pack-card-head">
              <div>
                <h3 class="pack-card-title">${escapeHtml(g.customer)}</h3>
                <div class="pack-sub">共 <strong>${g.totalBags} 袋</strong> · 已装车 <strong>${g.deliveredCount}/${g.items.length}</strong></div>
              </div>
              <div class="inline-actions">
                <div class="route-btns" title="调整配送路线顺序">
                  <button class="icon-btn" data-move-customer="${escapeHtml(g.customer)}" data-dir="-1" ${idx === 0 ? 'disabled' : ''}>↑</button>
                  <button class="icon-btn" data-move-customer="${escapeHtml(g.customer)}" data-dir="1" ${idx === groups.length - 1 ? 'disabled' : ''}>↓</button>
                </div>
                <button class="btn btn-secondary btn-sm" data-print-customer="${escapeHtml(g.customer)}">🏷️ 打此户标</button>
              </div>
            </div>
            <div class="pack-items">
              ${g.items
                .map((it) => {
                  const specTags = [it.spec, Number(it.bags) > 1 ? `分${it.bags}袋` : ''].filter(Boolean);
                  return `
                    <div class="pack-row ${it.delivered ? 'checked' : ''}" data-toggle-deliver="${escapeHtml(it.id)}">
                      <div class="pack-row-left">
                        <span class="pack-check">${it.delivered ? '✓' : ''}</span>
                        <div>
                          <div class="pack-row-main">
                            ${escapeHtml(it.dish)}
                            <span class="mini-tag ${it.packed ? 'done' : ''}">${it.packed ? '已打包' : '未打包'}</span>
                          </div>
                          ${
                            specTags.length
                              ? `<div class="pack-spec-wrap">${specTags
                                  .map((t) => `<span class="pack-row-spec">${escapeHtml(t)}</span>`)
                                  .join('')}</div>`
                              : ''
                          }
                        </div>
                      </div>
                      <div class="pack-row-right">
                        <div class="pack-row-qty">${escapeHtml(it.quantity)}${escapeHtml(it.unit)}</div>
                        <span class="status-pill ${it.delivered ? 'done' : 'todo'}">${it.delivered ? '已装 ✓' : '待装车'}</span>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </article>
        `;
      })
      .join('');
  }
}

function getFilteredLabels() {
  return buildLabels(state.items, {
    sortBy: state.printConfig.sortBy,
    onlyUnpacked: state.printConfig.onlyUnpacked,
    filterDish: state.filterDish,
    filterCustomer: state.filterCustomer,
  });
}

function renderPrintStudio() {
  const cfg = state.printConfig;

  document.querySelectorAll('[data-print-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.printMode === cfg.mode);
  });
  $('thermal-size-options').hidden = cfg.mode !== 'thermal';
  $('a4-options').hidden = cfg.mode !== 'a4';

  $('cfg-width-mm').value = cfg.widthMm;
  $('cfg-height-mm').value = cfg.heightMm;
  $('cfg-a4-cols').value = cfg.a4Cols;
  $('cfg-sort-by').value = cfg.sortBy;
  $('cfg-show-dish').checked = cfg.showDish;
  $('cfg-show-bag-idx').checked = cfg.showBagIndex;
  $('cfg-show-date').checked = cfg.showDate;
  $('cfg-only-unpacked').checked = cfg.onlyUnpacked;
  $('cfg-font-scale').value = cfg.fontScale;
  $('font-scale-val').textContent = `${cfg.fontScale}%`;

  const sizeKey = `${cfg.widthMm}x${cfg.heightMm}`;
  document.querySelectorAll('.chip[data-size]').forEach((c) => {
    c.classList.toggle('active', c.dataset.size === sizeKey);
  });

  // Populate filter dropdowns
  const dishNames = [...new Set(state.items.map((i) => i.dish))];
  const custNames = [...new Set(state.items.map((i) => i.customer))];
  if (state.filterDish && !dishNames.includes(state.filterDish)) state.filterDish = '';
  if (state.filterCustomer && !custNames.includes(state.filterCustomer)) state.filterCustomer = '';

  $('filter-dish').innerHTML =
    '<option value="">全部菜品</option>' +
    dishNames.map((d) => `<option value="${escapeHtml(d)}" ${d === state.filterDish ? 'selected' : ''}>${escapeHtml(d)}</option>`).join('');
  $('filter-customer').innerHTML =
    '<option value="">全部客户</option>' +
    custNames.map((c) => `<option value="${escapeHtml(c)}" ${c === state.filterCustomer ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('');

  const labels = getFilteredLabels();
  const dateText = formatTodayLabel();

  $('print-count').textContent = labels.length;
  $('preview-meta').textContent = `当前筛选共 ${labels.length} 张标签（${cfg.mode === 'thermal' ? `${cfg.widthMm}×${cfg.heightMm}mm 热敏纸` : `A4 ${cfg.a4Cols}列`}）`;
  $('btn-do-print').disabled = labels.length === 0;
  $('btn-export-tspl').disabled = labels.length === 0;

  const grid = $('label-preview-grid');
  if (!labels.length) {
    grid.innerHTML = `<div class="empty-state" style="width:100%">暂无可打印的标签，请先解析订单或放宽筛选条件。</div>`;
    return;
  }

  grid.innerHTML = labels.map((l) => renderLabelCardHtml(l, cfg, dateText)).join('');
}

function renderSettings() {
  // Aliases
  const aliasList = $('alias-list');
  aliasList.innerHTML = state.aliases
    .map(
      (row, idx) => `
      <div class="alias-row" data-alias-idx="${idx}">
        <input type="text" data-alias-field="short" placeholder="简称如 五" value="${escapeHtml(row.short)}" />
        <span style="text-align:center">→</span>
        <input type="text" data-alias-field="full" placeholder="全称如 五星酒店" value="${escapeHtml(row.full)}" />
        <button class="btn btn-danger-ghost btn-sm" data-alias-del="${idx}">删</button>
      </div>
    `
    )
    .join('');

  // Dishes
  $('dishes-textarea').value = state.dishes.join('\n');

  // AI proxy status banner
  const proxyBanner = $('ai-proxy-status');
  if (state.proxyStatus.proxyAvailable) {
    proxyBanner.hidden = false;
    if (state.proxyStatus.hasServerKey) {
      proxyBanner.className = 'proxy-status proxy-ok';
      proxyBanner.textContent = state.proxyStatus.requiresPasscode
        ? '✅ 已连接云端代理（已托管 DeepSeek 密钥，填写访问口令即可免填 Key 使用）'
        : '✅ 已连接云端代理（已托管 DeepSeek 密钥，手机端免填 API Key 直接识图）';
    } else {
      proxyBanner.className = 'proxy-status proxy-info';
      proxyBanner.textContent = 'ℹ️ 已连接云端防跨域代理（尚未配置服务端密钥，请填写下方 API Key 或在 Workers 添加 DEEPSEEK_API_KEY）';
    }
  } else {
    proxyBanner.hidden = true;
  }

  // AI presets
  const presetSel = $('ai-preset');
  if (!presetSel.options.length) {
    for (const [key, p] of Object.entries(AI_PRESETS)) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = p.label;
      presetSel.appendChild(opt);
    }
  }
  presetSel.value = state.aiConfig.preset || 'deepseek';
  $('ai-url').value = state.aiConfig.apiUrl || '';
  $('ai-model').value = state.aiConfig.model || '';
  $('ai-key').value = state.aiConfig.apiKey || '';
  $('ai-passcode').value = state.aiConfig.passcode || '';

  // History
  const histEl = $('history-list');
  if (!state.history.length) {
    histEl.innerHTML = `<div class="muted">暂无保存的历史记录。在「1. 录单解析」点击「存为今日记录」即可归档。</div>`;
  } else {
    histEl.innerHTML = state.history
      .map((h) => {
        const bags = (h.items || []).reduce((s, it) => s + Math.max(1, Number(it.bags || 1)), 0);
        return `
          <div class="history-item">
            <div>
              <strong>${escapeHtml(h.title)}</strong>
              <div class="muted">${h.items.length} 条明细 · ${bags} 袋</div>
            </div>
            <div class="inline-actions">
              <button class="btn btn-ghost btn-sm" data-hist-load="${escapeHtml(h.id)}">恢复</button>
              <button class="btn btn-danger-ghost btn-sm" data-hist-del="${escapeHtml(h.id)}">删</button>
            </div>
          </div>
        `;
      })
      .join('');
  }
}

function renderAll() {
  renderStats();
  renderWarnings();
  renderOrderTable();
  if (state.activeTab === 'pack') renderPackingView();
  if (state.activeTab === 'print') renderPrintStudio();
  if (state.activeTab === 'settings') renderSettings();
}

function mergeParsedItems(newItems, newWarnings) {
  const append = $('append-mode').checked;
  state.items = append ? [...state.items, ...newItems] : newItems;
  state.warnings = newWarnings || [];
  persistItems();
  showToast(`已解析 ${newItems.length} 条订单明细`);
}

function setPreviewImage(dataUrl) {
  state.imageDataUrl = dataUrl;
  const img = $('image-preview');
  const ph = $('dropzone-placeholder');
  if (dataUrl) {
    img.src = dataUrl;
    img.hidden = false;
    ph.hidden = true;
  } else {
    img.src = '';
    img.hidden = true;
    ph.hidden = false;
  }
}

function compressImageDataUrl(rawDataUrl, maxEdge = 1600, quality = 0.85) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxEdge || height > maxEdge) {
          const ratio = Math.min(maxEdge / width, maxEdge / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

function readImageFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    showToast('请选择图片文件');
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    const compressed = await compressImageDataUrl(String(reader.result));
    setPreviewImage(compressed);
  };
  reader.readAsDataURL(file);
}

function bindEvents() {
  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Raw text persistence
  const rawTextEl = $('raw-text');
  rawTextEl.value = store.loadRawText();
  rawTextEl.addEventListener('input', () => store.saveRawText(rawTextEl.value));

  $('btn-load-sample').addEventListener('click', () => {
    rawTextEl.value = SAMPLE_WECHAT_TEXT;
    store.saveRawText(SAMPLE_WECHAT_TEXT);
    const res = parseWeChatOrder(SAMPLE_WECHAT_TEXT, {
      aliases: state.aliases,
      dishes: state.dishes,
    });
    mergeParsedItems(res.items, res.warnings);
  });

  $('btn-clear-text').addEventListener('click', () => {
    rawTextEl.value = '';
    store.saveRawText('');
  });

  $('btn-parse-local').addEventListener('click', () => {
    const text = rawTextEl.value.trim();
    if (!text) return showToast('请先粘贴微信订单文字');
    const res = parseWeChatOrder(text, {
      aliases: state.aliases,
      dishes: state.dishes,
    });
    mergeParsedItems(res.items, res.warnings);
  });

  async function runAiParse({ useImage = false }) {
    const btn = useImage ? $('btn-parse-ai-image') : $('btn-parse-ai-text');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '⏳ AI 正在识别中...';
    try {
      const res = await parseWithAI({
        ...state.aiConfig,
        text: useImage ? '' : rawTextEl.value,
        imageDataUrl: useImage ? state.imageDataUrl : '',
        dishes: state.dishes,
        aliases: state.aliases,
        hasServerKey: state.proxyStatus.hasServerKey,
      });
      mergeParsedItems(res.items, res.warnings);
    } catch (err) {
      showToast(err.message);
      if (err.message.includes('词典与设置') || err.message.includes('口令')) {
        switchTab('settings');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  $('btn-parse-ai-text').addEventListener('click', () => runAiParse({ useImage: false }));
  $('btn-parse-ai-image').addEventListener('click', () => runAiParse({ useImage: true }));

  // Image dropzone & clipboard paste
  const dropzone = $('image-dropzone');
  const fileInput = $('image-input');
  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => {
    if (e.target.files?.[0]) readImageFile(e.target.files[0]);
    fileInput.value = '';
  });
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files?.[0]) readImageFile(e.dataTransfer.files[0]);
  });
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        readImageFile(item.getAsFile());
        showToast('已粘贴截图，点击「AI 识别图片」即可提取订单');
        break;
      }
    }
  });
  $('btn-clear-img').addEventListener('click', () => setPreviewImage(''));

  // Order table edits
  $('order-tbody').addEventListener('input', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const item = state.items.find((i) => i.id === tr.dataset.id);
    if (!item) return;
    const field = e.target.dataset.field;
    if (field === 'quantity' || field === 'bags') {
      item[field] = Number(e.target.value) || (field === 'bags' ? 1 : 0);
    } else if (field) {
      item[field] = e.target.value;
    }
    item.uncertain = false;
    store.saveItems(state.items);
    renderStats();
    const totalBags = state.items.reduce((s, i) => s + Math.max(1, Number(i.bags || 1)), 0);
    $('table-summary').textContent = `共 ${state.items.length} 条明细 · 预计 ${totalBags} 袋`;
  });

  $('order-tbody').addEventListener('click', (e) => {
    if (e.target.dataset.action !== 'delete') return;
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    state.items = state.items.filter((i) => i.id !== tr.dataset.id);
    persistItems();
  });

  $('btn-add-row').addEventListener('click', () => {
    state.items.push({
      id: nextItemId(),
      customer: '',
      dish: state.dishes[0] || '酸菜',
      quantity: 1,
      unit: '斤',
      spec: '',
      bags: 1,
      packed: false,
      delivered: false,
      uncertain: false,
    });
    persistItems();
  });

  $('btn-clear-items').addEventListener('click', () => {
    if (!state.items.length || confirm('确定清空当前所有订单明细吗？')) {
      state.items = [];
      state.warnings = [];
      persistItems();
    }
  });

  $('btn-save-history').addEventListener('click', () => {
    if (!state.items.length) return showToast('当前没有订单可保存');
    const now = new Date();
    const title = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    state.history.unshift({
      id: `hist_${Date.now()}`,
      title,
      items: structuredClone(state.items),
    });
    store.saveHistory(state.history);
    showToast(`已保存到历史记录（${title}）`);
  });

  function doExportCsv() {
    if (!state.items.length) return showToast('暂无订单可导出');
    const today = new Date().toISOString().slice(0, 10);
    downloadFile(`打包对账单_${today}.csv`, exportOrderCsv(state.items), 'text/csv;charset=utf-8');
    showToast('已导出 Excel 兼容 CSV 文件');
  }
  $('btn-export-csv').addEventListener('click', doExportCsv);
  $('btn-export-csv-2').addEventListener('click', doExportCsv);

  $('btn-goto-pack').addEventListener('click', () => switchTab('pack'));
  $('btn-goto-print').addEventListener('click', () => switchTab('print'));
  $('btn-pack-to-print').addEventListener('click', () => {
    state.filterDish = '';
    state.filterCustomer = '';
    switchTab('print');
  });

  // Packing view toggle & interactions
  document.querySelectorAll('[data-pack-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.packView = btn.dataset.packView;
      document.querySelectorAll('[data-pack-view]').forEach((b) => b.classList.toggle('active', b === btn));
      renderPackingView();
    });
  });

  $('btn-reset-checks').addEventListener('click', () => {
    if (!state.items.length) return;
    if (!confirm('确定重置全部打包和装车勾选状态吗？')) return;
    state.items.forEach((it) => {
      it.packed = false;
      it.delivered = false;
    });
    persistItems();
  });

  $('pack-cards-container').addEventListener('click', (e) => {
    const dishPrintBtn = e.target.closest('[data-print-dish]');
    if (dishPrintBtn) {
      state.filterDish = dishPrintBtn.dataset.printDish;
      state.filterCustomer = '';
      switchTab('print');
      return;
    }

    const custPrintBtn = e.target.closest('[data-print-customer]');
    if (custPrintBtn) {
      state.filterCustomer = custPrintBtn.dataset.printCustomer;
      state.filterDish = '';
      switchTab('print');
      return;
    }

    const moveBtn = e.target.closest('[data-move-customer]');
    if (moveBtn) {
      const cust = moveBtn.dataset.moveCustomer;
      const dir = Number(moveBtn.dataset.dir);
      const currentList = summarizeByCustomer(state.items, state.customerOrder).map((g) => g.customer);
      const idx = currentList.indexOf(cust);
      const targetIdx = idx + dir;
      if (idx >= 0 && targetIdx >= 0 && targetIdx < currentList.length) {
        [currentList[idx], currentList[targetIdx]] = [currentList[targetIdx], currentList[idx]];
        state.customerOrder = currentList;
        store.saveCustomerOrder(currentList);
        renderPackingView();
      }
      return;
    }

    const packRow = e.target.closest('[data-toggle-pack]');
    if (packRow) {
      const item = state.items.find((i) => i.id === packRow.dataset.togglePack);
      if (item) {
        item.packed = !item.packed;
        persistItems();
      }
      return;
    }

    const deliverRow = e.target.closest('[data-toggle-deliver]');
    if (deliverRow) {
      const item = state.items.find((i) => i.id === deliverRow.dataset.toggleDeliver);
      if (item) {
        item.delivered = !item.delivered;
        persistItems();
      }
    }
  });

  // Print controls
  function updatePrintCfg(patch) {
    state.printConfig = { ...state.printConfig, ...patch };
    store.savePrintConfig(state.printConfig);
    renderPrintStudio();
  }

  document.querySelectorAll('[data-print-mode]').forEach((btn) => {
    btn.addEventListener('click', () => updatePrintCfg({ mode: btn.dataset.printMode }));
  });
  document.querySelectorAll('.chip[data-size]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const [w, h] = chip.dataset.size.split('x').map(Number);
      updatePrintCfg({ widthMm: w, heightMm: h });
    });
  });
  $('cfg-width-mm').addEventListener('change', (e) => updatePrintCfg({ widthMm: Number(e.target.value) || 50 }));
  $('cfg-height-mm').addEventListener('change', (e) => updatePrintCfg({ heightMm: Number(e.target.value) || 30 }));
  $('cfg-a4-cols').addEventListener('change', (e) => updatePrintCfg({ a4Cols: Number(e.target.value) || 3 }));
  $('cfg-sort-by').addEventListener('change', (e) => updatePrintCfg({ sortBy: e.target.value }));
  $('cfg-show-dish').addEventListener('change', (e) => updatePrintCfg({ showDish: e.target.checked }));
  $('cfg-show-bag-idx').addEventListener('change', (e) => updatePrintCfg({ showBagIndex: e.target.checked }));
  $('cfg-show-date').addEventListener('change', (e) => updatePrintCfg({ showDate: e.target.checked }));
  $('cfg-only-unpacked').addEventListener('change', (e) => updatePrintCfg({ onlyUnpacked: e.target.checked }));
  $('cfg-font-scale').addEventListener('input', (e) => updatePrintCfg({ fontScale: Number(e.target.value) || 100 }));

  $('filter-dish').addEventListener('change', (e) => {
    state.filterDish = e.target.value;
    renderPrintStudio();
  });
  $('filter-customer').addEventListener('change', (e) => {
    state.filterCustomer = e.target.value;
    renderPrintStudio();
  });

  $('btn-do-print').addEventListener('click', () => {
    const labels = getFilteredLabels();
    if (!labels.length) return;
    const cfg = state.printConfig;
    const sheet = $('print-sheet');
    sheet.className = cfg.mode === 'thermal' ? 'mode-thermal' : 'mode-a4';
    const dateText = formatTodayLabel();
    sheet.innerHTML = labels.map((l) => renderLabelCardHtml(l, cfg, dateText)).join('');
    applyDynamicPrintStyles(cfg);
    window.print();
  });

  $('btn-export-tspl').addEventListener('click', () => {
    const labels = getFilteredLabels();
    if (!labels.length) return;
    const tspl = generateTsplCommands(labels, state.printConfig);
    const today = new Date().toISOString().slice(0, 10);
    downloadFile(`标签TSPL指令_${today}.txt`, tspl, 'text/plain;charset=utf-8');
    showToast(`已导出 ${labels.length} 张标签的 TSPL 指令`);
  });

  // Settings events
  $('btn-add-alias').addEventListener('click', () => {
    state.aliases.push({ short: '', full: '' });
    store.saveAliases(state.aliases);
    renderSettings();
  });

  $('alias-list').addEventListener('input', (e) => {
    const row = e.target.closest('[data-alias-idx]');
    if (!row) return;
    const idx = Number(row.dataset.aliasIdx);
    const field = e.target.dataset.aliasField;
    if (state.aliases[idx] && field) {
      state.aliases[idx][field] = e.target.value;
      store.saveAliases(state.aliases);
    }
  });

  $('alias-list').addEventListener('click', (e) => {
    if (e.target.dataset.aliasDel === undefined) return;
    state.aliases.splice(Number(e.target.dataset.aliasDel), 1);
    store.saveAliases(state.aliases);
    renderSettings();
  });

  $('btn-save-dishes').addEventListener('click', () => {
    const list = $('dishes-textarea')
      .value.split(/[\n,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    state.dishes = [...new Set(list)];
    store.saveDishes(state.dishes);
    showToast(`已保存 ${state.dishes.length} 种常卖菜品`);
  });

  $('btn-reset-dishes').addEventListener('click', () => {
    state.dishes = [...DEFAULT_DISHES];
    store.saveDishes(state.dishes);
    renderSettings();
    showToast('已恢复默认菜品列表');
  });

  $('ai-preset').addEventListener('change', (e) => {
    const key = e.target.value;
    const preset = AI_PRESETS[key];
    if (preset && key !== 'custom') {
      $('ai-url').value = preset.apiUrl;
      $('ai-model').value = preset.model;
    }
  });

  $('btn-save-ai').addEventListener('click', () => {
    state.aiConfig = {
      preset: $('ai-preset').value,
      apiUrl: $('ai-url').value.trim(),
      model: $('ai-model').value.trim(),
      apiKey: $('ai-key').value.trim(),
      passcode: $('ai-passcode').value.trim(),
    };
    store.saveAiConfig(state.aiConfig);
    showToast('AI 识图配置已保存到本机');
  });

  $('history-list').addEventListener('click', (e) => {
    const loadId = e.target.dataset.histLoad;
    if (loadId) {
      const target = state.history.find((h) => h.id === loadId);
      if (target) {
        state.items = structuredClone(target.items);
        persistItems();
        switchTab('pack');
        showToast(`已恢复历史订单：${target.title}`);
      }
      return;
    }
    const delId = e.target.dataset.histDel;
    if (delId) {
      state.history = state.history.filter((h) => h.id !== delId);
      store.saveHistory(state.history);
      renderSettings();
    }
  });
}

function applyTextSize(size) {
  const valid = ['normal', 'large', 'xlarge'].includes(size) ? size : 'large';
  state.textSize = valid;
  document.documentElement.dataset.textSize = valid;
  store.saveTextSize(valid);
  document.querySelectorAll('[data-text-size-btn]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.textSizeBtn === valid);
  });
}

document.querySelectorAll('[data-text-size-btn]').forEach((btn) => {
  btn.addEventListener('click', () => {
    applyTextSize(btn.dataset.textSizeBtn);
    const labelMap = { normal: '标准字号', large: '大字模式（推荐）', xlarge: '超大字模式' };
    showToast(`已切换为：${labelMap[btn.dataset.textSizeBtn]}`);
  });
});

applyTextSize(state.textSize);
bindEvents();
renderAll();
fetchProxyStatus().then((status) => {
  state.proxyStatus = status;
  if (state.activeTab === 'settings') renderSettings();
});

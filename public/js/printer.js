export function formatTodayLabel() {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${m}/${d}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Render HTML for a single sticker label (shared between preview & print sheet).
 */
export function renderLabelCardHtml(label, config, dateText) {
  const nameLen = label.customer.length;
  const scale = Number(config.fontScale || 100) / 100;
  // Auto-fit customer font size based on character length so long hotel names never clip
  let baseNameSize = 20;
  if (nameLen >= 7) baseNameSize = 14;
  else if (nameLen >= 5) baseNameSize = 16;
  else if (nameLen <= 2) baseNameSize = 24;

  const finalNamePx = Math.round(baseNameSize * scale);
  const dishText = [label.dish, label.qtyText, label.spec].filter(Boolean).join(' · ');

  return `
    <div class="sticker-card">
      <div class="sticker-top">
        ${config.showDate ? `<span class="sticker-date">${escapeHtml(dateText)}</span>` : '<span></span>'}
        ${
          config.showBagIndex
            ? `<span class="sticker-bag-idx">${label.bagIndex}/${label.customerTotalBags}袋</span>`
            : ''
        }
      </div>
      <div class="sticker-customer" style="font-size:${finalNamePx}px">${escapeHtml(label.customer)}</div>
      ${
        config.showDish
          ? `<div class="sticker-dish">${escapeHtml(dishText)}</div>`
          : ''
      }
    </div>
  `;
}

/**
 * Inject dynamic @page rules right before calling window.print()
 * so thermal printers receive exact mm paper size and zero browser margin clipping.
 */
export function applyDynamicPrintStyles(config) {
  let styleEl = document.getElementById('dynamic-print-page-style');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'dynamic-print-page-style';
    document.head.appendChild(styleEl);
  }

  if (config.mode === 'thermal') {
    const w = Math.max(25, Number(config.widthMm || 50));
    const h = Math.max(15, Number(config.heightMm || 30));
    styleEl.textContent = `
      @media print {
        @page {
          size: ${w}mm ${h}mm;
          margin: 0;
        }
        #print-sheet.mode-thermal .sticker-card {
          width: ${w}mm;
          height: ${h}mm;
          page-break-after: always;
          break-after: page;
        }
        #print-sheet.mode-thermal .sticker-card:last-child {
          page-break-after: auto;
          break-after: auto;
        }
      }
    `;
  } else {
    const cols = Math.max(2, Math.min(5, Number(config.a4Cols || 3)));
    styleEl.textContent = `
      @media print {
        @page {
          size: A4 portrait;
          margin: 8mm;
        }
        #print-sheet.mode-a4 {
          display: grid;
          grid-template-columns: repeat(${cols}, 1fr);
          gap: 3mm;
        }
        #print-sheet.mode-a4 .sticker-card {
          height: 32mm;
          border: 0.4mm dashed #444;
          break-inside: avoid;
        }
      }
    `;
  }
}

/**
 * Generate raw TSPL commands (standard thermal label language supported by Xprinter/Gprinter/HPRT/Deli)
 * Useful for SE students who later want direct USB/Serial/Bluetooth printing without browser print dialog.
 */
export function generateTsplCommands(labels, config) {
  const w = Math.max(25, Number(config.widthMm || 50));
  const h = Math.max(15, Number(config.heightMm || 30));
  const dateText = formatTodayLabel();

  const lines = [
    `SIZE ${w} mm, ${h} mm`,
    'GAP 2 mm, 0 mm',
    'DIRECTION 1',
    'CODEPAGE UTF-8',
  ];

  for (const label of labels) {
    const meta = [
      config.showDate ? dateText : '',
      config.showBagIndex ? `${label.bagIndex}/${label.customerTotalBags}袋` : '',
    ]
      .filter(Boolean)
      .join('  ');

    const dishLine = [label.dish, label.qtyText, label.spec].filter(Boolean).join(' ');
    lines.push('CLS');
    if (meta) {
      lines.push(`TEXT 16,12,"TSS24.BF2",0,1,1,"${meta.replace(/"/g, '')}"`);
    }
    lines.push(`TEXT 16,52,"TSS24.BF2",0,2,2,"${label.customer.replace(/"/g, '')}"`);
    if (config.showDish) {
      lines.push(`TEXT 16,130,"TSS24.BF2",0,1,1,"${dishLine.replace(/"/g, '')}"`);
    }
    lines.push('PRINT 1,1');
  }

  return lines.join('\r\n');
}

export function exportOrderCsv(items) {
  const header = ['客户', '菜品', '数量', '单位', '规格/备注', '分袋数', '已打包', '已装车'];
  const rows = items.map((it) => [
    it.customer,
    it.dish,
    it.quantity,
    it.unit,
    it.spec || '',
    it.bags || 1,
    it.packed ? '是' : '否',
    it.delivered ? '是' : '否',
  ]);
  const csvBody = [header, ...rows]
    .map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  // UTF-8 BOM so Microsoft Excel on Windows displays Chinese cleanly
  return '\uFEFF' + csvBody;
}

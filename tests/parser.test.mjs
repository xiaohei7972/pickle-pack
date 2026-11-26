import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAMPLE_WECHAT_TEXT,
  parseWeChatOrder,
  summarizeByDish,
  summarizeByCustomer,
  buildLabels,
} from '../public/js/parser.js';

test('parses the user exact WeChat sample text with 13 customers and 25 bags', () => {
  const { items, warnings } = parseWeChatOrder(SAMPLE_WECHAT_TEXT);

  assert.equal(warnings.length, 0);
  assert.equal(items.length, 25);

  const byCustomer = summarizeByCustomer(items);
  assert.equal(byCustomer.length, 13);

  // Verify the typo semicolon "城建；海带结2斤" parsed cleanly
  const chengjian = byCustomer.find((c) => c.customer === '城建');
  assert.ok(chengjian, '城建 customer should be parsed despite Chinese semicolon');
  assert.equal(chengjian.items.length, 1);
  assert.equal(chengjian.items[0].dish, '海带结');
  assert.equal(chengjian.items[0].quantity, 2);

  // Verify exact totals by dish
  const byDish = Object.fromEntries(summarizeByDish(items).map((d) => [d.dish, d.totalDisplay]));
  assert.deepEqual(byDish, {
    海带结: '7斤',
    海带丝: '43斤',
    酸菜: '80斤',
    酸豆角: '28斤',
    酸笋丝: '32斤',
    包装酸笋丝: '20斤',
    白酸笋片: '4斤',
    酸瓜: '3斤',
  });
});

test('supports multi-line WeChat messages, specs, fractional weights, and aliases', () => {
  const text = `
    二
    酸菜15斤（切好）
    黄酸笋2.5包
    海：酸菜30斤；海带丝15斤
  `;
  const { items, warnings } = parseWeChatOrder(text, {
    aliases: [
      { short: '二', full: '二食堂' },
      { short: '海', full: '海软' },
    ],
  });

  assert.equal(warnings.length, 0);
  assert.equal(items.length, 4);
  assert.equal(items[0].customer, '二食堂');
  assert.equal(items[0].dish, '酸菜');
  assert.equal(items[0].quantity, 15);
  assert.equal(items[0].spec, '切好');
  assert.equal(items[1].quantity, 2.5);
  assert.equal(items[1].unit, '包');
  assert.equal(items[2].customer, '海软');
  assert.equal(items[3].customer, '海软');
  assert.equal(items[3].dish, '海带丝');
});

test('buildLabels expands multi-bag items and computes stable customer bag indexes', () => {
  const { items } = parseWeChatOrder('洲际宿舍：海带丝10斤，海带结3斤，酸菜14斤');
  // Split 14斤酸菜 into 2 bags
  items[2].bags = 2;

  const labels = buildLabels(items, { sortBy: 'customer' });
  assert.equal(labels.length, 4);
  assert.deepEqual(
    labels.map((l) => `${l.bagIndex}/${l.customerTotalBags}`),
    ['1/4', '2/4', '3/4', '4/4']
  );
  assert.match(labels[2].qtyText, /7斤/);
});

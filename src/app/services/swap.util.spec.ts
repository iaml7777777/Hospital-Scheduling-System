import { makeCell } from '../testing/test-helpers';
import { applySwap, getSwapConflict, SwapPair } from './swap.util';

const swap: SwapPair = {
  schedule_id: 1,
  requester_id: 5,
  requester_date: '2026-10-28',
  target_id: 6,
  target_date: '2026-10-29',
};

describe('swap.util', () => {
  it('跨日換班：雙方交出自己的班，並接下對方的班', () => {
    const cells = [
      makeCell(1, 5, '2026-10-28', 1),
      makeCell(1, 5, '2026-10-29', null, 'S'),
      makeCell(1, 6, '2026-10-28', null, 'R'),
      makeCell(1, 6, '2026-10-29', 2),
      makeCell(1, 7, '2026-10-28', 3),
      makeCell(2, 5, '2026-10-28', 3),
    ];
    expect(getSwapConflict(cells, swap)).toBeNull();

    const result = applySwap(cells, swap);
    expect(result.map((c) => c.shift_id)).toEqual([null, 2, 1, null, 3, 3]);
    // 每個人的休假連同自己的假別一起移動
    expect(result.map((c) => c.off_type)).toEqual(['S', null, null, 'R', null, null]);
    expect(cells[0].shift_id).toBe(1); // 原資料不可被改動
  });

  it('同一天換班：直接互換班別', () => {
    const sameDay = { ...swap, target_date: '2026-10-28' };
    const cells = [makeCell(1, 5, '2026-10-28', 1), makeCell(1, 6, '2026-10-28', 3)];
    expect(getSwapConflict(cells, sameDay)).toBeNull();
    expect(applySwap(cells, sameDay).map((c) => c.shift_id)).toEqual([3, 1]);
  });

  it.each([
    ['找不到班表', [], '找不到對應的班表'],
    [
      '對方當天已有班',
      [
        makeCell(1, 5, '2026-10-28', 1),
        makeCell(1, 5, '2026-10-29', null),
        makeCell(1, 6, '2026-10-28', 2),
        makeCell(1, 6, '2026-10-29', 2),
      ],
      '對方在 2026-10-28 已有班',
    ],
    [
      '申請人當天已有班',
      [
        makeCell(1, 5, '2026-10-28', 1),
        makeCell(1, 5, '2026-10-29', 1),
        makeCell(1, 6, '2026-10-28', null),
        makeCell(1, 6, '2026-10-29', 2),
      ],
      '申請人在 2026-10-29 已有班',
    ],
    [
      '接手當天是已核准休假',
      [
        makeCell(1, 5, '2026-10-28', 1),
        makeCell(1, 5, '2026-10-29', null),
        makeCell(1, 6, '2026-10-28', null, 'A'),
        makeCell(1, 6, '2026-10-29', 2),
      ],
      '已核准的休假',
    ],
    [
      '其中一方已沒有排班',
      [makeCell(1, 5, '2026-10-28', null), makeCell(1, 6, '2026-10-29', 2)],
      '已沒有排班',
    ],
  ])('不能對調時說明原因：%s', (_name, cells, reason) => {
    expect(getSwapConflict(cells, swap)).toContain(reason);
  });
});

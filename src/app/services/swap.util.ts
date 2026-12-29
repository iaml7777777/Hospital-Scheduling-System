import { ScheduleCell, SwapRequest } from '../models/schedule.models';

/** 換班雙方與日期：申請人交出 requester_date 的班，對方交出 target_date 的班 */
export type SwapPair = Pick<
  SwapRequest,
  'schedule_id' | 'requester_id' | 'requester_date' | 'target_id' | 'target_date'
>;

function findCell(
  cells: ScheduleCell[],
  scheduleId: number,
  nurseId: number,
  date: string,
): ScheduleCell | undefined {
  return cells.find(
    (c) => c.schedule_id === scheduleId && c.nurse_id === nurseId && c.work_date === date,
  );
}

/**
 * 檢查兩人的班能不能對調。可以對調時回傳 null，否則回傳原因。
 * 每人每天只有一格，所以跨日對調時，接手的人當天必須是休假。
 */
export function getSwapConflict(cells: ScheduleCell[], swap: SwapPair): string | null {
  const cellOf = (nurseId: number, date: string) =>
    findCell(cells, swap.schedule_id, nurseId, date);

  const requesterShift = cellOf(swap.requester_id, swap.requester_date);
  const targetShift = cellOf(swap.target_id, swap.target_date);
  if (!requesterShift || !targetShift) return '找不到對應的班表，無法對調';
  if (requesterShift.shift_id === null || targetShift.shift_id === null) {
    return '其中一方當天已沒有排班，無法對調';
  }
  if (swap.requester_date === swap.target_date) return null;

  const targetCover = cellOf(swap.target_id, swap.requester_date);
  const requesterCover = cellOf(swap.requester_id, swap.target_date);
  if (!targetCover || !requesterCover) return '找不到對應的班表，無法對調';
  if (targetCover.shift_id !== null) {
    return `對方在 ${swap.requester_date} 已有班，無法接手`;
  }
  if (requesterCover.shift_id !== null) {
    return `申請人在 ${swap.target_date} 已有班，無法接手`;
  }
  if (targetCover.off_type === 'A' || requesterCover.off_type === 'A') {
    return '接手的人當天是已核准的休假，無法對調';
  }
  return null;
}

/**
 * 套用換班，回傳新的班表格。
 * 跨日對調時，每個人的休假連同假別 (例假、休息日等) 一起移到自己原本上班的那天。
 */
export function applySwap(cells: ScheduleCell[], swap: SwapPair): ScheduleCell[] {
  const { schedule_id, requester_id, requester_date, target_id, target_date } = swap;
  const cellOf = (nurseId: number, date: string) => findCell(cells, schedule_id, nurseId, date);
  const dateOfOtherCell = (date: string) =>
    date === requester_date ? target_date : requester_date;

  return cells.map((cell) => {
    const date = cell.work_date;
    const isRequester = cell.nurse_id === requester_id;
    if (
      cell.schedule_id !== schedule_id ||
      (date !== requester_date && date !== target_date) ||
      (!isRequester && cell.nurse_id !== target_id)
    ) {
      return cell;
    }

    const shift = cellOf(isRequester ? target_id : requester_id, date)?.shift_id ?? null;
    const ownOffType = cellOf(cell.nurse_id, dateOfOtherCell(date))?.off_type ?? null;
    return { ...cell, shift_id: shift, off_type: shift === null ? ownOffType : null };
  });
}

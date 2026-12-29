import { contrast, readableTextColor } from './text-on.pipe';

describe('readableTextColor', () => {
  it.each(['#10b981', '#f59e0b', '#fde047', '#1e3a8a', '#000', '#fff'])(
    '底色 %s 上的文字對比達 4.5 以上',
    (background) => {
      expect(contrast(background, readableTextColor(background))).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('淺色底用深色字，深色底用白字', () => {
    expect(readableTextColor('#f59e0b')).toBe('#0f172a');
    expect(readableTextColor('#6366f1')).toBe('#ffffff');
  });

  it('無法辨識的顏色維持白字', () => {
    expect(readableTextColor('red')).toBe('#ffffff');
  });
});

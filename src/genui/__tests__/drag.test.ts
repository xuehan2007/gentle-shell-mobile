import { canvasDelta, dragTo, GRID, snap } from '../ui/drag';

describe('snap', () => {
  it('rounds to the desktop grid of 20', () => {
    expect(GRID).toBe(20);
    expect([0, 9, 10, 11, 29, 30, -9, -11].map((v) => snap(v))).toEqual([0, 0, 20, 20, 20, 40, -0, -20]);
  });

  it('takes another grid', () => {
    expect(snap(13, 5)).toBe(15);
  });
});

describe('canvasDelta', () => {
  it('divides the finger’s move by the zoom', () => {
    expect(canvasDelta(40, -20, 2)).toEqual({ dx: 20, dy: -10 });
    expect(canvasDelta(10, 10, 0.5)).toEqual({ dx: 20, dy: 20 });
  });

  it('treats a missing or broken scale as 1', () => {
    expect(canvasDelta(10, 5, 0)).toEqual({ dx: 10, dy: 5 });
    expect(canvasDelta(10, 5, Number.NaN)).toEqual({ dx: 10, dy: 5 });
  });
});

describe('dragTo', () => {
  it('is the start plus the delta, snapped (pointer.rs Change::Move)', () => {
    expect(dragTo({ x: 100, y: 40 }, { dx: 27, dy: -12 })).toEqual({ x: 120, y: 20 });
  });

  it('does not snap with grid 0', () => {
    expect(dragTo({ x: 100, y: 40 }, { dx: 27, dy: -12 }, 0)).toEqual({ x: 127, y: 28 });
  });
});

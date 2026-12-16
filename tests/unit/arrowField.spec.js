import { test, expect } from "@playwright/test";
import {
  arrowLegend,
  nativeSpacing,
  resolveArrowOptions,
  speedClass,
  thinField,
} from "../../plugins/core/layertypes/Velocity/arrowField.js";

/**
 * arrowField unit tests — the `arrows` Velocity kind shows an average of the
 * data, so what it averages and how it classes speed decide what a user reads.
 */

const grid = (n, d, u = 1, v = 0) => {
  const out = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) out.push({ x: i * d, y: j * d, u, v });
  return out;
};

test.describe("thinField", () => {
  test("merges coincident vectors into their vector mean", () => {
    const out = thinField(
      [
        { x: 0, y: 0, u: 4, v: 0 },
        { x: 0, y: 0, u: 0, v: 4 },
        { x: 10, y: 0, u: 1, v: 0 },
      ],
      10,
      5
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ u: 2, v: 2, n: 2 });
    expect(out[0].speed).toBeCloseTo(Math.hypot(2, 2));
  });

  test("a grid thins to an even grid, by whole steps of its own spacing", () => {
    const out = thinField(grid(6, 10), 10, 15);
    expect(out).toHaveLength(9);
    expect([...new Set(out.map((p) => p.x))].sort((a, b) => a - b)).toEqual([
      5, 25, 45,
    ]);
    expect(out.every((p) => p.n === 4)).toBe(true);
  });

  test("keeps every position when they are already far enough apart", () => {
    expect(thinField(grid(4, 10), 10, 10)).toHaveLength(16);
  });

  test("handles no data", () => {
    expect(thinField([], 0, 10)).toEqual([]);
    expect(nativeSpacing([])).toBe(0);
  });
});

test("nativeSpacing ignores coincident points", () => {
  expect(nativeSpacing([...grid(5, 10), ...grid(5, 10)])).toBeCloseTo(10);
});

test.describe("speed classes", () => {
  const o = resolveArrowOptions({ units: "km/day", calmVelocity: 1 });

  test("boundaries belong to the faster class and the ends clamp", () => {
    expect([0, 2.99, 3, 15, 99].map((s) => speedClass(s, o))).toEqual([
      0, 0, 1, 5, 5,
    ]);
  });

  test("the legend names the same classes, fastest first", () => {
    const legend = arrowLegend(o);
    expect(legend.map((e) => e.value)).toEqual([
      "15+ km/day",
      "12 – 15 km/day",
      "9 – 12 km/day",
      "6 – 9 km/day",
      "3 – 6 km/day",
      "0 – 3 km/day",
      "Under 1 km/day (dot)",
    ]);
    expect(legend[0].color).toBe(o.colors[speedClass(20, o)]);
  });

  test("blank configured fields fall back to defaults", () => {
    const blank = resolveArrowOptions({ spacing: "", maxVelocity: null });
    expect(blank.spacing).toBe(28);
    expect(blank.maxVelocity).toBe(15);
  });

  test("color scale accepts a list or a colormap name", () => {
    expect(
      resolveArrowOptions({ colorScale: "#000, #fff", classes: 2 }).colors
    ).toEqual(["#000", "#fff"]);
    const maps = { Greys: { colors: [[0, 0, 0], [1, 1, 1]] } };
    expect(
      resolveArrowOptions({ colorScale: "greys_r", classes: 2 }, maps).colors
    ).toEqual(["rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
  });
});

import { describe, expect, it } from "vitest";
import { clampSpeed, clampWaitTime, formatTime } from "./utils";

describe("formatTime", () => {
  it("formats zero as 00:00.000", () => {
    expect(formatTime(0)).toBe("00:00.000");
  });

  it("formats 75.5 s as 01:15.500", () => {
    expect(formatTime(75.5)).toBe("01:15.500");
  });

  it("pads single-digit seconds", () => {
    expect(formatTime(5)).toBe("00:05.000");
  });

  it("keeps milliseconds below one second", () => {
    expect(formatTime(61.234)).toBe("01:01.234");
  });

  it("expresses one hour and more as minutes without an hours unit", () => {
    expect(formatTime(3661.5)).toBe("61:01.500");
  });
});

describe("clampSpeed", () => {
  it("keeps values inside the range unchanged", () => {
    expect(clampSpeed(1)).toBe(1);
    expect(clampSpeed(0.5)).toBe(0.5);
    expect(clampSpeed(2)).toBe(2);
    expect(clampSpeed(1.37)).toBe(1.37);
  });

  it("clamps values below 0.5 to 0.5", () => {
    expect(clampSpeed(0.1)).toBe(0.5);
  });

  it("clamps values above 2 to 2", () => {
    expect(clampSpeed(5)).toBe(2);
  });
});

describe("clampWaitTime", () => {
  it("keeps values inside the range unchanged", () => {
    expect(clampWaitTime(0)).toBe(0);
    expect(clampWaitTime(3)).toBe(3);
    expect(clampWaitTime(4.7)).toBe(4.7);
    expect(clampWaitTime(10)).toBe(10);
  });

  it("clamps negative values to 0", () => {
    expect(clampWaitTime(-3)).toBe(0);
  });

  it("clamps values above 10 to 10", () => {
    expect(clampWaitTime(20)).toBe(10);
  });
});

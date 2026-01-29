import type { WeeklyRecord, WeekType } from "./types";

export const normalizeHeader = (value: string) => value.trim().toLowerCase();

export const pad2 = (value: number) => String(value).padStart(2, "0");

export const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const normalized = String(value).replace(/,/g, "").trim();
  if (normalized === "") return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
};

export const toInt = (value: unknown): number | null => {
  const num = toNumber(value);
  if (num === null) return null;
  const intValue = Math.trunc(num);
  return Number.isFinite(intValue) ? intValue : null;
};

export const compareRecords = (a: WeeklyRecord, b: WeeklyRecord) => {
  if (a.year !== b.year) return a.year - b.year;
  if (a.weekType !== b.weekType) {
    return a.weekType === "month" ? -1 : 1;
  }
  if (a.weekType === "month" && b.weekType === "month") {
    if (a.month !== b.month) return a.month - b.month;
  }
  return a.week - b.week;
};

export const makeWeekKey = (
  year: number,
  month: number,
  week: number,
  weekType: WeekType
) => {
  if (weekType === "month") {
    return `${year}-${pad2(month)}-W${week}`;
  }
  return `${year}-W${week}`;
};

export const pickWeekTypeLabel = (
  monthCount: number,
  yearCount: number
): "month-week" | "year-week" | "mixed" => {
  if (monthCount > 0 && yearCount > 0) return "mixed";
  if (monthCount > 0) return "month-week";
  return "year-week";
};

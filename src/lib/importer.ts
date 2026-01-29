import Papa from "papaparse";
import type {
  ColumnMapping,
  ImportSummary,
  ParsedCsv,
  PendingImport,
  WeekType,
  WeeklyRecord,
} from "./types";
import { makeWeekKey, normalizeHeader, pickWeekTypeLabel, toInt, toNumber } from "./utils";

const REQUIRED_FIELDS: Array<keyof ColumnMapping> = [
  "year",
  "month",
  "week",
  "sessions",
  "conversions",
];

const CANDIDATES: Record<keyof ColumnMapping, string[]> = {
  year: ["year", "年"],
  month: ["month", "月"],
  week: ["week", "週"],
  sessions: ["sessions", "session", "セッション"],
  conversions: ["conversions", "conversion", "cv", "コンバージョン"],
  week_type: ["week_type", "week type", "weektype", "週タイプ", "週種別"],
};

export const parseCsvText = (text: string): ParsedCsv => {
  const result = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
  });
  return {
    headers: result.meta.fields ?? [],
    rows: result.data ?? [],
  };
};

export const autoMapColumns = (headers: string[]): ColumnMapping => {
  const normalized = headers.reduce<Record<string, string>>((acc, header) => {
    acc[normalizeHeader(header)] = header;
    return acc;
  }, {});

  const mapping: ColumnMapping = {};
  (Object.keys(CANDIDATES) as Array<keyof ColumnMapping>).forEach((key) => {
    const candidates = CANDIDATES[key];
    const match = candidates.find((candidate) => normalized[normalizeHeader(candidate)]);
    if (match) {
      mapping[key] = normalized[normalizeHeader(match)];
    }
  });
  return mapping;
};

export const isMappingComplete = (mapping: ColumnMapping) =>
  REQUIRED_FIELDS.every((key) => Boolean(mapping[key]));

const normalizeWeekType = (value: unknown): WeekType | null => {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim().toLowerCase();
  if (!raw) return null;
  if (raw.startsWith("y") || raw.includes("year")) return "year";
  if (raw.startsWith("m") || raw.includes("month")) return "month";
  return null;
};

const inferWeekType = (
  row: Record<string, string>,
  mapping: ColumnMapping,
  weekValue: number
): WeekType => {
  if (mapping.week_type) {
    const normalized = normalizeWeekType(row[mapping.week_type]);
    if (normalized) return normalized;
  }
  return weekValue <= 5 ? "month" : "year";
};

export const buildImportSummary = (
  fileId: string,
  fileName: string,
  importedAt: string,
  totalRows: number,
  importedRows: number,
  missingCount: number,
  duplicateCount: number,
  invalidNumericCount: number,
  weekTypeStats: { month: number; year: number },
  weekKeyMin?: string,
  weekKeyMax?: string,
  weekTypeSource: "column" | "heuristic" = "heuristic"
): ImportSummary => ({
  fileId,
  fileName,
  importedAt,
  totalRows,
  importedRows,
  missingCount,
  duplicateCount,
  invalidNumericCount,
  weekTypeStats,
  weekKeyMin,
  weekKeyMax,
  inferredWeekKeyMode: pickWeekTypeLabel(weekTypeStats.month, weekTypeStats.year),
  inferredWeekTypeSource: weekTypeSource,
});

export const importParsedRows = (
  rows: Record<string, string>[],
  mapping: ColumnMapping,
  existingRecords: Record<string, WeeklyRecord>,
  fileId: string,
  fileName: string
) => {
  const records = { ...existingRecords };
  const totalRows = rows.length;
  const seenKeys = new Set<string>();
  const weekTypeStats = { month: 0, year: 0 };
  const imported: WeeklyRecord[] = [];

  let missingCount = 0;
  let duplicateCount = 0;
  let invalidNumericCount = 0;

  const mappedHeaders = new Set(
    Object.values(mapping).filter((value): value is string => Boolean(value))
  );

  for (const row of rows) {
    const yearValue = mapping.year ? toInt(row[mapping.year]) : null;
    const monthValue = mapping.month ? toInt(row[mapping.month]) : null;
    const weekValue = mapping.week ? toInt(row[mapping.week]) : null;

    if (yearValue === null || monthValue === null || weekValue === null) {
      missingCount += 1;
      continue;
    }

    const weekType = inferWeekType(row, mapping, weekValue);
    const weekKey = makeWeekKey(yearValue, monthValue, weekValue, weekType);

    const sessionsRaw = mapping.sessions ? toNumber(row[mapping.sessions]) : null;
    const conversionsRaw = mapping.conversions
      ? toNumber(row[mapping.conversions])
      : null;

    const sessions = sessionsRaw ?? 0;
    const conversions = conversionsRaw ?? 0;

    if (sessionsRaw === null) invalidNumericCount += 1;
    if (conversionsRaw === null) invalidNumericCount += 1;

    const metrics: Record<string, number> = {};
    for (const key of Object.keys(row)) {
      if (mappedHeaders.has(key)) continue;
      const value = toNumber(row[key]);
      if (value !== null) metrics[key] = value;
    }

    const record: WeeklyRecord = {
      weekKey,
      year: yearValue,
      month: monthValue,
      week: weekValue,
      weekType,
      sessions,
      conversions,
      metrics: Object.keys(metrics).length ? metrics : undefined,
    };

    if (records[weekKey] || seenKeys.has(weekKey)) {
      duplicateCount += 1;
    }

    records[weekKey] = record;
    seenKeys.add(weekKey);
    imported.push(record);
    weekTypeStats[weekType] += 1;
  }

  const importedRows = imported.length;
  let weekKeyMin: string | undefined;
  let weekKeyMax: string | undefined;

  if (imported.length > 0) {
    imported.sort((a, b) => {
      if (a.year !== b.year) return a.year - b.year;
      if (a.weekType !== b.weekType) return a.weekType === "month" ? -1 : 1;
      if (a.weekType === "month" && b.weekType === "month") {
        if (a.month !== b.month) return a.month - b.month;
      }
      return a.week - b.week;
    });
    weekKeyMin = imported[0].weekKey;
    weekKeyMax = imported[imported.length - 1].weekKey;
  }

  const weekTypeSource = mapping.week_type ? "column" : "heuristic";

  const summary = buildImportSummary(
    fileId,
    fileName,
    new Date().toISOString(),
    totalRows,
    importedRows,
    missingCount,
    duplicateCount,
    invalidNumericCount,
    weekTypeStats,
    weekKeyMin,
    weekKeyMax,
    weekTypeSource
  );

  return { records, summary };
};

export const preparePendingImport = (
  fileId: string,
  fileName: string,
  csvText: string
): PendingImport => {
  const parsed = parseCsvText(csvText);
  return {
    id: fileId,
    fileName,
    csvText,
    headers: parsed.headers,
    previewRows: parsed.rows.slice(0, 10),
    autoMapping: autoMapColumns(parsed.headers),
    mode: "new",
  };
};

export type WeekType = "month" | "year";

export type MetricKey = "sessions" | "conversions" | "cvr";

export type ColumnKey =
  | "year"
  | "month"
  | "week"
  | "sessions"
  | "conversions"
  | "week_type";

export type ColumnMapping = Partial<Record<ColumnKey, string>>;

export interface WeeklyRecord {
  weekKey: string;
  year: number;
  month: number;
  week: number;
  weekType: WeekType;
  sessions: number;
  conversions: number;
  metrics?: Record<string, number>;
}

export interface ImportSummary {
  fileId: string;
  fileName: string;
  importedAt: string;
  totalRows: number;
  importedRows: number;
  missingCount: number;
  duplicateCount: number;
  invalidNumericCount: number;
  weekTypeStats: { month: number; year: number };
  weekKeyMin?: string;
  weekKeyMax?: string;
  inferredWeekKeyMode: "month-week" | "year-week" | "mixed";
  inferredWeekTypeSource: "column" | "heuristic";
}

export interface StoredFile {
  id: string;
  name: string;
  importedAt: string;
  csvText: string;
  mapping?: ColumnMapping;
  summary?: ImportSummary;
}

export interface StoreData {
  records: Record<string, WeeklyRecord>;
  files: StoredFile[];
  lastImport?: ImportSummary;
}

export interface PendingImport {
  id: string;
  fileName: string;
  csvText: string;
  headers: string[];
  previewRows: Record<string, string>[];
  autoMapping: ColumnMapping;
  mode: "new" | "edit";
}

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
}

import type { StoreData } from "./types";

const STORAGE_KEY = "ga4-weekly-dashboard-v1";

export const loadStore = (): StoreData => {
  if (typeof window === "undefined") return { records: {}, files: [] };
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return { records: {}, files: [] };
  try {
    const parsed = JSON.parse(raw) as StoreData;
    return {
      records: parsed.records ?? {},
      files: parsed.files ?? [],
      lastImport: parsed.lastImport,
    };
  } catch {
    return { records: {}, files: [] };
  }
};

export const saveStore = (store: StoreData) => {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
};

export const clearStore = () => {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(STORAGE_KEY);
};

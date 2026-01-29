import { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  ColumnMapping,
  MetricKey,
  PendingImport,
  StoreData,
  StoredFile,
  WeeklyRecord,
} from "./lib/types";
import {
  autoMapColumns,
  importParsedRows,
  isMappingComplete,
  parseCsvText,
} from "./lib/importer";
import { clearStore, loadStore, saveStore } from "./lib/storage";
import { compareRecords, pad2 } from "./lib/utils";

const numberFormatter = new Intl.NumberFormat("ja-JP");

const formatNumber = (value: number) => numberFormatter.format(value);

const formatPercent = (value: number | null) => {
  if (value === null || Number.isNaN(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
};

const createId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `file_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const getWeekKeyForLastYear = (record: WeeklyRecord) => {
  const prevYear = record.year - 1;
  if (record.weekType === "month") {
    return `${prevYear}-${pad2(record.month)}-W${record.week}`;
  }
  return `${prevYear}-W${record.week}`;
};

const sum = (records: WeeklyRecord[], key: keyof WeeklyRecord) =>
  records.reduce((acc, record) => acc + (record[key] as number), 0);

const computeCvr = (sessions: number, conversions: number) =>
  sessions === 0 ? 0 : conversions / sessions;

const buildPendingFromFile = (file: StoredFile): PendingImport => {
  const parsed = parseCsvText(file.csvText);
  const autoMapping = file.mapping ?? autoMapColumns(parsed.headers);
  return {
    id: file.id,
    fileName: file.name,
    csvText: file.csvText,
    headers: parsed.headers,
    previewRows: parsed.rows.slice(0, 10),
    autoMapping,
    mode: "edit",
  };
};

const rebuildFromFiles = (
  files: StoredFile[],
  opts: { refreshTimestamps?: boolean; refreshFileId?: string } = {}
) => {
  let records: Record<string, WeeklyRecord> = {};
  const pending: PendingImport[] = [];
  let lastImport: StoreData["lastImport"];

  const updatedFiles = files.map((file) => {
    const parsed = parseCsvText(file.csvText);
    const mapping = file.mapping ?? autoMapColumns(parsed.headers);
    if (!isMappingComplete(mapping)) {
      pending.push({
        id: file.id,
        fileName: file.name,
        csvText: file.csvText,
        headers: parsed.headers,
        previewRows: parsed.rows.slice(0, 10),
        autoMapping: mapping,
        mode: "edit",
      });
      return file;
    }
    const result = importParsedRows(
      parsed.rows,
      mapping,
      records,
      file.id,
      file.name
    );
    records = result.records;
    const shouldRefresh =
      opts.refreshTimestamps || opts.refreshFileId === file.id;
    const importedAt = shouldRefresh ? result.summary.importedAt : file.importedAt;
    const summary = { ...result.summary, importedAt };
    if (opts.refreshFileId) {
      if (file.id === opts.refreshFileId) {
        lastImport = summary;
      }
    } else {
      lastImport = summary;
    }
    return {
      ...file,
      mapping,
      importedAt,
      summary,
    };
  });

  return { records, updatedFiles, pending, lastImport };
};

const App = () => {
  const [store, setStore] = useState<StoreData>(() => loadStore());
  const [activeTab, setActiveTab] = useState<
    "dashboard" | "upload" | "mapping"
  >("dashboard");
  const [pendingImports, setPendingImports] = useState<PendingImport[]>([]);
  const [metric, setMetric] = useState<MetricKey>("sessions");
  const [filterMode, setFilterMode] = useState<
    "12w" | "26w" | "custom"
  >("12w");
  const [rangeStart, setRangeStart] = useState<string | null>(null);
  const [rangeEnd, setRangeEnd] = useState<string | null>(null);
  const [mappingDraft, setMappingDraft] = useState<ColumnMapping>({});
  const [mappingError, setMappingError] = useState<string>("");

  useEffect(() => {
    saveStore(store);
  }, [store]);

  const recordsSorted = useMemo(() => {
    return Object.values(store.records).sort(compareRecords);
  }, [store.records]);

  const weekKeys = useMemo(() => recordsSorted.map((rec) => rec.weekKey), [
    recordsSorted,
  ]);

  useEffect(() => {
    if (recordsSorted.length === 0) return;
    if (!rangeStart || !weekKeys.includes(rangeStart)) {
      setRangeStart(weekKeys[0]);
    }
    if (!rangeEnd || !weekKeys.includes(rangeEnd)) {
      setRangeEnd(weekKeys[weekKeys.length - 1]);
    }
  }, [recordsSorted, rangeStart, rangeEnd, weekKeys]);

  useEffect(() => {
    if (pendingImports.length > 0) {
      setActiveTab("mapping");
    }
  }, [pendingImports.length]);

  const currentPending = pendingImports[0];

  useEffect(() => {
    if (!currentPending) return;
    setMappingDraft(currentPending.autoMapping);
    setMappingError("");
  }, [currentPending?.id]);

  const filteredRecords = useMemo(() => {
    if (recordsSorted.length === 0) return [];
    if (filterMode === "12w") {
      return recordsSorted.slice(-12);
    }
    if (filterMode === "26w") {
      return recordsSorted.slice(-26);
    }
    if (!rangeStart || !rangeEnd) return recordsSorted;

    const startIndex = weekKeys.indexOf(rangeStart);
    const endIndex = weekKeys.indexOf(rangeEnd);
    if (startIndex === -1 || endIndex === -1) return recordsSorted;
    const [from, to] = startIndex <= endIndex
      ? [startIndex, endIndex]
      : [endIndex, startIndex];
    return recordsSorted.slice(from, to + 1);
  }, [recordsSorted, filterMode, rangeStart, rangeEnd, weekKeys]);

  const periodLabel = useMemo(() => {
    if (filteredRecords.length === 0) return "データなし";
    const first = filteredRecords[0]?.weekKey;
    const last = filteredRecords[filteredRecords.length - 1]?.weekKey;
    if (!first || !last) return "データなし";
    return `${first} - ${last}`;
  }, [filteredRecords]);

  const totals = useMemo(() => {
    const sessions = sum(filteredRecords, "sessions");
    const conversions = sum(filteredRecords, "conversions");
    return {
      sessions,
      conversions,
      cvr: computeCvr(sessions, conversions),
    };
  }, [filteredRecords]);

  const latest = filteredRecords[filteredRecords.length - 1];
  const previous = filteredRecords[filteredRecords.length - 2];
  const latestYearKey = latest ? getWeekKeyForLastYear(latest) : null;
  const latestYearRecord = latestYearKey
    ? store.records[latestYearKey]
    : undefined;

  const computeDelta = (current: number | null, base: number | null) => {
    if (current === null || base === null || base === 0) return null;
    return (current - base) / base;
  };

  const latestSessions = latest?.sessions ?? null;
  const previousSessions = previous?.sessions ?? null;
  const latestConversions = latest?.conversions ?? null;
  const previousConversions = previous?.conversions ?? null;
  const latestCvr = latest
    ? computeCvr(latest.sessions, latest.conversions)
    : null;
  const previousCvr = previous
    ? computeCvr(previous.sessions, previous.conversions)
    : null;

  const latestYearSessions = latestYearRecord?.sessions ?? null;
  const latestYearConversions = latestYearRecord?.conversions ?? null;
  const latestYearCvr = latestYearRecord
    ? computeCvr(latestYearRecord.sessions, latestYearRecord.conversions)
    : null;

  const chartData = filteredRecords.map((record) => ({
    weekKey: record.weekKey,
    sessions: record.sessions,
    conversions: record.conversions,
    cvr: computeCvr(record.sessions, record.conversions),
  }));

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    let nextStore: StoreData = { ...store };
    const pending: PendingImport[] = [];

    for (const file of Array.from(fileList)) {
      const csvText = await file.text();
      const fileId = createId();
      const parsed = parseCsvText(csvText);
      const mapping = autoMapColumns(parsed.headers);

      if (!isMappingComplete(mapping)) {
        pending.push({
          id: fileId,
          fileName: file.name,
          csvText,
          headers: parsed.headers,
          previewRows: parsed.rows.slice(0, 10),
          autoMapping: mapping,
          mode: "new",
        });
        continue;
      }

      const result = importParsedRows(
        parsed.rows,
        mapping,
        nextStore.records,
        fileId,
        file.name
      );

      const fileEntry: StoredFile = {
        id: fileId,
        name: file.name,
        importedAt: result.summary.importedAt,
        csvText,
        mapping,
        summary: result.summary,
      };

      nextStore = {
        ...nextStore,
        records: result.records,
        files: [...nextStore.files, fileEntry],
        lastImport: result.summary,
      };
    }

    setStore(nextStore);
    if (pending.length > 0) {
      setPendingImports((prev) => [...prev, ...pending]);
    }
  };

  const handleClearAll = () => {
    clearStore();
    setStore({ records: {}, files: [] });
    setPendingImports([]);
    setActiveTab("upload");
  };

  const handleDeleteFile = (fileId: string) => {
    const remaining = store.files.filter((file) => file.id !== fileId);
    const rebuilt = rebuildFromFiles(remaining, { refreshTimestamps: false });
    setStore({
      records: rebuilt.records,
      files: rebuilt.updatedFiles,
      lastImport: rebuilt.lastImport,
    });
    setPendingImports(rebuilt.pending);
  };

  const handleReimportAll = () => {
    const rebuilt = rebuildFromFiles(store.files, { refreshTimestamps: true });
    setStore({
      records: rebuilt.records,
      files: rebuilt.updatedFiles,
      lastImport: rebuilt.lastImport,
    });
    setPendingImports(rebuilt.pending);
  };

  const handleReimportFile = (fileId: string) => {
    const rebuilt = rebuildFromFiles(store.files, { refreshFileId: fileId });
    setStore({
      records: rebuilt.records,
      files: rebuilt.updatedFiles,
      lastImport: rebuilt.lastImport,
    });
    setPendingImports(rebuilt.pending);
  };

  const handleOpenMapping = (fileId: string) => {
    const file = store.files.find((entry) => entry.id === fileId);
    if (!file) return;
    const pending = buildPendingFromFile(file);
    setPendingImports((prev) => [pending, ...prev]);
    setActiveTab("mapping");
  };

  const handleSaveMapping = () => {
    if (!currentPending) return;
    if (!isMappingComplete(mappingDraft)) {
      setMappingError("year / month / week / sessions / conversions を選択してください。");
      return;
    }

    if (currentPending.mode === "new") {
      const parsed = parseCsvText(currentPending.csvText);
      setStore((prev) => {
        const result = importParsedRows(
          parsed.rows,
          mappingDraft,
          prev.records,
          currentPending.id,
          currentPending.fileName
        );
        const fileEntry: StoredFile = {
          id: currentPending.id,
          name: currentPending.fileName,
          importedAt: result.summary.importedAt,
          csvText: currentPending.csvText,
          mapping: mappingDraft,
          summary: result.summary,
        };
        return {
          ...prev,
          records: result.records,
          files: [...prev.files, fileEntry],
          lastImport: result.summary,
        };
      });
      setPendingImports((prev) => prev.slice(1));
    } else {
      const updatedFiles = store.files.map((file) =>
        file.id === currentPending.id
          ? { ...file, mapping: mappingDraft }
          : file
      );
      const rebuilt = rebuildFromFiles(updatedFiles, { refreshTimestamps: true });
      setStore({
        records: rebuilt.records,
        files: rebuilt.updatedFiles,
        lastImport: rebuilt.lastImport,
      });
      setPendingImports((prev) => [
        ...rebuilt.pending,
        ...prev.slice(1),
      ]);
    }
  };

  const handleDismissMapping = () => {
    setPendingImports((prev) => prev.slice(1));
  };

  const dataSummary = useMemo(() => {
    if (recordsSorted.length === 0) {
      return {
        count: 0,
        range: "—",
      };
    }
    return {
      count: recordsSorted.length,
      range: `${recordsSorted[0].weekKey} - ${
        recordsSorted[recordsSorted.length - 1].weekKey
      }`,
    };
  }, [recordsSorted]);

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <p className="eyebrow">GA4 Weekly Monitor</p>
          <h1>週次CSVダッシュボード</h1>
          <p className="subtle">
            CSVを重ねてアップロードし、Sessions / CV / CVR を即モニタリング。
          </p>
        </div>
        <div className="header-actions">
          <span className="status-pill">
            保管件数 {formatNumber(store.files.length)} 件
          </span>
          <span className="status-pill">
            週データ {formatNumber(dataSummary.count)} 週
          </span>
        </div>
      </header>

      <nav className="tabs">
        <button
          className={activeTab === "dashboard" ? "active" : ""}
          onClick={() => setActiveTab("dashboard")}
        >
          Dashboard
        </button>
        <button
          className={activeTab === "upload" ? "active" : ""}
          onClick={() => setActiveTab("upload")}
        >
          Upload / Data
        </button>
        <button
          className={activeTab === "mapping" ? "active" : ""}
          onClick={() => setActiveTab("mapping")}
        >
          Column Mapping
          {pendingImports.length > 0 && (
            <span className="tab-badge">{pendingImports.length}</span>
          )}
        </button>
      </nav>

      <main className="content">
        {activeTab === "dashboard" && (
          <section className="dashboard">
            <div className="panel">
              <div className="panel-header">
                <div>
                  <h2>KPI Overview</h2>
                  <p className="subtle">期間: {periodLabel}</p>
                </div>
                <div className="filter-group">
                  <button
                    className={filterMode === "12w" ? "active" : ""}
                    onClick={() => setFilterMode("12w")}
                  >
                    過去12週
                  </button>
                  <button
                    className={filterMode === "26w" ? "active" : ""}
                    onClick={() => setFilterMode("26w")}
                  >
                    過去26週
                  </button>
                  <button
                    className={filterMode === "custom" ? "active" : ""}
                    onClick={() => setFilterMode("custom")}
                  >
                    任意
                  </button>
                  {filterMode === "custom" && (
                    <div className="range-select">
                      <select
                        value={rangeStart ?? ""}
                        onChange={(event) => setRangeStart(event.target.value)}
                      >
                        {weekKeys.map((key) => (
                          <option key={`start-${key}`} value={key}>
                            {key}
                          </option>
                        ))}
                      </select>
                      <span className="subtle">to</span>
                      <select
                        value={rangeEnd ?? ""}
                        onChange={(event) => setRangeEnd(event.target.value)}
                      >
                        {weekKeys.map((key) => (
                          <option key={`end-${key}`} value={key}>
                            {key}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </div>

              <div className="kpi-grid">
                <div className="kpi-card">
                  <p className="kpi-label">Sessions</p>
                  <h3>{formatNumber(totals.sessions)}</h3>
                  <div className="kpi-deltas">
                    <span>
                      前週比 {formatPercent(computeDelta(latestSessions, previousSessions))}
                    </span>
                    <span>
                      前年同週比{" "}
                      {formatPercent(
                        computeDelta(latestSessions, latestYearSessions)
                      )}
                    </span>
                  </div>
                </div>
                <div className="kpi-card">
                  <p className="kpi-label">CV</p>
                  <h3>{formatNumber(totals.conversions)}</h3>
                  <div className="kpi-deltas">
                    <span>
                      前週比 {formatPercent(computeDelta(latestConversions, previousConversions))}
                    </span>
                    <span>
                      前年同週比{" "}
                      {formatPercent(
                        computeDelta(latestConversions, latestYearConversions)
                      )}
                    </span>
                  </div>
                </div>
                <div className="kpi-card">
                  <p className="kpi-label">CVR</p>
                  <h3>{formatPercent(totals.cvr)}</h3>
                  <div className="kpi-deltas">
                    <span>
                      前週比 {formatPercent(computeDelta(latestCvr, previousCvr))}
                    </span>
                    <span>
                      前年同週比 {formatPercent(computeDelta(latestCvr, latestYearCvr))}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="panel">
              <div className="panel-header">
                <div>
                  <h2>Trend</h2>
                  <p className="subtle">Sessions / CV / CVR の推移</p>
                </div>
                <div className="metric-toggle">
                  <button
                    className={metric === "sessions" ? "active" : ""}
                    onClick={() => setMetric("sessions")}
                  >
                    Sessions
                  </button>
                  <button
                    className={metric === "conversions" ? "active" : ""}
                    onClick={() => setMetric("conversions")}
                  >
                    CV
                  </button>
                  <button
                    className={metric === "cvr" ? "active" : ""}
                    onClick={() => setMetric("cvr")}
                  >
                    CVR
                  </button>
                </div>
              </div>
              <div className="chart-area">
                {chartData.length === 0 ? (
                  <div className="empty">データがありません</div>
                ) : (
                  <ResponsiveContainer width="100%" height={320}>
                    <LineChart data={chartData} margin={{ top: 8, right: 24, left: 0, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="4 4" stroke="#e2ddd7" />
                      <XAxis dataKey="weekKey" tick={{ fontSize: 12 }} />
                      <YAxis
                        tickFormatter={(value) =>
                          metric === "cvr" ? `${(value * 100).toFixed(0)}%` : value
                        }
                      />
                      <Tooltip
                        formatter={(value: number) =>
                          metric === "cvr"
                            ? `${(value * 100).toFixed(2)}%`
                            : formatNumber(value)
                        }
                        labelFormatter={(label) => `週: ${label}`}
                      />
                      <Line
                        type="monotone"
                        dataKey={metric}
                        stroke="#ff6b3d"
                        strokeWidth={3}
                        dot={{ r: 3 }}
                        activeDot={{ r: 5 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="panel">
              <div className="panel-header">
                <div>
                  <h2>Weekly Table</h2>
                  <p className="subtle">year / month / week / sessions / conversions / cvr</p>
                </div>
                <span className="subtle">{filteredRecords.length} rows</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>year</th>
                      <th>month</th>
                      <th>week</th>
                      <th>sessions</th>
                      <th>conversions</th>
                      <th>cvr</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecords.map((record) => (
                      <tr key={record.weekKey}>
                        <td>{record.year}</td>
                        <td>{record.month}</td>
                        <td>{record.week}</td>
                        <td>{formatNumber(record.sessions)}</td>
                        <td>{formatNumber(record.conversions)}</td>
                        <td>{formatPercent(computeCvr(record.sessions, record.conversions))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filteredRecords.length === 0 && (
                  <div className="empty">アップロードがまだです</div>
                )}
              </div>
            </div>
          </section>
        )}

        {activeTab === "upload" && (
          <section className="upload">
            <div className="panel">
              <div className="panel-header">
                <div>
                  <h2>CSV Upload</h2>
                  <p className="subtle">複数ファイルを追加して週次データを統合</p>
                </div>
                <label className="file-button">
                  CSVを選択
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    multiple
                    onChange={(event) => handleFiles(event.target.files)}
                  />
                </label>
              </div>
              <div className="summary-grid">
                <div>
                  <p className="kpi-label">総週数</p>
                  <h3>{formatNumber(dataSummary.count)}</h3>
                  <p className="subtle">範囲: {dataSummary.range}</p>
                </div>
                <div>
                  <p className="kpi-label">直近取り込み</p>
                  {store.lastImport ? (
                    <>
                      <h3>{store.lastImport.fileName}</h3>
                      <p className="subtle">週数 {formatNumber(store.lastImport.importedRows)}</p>
                      <p className="subtle">
                        週キー {store.lastImport.weekKeyMin ?? "—"} - {store.lastImport.weekKeyMax ?? "—"}
                      </p>
                    </>
                  ) : (
                    <p className="subtle">まだ取り込みがありません</p>
                  )}
                </div>
                <div>
                  <p className="kpi-label">取り込みサマリー</p>
                  {store.lastImport ? (
                    <>
                      <p className="subtle">
                        欠損/スキップ {formatNumber(store.lastImport.missingCount)} / 重複 {formatNumber(store.lastImport.duplicateCount)}
                      </p>
                      <p className="subtle">
                        数値補正 {formatNumber(store.lastImport.invalidNumericCount)} / 方式 {store.lastImport.inferredWeekKeyMode}
                      </p>
                      <p className="subtle">
                        判定 {store.lastImport.inferredWeekTypeSource}
                      </p>
                    </>
                  ) : (
                    <p className="subtle">アップロード後に表示</p>
                  )}
                </div>
              </div>
              <div className="action-row">
                <button className="ghost" onClick={handleReimportAll}>
                  再インポート
                </button>
                <button className="danger" onClick={handleClearAll}>
                  全データ削除
                </button>
              </div>
            </div>

            <div className="panel">
              <div className="panel-header">
                <div>
                  <h2>アップロード済みファイル</h2>
                  <p className="subtle">ファイル単位の削除・再マッピング</p>
                </div>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>file</th>
                      <th>imported</th>
                      <th>weeks</th>
                      <th>range</th>
                      <th>mode</th>
                      <th>actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {store.files.map((file) => (
                      <tr key={file.id}>
                        <td>{file.name}</td>
                        <td>{new Date(file.importedAt).toLocaleString("ja-JP")}</td>
                        <td>{formatNumber(file.summary?.importedRows ?? 0)}</td>
                        <td>
                          {file.summary?.weekKeyMin ?? "—"} - {file.summary?.weekKeyMax ?? "—"}
                        </td>
                        <td>{file.summary?.inferredWeekKeyMode ?? "—"}</td>
                        <td className="row-actions">
                          <button className="ghost" onClick={() => handleOpenMapping(file.id)}>
                            マッピング
                          </button>
                          <button className="ghost" onClick={() => handleReimportFile(file.id)}>
                            再インポート
                          </button>
                          <button className="ghost" onClick={() => handleDeleteFile(file.id)}>
                            削除
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {store.files.length === 0 && (
                  <div className="empty">まだファイルがありません</div>
                )}
              </div>
            </div>
          </section>
        )}

        {activeTab === "mapping" && (
          <section className="mapping">
            <div className="panel">
              <div className="panel-header">
                <div>
                  <h2>Column Mapping</h2>
                  <p className="subtle">
                    ヘッダを自動検出できない場合、手動で列を指定してください。
                  </p>
                </div>
                {currentPending && (
                  <span className="status-pill">{currentPending.fileName}</span>
                )}
              </div>
              {!currentPending ? (
                <div className="empty">マッピング待ちのファイルはありません</div>
              ) : (
                <>
                  <div className="mapping-grid">
                    {[
                      { key: "year", label: "year (年)" },
                      { key: "month", label: "month (月)" },
                      { key: "week", label: "week (週番号)" },
                      { key: "sessions", label: "sessions" },
                      { key: "conversions", label: "conversions (CV)" },
                      { key: "week_type", label: "week_type (optional)" },
                    ].map((field) => (
                      <label key={field.key}>
                        <span>{field.label}</span>
                        <select
                          value={mappingDraft[field.key as keyof ColumnMapping] ?? ""}
                          onChange={(event) =>
                            setMappingDraft((prev) => ({
                              ...prev,
                              [field.key]: event.target.value || undefined,
                            }))
                          }
                        >
                          <option value="">未選択</option>
                          {currentPending.headers.map((header) => (
                            <option key={`${field.key}-${header}`} value={header}>
                              {header}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  {mappingError && <p className="error-text">{mappingError}</p>}
                  <div className="action-row">
                    <button className="ghost" onClick={handleDismissMapping}>
                      スキップ
                    </button>
                    <button onClick={handleSaveMapping}>保存して再解析</button>
                  </div>
                  <div className="preview">
                    <h3>Preview (先頭10行)</h3>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            {currentPending.headers.map((header) => (
                              <th key={`preview-${header}`}>{header}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {currentPending.previewRows.map((row, index) => (
                            <tr key={`row-${index}`}>
                              {currentPending.headers.map((header) => (
                                <td key={`cell-${index}-${header}`}>
                                  {row[header] ?? ""}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};

export default App;

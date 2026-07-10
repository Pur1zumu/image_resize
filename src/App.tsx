import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileImage,
  Gauge,
  LoaderCircle,
  Package,
  Play,
  Square,
  Trash2,
  UploadCloud,
  XCircle
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CompressionCancelledError, compressorClient } from "./lib/compressorClient";
import { downloadImage, downloadZip } from "./lib/downloads";
import { expandUploadFiles } from "./lib/files";
import { formatBytes, formatDuration, formatRatio } from "./lib/format";
import { UPLOAD_LIMITS } from "./lib/limits";
import { buildColorSteps, buildQualitySteps, cloneOptions, optionsKey } from "./lib/options";
import type {
  CompressionOptions,
  CompressionPreset,
  OutputFormat,
  QueueItem,
  QueueStatus,
  ResizeMode
} from "./types";
import { COMPRESSION_PRESETS, DEFAULT_OPTIONS } from "./types";

type PreviewMode = "before" | "after";

const statusCopy: Record<QueueStatus, string> = {
  queued: "待处理",
  processing: "处理中",
  done: "完成",
  aggressive: "强压缩",
  "over-budget": "超预算",
  stale: "需重跑",
  failed: "失败"
};

function App() {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [options, setOptions] = useState<CompressionOptions>(DEFAULT_OPTIONS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("before");
  const [isDragging, setIsDragging] = useState(false);
  const [skippedCount, setSkippedCount] = useState(0);
  const [isExpandingFiles, setIsExpandingFiles] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const [uploadIssues, setUploadIssues] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState("");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const itemsRef = useRef<QueueItem[]>([]);
  const batchIdRef = useRef(0);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(
    () => () => {
      batchIdRef.current += 1;
      compressorClient.cancelAll();
      revokeItemUrls(itemsRef.current);
    },
    []
  );

  const selected = useMemo(
    () => items.find((item) => item.id === selectedId) ?? items[0],
    [items, selectedId]
  );

  useEffect(() => {
    if (!selected?.outputUrl) {
      setPreviewMode("before");
    }
  }, [selected?.id, selected?.outputUrl]);

  const completedItems = items.filter((item) => isDownloadable(item, options));
  const hasArchiveSource = completedItems.some((item) => item.sourceKind === "zip" || item.sourceKind === "rar");
  const withinBudget = completedItems.filter((item) => item.status === "done" || item.status === "aggressive").length;
  const totalOutputBytes = completedItems.reduce((total, item) => total + (item.outputSize ?? 0), 0);
  const canCompress = items.some((item) => item.inputSize > 0) && !isProcessing && !isExpandingFiles;
  const controlsDisabled = isProcessing || isExpandingFiles;
  const bulkDownloadLabel = hasArchiveSource ? "下载压缩包" : "全部打包下载";
  const selectedIsStale = selected ? isStale(selected, options) : false;
  const selectedBudget = selected?.appliedOptions?.maxBytes ?? options.maxBytes;
  const previewDimensions = dimensionsForPreview(selected, previewMode);

  async function handleFiles(files: FileList | File[]) {
    if (!files.length || controlsDisabled) {
      return;
    }

    setIsExpandingFiles(true);
    setUploadIssues([]);
    setDownloadError(null);
    setAnnouncement("正在读取文件。");

    try {
      const availableSlots = Math.max(0, UPLOAD_LIMITS.queueItems - items.length);
      if (availableSlots === 0) {
        setUploadIssues([`队列最多容纳 ${UPLOAD_LIMITS.queueItems} 张图片。`]);
        setAnnouncement("队列已达到容量上限。");
        return;
      }

      const expanded = await expandUploadFiles(files, availableSlots);
      const acceptedCandidates = expanded.candidates.slice(0, availableSlots);
      const rejectedCandidates = expanded.candidates.slice(availableSlots);
      rejectedCandidates.forEach((candidate) => URL.revokeObjectURL(candidate.inputUrl));

      const queueItems: QueueItem[] = acceptedCandidates.map((candidate) => ({
        ...candidate,
        status: "queued"
      }));
      const queueLimitIssue = rejectedCandidates.length
        ? [`队列最多容纳 ${UPLOAD_LIMITS.queueItems} 张图片。`]
        : [];

      setItems((current) => [...current, ...queueItems]);
      setSkippedCount((current) => current + expanded.skipped + rejectedCandidates.length);
      setUploadIssues(Array.from(new Set([...expanded.issues, ...queueLimitIssue])));
      setSelectedId((current) => current ?? queueItems[0]?.id ?? null);
      setAnnouncement(`已加入 ${queueItems.length} 张图片，跳过 ${expanded.skipped + rejectedCandidates.length} 个文件。`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法读取这些文件。";
      setUploadIssues([message]);
      setAnnouncement(`文件读取失败：${message}`);
    } finally {
      setIsExpandingFiles(false);
    }
  }

  async function processAll() {
    if (!canCompress) {
      return;
    }

    const snapshot = items.filter((item) => item.inputSize > 0);
    const batchOptions = cloneOptions(options);
    const batchId = ++batchIdRef.current;
    let completedCount = 0;

    setIsProcessing(true);
    setDownloadError(null);
    setBatchProgress({ current: 0, total: snapshot.length });

    for (const [index, item] of snapshot.entries()) {
      if (batchIdRef.current !== batchId) {
        break;
      }

      if (item.outputUrl) {
        URL.revokeObjectURL(item.outputUrl);
      }

      setBatchProgress({ current: index + 1, total: snapshot.length });
      setAnnouncement(`正在处理第 ${index + 1} 张，共 ${snapshot.length} 张：${item.name}`);
      setItems((current) =>
        current.map((currentItem) =>
          currentItem.id === item.id
            ? {
                ...clearOutput(currentItem),
                status: "processing",
                error: undefined
              }
            : currentItem
        )
      );

      try {
        const buffer = await item.inputBlob.arrayBuffer();
        if (batchIdRef.current !== batchId) {
          break;
        }

        const result = await compressorClient.compress(item.name, buffer, batchOptions);
        if (batchIdRef.current !== batchId) {
          break;
        }

        const outputUrl = URL.createObjectURL(new Blob([result.outputBytes], { type: result.outputMime }));

        setItems((current) =>
          current.map((currentItem) =>
            currentItem.id === item.id
              ? {
                  ...currentItem,
                  status: result.outcome,
                  outputBytes: result.outputBytes,
                  outputName: result.outputName,
                  outputSize: result.outputSize,
                  outputMime: result.outputMime,
                  outputFormat: result.outputFormat,
                  outputUrl,
                  colors: result.colors,
                  quality: result.quality,
                  originalWidth: result.originalWidth,
                  originalHeight: result.originalHeight,
                  outputWidth: result.outputWidth,
                  outputHeight: result.outputHeight,
                  durationMs: result.durationMs,
                  appliedOptions: cloneOptions(batchOptions)
                }
              : currentItem
          )
        );
        completedCount += 1;
      } catch (error) {
        if (batchIdRef.current !== batchId || error instanceof CompressionCancelledError) {
          break;
        }

        setItems((current) =>
          current.map((currentItem) =>
            currentItem.id === item.id
              ? {
                  ...currentItem,
                  status: "failed",
                  error: error instanceof Error ? error.message : "压缩失败。"
                }
              : currentItem
          )
        );
      }
    }

    if (batchIdRef.current === batchId) {
      setIsProcessing(false);
      setBatchProgress({ current: 0, total: 0 });
      setPreviewMode(completedCount > 0 ? "after" : "before");
      setAnnouncement(`处理结束，成功生成 ${completedCount} 个输出。`);
    }
  }

  function cancelProcessing() {
    if (!isProcessing) {
      return;
    }

    batchIdRef.current += 1;
    compressorClient.cancelAll();
    setIsProcessing(false);
    setBatchProgress({ current: 0, total: 0 });
    setItems((current) =>
      current.map((item) =>
        item.status === "processing"
          ? { ...item, status: "queued", error: undefined }
          : item
      )
    );
    setAnnouncement("已取消当前压缩批次。");
  }

  function removeItem(id: string) {
    if (isProcessing) {
      return;
    }

    const removed = items.find((item) => item.id === id);
    revokeItemUrls(removed ? [removed] : []);
    const next = items.filter((item) => item.id !== id);
    setItems(next);
    setSelectedId((current) => (current === id ? next[0]?.id ?? null : current));
    setAnnouncement(`已移除 ${removed?.name ?? "文件"}。`);
  }

  function clearQueue() {
    if (isProcessing) {
      return;
    }

    revokeItemUrls(items);
    setItems([]);
    setSelectedId(null);
    setSkippedCount(0);
    setUploadIssues([]);
    setDownloadError(null);
    setAnnouncement("队列已清空。");
  }

  function updateOption<K extends keyof CompressionOptions>(key: K, value: CompressionOptions[K]) {
    setOptions((current) => ({ ...current, [key]: value }));
  }

  function resetOptions() {
    setOptions(cloneOptions(DEFAULT_OPTIONS));
  }

  function applyPreset(preset: CompressionPreset) {
    setOptions((current) => ({
      ...current,
      width: preset.width,
      height: preset.height,
      maxBytes: preset.maxBytes
    }));
  }

  async function handleBulkDownload() {
    if (completedItems.length === 0 || isDownloading) {
      return;
    }

    setIsDownloading(true);
    setDownloadError(null);
    try {
      await downloadZip(completedItems);
      setAnnouncement(`已打包 ${completedItems.length} 个输出。`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法生成下载压缩包。";
      setDownloadError(message);
      setAnnouncement(`下载失败：${message}`);
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[var(--app-bg)] pb-20 text-[var(--ink)] lg:pb-0">
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[rgba(244,246,240,0.92)] backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1540px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--ink)] bg-[var(--ink)] text-white">
              <Package size={18} strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-[15px] font-semibold">image_resize</h1>
              <p className="truncate text-xs text-[var(--muted)]">固定尺寸图片压缩工具</p>
            </div>
          </div>

          <div className="hidden items-center gap-2 md:flex">
            <StatusMetric label="目标" value={`${options.width}x${options.height} · ${formatLabel(options.outputFormat)}`} />
            <StatusMetric label="上限" value={`<= ${formatBytes(options.maxBytes)}`} />
            <StatusMetric label="队列" value={String(items.length)} />
          </div>

          <div className="hidden text-right text-xs text-[var(--muted)] sm:block">
            <span>本地处理，不上传服务器</span>
          </div>
        </div>
      </header>

      <main className="workspace-grid mx-auto grid max-w-[1540px] grid-cols-1 gap-4 px-4 py-4 sm:px-6 lg:grid-cols-[310px_minmax(0,1fr)]">
        <section className="panel p-4" aria-labelledby="settings-heading">
          <div
            className={`dropzone ${isDragging ? "dropzone-active" : ""} ${controlsDisabled ? "dropzone-disabled" : ""}`}
            onDragEnter={(event) => {
              event.preventDefault();
              if (!controlsDisabled) {
                setIsDragging(true);
              }
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setIsDragging(false);
              if (!controlsDisabled) {
                void handleFiles(event.dataTransfer.files);
              }
            }}
          >
            <input
              ref={fileInputRef}
              className="sr-only"
              type="file"
              tabIndex={-1}
              disabled={controlsDisabled}
              accept=".zip,.rar,image/*,.heic,.heif,.avif,.tif,.tiff,.bmp,.ico,.svg"
              multiple
              onChange={(event) => {
                if (event.target.files) {
                  void handleFiles(event.target.files);
                }
                event.currentTarget.value = "";
              }}
            />

            <div className="mx-auto grid size-11 place-items-center rounded-lg border border-[var(--line)] bg-white">
              <UploadCloud size={20} strokeWidth={1.8} />
            </div>
            <div className="mt-3 space-y-1">
              <p className="text-sm font-semibold">拖入图片或压缩包</p>
              <p className="mx-auto max-w-[22ch] text-xs leading-5 text-[var(--muted)]">
                支持单图、多图，或 ZIP / RAR。
              </p>
            </div>
            <button
              className="secondary-button mt-4"
              type="button"
              disabled={controlsDisabled}
              onClick={() => fileInputRef.current?.click()}
            >
              {isExpandingFiles ? <LoaderCircle className="animate-spin" size={17} /> : null}
              {isExpandingFiles ? "正在读取" : "选择文件"}
            </button>
            <p className="mt-3 text-xs text-[var(--muted)]">输入支持常见图片格式，输出默认 PNG。</p>
          </div>

          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="settings-heading" className="text-sm font-semibold">默认配置</h2>
              <button className="text-button" type="button" disabled={controlsDisabled} onClick={resetOptions}>
                重置
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {COMPRESSION_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  className={`preset-button ${isActivePreset(options, preset) ? "active" : ""}`}
                  type="button"
                  disabled={controlsDisabled}
                  aria-pressed={isActivePreset(options, preset)}
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-[var(--muted)]">输出格式</p>
              <div className="segmented" role="group" aria-label="输出格式">
                <button
                  type="button"
                  className={options.outputFormat === "png" ? "active" : ""}
                  disabled={controlsDisabled}
                  aria-pressed={options.outputFormat === "png"}
                  onClick={() => updateOption("outputFormat", "png")}
                >
                  PNG
                </button>
                <button
                  type="button"
                  className={options.outputFormat === "jpg" ? "active" : ""}
                  disabled={controlsDisabled}
                  aria-pressed={options.outputFormat === "jpg"}
                  onClick={() => updateOption("outputFormat", "jpg")}
                >
                  JPG
                </button>
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-[var(--muted)]">尺寸模式</p>
              <div className="segmented three" role="group" aria-label="尺寸调整模式">
                {(["cover", "contain", "stretch"] as ResizeMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={options.resizeMode === mode ? "active" : ""}
                    disabled={controlsDisabled}
                    aria-pressed={options.resizeMode === mode}
                    onClick={() => updateOption("resizeMode", mode)}
                  >
                    {resizeModeLabel(mode)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <NumberField
                label="宽度"
                value={options.width}
                min={1}
                max={UPLOAD_LIMITS.targetDimension}
                suffix="px"
                disabled={controlsDisabled}
                onChange={(value) => updateOption("width", value)}
              />
              <NumberField
                label="高度"
                value={options.height}
                min={1}
                max={UPLOAD_LIMITS.targetDimension}
                suffix="px"
                disabled={controlsDisabled}
                onChange={(value) => updateOption("height", value)}
              />
              <NumberField
                label="上限"
                value={Math.round(options.maxBytes / 1024)}
                min={1}
                max={Math.round(UPLOAD_LIMITS.inputFileBytes / 1024)}
                suffix="KB"
                disabled={controlsDisabled}
                onChange={(value) => updateOption("maxBytes", value * 1024)}
              />
              <NumberField
                label={options.outputFormat === "jpg" ? "质量" : "起始色数"}
                value={options.outputFormat === "jpg" ? options.qualitySteps[0] ?? 92 : options.colorSteps[0] ?? 128}
                min={options.outputFormat === "jpg" ? 1 : 2}
                max={options.outputFormat === "jpg" ? 100 : 256}
                suffix={options.outputFormat === "jpg" ? "q" : "色"}
                disabled={controlsDisabled}
                onChange={(value) => {
                  if (options.outputFormat === "jpg") {
                    updateOption("qualitySteps", buildQualitySteps(value));
                    return;
                  }

                  updateOption("colorSteps", buildColorSteps(value));
                }}
              />
            </div>
          </div>

          <div className="mt-5 hidden gap-2 lg:grid">
            <ActionButtons
              isProcessing={isProcessing}
              isExpanding={isExpandingFiles}
              isDownloading={isDownloading}
              canCompress={canCompress}
              completedCount={completedItems.length}
              progress={batchProgress}
              downloadLabel={bulkDownloadLabel}
              onProcess={() => void processAll()}
              onCancel={cancelProcessing}
              onDownload={() => void handleBulkDownload()}
            />
          </div>

          {skippedCount > 0 ? (
            <p className="mt-4 rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-xs text-[var(--muted)]" role="status">
              已跳过 {skippedCount} 个文件。
            </p>
          ) : null}

          {uploadIssues.length > 0 ? (
            <div className="mt-3 rounded-lg border border-[var(--danger-line)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]" role="alert">
              {uploadIssues.slice(0, 3).map((issue, index) => <p key={`${index}-${issue}`}>{issue}</p>)}
            </div>
          ) : null}

          {downloadError ? (
            <div className="mt-3 rounded-lg border border-[var(--danger-line)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]" role="alert">
              {downloadError}
            </div>
          ) : null}
        </section>

        <section className="panel min-w-0 overflow-hidden" aria-labelledby="queue-heading" aria-busy={isProcessing}>
          <div className="flex flex-col gap-3 border-b border-[var(--line)] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="queue-heading" className="text-base font-semibold">压缩队列</h2>
              <p className="mt-1 text-sm text-[var(--muted)]">
                按设置调整尺寸、量化颜色，并尽量压到字节上限以内。
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:min-w-[330px]">
              <QueueStat label="总数" value={String(items.length)} />
              <QueueStat label="达标" value={String(withinBudget)} />
              <QueueStat label="输出" value={formatBytes(totalOutputBytes)} />
            </div>
          </div>

          {items.length === 0 ? (
            <EmptyQueue />
          ) : (
            <div className="queue-scroll overflow-x-auto">
              <table className="queue-table">
                <thead>
                  <tr>
                    <th>文件</th>
                    <th>原始</th>
                    <th>输出</th>
                    <th>参数</th>
                    <th>状态</th>
                    <th aria-label="操作" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => {
                    const displayStatus = isStale(item, options) ? "stale" : item.status;
                    const downloadable = isDownloadable(item, options);

                    return (
                      <tr key={item.id} className={item.id === selected?.id ? "selected-row" : ""}>
                        <td>
                          <button
                            className="queue-select-button"
                            type="button"
                            aria-pressed={item.id === selected?.id}
                            onClick={() => setSelectedId(item.id)}
                          >
                            <div className="thumb checkerboard">
                              {item.inputUrl ? <img src={item.inputUrl} alt="" /> : <XCircle size={18} />}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium">{item.name}</p>
                              <p className="truncate text-xs text-[var(--muted)]">{item.sourcePath}</p>
                            </div>
                          </button>
                        </td>
                        <td data-label="原始" className="font-mono text-xs">
                          {formatBytes(item.inputSize)}
                        </td>
                        <td data-label="输出" className="font-mono text-xs">
                          {item.outputSize ? formatBytes(item.outputSize) : "-"}
                        </td>
                        <td data-label="参数" className="font-mono text-xs">{outputSetting(item)}</td>
                        <td data-label="状态">
                          <StatusPill status={displayStatus} />
                        </td>
                        <td data-label="操作">
                          <div className="flex justify-end gap-1">
                            <button
                              className="icon-button small"
                              type="button"
                              disabled={!downloadable || isProcessing}
                              title="下载输出"
                              aria-label={`下载 ${item.name} 的输出`}
                              onClick={() => downloadImage(item)}
                            >
                              <Download size={15} />
                            </button>
                            <button
                              className="icon-button small"
                              type="button"
                              disabled={controlsDisabled}
                              title="移除"
                              aria-label={`移除 ${item.name}`}
                              onClick={() => removeItem(item.id)}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {items.length > 0 ? (
            <div className="flex flex-col gap-2 border-t border-[var(--line)] p-3 text-xs text-[var(--muted)] sm:flex-row sm:items-center sm:justify-between">
              <span>处理只在当前浏览器标签页完成，不上传服务器。</span>
              <button className="text-button" type="button" disabled={controlsDisabled} onClick={clearQueue}>
                清空队列
              </button>
            </div>
          ) : null}
        </section>

        <aside className="inspector-panel panel min-w-0 p-4 lg:col-span-2" aria-labelledby="inspector-heading">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 id="inspector-heading" className="text-sm font-semibold">检查器</h2>
              <p className="mt-1 text-xs text-[var(--muted)]">预览当前文件和字节预算。</p>
            </div>
            <Eye size={17} className="text-[var(--muted)]" />
          </div>

          <div className="mt-4 rounded-lg border border-[var(--line)] bg-white p-3">
            <div className="segmented" role="tablist" aria-label="预览图片">
              <button
                type="button"
                role="tab"
                id="preview-before-tab"
                aria-controls="preview-panel"
                aria-selected={previewMode === "before"}
                className={previewMode === "before" ? "active" : ""}
                onClick={() => setPreviewMode("before")}
              >
                原图
              </button>
              <button
                type="button"
                role="tab"
                id="preview-after-tab"
                aria-controls="preview-panel"
                aria-selected={previewMode === "after"}
                className={previewMode === "after" ? "active" : ""}
                disabled={!selected?.outputUrl}
                onClick={() => setPreviewMode("after")}
              >
                {selectedIsStale ? "上次输出" : "输出"}
              </button>
            </div>

            <div
              id="preview-panel"
              className="preview-stage"
              role="tabpanel"
              aria-labelledby={previewMode === "after" ? "preview-after-tab" : "preview-before-tab"}
            >
              {selected?.inputUrl ? (
                <div className="pixel-frame checkerboard" style={previewDimensions}>
                  <img
                    src={previewMode === "after" && selected.outputUrl ? selected.outputUrl : selected.inputUrl}
                    alt={selected.name}
                  />
                </div>
              ) : (
                <div className="empty-preview">
                  <FileImage size={20} />
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-[var(--line)] bg-white p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Gauge size={16} />
                字节预算
              </div>
              <span className="font-mono text-xs text-[var(--muted)]">{formatBytes(selectedBudget)}</span>
            </div>
            <BudgetGauge outputSize={selected?.outputSize} maxBytes={selectedBudget} />
            {selectedIsStale ? (
              <p className="mt-3 text-xs font-medium text-[var(--warning)]">设置已更改，需要重新处理后才能下载。</p>
            ) : null}
          </div>

          <div className="metadata-list mt-4">
            <MetadataRow label="文件" value={selected?.name ?? "-"} />
            <MetadataRow
              label="输入"
              value={selected ? `${formatBytes(selected.inputSize)} · ${sourceLabel(selected)}` : "-"}
            />
            <MetadataRow label="输出格式" value={selected?.outputFormat ? formatLabel(selected.outputFormat) : formatLabel(options.outputFormat)} />
            <MetadataRow
              label="尺寸模式"
              value={resizeModeLabel(selected?.appliedOptions?.resizeMode ?? options.resizeMode)}
            />
            <MetadataRow
              label="原始像素"
              value={
                selected?.originalWidth && selected.originalHeight
                  ? `${selected.originalWidth}x${selected.originalHeight}`
                  : "-"
              }
            />
            <MetadataRow
              label="输出像素"
              value={
                selected?.outputWidth && selected.outputHeight ? `${selected.outputWidth}x${selected.outputHeight}` : "-"
              }
            />
            <MetadataRow label="节省" value={selected ? formatRatio(selected.inputSize, selected.outputSize) : "-"} />
            <MetadataRow label="耗时" value={formatDuration(selected?.durationMs)} />
          </div>

          {selected?.error ? (
            <div className="mt-4 rounded-lg border border-[var(--danger-line)] bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]" role="alert">
              {selected.error}
            </div>
          ) : null}
        </aside>
      </main>

      <div className="mobile-action-bar lg:hidden">
        <ActionButtons
          isProcessing={isProcessing}
          isExpanding={isExpandingFiles}
          isDownloading={isDownloading}
          canCompress={canCompress}
          completedCount={completedItems.length}
          progress={batchProgress}
          downloadLabel={bulkDownloadLabel}
          onProcess={() => void processAll()}
          onCancel={cancelProcessing}
          onDownload={() => void handleBulkDownload()}
        />
      </div>
    </div>
  );
}

function isActivePreset(options: CompressionOptions, preset: CompressionPreset): boolean {
  return options.width === preset.width && options.height === preset.height && options.maxBytes === preset.maxBytes;
}

function formatLabel(format: OutputFormat): string {
  return format === "jpg" ? "JPG" : "PNG";
}

function resizeModeLabel(mode: ResizeMode): string {
  if (mode === "contain") {
    return "完整适应";
  }

  if (mode === "stretch") {
    return "拉伸";
  }

  return "裁剪填充";
}

function isStale(item: QueueItem, options: CompressionOptions): boolean {
  if (!item.outputBytes) {
    return false;
  }

  return !item.appliedOptions || optionsKey(item.appliedOptions) !== optionsKey(options);
}

function isDownloadable(item: QueueItem, options: CompressionOptions): boolean {
  return Boolean(
    item.outputBytes &&
      item.outputName &&
      !isStale(item, options) &&
      (item.status === "done" || item.status === "aggressive" || item.status === "over-budget")
  );
}

function clearOutput(item: QueueItem): QueueItem {
  return {
    ...item,
    outputBytes: undefined,
    outputName: undefined,
    outputSize: undefined,
    outputMime: undefined,
    outputFormat: undefined,
    outputUrl: undefined,
    colors: undefined,
    quality: undefined,
    originalWidth: undefined,
    originalHeight: undefined,
    outputWidth: undefined,
    outputHeight: undefined,
    durationMs: undefined,
    appliedOptions: undefined
  };
}

function revokeItemUrls(items: QueueItem[]): void {
  for (const item of items) {
    if (item.inputUrl) {
      URL.revokeObjectURL(item.inputUrl);
    }
    if (item.outputUrl) {
      URL.revokeObjectURL(item.outputUrl);
    }
  }
}

function dimensionsForPreview(item: QueueItem | undefined, mode: PreviewMode) {
  const width = mode === "after" ? item?.outputWidth : item?.originalWidth;
  const height = mode === "after" ? item?.outputHeight : item?.originalHeight;

  return { aspectRatio: width && height ? `${width} / ${height}` : "1 / 1" };
}

function outputSetting(item: QueueItem): string {
  if (!item.outputBytes) {
    return "-";
  }

  if (item.outputFormat === "jpg") {
    return item.quality ? `q${item.quality}` : "JPG";
  }

  return item.colors ? `${item.colors}色` : "PNG";
}

function sourceLabel(item: QueueItem): string {
  if (item.sourceKind === "zip") {
    return "ZIP";
  }

  if (item.sourceKind === "rar") {
    return "RAR";
  }

  return item.inputMime.replace(/^image\//, "").toUpperCase();
}

function StatusMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[var(--line)] bg-white px-3 py-1.5">
      <span className="mr-2 text-xs text-[var(--muted)]">{label}</span>
      <span className="font-mono text-xs font-semibold">{value}</span>
    </div>
  );
}

function QueueStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--soft)] px-3 py-2">
      <p className="text-[11px] text-[var(--muted)]">{label}</p>
      <p className="mt-1 truncate font-mono text-sm font-semibold">{value}</p>
    </div>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  suffix,
  disabled,
  onChange
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  suffix: string;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="field-control">
        <input
          type="number"
          min={min}
          max={max}
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(Math.min(max, Math.max(min, Math.round(Number(event.target.value) || min))))}
        />
        <em>{suffix}</em>
      </div>
    </label>
  );
}

function StatusPill({ status }: { status: QueueStatus }) {
  const icon =
    status === "processing" ? (
      <LoaderCircle className="animate-spin" size={13} />
    ) : status === "failed" || status === "over-budget" || status === "stale" ? (
      <AlertTriangle size={13} />
    ) : status === "done" || status === "aggressive" ? (
      <CheckCircle2 size={13} />
    ) : (
      <FileImage size={13} />
    );

  return (
    <span className={`status-pill status-${status}`}>
      {icon}
      {statusCopy[status]}
    </span>
  );
}

function BudgetGauge({ outputSize, maxBytes }: { outputSize?: number; maxBytes: number }) {
  const percent = outputSize ? Math.round((outputSize / maxBytes) * 100) : 0;
  const fillPercent = Math.min(100, percent);
  const overBudget = Boolean(outputSize && outputSize > maxBytes);

  return (
    <div>
      <div
        className="gauge-track"
        role="meter"
        aria-label="输出字节预算"
        aria-valuemin={0}
        aria-valuemax={maxBytes}
        aria-valuenow={outputSize ?? 0}
      >
        <div className={overBudget ? "gauge-fill danger" : "gauge-fill"} style={{ width: `${fillPercent}%` }} />
      </div>
      <div className="mt-2 flex justify-between font-mono text-xs text-[var(--muted)]">
        <span>{outputSize ? formatBytes(outputSize) : "暂无输出"}</span>
        <span>{percent}%</span>
      </div>
    </div>
  );
}

function MetadataRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="metadata-row">
      <span className="text-xs text-[var(--muted)]">{label}</span>
      <span className="min-w-0 truncate text-right font-mono text-xs text-[var(--muted-strong)]">{value}</span>
    </div>
  );
}

function EmptyQueue() {
  return (
    <div className="grid min-h-[360px] place-items-center p-8">
      <div className="max-w-sm text-center">
        <div className="mx-auto grid size-14 place-items-center rounded-xl border border-[var(--line)] bg-white">
          <UploadCloud size={24} />
        </div>
        <h2 className="mt-4 text-lg font-semibold">队列里还没有图片</h2>
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
          从左侧拖入或选择图片 / ZIP / RAR。文件会在本地浏览器中解码和压缩。
        </p>
      </div>
    </div>
  );
}

function ActionButtons({
  isProcessing,
  isExpanding,
  isDownloading,
  canCompress,
  completedCount,
  progress,
  downloadLabel,
  onProcess,
  onCancel,
  onDownload
}: {
  isProcessing: boolean;
  isExpanding: boolean;
  isDownloading: boolean;
  canCompress: boolean;
  completedCount: number;
  progress: { current: number; total: number };
  downloadLabel: string;
  onProcess: () => void;
  onCancel: () => void;
  onDownload: () => void;
}) {
  return (
    <>
      <button
        className="primary-button"
        type="button"
        disabled={!isProcessing && !canCompress}
        onClick={isProcessing ? onCancel : onProcess}
      >
        {isProcessing ? (
          <Square size={15} fill="currentColor" />
        ) : isExpanding ? (
          <LoaderCircle className="animate-spin" size={17} />
        ) : (
          <Play size={17} />
        )}
        {isProcessing
          ? `取消 ${progress.current}/${progress.total}`
          : isExpanding
            ? "正在读取文件"
            : "全部压缩"}
      </button>
      <button
        className="secondary-button"
        type="button"
        disabled={completedCount === 0 || isProcessing || isExpanding || isDownloading}
        title="输出为 ZIP 压缩包"
        onClick={onDownload}
      >
        {isDownloading ? <LoaderCircle className="animate-spin" size={17} /> : <Download size={17} />}
        {isDownloading ? "正在打包" : downloadLabel}
      </button>
    </>
  );
}

export default App;

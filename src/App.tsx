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
  Trash2,
  UploadCloud,
  XCircle
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { compressorClient } from "./lib/compressorClient";
import { downloadImage, downloadZip } from "./lib/downloads";
import { expandUploadFiles } from "./lib/files";
import { formatBytes, formatDuration, formatRatio } from "./lib/format";
import type { CompressionOptions, CompressionPreset, OutputFormat, QueueItem, QueueStatus } from "./types";
import { COMPRESSION_PRESETS, DEFAULT_OPTIONS } from "./types";

type PreviewMode = "before" | "after";

const statusCopy: Record<QueueStatus, string> = {
  queued: "待处理",
  processing: "处理中",
  done: "完成",
  aggressive: "强压缩",
  "over-budget": "超预算",
  failed: "失败"
};

function App() {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [options, setOptions] = useState<CompressionOptions>(DEFAULT_OPTIONS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("after");
  const [isDragging, setIsDragging] = useState(false);
  const [skippedCount, setSkippedCount] = useState(0);
  const [isExpandingFiles, setIsExpandingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selected = useMemo(
    () => items.find((item) => item.id === selectedId) ?? items[0],
    [items, selectedId]
  );

  const completedItems = items.filter((item) => item.outputBytes);
  const hasArchiveSource = items.some((item) => item.sourceKind === "zip" || item.sourceKind === "rar");
  const processingCount = items.filter((item) => item.status === "processing").length;
  const withinBudget = items.filter((item) => item.status === "done" || item.status === "aggressive").length;
  const totalOutputBytes = completedItems.reduce((total, item) => total + (item.outputSize ?? 0), 0);
  const canCompress = items.length > 0 && processingCount === 0 && !isExpandingFiles;
  const bulkDownloadLabel = hasArchiveSource ? "下载压缩包" : "全部打包下载";

  async function handleFiles(files: FileList | File[]) {
    if (!files.length) {
      return;
    }

    setIsExpandingFiles(true);

    try {
      const expanded = await expandUploadFiles(files);
      const queueItems: QueueItem[] = expanded.candidates.map((candidate) => ({
        ...candidate,
        status: "queued",
        progressLabel: "等待处理"
      }));

      setItems((current) => [...current, ...queueItems]);
      setSkippedCount((current) => current + expanded.skipped);

      if (!selectedId && queueItems[0]) {
        setSelectedId(queueItems[0].id);
      }
    } catch (error) {
      const failed: QueueItem = {
        id: crypto.randomUUID(),
        name: "上传失败",
        sourceName: "上传",
        sourcePath: "上传",
        sourceKind: "file",
        inputBytes: new ArrayBuffer(0),
        inputSize: 0,
        inputMime: "application/octet-stream",
        inputUrl: "",
        status: "failed",
        progressLabel: "失败",
        error: error instanceof Error ? error.message : "无法读取这些文件。"
      };
      setItems((current) => [failed, ...current]);
      setSelectedId(failed.id);
    } finally {
      setIsExpandingFiles(false);
    }
  }

  async function processAll() {
    if (!canCompress) {
      return;
    }

    const snapshot = [...items];

    for (const item of snapshot) {
      setItems((current) =>
        current.map((currentItem) =>
          currentItem.id === item.id
            ? {
                ...currentItem,
                status: "processing",
                progressLabel: "正在运行 ImageMagick",
                error: undefined
              }
            : currentItem
        )
      );

      try {
        const buffer = item.inputBytes.slice(0);
        const result = await compressorClient.compress(item.name, buffer, options);
        const outputUrl = URL.createObjectURL(new Blob([result.outputBytes], { type: result.outputMime }));

        setItems((current) =>
          current.map((currentItem) => {
            if (currentItem.id !== item.id) {
              return currentItem;
            }

            if (currentItem.outputUrl) {
              URL.revokeObjectURL(currentItem.outputUrl);
            }

            return {
              ...currentItem,
              status: result.outcome,
              progressLabel: result.outcome === "over-budget" ? "已保留最小结果" : "可下载",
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
              durationMs: result.durationMs
            };
          })
        );
      } catch (error) {
        setItems((current) =>
          current.map((currentItem) =>
            currentItem.id === item.id
              ? {
                  ...currentItem,
                  status: "failed",
                  progressLabel: "需要检查",
                  error: error instanceof Error ? error.message : "压缩失败。"
                }
              : currentItem
          )
        );
      }
    }

    setPreviewMode("after");
  }

  function removeItem(id: string) {
    setItems((current) => {
      const removed = current.find((item) => item.id === id);
      if (removed?.inputUrl) {
        URL.revokeObjectURL(removed.inputUrl);
      }
      if (removed?.outputUrl) {
        URL.revokeObjectURL(removed.outputUrl);
      }

      const next = current.filter((item) => item.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? null);
      }
      return next;
    });
  }

  function clearQueue() {
    for (const item of items) {
      if (item.inputUrl) {
        URL.revokeObjectURL(item.inputUrl);
      }
      if (item.outputUrl) {
        URL.revokeObjectURL(item.outputUrl);
      }
    }

    setItems([]);
    setSelectedId(null);
    setSkippedCount(0);
  }

  function updateOption<K extends keyof CompressionOptions>(key: K, value: CompressionOptions[K]) {
    setOptions((current) => ({ ...current, [key]: value }));
  }

  function resetOptions() {
    setOptions(DEFAULT_OPTIONS);
  }

  function applyPreset(preset: CompressionPreset) {
    setOptions((current) => ({
      ...current,
      presetId: preset.id,
      width: preset.width,
      height: preset.height,
      maxBytes: preset.maxBytes
    }));
  }

  return (
    <div className="min-h-dvh bg-[var(--app-bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[rgba(244,246,240,0.92)] backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1540px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--ink)] bg-[var(--ink)] text-white">
              <Package size={18} strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-semibold">image_resize</p>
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

      <main className="mx-auto grid max-w-[1540px] grid-cols-1 gap-4 px-4 py-4 sm:px-6 lg:grid-cols-[310px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)_330px]">
        <section className="panel p-4">
          <div
            className={`dropzone ${isDragging ? "dropzone-active" : ""}`}
            onDragEnter={(event) => {
              event.preventDefault();
              setIsDragging(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setIsDragging(false);
              void handleFiles(event.dataTransfer.files);
            }}
          >
            <input
              ref={fileInputRef}
              className="sr-only"
              type="file"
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
            <button className="secondary-button mt-4" type="button" onClick={() => fileInputRef.current?.click()}>
              选择文件
            </button>
            <p className="mt-3 text-xs text-[var(--muted)]">输入支持常见图片格式，输出默认 PNG。</p>
          </div>

          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">默认配置</h2>
              <button className="text-button" type="button" onClick={resetOptions}>
                重置
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {COMPRESSION_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  className={`preset-button ${isActivePreset(options, preset) ? "active" : ""}`}
                  type="button"
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-[var(--muted)]">输出格式</p>
              <div className="segmented">
                <button
                  type="button"
                  className={options.outputFormat === "png" ? "active" : ""}
                  onClick={() => updateOption("outputFormat", "png")}
                >
                  PNG
                </button>
                <button
                  type="button"
                  className={options.outputFormat === "jpg" ? "active" : ""}
                  onClick={() => updateOption("outputFormat", "jpg")}
                >
                  JPG
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <NumberField
                label="宽度"
                value={options.width}
                min={1}
                suffix="px"
                onChange={(value) => updateOption("width", value)}
              />
              <NumberField
                label="高度"
                value={options.height}
                min={1}
                suffix="px"
                onChange={(value) => updateOption("height", value)}
              />
              <NumberField
                label="上限"
                value={Math.round(options.maxBytes / 1024)}
                min={1}
                suffix="KB"
                onChange={(value) => updateOption("maxBytes", value * 1024)}
              />
              <NumberField
                label={options.outputFormat === "jpg" ? "质量" : "起始色数"}
                value={options.outputFormat === "jpg" ? options.qualitySteps[0] ?? 92 : options.colorSteps[0] ?? 128}
                min={options.outputFormat === "jpg" ? 1 : 2}
                suffix={options.outputFormat === "jpg" ? "q" : "色"}
                onChange={(value) => {
                  if (options.outputFormat === "jpg") {
                    const firstQuality = Math.min(100, Math.max(1, value));
                    const next = [firstQuality, 84, 76, 68, 60, 52, 44, 36, 28, 20]
                      .filter((step, index, steps) => step >= 1 && step <= 100 && steps.indexOf(step) === index)
                      .sort((a, b) => b - a);
                    updateOption("qualitySteps", next);
                    return;
                  }

                  const next = [value, 64, 32, 16, 8, 4, 2]
                    .filter((step, index, steps) => step >= 2 && steps.indexOf(step) === index)
                    .sort((a, b) => b - a);
                  updateOption("colorSteps", next);
                }}
              />
            </div>

          </div>

          <div className="mt-5 grid gap-2">
            <button className="primary-button" type="button" disabled={!canCompress} onClick={() => void processAll()}>
              {processingCount > 0 ? <LoaderCircle className="animate-spin" size={17} /> : <Play size={17} />}
              全部压缩
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={completedItems.length === 0}
              title="输出为 ZIP 压缩包"
              onClick={() => void downloadZip(completedItems)}
            >
              <Download size={17} />
              {bulkDownloadLabel}
            </button>
          </div>

          {skippedCount > 0 ? (
            <p className="mt-4 rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-xs text-[var(--muted)]">
              已跳过 {skippedCount} 个不支持的文件。
            </p>
          ) : null}
        </section>

        <section className="panel min-w-0 overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-[var(--line)] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-base font-semibold">压缩队列</h1>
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
            <div className="overflow-x-auto">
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
                  {items.map((item) => (
                    <tr
                      key={item.id}
                      className={item.id === selected?.id ? "selected-row" : ""}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <td>
                        <div className="flex min-w-[190px] items-center gap-3">
                          <div className="thumb checkerboard">
                            {item.inputUrl ? <img src={item.inputUrl} alt="" /> : <XCircle size={18} />}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{item.name}</p>
                            <p className="truncate text-xs text-[var(--muted)]">{item.sourcePath}</p>
                          </div>
                        </div>
                      </td>
                      <td className="font-mono text-xs">{formatBytes(item.inputSize)}</td>
                      <td className="font-mono text-xs">{item.outputSize ? formatBytes(item.outputSize) : "-"}</td>
                      <td className="font-mono text-xs">{outputSetting(item)}</td>
                      <td>
                        <StatusPill status={item.status} />
                      </td>
                      <td>
                        <div className="flex justify-end gap-1">
                          <button
                            className="icon-button small"
                            type="button"
                            disabled={!item.outputBytes}
                            title="下载输出"
                            onClick={(event) => {
                              event.stopPropagation();
                              downloadImage(item);
                            }}
                          >
                            <Download size={15} />
                          </button>
                          <button
                            className="icon-button small"
                            type="button"
                            title="移除"
                            onClick={(event) => {
                              event.stopPropagation();
                              removeItem(item.id);
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {items.length > 0 ? (
            <div className="flex flex-col gap-2 border-t border-[var(--line)] p-3 text-xs text-[var(--muted)] sm:flex-row sm:items-center sm:justify-between">
              <span>处理只在当前浏览器标签页完成，不上传服务器。</span>
              <button className="text-button" type="button" onClick={clearQueue}>
                清空队列
              </button>
            </div>
          ) : null}
        </section>

        <aside className="panel min-w-0 p-4 lg:col-span-2 xl:col-span-1">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">检查器</h2>
              <p className="mt-1 text-xs text-[var(--muted)]">预览当前文件和字节预算。</p>
            </div>
            <Eye size={17} className="text-[var(--muted)]" />
          </div>

          <div className="mt-4 rounded-lg border border-[var(--line)] bg-white p-3">
            <div className="segmented">
              <button
                type="button"
                className={previewMode === "before" ? "active" : ""}
                onClick={() => setPreviewMode("before")}
              >
                原图
              </button>
              <button
                type="button"
                className={previewMode === "after" ? "active" : ""}
                disabled={!selected?.outputUrl}
                onClick={() => setPreviewMode("after")}
              >
                输出
              </button>
            </div>

            <div className="preview-stage">
              {selected ? (
                <div className="pixel-frame checkerboard" style={{ width: options.width, height: options.height }}>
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
              <span className="font-mono text-xs text-[var(--muted)]">{formatBytes(options.maxBytes)}</span>
            </div>
            <BudgetGauge outputSize={selected?.outputSize} maxBytes={options.maxBytes} />
          </div>

          <div className="mt-4 space-y-2">
            <MetadataRow label="文件" value={selected?.name ?? "-"} />
            <MetadataRow
              label="输入"
              value={selected ? `${formatBytes(selected.inputSize)} · ${sourceLabel(selected)}` : "-"}
            />
            <MetadataRow label="输出格式" value={selected?.outputFormat ? formatLabel(selected.outputFormat) : formatLabel(options.outputFormat)} />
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
            <div className="mt-4 rounded-lg border border-[var(--danger-line)] bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]">
              {selected.error}
            </div>
          ) : null}
        </aside>
      </main>
    </div>
  );
}

function isActivePreset(options: CompressionOptions, preset: CompressionPreset): boolean {
  return options.width === preset.width && options.height === preset.height && options.maxBytes === preset.maxBytes;
}

function formatLabel(format: OutputFormat): string {
  return format === "jpg" ? "JPG" : "PNG";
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
  suffix,
  onChange
}: {
  label: string;
  value: number;
  min: number;
  suffix: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="field-control">
        <input
          type="number"
          min={min}
          value={value}
          onChange={(event) => onChange(Math.max(min, Number(event.target.value) || min))}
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
    ) : status === "failed" || status === "over-budget" ? (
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
  const percent = outputSize ? Math.min(100, Math.round((outputSize / maxBytes) * 100)) : 0;
  const overBudget = Boolean(outputSize && outputSize > maxBytes);

  return (
    <div>
      <div className="gauge-track">
        <div className={overBudget ? "gauge-fill danger" : "gauge-fill"} style={{ width: `${percent}%` }} />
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
    <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-white px-3 py-2">
      <span className="text-xs text-[var(--muted)]">{label}</span>
      <span className="min-w-0 truncate text-right font-mono text-xs text-[var(--muted-strong)]">{value}</span>
    </div>
  );
}

function EmptyQueue() {
  return (
    <div className="grid min-h-[500px] place-items-center p-8">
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

export default App;

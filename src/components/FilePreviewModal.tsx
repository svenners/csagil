"use client";

import React, { useEffect, useState } from "react";
import {
  X,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  AlertCircle,
  Loader2,
} from "lucide-react";

export interface PreviewFileTarget {
  title: string;
  subtitle?: string;
  sourceLabel: string;
  previewUrl: string;
  downloadUrl: string;
}

interface FilePreviewModalProps {
  file: PreviewFileTarget | null;
  onClose: () => void;
}

export function FilePreviewModal({ file, onClose }: FilePreviewModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>("");

  useEffect(() => {
    if (!file) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [file, onClose]);

  useEffect(() => {
    if (!file) {
      setBlobUrl(null);
      setError(null);
      setMimeType("");
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;

    async function loadFile() {
      try {
        setLoading(true);
        setError(null);
        setBlobUrl(null);

        const res = await fetch(file!.previewUrl);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Could not load file preview (HTTP ${res.status}).`);
        }

        const ct = (res.headers.get("content-type") || "application/octet-stream")
          .split(";")[0]
          .trim()
          .toLowerCase();
        const blob = await res.blob();
        if (cancelled) return;

        createdUrl = URL.createObjectURL(blob);
        setMimeType(ct);
        setBlobUrl(createdUrl);
      } catch (err: any) {
        if (!cancelled) {
          setError(err.message || "Failed to load file preview.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadFile();

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file]);

  if (!file) return null;

  const isImage = mimeType.startsWith("image/");
  const isPdf = mimeType === "application/pdf";
  const isText = mimeType.startsWith("text/");

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-[#bfcbbd] shadow-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#f6f8df] border-b border-[#bfcbbd]/70 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#2f5c40] text-white flex items-center justify-center shrink-0">
              {isImage ? <ImageIcon className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-sm text-[#1a1d17] truncate" title={file.title}>
                  {file.title}
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-[#e3e7c6] text-[#2f5c40] text-[10px] font-bold shrink-0">
                  {file.sourceLabel}
                </span>
              </div>
              {file.subtitle && (
                <p className="text-[11px] text-[#5f6f64] truncate">{file.subtitle}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={file.downloadUrl}
              download={file.title}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#2f5c40] hover:bg-[#1f3e2b] text-white rounded-xl text-xs font-bold transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Download</span>
            </a>
            <a
              href={file.previewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-[#f0f2da] border border-[#bfcbbd] text-[#2f5c40] rounded-xl text-xs font-bold transition-colors"
              title="Open in new tab"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-[#495a4f] hover:bg-black/5 transition-colors"
              title="Close preview (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 bg-[#f2f4ef] overflow-auto flex items-center justify-center relative">
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-xs font-semibold text-[#5f6f64]">
              <Loader2 className="w-6 h-6 animate-spin text-[#2f5c40]" />
              <span>Loading document preview...</span>
            </div>
          ) : error ? (
            <div className="max-w-md mx-auto p-5 bg-white rounded-2xl border border-rose-200 text-center space-y-2.5 shadow-2xs">
              <AlertCircle className="w-7 h-7 text-rose-600 mx-auto" />
              <p className="text-xs font-bold text-rose-900">Unable to preview file</p>
              <p className="text-xs text-[#5f6f64]">{error}</p>
            </div>
          ) : blobUrl && isImage ? (
            <div className="p-4 w-full h-full flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={blobUrl}
                alt={file.title}
                className="max-w-full max-h-full object-contain rounded-lg shadow-sm bg-white"
              />
            </div>
          ) : blobUrl && (isPdf || isText) ? (
            <iframe
              src={blobUrl}
              title={file.title}
              className="w-full h-full border-0 bg-white"
            />
          ) : blobUrl ? (
            <div className="max-w-md mx-auto p-6 bg-white rounded-2xl border border-[#bfcbbd] text-center space-y-3 shadow-2xs">
              <FileText className="w-8 h-8 text-[#4a7c59] mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-[#1a1d17]">{file.title}</p>
                <p className="text-xs text-[#5f6f64]">
                  Inline preview is not supported for this file type ({mimeType || "binary"}).
                </p>
              </div>
              <a
                href={file.downloadUrl}
                download={file.title}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2f5c40] hover:bg-[#1f3e2b] text-white rounded-xl text-xs font-bold transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download File</span>
              </a>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

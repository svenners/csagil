"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  HardDrive,
  Folder,
  FileText,
  Search,
  RefreshCw,
  ArrowLeft,
  Download,
  Unlink,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { withBasePath } from "@/lib/basePath";

interface DriveStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  lastFolderId: string;
}

interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  size: number | null;
  modifiedTime: string | null;
}

interface GoogleDriveBrowserProps {
  disabled?: boolean;
  onFileImported: (file: File, meta: { driveFileId: string; driveFileUrl: string }) => void;
}

function formatBytes(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function GoogleDriveBrowser({ disabled = false, onFileImported }: GoogleDriveBrowserProps) {
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [connecting, setConnecting] = useState(false);

  const [folderStack, setFolderStack] = useState<Array<{ id: string; name: string }>>([
    { id: "root", name: "My Drive" },
  ]);
  const [items, setItems] = useState<DriveItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [importingFileId, setImportingFileId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const currentFolder = folderStack[folderStack.length - 1];

  const fetchStatus = useCallback(async () => {
    try {
      setLoadingStatus(true);
      const res = await fetch(withBasePath("/api/drive/status"));
      if (res.ok) {
        const data = (await res.json()) as DriveStatus;
        setStatus(data);
      }
    } catch (err: any) {
      setError(err.message || "Failed to check Google Drive status.");
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  const fetchFiles = useCallback(async (folderId: string, search?: string) => {
    try {
      setLoadingFiles(true);
      setError(null);
      const params = new URLSearchParams({ folderId });
      if (search && search.trim()) params.set("search", search.trim());

      const res = await fetch(withBasePath(`/api/drive/files?${params.toString()}`));
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          setStatus((prev) => (prev ? { ...prev, connected: false, email: null } : prev));
        }
        setError(data.error || "Failed to load Google Drive files.");
        return;
      }
      setItems(data.items || []);
    } catch (err: any) {
      setError(err.message || "Network error loading Google Drive.");
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    if (status?.connected) {
      fetchFiles(currentFolder.id, activeSearch);
    }
  }, [status?.connected, currentFolder.id, activeSearch, fetchFiles]);

  const handleConnect = async () => {
    try {
      setConnecting(true);
      setError(null);
      const res = await fetch(withBasePath("/api/drive/auth-url"));
      const data = await res.json();
      if (!res.ok || !data.url) {
        setError(data.error || "Failed to initiate Google Drive sign-in.");
        return;
      }
      window.location.href = data.url;
    } catch (err: any) {
      setError(err.message || "Failed to start Google Drive OAuth.");
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!confirm("Disconnect Google Drive for this workspace?")) return;
    try {
      await fetch(withBasePath("/api/drive/disconnect"), { method: "POST" });
      setStatus((prev) => (prev ? { ...prev, connected: false, email: null } : prev));
      setItems([]);
      setFolderStack([{ id: "root", name: "My Drive" }]);
    } catch (err: any) {
      setError(err.message || "Failed to disconnect Google Drive.");
    }
  };

  const handleImportFile = async (item: DriveItem) => {
    try {
      setImportingFileId(item.id);
      setError(null);
      const res = await fetch(withBasePath("/api/drive/import"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId: item.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to import file from Google Drive.");
        return;
      }

      // Decode base64 bytes into a standard browser File object
      const binaryStr = atob(data.fileBase64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const file = new File([bytes], data.fileName, {
        type: data.mimeType || "application/octet-stream",
      });

      onFileImported(file, {
        driveFileId: data.driveFileId,
        driveFileUrl: data.driveFileUrl,
      });
    } catch (err: any) {
      setError(err.message || "Failed to download file from Google Drive.");
    } finally {
      setImportingFileId(null);
    }
  };

  if (loadingStatus) {
    return (
      <div className="py-8 text-center text-xs text-[#78897d] flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-[#2f5c40]" />
        <span>Checking Google Drive connection...</span>
      </div>
    );
  }

  if (!status?.configured) {
    return (
      <div className="p-4 bg-[#fdfdf9] border border-[#bfcbbd] rounded-xl text-xs text-[#495a4f] space-y-1.5">
        <div className="flex items-center gap-2 font-bold text-[#1a1d17]">
          <HardDrive className="w-4 h-4 text-[#2f5c40]" />
          <span>Google Drive Not Configured</span>
        </div>
        <p>
          Add <code className="px-1 py-0.5 bg-[#f0f2da] rounded">GOOGLE_CLIENT_ID</code> and{" "}
          <code className="px-1 py-0.5 bg-[#f0f2da] rounded">GOOGLE_CLIENT_SECRET</code> to{" "}
          <code className="px-1 py-0.5 bg-[#f0f2da] rounded">~/csagil/.env</code> on your VPS, and
          add{" "}
          <code className="px-1 py-0.5 bg-[#f0f2da] rounded">
            https://finance.charltonshaw.co.uk/brasil/api/drive/callback
          </code>{" "}
          to your Google OAuth Authorized Redirect URIs.
        </p>
      </div>
    );
  }

  if (!status.connected) {
    return (
      <div className="text-center py-6 space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-[#f0f2da] text-[#2f5c40] flex items-center justify-center mx-auto">
          <HardDrive className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h4 className="font-bold text-sm text-[#1a1d17]">Import Statements from Google Drive</h4>
          <p className="text-xs text-[#78897d] max-w-md mx-auto">
            Connect your Google Drive (read-only) to browse folders and import PDF, CSV, XLSX, OFX,
            or Google Sheets bank statements directly into CS Agil Finance.
          </p>
        </div>
        {error && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 max-w-md mx-auto flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <button
          type="button"
          onClick={handleConnect}
          disabled={connecting || disabled}
          className="inline-flex items-center gap-2 px-4 py-2 bg-[#2f5c40] hover:bg-[#1f3e2b] text-white rounded-xl text-xs font-bold shadow-2xs transition-colors disabled:opacity-50"
        >
          <HardDrive className="w-4 h-4" />
          <span>{connecting ? "Redirecting to Google..." : "Connect Google Drive"}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Connected Header & Search */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#bfcbbd]/50">
        <div className="flex items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg font-bold">
            <HardDrive className="w-3.5 h-3.5" />
            <span>{status.email || "Google Drive Connected"}</span>
          </span>
          <button
            type="button"
            onClick={() => fetchFiles(currentFolder.id, activeSearch)}
            disabled={loadingFiles}
            className="p-1.5 rounded-lg border border-[#bfcbbd] text-[#495a4f] hover:bg-[#f0f2da]"
            title="Refresh folder"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={handleDisconnect}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
            title="Disconnect Google Drive"
          >
            <Unlink className="w-3 h-3" />
            <span>Disconnect</span>
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActiveSearch(searchQuery);
          }}
          className="flex items-center gap-1.5"
        >
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#78897d] absolute left-2.5 top-2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Drive statements..."
              className="pl-8 pr-2.5 py-1.5 rounded-xl border border-[#9cb19e] bg-white text-xs text-[#11140e] focus:border-[#2f5c40] focus:outline-none w-52"
            />
          </div>
          <button
            type="submit"
            className="px-2.5 py-1.5 rounded-xl bg-[#f0f2da] hover:bg-[#e1e6c3] text-[#2f5c40] text-xs font-bold"
          >
            Search
          </button>
          {activeSearch && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setActiveSearch("");
              }}
              className="px-2 py-1.5 rounded-xl text-xs font-semibold text-[#78897d] hover:text-[#1a1d17]"
            >
              Clear
            </button>
          )}
        </form>
      </div>

      {/* Breadcrumbs */}
      {!activeSearch && (
        <div className="flex items-center gap-1.5 text-xs flex-wrap">
          {folderStack.length > 1 && (
            <button
              type="button"
              onClick={() => setFolderStack((prev) => prev.slice(0, -1))}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#f0f2da] hover:bg-[#e1e6c3] text-[#2f5c40] font-bold"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Up</span>
            </button>
          )}
          {folderStack.map((crumb, idx) => (
            <React.Fragment key={crumb.id}>
              {idx > 0 && <span className="text-[#9cb19e]">/</span>}
              <button
                type="button"
                onClick={() => setFolderStack((prev) => prev.slice(0, idx + 1))}
                className={`px-1.5 py-0.5 rounded font-semibold ${
                  idx === folderStack.length - 1
                    ? "text-[#1a1d17] font-bold"
                    : "text-[#495a4f] hover:underline"
                }`}
              >
                {crumb.name}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      {error && (
        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* File List */}
      <div className="border border-[#bfcbbd]/60 rounded-xl overflow-hidden max-h-72 overflow-y-auto bg-white">
        {loadingFiles ? (
          <div className="py-8 text-center text-xs text-[#78897d] flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#2f5c40]" />
            <span>Loading Google Drive files...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#78897d]">
            No folders or supported statement files (PDF, CSV, XLSX, OFX, Google Sheets) found here.
          </div>
        ) : (
          <div className="divide-y divide-[#bfcbbd]/30">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-[#f8fae5]/70 text-xs"
              >
                {item.isFolder ? (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSearch("");
                      setSearchQuery("");
                      setFolderStack((prev) => [...prev, { id: item.id, name: item.name }]);
                    }}
                    className="flex items-center gap-2.5 text-left font-bold text-[#1a1d17] hover:text-[#2f5c40] truncate flex-1"
                  >
                    <Folder className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="truncate">{item.name}</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2.5 truncate flex-1">
                    <FileText className="w-4 h-4 text-[#4a7c59] shrink-0" />
                    <div className="truncate">
                      <div className="font-semibold text-[#1a1d17] truncate" title={item.name}>
                        {item.name}
                      </div>
                      <div className="text-[10px] text-[#78897d]">
                        {[
                          formatBytes(item.size),
                          item.modifiedTime ? item.modifiedTime.slice(0, 10) : "",
                        ]
                          .filter(Boolean)
                          .join(" • ")}
                      </div>
                    </div>
                  </div>
                )}

                {!item.isFolder && (
                  <button
                    type="button"
                    disabled={disabled || importingFileId !== null}
                    onClick={() => handleImportFile(item)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#2f5c40] hover:bg-[#1f3e2b] text-white rounded-lg text-[11px] font-bold shrink-0 disabled:opacity-50"
                  >
                    {importingFileId === item.id ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Importing...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3 h-3" />
                        <span>Import</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

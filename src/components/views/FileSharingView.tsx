import {
  Download,
  Eye,
  FolderPlus,
  Lock,
  Pause,
  Play,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { formatBytes } from '../../lib/networkLogic.ts';
import type { NetworkSnapshot, SharedFile, SharedFolder } from '../../lib/types.ts';

interface FileSharingViewProps {
  snapshot: NetworkSnapshot;
  activeFolderId: string;
  onSelectFolder: (folderId: string) => void;
  authHeaders: () => Record<string, string>;
  onRefreshState: () => Promise<void>;
  onRequireAuth: () => void;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function FileSharingView({
  snapshot,
  activeFolderId,
  onSelectFolder,
  authHeaders,
  onRefreshState,
  onRequireAuth,
}: FileSharingViewProps) {
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderDesc, setNewFolderDesc] = useState('');
  const [newFolderAccess, setNewFolderAccess] = useState<'read' | 'read-write'>('read-write');
  const [dragOver, setDragOver] = useState(false);
  const [previewFile, setPreviewFile] = useState<SharedFile | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [sendTargetByFile, setSendTargetByFile] = useState<Record<string, string>>({});
  const [editingPerms, setEditingPerms] = useState<SharedFolder | null>(null);
  const [permDevices, setPermDevices] = useState<string[]>([]);
  const [permAccess, setPermAccess] = useState<'read' | 'read-write'>('read-write');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pausedTransfersRef = useRef<Set<string>>(new Set());
  const cancelledTransfersRef = useRef<Set<string>>(new Set());

  const currentFolder =
    snapshot.folders.find((f) => f.id === activeFolderId) || snapshot.folders[0];
  const folderFiles = snapshot.files.filter((f) => f.folderId === currentFolder?.id);

  const uploadFileChunked = async (file: File) => {
    if (!currentFolder) return;
    const startRes = await fetch('/api/transfers/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        folderId: currentFolder.id,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        sourceDeviceId: 'dev-hub-host',
        targetDeviceId: currentFolder.ownerDeviceId,
      }),
    });
    const startData = await startRes.json();
    const transferId: string = startData.transfer.id;
    await onRefreshState();

    const buffer = await file.arrayBuffer();
    const chunkSize = Math.max(64 * 1024, Math.ceil(buffer.byteLength / 4));
    let offset = 0;

    while (offset < buffer.byteLength || buffer.byteLength === 0) {
      if (cancelledTransfersRef.current.has(transferId)) {
        cancelledTransfersRef.current.delete(transferId);
        return;
      }
      while (pausedTransfersRef.current.has(transferId)) {
        await new Promise((r) => setTimeout(r, 250));
        if (cancelledTransfersRef.current.has(transferId)) return;
      }

      const end = Math.min(buffer.byteLength, offset + chunkSize);
      const slice = buffer.slice(offset, end);
      const isFinal = end >= buffer.byteLength;

      await fetch(`/api/transfers/${transferId}/chunk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64: arrayBufferToBase64(slice),
          isFinal,
        }),
      });
      offset = end;
      if (buffer.byteLength === 0) break;
    }

    setStatusMessage(`Uploaded "${file.name}" into ${currentFolder.name}.`);
    await onRefreshState();
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    for (const file of Array.from(fileList)) {
      await uploadFileChunked(file);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    await fetch('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newFolderName.trim(),
        description: newFolderDesc.trim(),
        ownerDeviceId: 'dev-hub-host',
        allowedDeviceIds: snapshot.devices.filter((d) => d.trustState === 'trusted').map((d) => d.id),
        accessLevel: newFolderAccess,
      }),
    });
    setNewFolderName('');
    setNewFolderDesc('');
    setCreatingFolder(false);
    await onRefreshState();
  };

  const handleOpenPreview = async (file: SharedFile) => {
    setPreviewFile(file);
    setPreviewText(null);
    if (file.mediaType === 'document' && !file.mimeType.includes('pdf')) {
      const res = await fetch(`/api/files/${file.id}/preview`);
      if (res.ok) {
        const text = await res.text();
        setPreviewText(text.slice(0, 16000));
      }
    }
  };

  const handleSendToDevice = async (fileId: string) => {
    const targetDeviceId =
      sendTargetByFile[fileId] ||
      snapshot.devices.find((d) => d.id !== 'dev-hub-host')?.id ||
      'dev-hub-host';
    await fetch('/api/transfers/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileId, targetDeviceId }),
    });
    const targetDev = snapshot.devices.find((d) => d.id === targetDeviceId);
    setStatusMessage(`Transfer dispatched to ${targetDev?.name ?? targetDeviceId}.`);
    await onRefreshState();
  };

  const handleDeleteFile = async (fileId: string) => {
    const res = await fetch(`/api/files/${fileId}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    if (previewFile?.id === fileId) setPreviewFile(null);
    await onRefreshState();
  };

  const handleToggleTransferPause = async (transferId: string, currentStatus: string) => {
    if (currentStatus === 'transferring') {
      pausedTransfersRef.current.add(transferId);
      await fetch(`/api/transfers/${transferId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'paused' }),
      });
    } else if (currentStatus === 'paused') {
      pausedTransfersRef.current.delete(transferId);
      await fetch(`/api/transfers/${transferId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'transferring' }),
      });
    }
    await onRefreshState();
  };

  const handleCancelTransfer = async (transferId: string) => {
    cancelledTransfersRef.current.add(transferId);
    pausedTransfersRef.current.delete(transferId);
    await fetch(`/api/transfers/${transferId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    await onRefreshState();
  };

  const handleSavePermissions = async () => {
    if (!editingPerms) return;
    const res = await fetch(`/api/folders/${editingPerms.id}/permissions`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ allowedDeviceIds: permDevices, accessLevel: permAccess }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    setEditingPerms(null);
    await onRefreshState();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Universal File Sharing
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Share authorized folders and transfer files directly across connected devices.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setCreatingFolder((v) => !v)}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161E2E] text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 cursor-pointer"
          >
            <FolderPlus className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
            New Folder
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Upload Files
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleFilesSelected(e.target.files)}
          />
        </div>
      </div>

      {statusMessage && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
          <span>{statusMessage}</span>
          <button type="button" onClick={() => setStatusMessage(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {creatingFolder && (
        <form onSubmit={handleCreateFolder} className="p-4 rounded-xl fluent-surface grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <label htmlFor="folder-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Folder Name
            </label>
            <input
              id="folder-name"
              type="text"
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="e.g. Project Assets"
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div>
            <label htmlFor="folder-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <input
              id="folder-desc"
              type="text"
              value={newFolderDesc}
              onChange={(e) => setNewFolderDesc(e.target.value)}
              placeholder="Authorized team dropbox"
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div>
            <label htmlFor="folder-access" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Access Level
            </label>
            <select
              id="folder-access"
              value={newFolderAccess}
              onChange={(e) => setNewFolderAccess(e.target.value as 'read' | 'read-write')}
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              <option value="read-write">Read & Write</option>
              <option value="read">Read Only</option>
            </select>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 py-2 px-3 rounded-lg bg-[#0067C0] text-white text-sm font-medium cursor-pointer"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setCreatingFolder(false)}
              className="py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-sm cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Shared Folders Sidebar */}
        <div className="p-4 rounded-xl fluent-surface space-y-3 h-fit">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Shared Folders & Drives
          </h2>
          <div className="space-y-1.5">
            {snapshot.folders.map((folder) => {
              const count = snapshot.files.filter((f) => f.folderId === folder.id).length;
              const active = currentFolder?.id === folder.id;
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => onSelectFolder(folder.id)}
                  className={`w-full px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0067C0]/10 dark:bg-[#3B9EFF]/15 text-[#0067C0] dark:text-[#60CDFF] font-medium'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between text-sm">
                    <span className="truncate">{folder.name}</span>
                    <span className="text-xs font-mono tabular-nums opacity-75">{count}</span>
                  </div>
                  <div className="text-[11px] opacity-70 truncate mt-0.5">
                    {folder.accessLevel} · {folder.allowedDeviceIds.length} devices
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Main Folder Dropzone & Files Table */}
        <div className="lg:col-span-3 space-y-5">
          {currentFolder && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                handleFilesSelected(e.dataTransfer.files);
              }}
              className={`p-5 rounded-xl fluent-surface transition-colors ${
                dragOver ? 'ring-2 ring-[#0067C0] bg-[#0067C0]/5' : ''
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {currentFolder.name}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {currentFolder.description} · Drag and drop files anywhere here to upload
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPerms(currentFolder);
                    setPermDevices(currentFolder.allowedDeviceIds);
                    setPermAccess(currentFolder.accessLevel);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Permissions
                </button>
              </div>

              {folderFiles.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    This shared folder is empty
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Drag files here or click Upload Files to share across your authorized devices.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 mt-2">
                  {folderFiles.map((file) => (
                    <div
                      key={file.id}
                      className="py-3 flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {file.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {formatBytes(file.sizeBytes)} · {file.mediaType} · {new Date(file.createdAt).toLocaleDateString()}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenPreview(file)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Preview
                        </button>
                        <a
                          href={`/api/files/${file.id}/download`}
                          download={file.name}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </a>
                        <div className="flex items-center gap-1">
                          <select
                            aria-label={`Select target device for ${file.name}`}
                            value={
                              sendTargetByFile[file.id] ||
                              snapshot.devices.find((d) => d.id !== 'dev-hub-host')?.id ||
                              'dev-hub-host'
                            }
                            onChange={(e) =>
                              setSendTargetByFile((prev) => ({ ...prev, [file.id]: e.target.value }))
                            }
                            className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          >
                            {snapshot.devices.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleSendToDevice(file.id)}
                            aria-label={`Send ${file.name} to selected device`}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0067C0] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Send
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteFile(file.id)}
                          aria-label={`Delete ${file.name}`}
                          className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Active & Historical Transfers */}
          <div className="p-5 rounded-xl fluent-surface space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Transfer Queue & History
            </h3>
            {snapshot.transfers.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No file transfers recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {snapshot.transfers.slice(0, 8).map((t) => {
                  const pct = t.sizeBytes > 0 ? Math.round((t.bytesTransferred / t.sizeBytes) * 100) : 100;
                  return (
                    <div key={t.id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {t.fileName}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {formatBytes(t.bytesTransferred)} / {formatBytes(t.sizeBytes)} ({pct}%) · {t.status}
                        </div>
                      </div>
                      {(t.status === 'transferring' || t.status === 'paused') && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleTransferPause(t.id, t.status)}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                            aria-label={t.status === 'paused' ? 'Resume transfer' : 'Pause transfer'}
                          >
                            {t.status === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCancelTransfer(t.id)}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-red-500 cursor-pointer"
                            aria-label="Cancel transfer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline File Preview Modal */}
      {previewFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60" role="dialog" aria-modal="true">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                {previewFile.name}
              </div>
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[70vh] overflow-auto">
              {previewFile.mediaType === 'image' && (
                <img
                  src={`/api/files/${previewFile.id}/preview`}
                  alt={previewFile.name}
                  className="max-h-[60vh] mx-auto rounded-lg"
                />
              )}
              {previewFile.mediaType === 'video' && (
                <video src={`/api/files/${previewFile.id}/preview`} controls className="w-full max-h-[60vh] rounded-lg" />
              )}
              {previewFile.mediaType === 'audio' && (
                <audio src={`/api/files/${previewFile.id}/preview`} controls className="w-full" />
              )}
              {previewFile.mediaType === 'document' && (
                <pre className="text-xs font-mono whitespace-pre-wrap text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                  {previewText ?? 'Loading document preview...'}
                </pre>
              )}
              {previewFile.mediaType === 'other' && (
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Binary file ({formatBytes(previewFile.sizeBytes)}). Use Download to save a copy locally.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Folder Permissions Modal */}
      {editingPerms && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Folder Permissions · {editingPerms.name}
            </h3>
            <div>
              <label htmlFor="perm-level" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Access Policy
              </label>
              <select
                id="perm-level"
                value={permAccess}
                onChange={(e) => setPermAccess(e.target.value as 'read' | 'read-write')}
                className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
              >
                <option value="read-write">Read & Write</option>
                <option value="read">Read Only</option>
              </select>
            </div>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {snapshot.devices.map((dev) => {
                const checked = permDevices.includes(dev.id);
                return (
                  <label key={dev.id} className="flex items-center gap-2.5 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        if (e.target.checked) setPermDevices((prev) => [...prev, dev.id]);
                        else setPermDevices((prev) => prev.filter((id) => id !== dev.id));
                      }}
                    />
                    <span className="text-slate-800 dark:text-slate-200">{dev.name}</span>
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingPerms(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSavePermissions}
                className="px-4 py-2 rounded-lg bg-[#0067C0] text-white text-sm font-medium cursor-pointer"
              >
                Save Permissions
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

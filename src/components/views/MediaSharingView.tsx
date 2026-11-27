import { Cast, Film, Image as ImageIcon, Music } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatBytes } from '../../lib/networkLogic.ts';
import type { NetworkSnapshot, SharedFile } from '../../lib/types.ts';

interface MediaSharingViewProps {
  snapshot: NetworkSnapshot;
  onJumpToFiles: () => void;
}

export function MediaSharingView({ snapshot, onJumpToFiles }: MediaSharingViewProps) {
  const [filter, setFilter] = useState<'all' | 'image' | 'video' | 'audio'>('all');
  const [activeMedia, setActiveMedia] = useState<SharedFile | null>(null);
  const [castTargetId, setCastTargetId] = useState<string>(
    snapshot.devices.find((d) => d.id !== 'dev-hub-host')?.id || 'dev-hub-host',
  );
  const [castStatus, setCastStatus] = useState<string | null>(null);

  const mediaFiles = useMemo(() => {
    return snapshot.files.filter((f) => {
      const isMedia = f.mediaType === 'image' || f.mediaType === 'video' || f.mediaType === 'audio';
      if (!isMedia) return false;
      if (filter === 'all') return true;
      return f.mediaType === filter;
    });
  }, [snapshot.files, filter]);

  const handleCast = async (file: SharedFile) => {
    const res = await fetch('/api/media/cast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileId: file.id, targetDeviceId: castTargetId }),
    });
    const data = await res.json();
    const targetName = snapshot.devices.find((d) => d.id === castTargetId)?.name ?? castTargetId;
    setCastStatus(
      data.deliveredToAgent
        ? `Cast "${file.name}" live to ${targetName} over WebSocket.`
        : `Dispatched cast event for "${file.name}" to ${targetName} (open companion link on target to display).`,
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Media Sharing
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Stream authorized photos, videos, and audio libraries across connected home devices.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 self-start">
          {[
            { id: 'all', label: 'All Media' },
            { id: 'image', label: 'Photos' },
            { id: 'video', label: 'Videos' },
            { id: 'audio', label: 'Audio' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id as typeof filter)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                filter === tab.id
                  ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {castStatus && (
        <div className="px-4 py-2.5 rounded-lg bg-[#0067C0]/10 dark:bg-[#3B9EFF]/15 border border-[#0067C0]/25 text-xs text-slate-800 dark:text-slate-200">
          {castStatus}
        </div>
      )}

      {activeMedia && (
        <div className="p-5 rounded-xl fluent-surface space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {activeMedia.name}
              </h2>
              <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {formatBytes(activeMedia.sizeBytes)} · {activeMedia.mimeType}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                aria-label="Target device for casting media"
                value={castTargetId}
                onChange={(e) => setCastTargetId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                {snapshot.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => handleCast(activeMedia)}
                className="px-3 py-1.5 rounded-lg bg-[#0067C0] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Cast className="w-3.5 h-3.5" />
                Cast to Device
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-slate-950 p-4 flex items-center justify-center">
            {activeMedia.mediaType === 'image' && (
              <img
                src={`/api/files/${activeMedia.id}/preview`}
                alt={activeMedia.name}
                className="max-h-80 object-contain rounded"
              />
            )}
            {activeMedia.mediaType === 'video' && (
              <video
                src={`/api/files/${activeMedia.id}/preview`}
                controls
                className="w-full max-h-80 rounded"
              />
            )}
            {activeMedia.mediaType === 'audio' && (
              <audio src={`/api/files/${activeMedia.id}/preview`} controls className="w-full max-w-md" />
            )}
          </div>
        </div>
      )}

      {mediaFiles.length === 0 ? (
        <div className="p-10 rounded-xl fluent-surface text-center space-y-3">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            No shared media items in this category
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Upload images, videos, or audio files in File Sharing to populate your media library.
          </p>
          <button
            type="button"
            onClick={onJumpToFiles}
            className="px-4 py-2 rounded-lg bg-[#0067C0] text-white text-xs font-medium cursor-pointer"
          >
            Go to File Sharing
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {mediaFiles.map((file) => (
            <button
              key={file.id}
              type="button"
              onClick={() => setActiveMedia(file)}
              className="p-4 rounded-xl fluent-surface text-left hover:border-[#0067C0] transition-colors space-y-3 cursor-pointer"
            >
              <div className="h-36 rounded-lg bg-slate-900/90 overflow-hidden flex items-center justify-center">
                {file.mediaType === 'image' ? (
                  <img
                    src={`/api/files/${file.id}/preview`}
                    alt={file.name}
                    className="w-full h-full object-cover"
                  />
                ) : file.mediaType === 'video' ? (
                  <Film className="w-8 h-8 text-[#60CDFF]" />
                ) : file.mediaType === 'audio' ? (
                  <Music className="w-8 h-8 text-[#60CDFF]" />
                ) : (
                  <ImageIcon className="w-8 h-8 text-slate-500" />
                )}
              </div>
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                  {file.name}
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {formatBytes(file.sizeBytes)} · {file.mediaType}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

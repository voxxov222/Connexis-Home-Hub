import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  detectMediaKind,
  normalizeRemotePath,
  sanitizeFileName,
} from '../src/lib/networkLogic.ts';
import type {
  DevicePermissionsStatus,
  NetworkDevice,
  RemoteCategoryId,
  RemoteFileEntry,
  RemoteStorageVolume,
  SharedFile,
  SharedFolder,
} from '../src/lib/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const WALLPAPERS_DIR = path.resolve(DATA_DIR, 'wallpapers');
export const REMOTE_STAGING_DIR = path.resolve(DATA_DIR, 'remote-staging');

const ALLOWED_WALLPAPER_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
};

export function ensureRemoteFsDirs(): void {
  fs.mkdirSync(WALLPAPERS_DIR, { recursive: true });
  fs.mkdirSync(REMOTE_STAGING_DIR, { recursive: true });
}

export function saveDeviceWallpaperFile(
  deviceId: string,
  mimeType: string,
  buffer: Buffer,
): { filePath: string; ext: string; mimeType: string } {
  ensureRemoteFsDirs();
  const normalizedMime = mimeType.toLowerCase().split(';')[0].trim();
  const ext = ALLOWED_WALLPAPER_MIME[normalizedMime];
  if (!ext) {
    throw new Error('Only PNG, JPEG, or WebP raster images are permitted as device wallpaper.');
  }
  if (buffer.byteLength === 0 || buffer.byteLength > 10 * 1024 * 1024) {
    throw new Error('Wallpaper image must be between 1 byte and 10 MB.');
  }

  const safeId = sanitizeFileName(deviceId);
  // Remove previous wallpaper extensions for this device
  for (const oldExt of ['.png', '.jpg', '.webp']) {
    const oldPath = path.resolve(WALLPAPERS_DIR, `${safeId}${oldExt}`);
    if (oldPath.startsWith(WALLPAPERS_DIR + path.sep) && fs.existsSync(oldPath)) {
      fs.unlinkSync(oldPath);
    }
  }

  const filePath = path.resolve(WALLPAPERS_DIR, `${safeId}${ext}`);
  if (!filePath.startsWith(WALLPAPERS_DIR + path.sep)) {
    throw new Error('Blocked invalid wallpaper path.');
  }
  fs.writeFileSync(filePath, buffer);
  return {
    filePath,
    ext,
    mimeType: ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg',
  };
}

export function resolveDeviceWallpaperFile(
  deviceId: string,
): { filePath: string; mimeType: string } | null {
  ensureRemoteFsDirs();
  const safeId = sanitizeFileName(deviceId);
  const candidates: Array<{ ext: string; mimeType: string }> = [
    { ext: '.png', mimeType: 'image/png' },
    { ext: '.jpg', mimeType: 'image/jpeg' },
    { ext: '.webp', mimeType: 'image/webp' },
  ];
  for (const c of candidates) {
    const target = path.resolve(WALLPAPERS_DIR, `${safeId}${c.ext}`);
    if (target.startsWith(WALLPAPERS_DIR + path.sep) && fs.existsSync(target)) {
      return { filePath: target, mimeType: c.mimeType };
    }
  }
  return null;
}

export function removeDeviceWallpaperFile(deviceId: string): void {
  const safeId = sanitizeFileName(deviceId);
  for (const ext of ['.png', '.jpg', '.webp']) {
    const target = path.resolve(WALLPAPERS_DIR, `${safeId}${ext}`);
    if (target.startsWith(WALLPAPERS_DIR + path.sep) && fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }
}

export function saveStagedRemoteFile(
  deviceId: string,
  folderPath: string,
  fileName: string,
  mimeType: string,
  buffer: Buffer,
): RemoteFileEntry {
  ensureRemoteFsDirs();
  const safeDeviceId = sanitizeFileName(deviceId);
  const norm = normalizeRemotePath(folderPath);
  if (!norm.valid) {
    throw new Error('Blocked invalid folder path.');
  }
  const cleanName = sanitizeFileName(fileName);
  const deviceRoot = path.resolve(REMOTE_STAGING_DIR, safeDeviceId);
  const relSegments = norm.segments.map((s) => sanitizeFileName(s));
  const targetDir = path.resolve(deviceRoot, ...relSegments);
  const targetFile = path.resolve(targetDir, cleanName);

  if (
    !targetDir.startsWith(REMOTE_STAGING_DIR + path.sep) ||
    !targetFile.startsWith(REMOTE_STAGING_DIR + path.sep)
  ) {
    throw new Error('Blocked path traversal attempt.');
  }

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(targetFile, buffer);

  const remotePath = norm.path === '/' ? `/${cleanName}` : `${norm.path}/${cleanName}`;
  return {
    id: `staged-${crypto.createHash('sha1').update(`${safeDeviceId}:${remotePath}`).digest('hex').slice(0, 10)}`,
    name: cleanName,
    path: remotePath,
    kind: 'file',
    sizeBytes: buffer.byteLength,
    mimeType: mimeType || 'application/octet-stream',
    modifiedAt: new Date().toISOString(),
    volumeId: 'internal',
    category: inferCategoryFromPath(remotePath, mimeType, cleanName),
  };
}

export function resolveStagedRemoteFilePath(deviceId: string, remotePath: string): string | null {
  ensureRemoteFsDirs();
  const safeDeviceId = sanitizeFileName(deviceId);
  const norm = normalizeRemotePath(remotePath);
  if (!norm.valid || norm.segments.length === 0) return null;
  const deviceRoot = path.resolve(REMOTE_STAGING_DIR, safeDeviceId);
  const target = path.resolve(deviceRoot, ...norm.segments.map((s) => sanitizeFileName(s)));
  if (!target.startsWith(deviceRoot + path.sep)) return null;
  return fs.existsSync(target) && fs.statSync(target).isFile() ? target : null;
}

export function inferCategoryFromPath(
  remotePath: string,
  mimeType: string,
  fileName: string,
): RemoteCategoryId {
  const lower = remotePath.toLowerCase();
  if (lower.startsWith('/sd') || lower.includes('/sdcard')) return 'sd';
  if (lower.includes('/download')) return 'downloads';
  if (lower.includes('/music') || lower.includes('/audio')) return 'music';
  if (lower.includes('/movies') || lower.includes('/videos')) return 'videos';
  if (lower.includes('/dcim') || lower.includes('/pictures') || lower.includes('/screenshots')) {
    return 'pictures';
  }
  if (lower.includes('/documents')) return 'documents';

  const media = detectMediaKind(mimeType, fileName);
  if (media === 'image') return 'pictures';
  if (media === 'video') return 'videos';
  if (media === 'audio') return 'music';
  if (media === 'document') return 'documents';
  return 'internal';
}

export function applyDefaultDemoCapabilities(device: NetworkDevice): NetworkDevice {
  if (!device.isDemo && device.id !== 'dev-hub-host') {
    // Real paired or discovered devices NEVER fabricate specs or permissions.
    return {
      ...device,
      deviceModel: device.deviceModel ?? null,
      osVersion: device.osVersion ?? null,
      memoryTotalBytes: device.memoryTotalBytes ?? null,
      memoryAvailableBytes: device.memoryAvailableBytes ?? null,
      batteryLevel: device.batteryLevel ?? null,
      batteryCharging: device.batteryCharging ?? null,
      wallpaperUrl: device.wallpaperUrl ?? null,
      devicePermissions: device.devicePermissions ?? {
        filesystem: 'prompt',
        media: 'prompt',
        wallpaper: 'prompt',
      },
      storageVolumes: device.storageVolumes ?? [],
      autoSync: device.autoSync ?? false,
      notifyOnTransfer: device.notifyOnTransfer ?? true,
    };
  }

  if (device.id === 'dev-hub-host') {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    return {
      ...device,
      deviceModel: device.deviceModel ?? `Connexis Host (${os.hostname()})`,
      osVersion: device.osVersion ?? `${os.type()} ${os.release()}`,
      memoryTotalBytes: totalMem,
      memoryAvailableBytes: freeMem,
      batteryLevel: null,
      batteryCharging: null,
      wallpaperUrl: device.wallpaperUrl ?? null,
      devicePermissions: device.devicePermissions ?? {
        filesystem: 'granted',
        media: 'granted',
        wallpaper: 'prompt',
      },
      storageVolumes: device.storageVolumes ?? [
        {
          id: 'internal',
          label: 'Hub Shared Storage',
          kind: 'system',
          totalBytes: device.storageTotalBytes ?? 256 * 1024 * 1024 * 1024,
          usedBytes: device.storageUsedBytes ?? 18 * 1024 * 1024 * 1024,
          mounted: true,
        },
      ],
      autoSync: device.autoSync ?? true,
      notifyOnTransfer: device.notifyOnTransfer ?? true,
    };
  }

  // Clearly flagged Demo devices
  const demoMeta: Record<
    string,
    {
      model: string;
      osVersion: string;
      memTotalGb: number;
      memAvailGb: number;
      battery: number | null;
      charging: boolean | null;
      wallpaperUrl: string | null;
      volumes: RemoteStorageVolume[];
    }
  > = {
    'dev-demo-android': {
      model: 'Pixel 9 Pro (Demo)',
      osVersion: 'Android 16 (Demo)',
      memTotalGb: 12,
      memAvailGb: 5.8,
      battery: 87,
      charging: true,
      wallpaperUrl: '/assets/demo-wallpaper.jpg',
      volumes: [
        {
          id: 'internal',
          label: 'Internal Storage',
          kind: 'internal',
          totalBytes: 256 * 1024 * 1024 * 1024,
          usedBytes: 94 * 1024 * 1024 * 1024,
          mounted: true,
        },
        {
          id: 'sd',
          label: 'SD Card (128 GB)',
          kind: 'sd',
          totalBytes: 128 * 1024 * 1024 * 1024,
          usedBytes: 42 * 1024 * 1024 * 1024,
          mounted: true,
        },
      ],
    },
    'dev-demo-win11': {
      model: 'Studio Desktop (Demo)',
      osVersion: 'Windows 11 24H2 (Demo)',
      memTotalGb: 32,
      memAvailGb: 14.6,
      battery: null,
      charging: null,
      wallpaperUrl: '/assets/demo-wallpaper.jpg',
      volumes: [
        {
          id: 'internal',
          label: 'Local Disk (C:)',
          kind: 'internal',
          totalBytes: 1024 * 1024 * 1024 * 1024,
          usedBytes: 412 * 1024 * 1024 * 1024,
          mounted: true,
        },
      ],
    },
    'dev-demo-mac': {
      model: 'MacBook Pro 14 (Demo)',
      osVersion: 'macOS Sequoia (Demo)',
      memTotalGb: 18,
      memAvailGb: 7.2,
      battery: 76,
      charging: false,
      wallpaperUrl: '/assets/demo-wallpaper.jpg',
      volumes: [
        {
          id: 'internal',
          label: 'Macintosh HD',
          kind: 'internal',
          totalBytes: 512 * 1024 * 1024 * 1024,
          usedBytes: 280 * 1024 * 1024 * 1024,
          mounted: true,
        },
      ],
    },
    'dev-demo-nas': {
      model: 'Vault NAS 4-Bay (Demo)',
      osVersion: 'TrueNAS Scale (Demo)',
      memTotalGb: 32,
      memAvailGb: 19.8,
      battery: null,
      charging: null,
      wallpaperUrl: null,
      volumes: [
        {
          id: 'internal',
          label: 'RAID-Z2 Pool',
          kind: 'system',
          totalBytes: 8 * 1024 * 1024 * 1024 * 1024,
          usedBytes: 3.4 * 1024 * 1024 * 1024 * 1024,
          mounted: true,
        },
      ],
    },
  };

  const info = demoMeta[device.id];
  const permissions: DevicePermissionsStatus = device.devicePermissions ?? {
    filesystem: 'granted',
    media: 'granted',
    wallpaper: info?.wallpaperUrl ? 'granted' : 'prompt',
  };

  return {
    ...device,
    deviceModel: device.deviceModel ?? info?.model ?? device.name,
    osVersion: device.osVersion ?? info?.osVersion ?? device.os,
    memoryTotalBytes:
      device.memoryTotalBytes ?? (info ? info.memTotalGb * 1024 * 1024 * 1024 : null),
    memoryAvailableBytes:
      device.memoryAvailableBytes ?? (info ? info.memAvailGb * 1024 * 1024 * 1024 : null),
    batteryLevel: device.batteryLevel ?? info?.battery ?? null,
    batteryCharging: device.batteryCharging ?? info?.charging ?? null,
    wallpaperUrl: device.wallpaperUrl ?? info?.wallpaperUrl ?? null,
    devicePermissions: permissions,
    storageVolumes: device.storageVolumes ?? info?.volumes ?? [],
    autoSync: device.autoSync ?? true,
    notifyOnTransfer: device.notifyOnTransfer ?? true,
  };
}

export function buildHubHostEntries(
  folders: SharedFolder[],
  files: SharedFile[],
): RemoteFileEntry[] {
  const entries: RemoteFileEntry[] = [];
  for (const folder of folders) {
    const folderFiles = files.filter((f) => f.folderId === folder.id);
    const totalSize = folderFiles.reduce((acc, f) => acc + f.sizeBytes, 0);
    const folderPath = `/${sanitizeFileName(folder.name)}`;
    entries.push({
      id: `hub-dir-${folder.id}`,
      name: folder.name,
      path: folderPath,
      kind: 'folder',
      sizeBytes: totalSize,
      mimeType: 'inode/directory',
      modifiedAt: folder.createdAt,
      volumeId: 'internal',
      category: 'internal',
      itemCount: folderFiles.length,
    });
    for (const file of folderFiles) {
      const cat: RemoteCategoryId =
        file.mediaType === 'image'
          ? 'pictures'
          : file.mediaType === 'video'
            ? 'videos'
            : file.mediaType === 'audio'
              ? 'music'
              : file.mediaType === 'document'
                ? 'documents'
                : 'downloads';
      entries.push({
        id: `hub-file-${file.id}`,
        name: file.name,
        path: `${folderPath}/${file.name}`,
        kind: 'file',
        sizeBytes: file.sizeBytes,
        mimeType: file.mimeType,
        modifiedAt: file.createdAt,
        volumeId: 'internal',
        category: cat,
        thumbnailUrl:
          file.mediaType === 'image' ? `/api/files/${encodeURIComponent(file.id)}/download` : undefined,
      });
    }
  }
  return entries;
}

export function buildDemoDeviceEntries(deviceId: string): RemoteFileEntry[] {
  const now = '2026-11-27T09:30:00.000Z';
  const entry = (
    suffix: string,
    name: string,
    remotePath: string,
    kind: 'file' | 'folder',
    sizeBytes: number,
    mimeType: string,
    volumeId: string,
    category: RemoteCategoryId,
    itemCount?: number,
    thumbnailUrl?: string,
  ): RemoteFileEntry => ({
    id: `${deviceId}-${suffix}`,
    name,
    path: remotePath,
    kind,
    sizeBytes,
    mimeType,
    modifiedAt: now,
    volumeId,
    category,
    itemCount,
    thumbnailUrl,
  });

  if (deviceId === 'dev-demo-android') {
    return [
      entry('d-dcim', 'DCIM', '/DCIM', 'folder', 428_000_000, 'inode/directory', 'internal', 'internal', 2),
      entry('d-cam', 'Camera', '/DCIM/Camera', 'folder', 176_000_000, 'inode/directory', 'internal', 'pictures', 4),
      entry('d-scr', 'Screenshots', '/DCIM/Screenshots', 'folder', 42_500_000, 'inode/directory', 'internal', 'pictures', 2),
      entry('d-dl', 'Download', '/Download', 'folder', 84_200_000, 'inode/directory', 'internal', 'downloads', 2),
      entry('d-pic', 'Pictures', '/Pictures', 'folder', 58_400_000, 'inode/directory', 'internal', 'pictures', 2),
      entry('d-mov', 'Movies', '/Movies', 'folder', 312_000_000, 'inode/directory', 'internal', 'videos', 1),
      entry('d-mus', 'Music', '/Music', 'folder', 64_000_000, 'inode/directory', 'internal', 'music', 2),
      entry('d-doc', 'Documents', '/Documents', 'folder', 18_400_000, 'inode/directory', 'internal', 'documents', 2),
      entry('f-cam1', 'IMG_20261127_0930.jpg', '/DCIM/Camera/IMG_20261127_0930.jpg', 'file', 12_400_000, 'image/jpeg', 'internal', 'pictures', undefined, '/assets/demo-photo-mountain.jpg'),
      entry('f-cam2', 'IMG_20261127_0925.jpg', '/DCIM/Camera/IMG_20261127_0925.jpg', 'file', 8_700_000, 'image/jpeg', 'internal', 'pictures', undefined, '/assets/demo-wallpaper.jpg'),
      entry('f-cam3', 'VID_20261127_0910.mp4', '/DCIM/Camera/VID_20261127_0910.mp4', 'file', 142_000_000, 'video/mp4', 'internal', 'videos', undefined, '/assets/demo-wallpaper.jpg'),
      entry('f-cam4', 'IMG_20261127_0905.jpg', '/DCIM/Camera/IMG_20261127_0905.jpg', 'file', 6_100_000, 'image/jpeg', 'internal', 'pictures', undefined, '/assets/demo-photo-mountain.jpg'),
      entry('f-scr1', 'Screenshot_Network_Status.png', '/DCIM/Screenshots/Screenshot_Network_Status.png', 'file', 2_100_000, 'image/png', 'internal', 'pictures', undefined, '/assets/demo-wallpaper.jpg'),
      entry('f-dl1', 'Connexis-Mobile-Notes.pdf', '/Download/Connexis-Mobile-Notes.pdf', 'file', 4_800_000, 'application/pdf', 'internal', 'downloads'),
      entry('f-dl2', 'Firmware-Changelog-v4.txt', '/Download/Firmware-Changelog-v4.txt', 'file', 420_000, 'text/plain', 'internal', 'downloads'),
      entry('f-pic1', 'Alpine-Lockscreen-Preset.jpg', '/Pictures/Alpine-Lockscreen-Preset.jpg', 'file', 7_400_000, 'image/jpeg', 'internal', 'pictures', undefined, '/assets/demo-wallpaper.jpg'),
      entry('f-mov1', '4K-Drone-Sweep.mp4', '/Movies/4K-Drone-Sweep.mp4', 'file', 312_000_000, 'video/mp4', 'internal', 'videos', undefined, '/assets/demo-photo-mountain.jpg'),
      entry('f-mus1', 'Ambient-Focus-Session.flac', '/Music/Ambient-Focus-Session.flac', 'file', 38_500_000, 'audio/flac', 'internal', 'music'),
      entry('f-mus2', 'Morning-Acoustic-Mix.mp3', '/Music/Morning-Acoustic-Mix.mp3', 'file', 11_200_000, 'audio/mpeg', 'internal', 'music'),
      entry('f-doc1', 'Home-LAN-Inventory.csv', '/Documents/Home-LAN-Inventory.csv', 'file', 180_000, 'text/csv', 'internal', 'documents'),
      entry('f-doc2', 'Travel-Itinerary-2026.pdf', '/Documents/Travel-Itinerary-2026.pdf', 'file', 3_400_000, 'application/pdf', 'internal', 'documents'),
      entry('sd-bk', 'Backups', '/Backups', 'folder', 820_000_000, 'inode/directory', 'sd', 'sd', 1),
      entry('sd-bk1', 'Contacts-Export-2026.vcf', '/Backups/Contacts-Export-2026.vcf', 'file', 1_240_000, 'text/vcard', 'sd', 'sd'),
      entry('sd-ar', 'Camera-Archive', '/Camera-Archive', 'folder', 2_400_000_000, 'inode/directory', 'sd', 'sd', 1),
      entry('sd-ar1', 'Glacier-Panorama.jpg', '/Camera-Archive/Glacier-Panorama.jpg', 'file', 18_600_000, 'image/jpeg', 'sd', 'sd', undefined, '/assets/demo-photo-mountain.jpg'),
    ];
  }

  return [
    entry('d-doc', 'Documents', '/Documents', 'folder', 120_000_000, 'inode/directory', 'internal', 'documents', 2),
    entry('d-dl', 'Downloads', '/Downloads', 'folder', 240_000_000, 'inode/directory', 'internal', 'downloads', 1),
    entry('d-pic', 'Pictures', '/Pictures', 'folder', 95_000_000, 'inode/directory', 'internal', 'pictures', 1),
    entry('d-vid', 'Videos', '/Videos', 'folder', 510_000_000, 'inode/directory', 'internal', 'videos', 1),
    entry('f-doc1', 'System-Architecture.md', '/Documents/System-Architecture.md', 'file', 84_000, 'text/markdown', 'internal', 'documents'),
    entry('f-doc2', 'Workstation-Budget.xlsx', '/Documents/Workstation-Budget.xlsx', 'file', 1_450_000, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'internal', 'documents'),
    entry('f-dl1', 'Connexis-Setup-Guide.pdf', '/Downloads/Connexis-Setup-Guide.pdf', 'file', 6_200_000, 'application/pdf', 'internal', 'downloads'),
    entry('f-pic1', 'Desktop-Wallpaper-Sample.jpg', '/Pictures/Desktop-Wallpaper-Sample.jpg', 'file', 5_400_000, 'image/jpeg', 'internal', 'pictures', undefined, '/assets/demo-wallpaper.jpg'),
    entry('f-vid1', 'Render-Preview-1080p.mp4', '/Videos/Render-Preview-1080p.mp4', 'file', 128_000_000, 'video/mp4', 'internal', 'videos', undefined, '/assets/demo-photo-mountain.jpg'),
  ];
}

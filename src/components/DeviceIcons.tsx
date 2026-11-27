import {
  Cpu,
  HardDrive,
  Laptop,
  Monitor,
  Router,
  Smartphone,
  Tablet,
} from 'lucide-react';
import type { DeviceCategory, DeviceOS } from '../lib/types.ts';

export function DeviceOsIcon({
  os,
  category,
  className = 'w-5 h-5',
}: {
  os: DeviceOS;
  category: DeviceCategory;
  className?: string;
}) {
  if (os === 'NAS' || category === 'storage') {
    return <HardDrive className={className} aria-hidden="true" />;
  }
  if (os === 'iOS' && category === 'mobile') {
    return <Tablet className={className} aria-hidden="true" />;
  }
  if (category === 'mobile' || os === 'Android') {
    return <Smartphone className={className} aria-hidden="true" />;
  }
  if (os === 'macOS') {
    return <Laptop className={className} aria-hidden="true" />;
  }
  if (os === 'Smart Home' || category === 'smart') {
    return <Cpu className={className} aria-hidden="true" />;
  }
  return <Monitor className={className} aria-hidden="true" />;
}

export function RouterHubIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return <Router className={className} aria-hidden="true" />;
}

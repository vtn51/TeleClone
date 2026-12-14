import React, { useEffect, useState } from 'react';
import { cn, getAvatarColor, getInitials, resolveMediaUrl } from '@/utils/format';

interface UserAvatarProps {
  name: string;
  src?: string | null;
  isOnline?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_MAP = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-11 w-11 text-sm',
  lg: 'h-14 w-14 text-base',
  xl: 'h-24 w-24 text-2xl',
};

export const UserAvatar: React.FC<UserAvatarProps> = ({
  name,
  src,
  isOnline,
  size = 'md',
  className,
}) => {
  const resolved = resolveMediaUrl(src);
  const [imgError, setImgError] = useState(false);
  const gradient = getAvatarColor(name || 'User');

  useEffect(() => {
    setImgError(false);
  }, [resolved]);

  return (
    <div className={cn('relative inline-flex shrink-0 select-none', className)}>
      {resolved && !imgError ? (
        <img
          src={resolved}
          alt={name}
          onError={() => setImgError(true)}
          className={cn(
            'rounded-full object-cover ring-1 ring-black/5 dark:ring-white/10',
            SIZE_MAP[size]
          )}
        />
      ) : (
        <div
          className={cn(
            'flex items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white shadow-sm',
            gradient,
            SIZE_MAP[size]
          )}
        >
          {getInitials(name)}
        </div>
      )}
      {isOnline && (
        <span
          className={cn(
            'absolute bottom-0 right-0 block rounded-full bg-emerald-500 ring-2 ring-background',
            size === 'xs' || size === 'sm' ? 'h-2.5 w-2.5' : 'h-3 w-3'
          )}
          title="Online"
        />
      )}
    </div>
  );
};

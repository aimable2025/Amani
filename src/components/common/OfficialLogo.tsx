import React, { useState } from 'react';

export const OFFICIAL_LOGO_SRC = '/logo.png';

export type OfficialLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface OfficialLogoProps {
  size?: OfficialLogoSize;
  alt?: string;
  className?: string;
}

const SIZE_CLASSES: Record<OfficialLogoSize, string> = {
  xs: 'h-7 w-7 rounded-lg p-0.5',
  sm: 'h-8 w-8 rounded-lg p-0.5',
  md: 'h-10 w-10 rounded-xl p-1',
  lg: 'h-12 w-12 rounded-xl p-1',
  xl: 'h-16 w-16 sm:h-20 sm:w-20 rounded-2xl p-1.5',
};

export const OfficialLogo: React.FC<OfficialLogoProps> = ({
  size = 'md',
  alt = 'Logo officiel Ets AMANI',
  className = '',
}) => {
  const [hasError, setHasError] = useState(false);

  return (
    <div
      className={[
        'inline-flex shrink-0 items-center justify-center overflow-hidden bg-white border border-slate-200/90 dark:border-slate-700/80 shadow-xs select-none print:border-slate-300 print:shadow-none',
        SIZE_CLASSES[size],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {!hasError ? (
        <img
          src={OFFICIAL_LOGO_SRC}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => setHasError(true)}
          className="h-full w-full object-contain"
        />
      ) : (
        <span className="text-[9px] font-black leading-none text-center text-[#0B192C]">
          AMANI
        </span>
      )}
    </div>
  );
};

export default OfficialLogo;

import UserAvatar from './UserAvatar';
import { formatCompactUserName } from '../../utils/userNameFormat';

export interface ActorBadgeProps {
  uid?: string | null;
  name?: string | null;
  photoURL?: string | null;
  prefixLabel?: string | null;
  size?: 'xxs' | 'xs' | 'sm';
  maxNameLength?: number;
  fallbackLabel?: string;
  className?: string;
  nameClassName?: string;
}

/**
 * Affiche systématiquement la photo de profil à gauche sur la même ligne que le nom d'utilisateur.
 * Abrège automatiquement les noms trop longs au prénom ou aux initiales tout en conservant le nom complet au survol.
 */
export default function ActorBadge({
  uid,
  name,
  photoURL,
  prefixLabel,
  size = 'xxs',
  maxNameLength = 18,
  fallbackLabel = 'Système',
  className = '',
  nameClassName = '',
}: ActorBadgeProps) {
  const fullName = (name || '').trim() || fallbackLabel;
  const compactName = formatCompactUserName(fullName, maxNameLength, fallbackLabel);

  return (
    <span
      title={prefixLabel ? `${prefixLabel} ${fullName}` : fullName}
      className={[
        'inline-flex min-w-0 max-w-full flex-nowrap items-center gap-1.5 align-middle',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {prefixLabel && (
        <span className="shrink-0 whitespace-nowrap text-slate-500 dark:text-slate-400">
          {prefixLabel}
        </span>
      )}
      <UserAvatar
        uid={uid}
        name={fullName}
        photoURL={photoURL}
        size={size}
        className="shrink-0 ring-1 ring-slate-200 dark:ring-slate-700"
      />
      <span
        className={[
          'min-w-0 truncate whitespace-nowrap font-semibold',
          nameClassName,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {compactName}
      </span>
    </span>
  );
}

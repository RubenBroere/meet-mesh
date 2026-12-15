export interface AppVersionDisplay {
  label: string;
  commit: string | null;
  title: string;
}

export function formatAppVersionDisplay(
  rawVersion?: string,
  rawCommit?: string,
): AppVersionDisplay {
  const trimmedVersion = rawVersion?.trim() ?? '';
  const isReleaseVersion =
    trimmedVersion.length > 0 &&
    trimmedVersion !== '0.0.0-dev' &&
    trimmedVersion.toLowerCase() !== 'dev';

  const label = isReleaseVersion
    ? trimmedVersion.startsWith('v')
      ? trimmedVersion
      : `v${trimmedVersion}`
    : 'dev';

  const trimmedCommit = rawCommit?.trim() ?? '';
  const commit =
    trimmedCommit.length > 0 && trimmedCommit.toLowerCase() !== 'dev'
      ? trimmedCommit.slice(0, 7)
      : null;

  const title = commit ? `MeetMesh ${label} (${commit})` : `MeetMesh ${label}`;

  return { label, commit, title };
}

export function getAppVersionDisplay(): AppVersionDisplay {
  return formatAppVersionDisplay(
    import.meta.env.VITE_APP_VERSION,
    import.meta.env.VITE_APP_COMMIT,
  );
}

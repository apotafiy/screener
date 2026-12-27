import type { Settings } from '../types';
import { ProviderKind } from '../types';
export interface PermissionDenial {
  pattern: string;
  label: string;
}

export interface PermissionRequestResult {
  denied: PermissionDenial[];
  error: string | null;
}

export function hostPatternForUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

/** Requests host permissions for each configured non-mock provider. */
export async function requestProviderPermissions(
  settings: Settings,
): Promise<PermissionRequestResult> {
  const urls: { pattern: string; label: string }[] = [];
  if (settings.provider.kind !== ProviderKind.Mock) {
    const p = hostPatternForUrl(settings.provider.baseUrl);
    if (p) urls.push({ pattern: p, label: 'primary' });
  }
  if (settings.fallbackProvider && settings.fallbackProvider.kind !== ProviderKind.Mock) {
    const p = hostPatternForUrl(settings.fallbackProvider.baseUrl);
    if (p) urls.push({ pattern: p, label: 'backup' });
  }

  const denied: PermissionDenial[] = [];
  for (const { pattern, label } of urls) {
    try {
      const granted = await chrome.permissions.request({ origins: [pattern] });
      if (!granted) denied.push({ pattern, label });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return {
        denied,
        error: `Could not request permission for ${label} (${pattern}): ${detail}`,
      };
    }
  }
  return { denied, error: null };
}

export function deniedPermissionMessage({ label, pattern }: PermissionDenial): string {
  return `Permission for ${label} (${pattern}) was not granted — AI checks will fail until it's granted.`;
}

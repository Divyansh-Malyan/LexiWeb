import { browser } from 'wxt/browser';

export function getSiteOrigin(
  url: string
): string | null {
  try {
    const parsedURL = new URL(url);

    if (
      parsedURL.protocol !== 'https:' &&
      parsedURL.protocol !== 'http:'
    ) {
      return null;
    }

    return parsedURL.origin;
  } catch {
    return null;
  }
}

export function getHostPattern(origin: string): string {
  const url = new URL(origin);

  return `${url.protocol}//${url.hostname}/*`;
}

export async function hasSitePermission(
  origin: string
): Promise<boolean> {
  return browser.permissions.contains({
    origins: [getHostPattern(origin)],
  });
}

export async function requestSitePermission(
  origin: string
): Promise<boolean> {
  return browser.permissions.request({
    origins: [getHostPattern(origin)],
  });
}

export async function revokeSitePermission(
  origin: string
): Promise<boolean> {
  return browser.permissions.remove({
    origins: [getHostPattern(origin)],
  });
}
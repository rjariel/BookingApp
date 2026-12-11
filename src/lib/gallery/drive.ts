import 'server-only';
import { createSign } from 'node:crypto';
import type { DriveCredentials } from './config';
import type { DriveFile, DriveListing } from './types';

/**
 * Minimal Google Drive v3 client for the gallery: a service-account JWT
 * exchanged for a read-only access token, then plain `fetch`. This avoids the
 * `googleapis` / `google-auth-library` packages for three HTTP calls.
 */

const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/drive/v3';
export const CALL_TIMEOUT_MS = 8_000;
export const REFRESH_TIMEOUT_MS = 20_000;

/** A Drive/API failure with the HTTP status, for the refresh_failed log line. */
export class DriveError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'DriveError';
  }
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString('base64url');

let cachedToken: { token: string; expiresAt: number; email: string } | null = null;

async function accessToken(creds: DriveCredentials, signal: AbortSignal): Promise<string> {
  const now = Date.now();
  if (
    cachedToken &&
    cachedToken.email === creds.clientEmail &&
    cachedToken.expiresAt > now + 60_000
  ) {
    return cachedToken.token;
  }
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({ iss: creds.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const assertion = `${header}.${claims}.${b64url(signer.sign(creds.privateKey))}`;

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]),
    cache: 'no-store',
  });
  if (!res.ok) throw new DriveError('token request failed', res.status);
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new DriveError('token response malformed', res.status);
  cachedToken = {
    token: body.access_token,
    expiresAt: now + (body.expires_in ?? 3600) * 1000,
    email: creds.clientEmail,
  };
  return body.access_token;
}

async function driveGet<T>(url: string, token: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]),
    cache: 'no-store',
  });
  if (!res.ok) throw new DriveError(`drive request failed`, res.status);
  return (await res.json()) as T;
}

const FILE_FIELDS =
  'nextPageToken,files(id,name,mimeType,description,createdTime,modifiedTime,md5Checksum,size,imageMediaMetadata(width,height,rotation))';

async function listAll<T>(
  q: string,
  fields: string,
  token: string,
  signal: AbortSignal,
): Promise<T[]> {
  const out: T[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ q, fields, pageSize: '1000', spaces: 'drive' });
    params.set('supportsAllDrives', 'true');
    params.set('includeItemsFromAllDrives', 'true');
    if (pageToken) params.set('pageToken', pageToken);
    const page = await driveGet<{ files?: T[]; nextPageToken?: string }>(
      `${API}/files?${params}`,
      token,
      signal,
    );
    if (!Array.isArray(page.files)) throw new DriveError('drive list malformed');
    out.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out;
}

/** Lists the gallery folder. Throws on any failure (including a root folder we can't see). */
export async function fetchDriveListing(creds: DriveCredentials): Promise<DriveListing> {
  const signal = AbortSignal.timeout(REFRESH_TIMEOUT_MS);
  const token = await accessToken(creds, signal);

  // An unshared root makes the folder query below return an empty list, which
  // would look like "no photos". Read the root itself first so that's a 404.
  const root = await driveGet<{ id?: string; trashed?: boolean }>(
    `${API}/files/${encodeURIComponent(creds.folderId)}?fields=id,trashed&supportsAllDrives=true`,
    token,
    signal,
  );
  if (!root.id || root.trashed) throw new DriveError('gallery root folder unavailable', 404);

  const subfolders = await listAll<{ id: string; name: string }>(
    `'${creds.folderId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    'nextPageToken,files(id,name)',
    token,
    signal,
  );
  const folders = await Promise.all(
    subfolders.map(async (f) => ({
      id: f.id,
      name: f.name,
      files: await listAll<DriveFile>(
        `'${f.id}' in parents and trashed=false and mimeType contains 'image/'`,
        FILE_FIELDS,
        token,
        signal,
      ),
    })),
  );
  return { folders };
}

/** Downloads one file's bytes. */
export async function fetchDriveFile(creds: DriveCredentials, fileId: string): Promise<Buffer> {
  const signal = AbortSignal.timeout(REFRESH_TIMEOUT_MS);
  const token = await accessToken(creds, signal);
  const res = await fetch(
    `${API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]),
      cache: 'no-store',
    },
  );
  if (!res.ok) throw new DriveError('drive media request failed', res.status);
  return Buffer.from(await res.arrayBuffer());
}

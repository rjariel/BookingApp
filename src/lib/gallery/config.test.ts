import { describe, expect, it } from 'vitest';
import { driveCredentials, gallerySource } from './config';

describe('gallerySource', () => {
  it('defaults to drive', () => {
    expect(gallerySource({})).toBe('drive');
    expect(gallerySource({ GALLERY_SOURCE: 'bundled' })).toBe('bundled');
  });
  it('refuses fixture mode in production', () => {
    expect(() => gallerySource({ GALLERY_SOURCE: 'fixture', VERCEL_ENV: 'production' })).toThrow();
    expect(gallerySource({ GALLERY_SOURCE: 'fixture', VERCEL_ENV: 'preview' })).toBe('fixture');
  });
});

describe('driveCredentials', () => {
  it('is null unless all three are set, and restores key newlines', () => {
    expect(driveCredentials({ GOOGLE_DRIVE_GALLERY_FOLDER_ID: 'x' })).toBeNull();
    const c = driveCredentials({
      GOOGLE_DRIVE_GALLERY_FOLDER_ID: 'folder',
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sa@example.iam.gserviceaccount.com',
      GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: '-----BEGIN KEY-----\\nabc\\n-----END KEY-----',
    });
    expect(c?.privateKey).toBe('-----BEGIN KEY-----\nabc\n-----END KEY-----');
  });
});

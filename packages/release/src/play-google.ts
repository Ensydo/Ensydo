/**
 * play.ts's `Edits` on the real Google Play Developer API (androidpublisher v3), with Google's own
 * client and auth library (no hand-made JWTs). Loaded only by the `play-*` commands: the other release
 * steps run without an install. Tried on real releases (the `play` job), so not unit-tested
 * (vitest.config.ts); its decisions are in play.ts.
 */
import { createReadStream } from 'node:fs';
import { androidpublisher, auth } from '@googleapis/androidpublisher';
import { type Edits, PACKAGE } from './play.ts';

/** The client for the base64 service-account key (PLAY_SERVICE_ACCOUNT_B64) */
function client(keyB64: string) {
  let credentials: { client_email?: string; private_key?: string };
  try {
    credentials = JSON.parse(Buffer.from(keyB64.trim(), 'base64').toString('utf8'));
  } catch {
    // Not the parser's message: it quotes the text it read.
    throw new Error('PLAY_SERVICE_ACCOUNT_B64 is not a base64 JSON key');
  }
  if (!credentials.client_email || !credentials.private_key)
    throw new Error('PLAY_SERVICE_ACCOUNT_B64 has no client_email or private_key');
  return androidpublisher({
    version: 'v3',
    auth: new auth.JWT({
      email: credentials.client_email,
      key: credentials.private_key,
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    }),
  });
}

/**
 * The SHA-256 of every certificate Play signed the APKs of bundle `versionCode` with, one per key
 * (https://developers.google.com/android-publisher/api-ref/rest/v3/generatedapks/list)
 */
export async function googleCerts(
  keyB64: string,
  versionCode: number,
  packageName = PACKAGE,
): Promise<string[]> {
  const { data } = await client(keyB64).generatedapks.list({ packageName, versionCode });
  return (data.generatedApks ?? []).map((k) => k.certificateSha256Hash ?? '');
}

/** The edits for the key */
export function googleEdits(keyB64: string, packageName = PACKAGE): Edits {
  const e = client(keyB64).edits;
  return {
    insert: async () => (await e.insert({ packageName })).data.id!,
    bundles: async (editId) =>
      ((await e.bundles.list({ packageName, editId })).data.bundles ?? []).map(
        (b) => b.versionCode!,
      ),
    upload: async (editId, file) =>
      (
        await e.bundles.upload(
          {
            packageName,
            editId,
            media: { mimeType: 'application/octet-stream', body: createReadStream(file) },
          },
          // A bundle is tens of MB, and Play processes it before answering.
          { timeout: 12 * 60_000 },
        )
      ).data.versionCode!,
    tracks: async (editId) =>
      ((await e.tracks.list({ packageName, editId })).data.tracks ?? []).map((t) => t.track!),
    setTrack: async (editId, track, release) => {
      await e.tracks.update({
        packageName,
        editId,
        track,
        requestBody: { track, releases: [release] },
      });
    },
    deobfuscation: async (editId, apkVersionCode, file) => {
      await e.deobfuscationfiles.upload(
        {
          packageName,
          editId,
          apkVersionCode,
          deobfuscationFileType: 'proguard',
          media: { mimeType: 'application/octet-stream', body: createReadStream(file) },
        },
        { timeout: 12 * 60_000 },
      );
    },
    validate: async (editId) => {
      await e.validate({ packageName, editId });
    },
    commit: async (editId) => {
      await e.commit({ packageName, editId });
    },
    remove: async (editId) => {
      await e.delete({ packageName, editId });
    },
  };
}

import { UuidSchema } from '@ensydo/core/protocol';
import { vValidator } from '@hono/valibot-validator';
import { Hono } from 'hono';
import * as v from 'valibot';
import { pausedSpaces } from '../billing';
import { streamedBody } from '../body-limit';
import { copyFileTo, deleteFile, FileError, getFile, missingFiles, putFile } from '../files';
import type { RouteContext } from './context';

const FileParams = v.object({ space: UuidSchema, id: UuidSchema });
/** Files asked about at a time (core's restoreFiles asks 500) */
const MAX_ASKED = 500;

/** Attachments: encrypted files, per list (see files.ts). */
export function fileRoutes({ config, sql, requireUser }: RouteContext) {
  const { files: maxFiles, lists: maxLists } = config.limits ?? {};
  const filesOn = () => {
    if (!config.files) throw new FileError('files_off', 404);
    return maxFiles || maxLists ? { ...config.files, maxFiles, maxLists } : config.files;
  };

  /** With billing on, a list whose owner's plan doesn't sync takes no new files (402). */
  const paused = async (userId: string, space: string) =>
    !!config.billing && (await pausedSpaces(sql, userId, [space])).has(space);

  return new Hono()
    .put(
      '/spaces/:space/files/:id',
      // putFile stops the stream at the file size limit.
      streamedBody,
      requireUser,
      vValidator('param', FileParams),
      vValidator('query', v.object({ item: UuidSchema })),
      async (c) => {
        const files = filesOn();
        const { space, id } = c.req.valid('param');
        if (await paused(c.var.user.id, space)) return c.json({ error: 'sync_paused' }, 402);
        const length = c.req.header('content-length');
        await putFile(
          sql,
          files,
          {
            space,
            id,
            item: c.req.valid('query').item,
            user: c.var.user.id,
            length: length ? Number(length) : undefined,
          },
          c.req.raw.body,
        );
        return c.body(null, 204);
      },
    )
    .get('/spaces/:space/files/:id', requireUser, vValidator('param', FileParams), async (c) => {
      const { space, id } = c.req.valid('param');
      const file = await getFile(sql, filesOn(), space, id, c.var.user.id);
      return c.body(file.stream, 200, {
        'content-type': 'application/octet-stream',
        'content-length': String(file.size),
        // A file never changes under its ID.
        'cache-control': 'private, max-age=31536000, immutable',
      });
    })
    .delete('/spaces/:space/files/:id', requireUser, vValidator('param', FileParams), async (c) => {
      const { space, id } = c.req.valid('param');
      await deleteFile(sql, filesOn(), space, id, c.var.user.id);
      return c.body(null, 204);
    })
    .post(
      '/spaces/:space/files/:id/copy',
      requireUser,
      vValidator('param', FileParams),
      // `source`: the file it's a copy of, when that's another ID (a duplicate's); else `:id`.
      vValidator(
        'json',
        v.object({ from: UuidSchema, item: UuidSchema, source: v.optional(UuidSchema) }),
      ),
      async (c) => {
        const { space, id } = c.req.valid('param');
        const { from, item, source = id } = c.req.valid('json');
        if (await paused(c.var.user.id, space)) return c.json({ error: 'sync_paused' }, 402);
        await copyFileTo(sql, filesOn(), { from, source, space, id, item, user: c.var.user.id });
        return c.body(null, 204);
      },
    )
    .post(
      '/files/missing',
      requireUser,
      vValidator('json', v.object({ files: v.pipe(v.array(FileParams), v.maxLength(MAX_ASKED)) })),
      async (c) => {
        filesOn();
        const missing = await missingFiles(sql, c.var.user.id, c.req.valid('json').files);
        return c.json({ missing });
      },
    );
}

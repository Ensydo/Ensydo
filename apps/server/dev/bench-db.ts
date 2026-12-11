/**
 * Load tests: what the server stores per user (records, rows and bytes), for apps/cli/dev/seed.ts.
 * By user ID: addresses are sealed (the data key).
 *   pnpm exec tsx dev/bench-db.ts [database url]
 */
import postgres from 'postgres';

const url = process.argv[2] ?? 'postgres://ensydo:ensydo@127.0.0.1:55432/ensydo_e2e';
const sql = postgres(url, { onnotice: () => {} });
const rows = await sql`
  select u.id as user_id, count(r.*)::int as records,
    coalesce(sum(octet_length(r.ciphertext)), 0)::bigint as ciphertext_bytes,
    coalesce(avg(octet_length(r.ciphertext)), 0)::int as avg_bytes
  from users u
  join space_members m on m.user_id = u.id
  join records r on r.space_id = m.space_id
  group by u.id order by records`;
console.table(rows);
const [size] = await sql`
  select pg_total_relation_size('records') as total, pg_relation_size('records') as heap,
    pg_indexes_size('records') as indexes, (select count(*) from records)::int as rows`;
console.log('records table:', size);
await sql.end();

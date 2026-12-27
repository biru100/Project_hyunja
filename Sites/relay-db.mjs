// Exercise the exact D1 migration, SQL and BLOB round-trip in local SQLite.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

export function relayDatabase() {
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('0000_rtc_relay.sql',import.meta.url),'utf8'));
  return {
    prepare(sql) {
      const stmt=db.prepare(sql);
      return {bind(...args) {
        const values=args.map(v=>v instanceof ArrayBuffer ? new Uint8Array(v) : v);
        return {
          run:()=>stmt.run(...values),
          first() {
            const row=stmt.get(...values);
            if (row?.packet) row.packet=Array.from(row.packet);
            return row;
          }
        };
      }};
    },
    batch:queries=>queries.map(q=>q.run()),
    count:()=>db.prepare('SELECT count(*) AS total FROM rtc_relay').get().total,
    close:()=>db.close()
  };
}

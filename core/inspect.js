'use strict';
/*
 * schema 自省：解密后先跑这个，确认微信 4.2.x 的表/列形状。
 * 输出每个库的表名、行数、列清单与一行样例（样例里的敏感列会被截断）。
 */
const db = require('./db');

const SENSITIVE = /content|message_content|compress|source|buffer|raw|data|xml|extra/i;

function inspect(limitSample) {
  const dbs = db.listDecrypted();
  const out = [];
  for (const d of dbs) {
    let conn;
    try { conn = db.open(d.path); } catch (e) { out.push({ rel: d.rel, error: e.message }); continue; }
    const item = { rel: d.rel, bytes: require('fs').statSync(d.path).size, tables: [] };
    const names = db.tableNames(conn).filter(n => !n.startsWith('sqlite_'));
    for (const name of names) {
      const cols = db.columns(conn, name).map(c => c.name);
      let rows = null;
      try { rows = conn.prepare(`SELECT COUNT(*) c FROM "${name.replace(/"/g, '""')}"`).get().c; } catch (e) {}
      const entry = { name, rows, cols };
      if (limitSample && rows > 0) {
        const sample = db.tryGet(conn, `SELECT * FROM "${name.replace(/"/g, '""')}" LIMIT 1`);
        if (sample) {
          entry.sample = {};
          for (const [k, v] of Object.entries(sample)) {
            if (SENSITIVE.test(k)) {
              const t = db.decodeText(v);
              entry.sample[k] = typeof v === 'string' || Buffer.isBuffer(v)
                ? String(t).slice(0, 120).replace(/\s+/g, ' ')
                : v;
            } else {
              entry.sample[k] = typeof v === 'object' && v !== null && !Buffer.isBuffer(v) ? String(v) : v;
            }
          }
        }
      }
      item.tables.push(entry);
    }
    conn.close();
    out.push(item);
  }
  return out;
}

module.exports = { inspect };

if (require.main === module) {
  const sample = process.argv.includes('--sample');
  console.log(JSON.stringify(inspect(sample), null, 2));
}

// crm-data.mjs: a made-up sales database for trying reads from another node. The row counts of customers, products, orders and order lines are those of
// Microsoft's AdventureWorks sample; every name and value is generated, and the same seed gives the same database.
//   node tools/crm-data.mjs crm.sqlite [seed]
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const COUNTS = { reps: 60, companies: 2000, customers: 18484, products: 504, orders: 31465, order_lines: 121317, activities: 90000 };

export function makeCrm(file, { seed = 1, scale = 1 } = {}) {
  let s = seed >>> 0;
  const random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const upTo = (n) => 1 + Math.floor(random() * n), pick = (list) => list[Math.floor(random() * list.length)];
  const FIRST = ['Ada', 'Bruno', 'Chen', 'Dara', 'Emeka', 'Farah', 'Goran', 'Hana', 'Ines', 'Jonas', 'Kavya', 'Luis', 'Mina', 'Noor', 'Otto', 'Priya', 'Quinn', 'Rosa', 'Sven', 'Tariq', 'Uma', 'Vera', 'Wen', 'Yusuf', 'Zora'];
  const LAST = ['Abara', 'Bell', 'Castro', 'Dahl', 'Eze', 'Fuentes', 'Grant', 'Haddad', 'Ivanov', 'Jensen', 'Kapoor', 'Lund', 'Mori', 'Nwosu', 'Ortiz', 'Park', 'Rossi', 'Sato', 'Tran', 'Ueda', 'Vargas', 'Weber', 'Xu', 'Young', 'Zeman'];
  const CITY = ['Nashville', 'Leeds', 'Porto', 'Osaka', 'Lagos', 'Quito', 'Turin', 'Perth', 'Pune', 'Tromso'];
  const WORD = ['renewal', 'quote', 'delivery', 'invoice', 'demo', 'upgrade', 'return', 'follow', 'budget', 'trial', 'contract', 'training'];
  const date = () => new Date(Date.UTC(2023, 0, 1) + Math.floor(random() * 1300) * 86400000).toISOString().slice(0, 10);
  const n = Object.fromEntries(Object.entries(COUNTS).map(([k, v]) => [k, Math.max(1, Math.round(v * scale))]));

  fs.rmSync(file, { force: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA page_size = 4096;
    CREATE TABLE reps (id INTEGER PRIMARY KEY, name TEXT, region TEXT);
    CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT, city TEXT, rep_id INTEGER REFERENCES reps(id));
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, email TEXT, city TEXT, company_id INTEGER REFERENCES companies(id));
    CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price REAL);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), rep_id INTEGER REFERENCES reps(id), placed TEXT, status TEXT);
    CREATE TABLE order_lines (id INTEGER PRIMARY KEY, order_id INTEGER REFERENCES orders(id), product_id INTEGER REFERENCES products(id), quantity INTEGER, price REAL);
    CREATE TABLE activities (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), happened TEXT, note TEXT);
    BEGIN;`);
  const into = (table, cols) => db.prepare(`INSERT INTO ${table} VALUES (${Array(cols).fill('?').join(',')})`);
  const each = (count, add) => { for (let id = 1; id <= count; id++) add(id); };
  const rep = into('reps', 3), company = into('companies', 4), customer = into('customers', 5), product = into('products', 3), order = into('orders', 5), line = into('order_lines', 5), activity = into('activities', 4);
  const prices = [];
  each(n.reps, (id) => rep.run(id, `${pick(FIRST)} ${pick(LAST)}`, pick(['North', 'South', 'East', 'West'])));
  each(n.companies, (id) => company.run(id, `${pick(LAST)} ${pick(['Works', 'Supply', 'Cycles', 'Traders', 'Outfitters'])} ${id}`, pick(CITY), upTo(n.reps)));
  each(n.customers, (id) => { const f = pick(FIRST), l = pick(LAST); customer.run(id, `${f} ${l}`, `${f}.${l}.${id}@example.com`.toLowerCase(), pick(CITY), upTo(n.companies)); });
  each(n.products, (id) => { prices[id] = Math.round(random() * 90000) / 100 + 1; product.run(id, `${pick(['Road', 'Trail', 'Touring', 'City'])} part ${id}`, prices[id]); });
  each(n.orders, (id) => order.run(id, upTo(n.customers), upTo(n.reps), date(), pick(['shipped', 'shipped', 'shipped', 'open', 'returned'])));
  // every order has a line; the rest fall on orders in turn, so one order's lines sit near each other as they would if written together
  let lineId = 0;
  const extra = Array(n.orders + 1).fill(1);
  for (let i = n.orders; i < n.order_lines; i++) extra[upTo(n.orders)]++;
  each(n.orders, (id) => { for (let k = 0; k < extra[id]; k++) { const p = upTo(n.products); line.run(++lineId, id, p, upTo(5), prices[p]); } });
  each(n.activities, (id) => activity.run(id, upTo(n.customers), date(), `${pick(WORD)} ${pick(WORD)} with ${pick(FIRST)} about the ${pick(WORD)}; ${pick(WORD)} next`));
  db.exec(`COMMIT;
    CREATE INDEX customers_company ON customers(company_id);
    CREATE INDEX orders_customer ON orders(customer_id);
    CREATE INDEX lines_order ON order_lines(order_id);
    CREATE INDEX activities_customer ON activities(customer_id);
    VACUUM;`);
  db.close();
  return n;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , file = 'crm.sqlite', seed = '1'] = process.argv;
  console.log(makeCrm(file, { seed: Number(seed) }), `${fs.statSync(file).size} bytes in ${file}`);
}

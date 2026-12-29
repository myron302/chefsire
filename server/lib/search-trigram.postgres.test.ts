import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PG_URL, connectLocalPg, ddl } from '../test-support/authz-pg-harness';

// Missing test configuration is a failure, never a skipped green CI batch.
assert.ok(PG_URL, 'CS_TEST_PG_URL must point at a disposable loopback test database');
const local = await connectLocalPg();
const previous = process.env.SEARCH_TRIGRAM_ENABLED;
test.after(async () => { if (previous === undefined) delete process.env.SEARCH_TRIGRAM_ENABLED; else process.env.SEARCH_TRIGRAM_ENABLED = previous; await local.end(); });
const schema = await import('../../shared/schema');
await local.query(`DROP TABLE IF EXISTS products, recipes, posts, users, clubs, club_memberships, follows CASCADE;
  ${ddl(schema.users, 'users', ', UNIQUE(username), UNIQUE(email)')};
  ${ddl(schema.products, 'products')}; ${ddl(schema.recipes, 'recipes')};
  ${ddl(schema.posts, 'posts')}; ${ddl(schema.clubs, 'clubs')}; ${ddl(schema.clubMemberships, 'club_memberships')}; ${ddl(schema.follows, 'follows')};
  TRUNCATE account_status;`);
const { storage } = await import('../storage');
const { RecipeService } = await import('../services/recipe.service');
const { db } = await import('../db');
const owner = (await local.query(`INSERT INTO users(username,email,password,display_name) VALUES ('whiskey','a@test','x','Whiskey Chef') RETURNING id`)).rows[0].id;
const hidden: string[] = [];
for (const [i, status] of ['suspended', 'deactivated', 'closed'].entries()) {
  const id = (await local.query(`INSERT INTO users(username,email,password,display_name) VALUES ($1,$2,'x','Whiskey Hidden') RETURNING id`, [`whiskeyhidden${i}`, `${i}@test`])).rows[0].id;
  hidden.push(id);
  await local.query(`INSERT INTO account_status(user_id,status) VALUES ($1,$2)`, [id,status]);
}
for (const [name, seller, active, category] of [
  ['Whiskey',owner,true,'ingredients'], ['Bourbon Whiskey',owner,true,'ingredients'],
  ['Whiskey inactive',owner,false,'ingredients'], ...hidden.map(id => ['Whiskey hidden', id, true, 'ingredients'])
]) await local.query(`INSERT INTO products(seller_id,name,description,price,category,is_active,pickup_location) VALUES ($1,$2,'A bottle',10,$4,$3,'NY')`, [seller,name,active,category]);
const club = (await local.query(`INSERT INTO clubs(creator_id,name,is_public) VALUES ($1,'secret',false) RETURNING id`, [owner])).rows[0].id;
await local.query(`INSERT INTO recipes(title,ingredients,instructions,origin_club_id) VALUES
  ('Spaghetti','["tomato"]','["cook"]',NULL), ('Spaghetti Bolognese','["beef"]','["cook"]',NULL),
  ('Spaghetti Secret','["secret"]','["secret"]',$1)`, [club]);
const searchRecipes = (q: string, viewerId?: string) => RecipeService.searchLocalRecipes(db, { q, viewerId });
const migration = await fs.readFile(new URL('../../docs/sql-pending/search-trigram-phase1.sql.txt', import.meta.url), 'utf8');
const apply = async () => { for (const statement of migration.replace(/^--.*$/gm, '').split(';').filter(s => s.trim())) await local.query(statement); };

test('default-off keeps existing matching and does not require pg_trgm', async () => {
  delete process.env.SEARCH_TRIGRAM_ENABLED;
  // Assert the generated SQL stays extension-free even if a preceding suite installed pg_trgm.
  const queries: string[] = [];
  const query = local.query.bind(local);
  (local as any).query = (q: any, ...args: any[]) => { queries.push(typeof q === 'string' ? q : q.text); return (query as any)(q,...args); };
  try {
    assert.equal((await storage.searchProducts('wiskey')).length, 0);
    assert.equal((await storage.searchProducts('whisk')).length, 2);
    assert.equal((await searchRecipes('spagetti')).length, 0);
    await storage.searchUsers('whisk');
    assert.doesNotMatch(queries.join('\n'), /similarity\(| % | %> /);
  } finally { (local as any).query = query; }
});

test('manual additive migration is rerunnable and enabled search ranks exact names first', async () => {
  await apply(); await apply();
  process.env.SEARCH_TRIGRAM_ENABLED = 'true';
  assert.deepEqual((await storage.searchProducts('whiskey')).map(p => p.name), ['Whiskey','Bourbon Whiskey']);
  assert.deepEqual((await storage.searchProducts('wiskey')).map(p => p.name), ['Whiskey','Bourbon Whiskey']);
  assert.deepEqual((await searchRecipes('spagetti')).map(r => r.title), ['Spaghetti','Spaghetti Bolognese']);
  assert.equal((await searchRecipes('spaghetti'))[0].title, 'Spaghetti');
  assert.equal((await storage.searchUsers('whiskey'))[0].username, 'whiskey');
  assert.deepEqual((await storage.searchUsers('wiskey')).map(u => u.username), ['whiskey']);
});

test('fuzzy candidates preserve club privacy, inactive/hidden-seller filtering and category/location filters', async () => {
  process.env.SEARCH_TRIGRAM_ENABLED = 'true';
  assert.ok(!(await searchRecipes('spagetti')).some(r => r.title.includes('Secret')));
  assert.ok((await searchRecipes('spagetti', owner)).some(r => r.title.includes('Secret')));
  assert.equal((await storage.searchProducts('wiskey','ingredients','NY')).length, 2);
  assert.equal((await storage.searchProducts('wiskey','tools')).length, 0);
  assert.equal((await storage.searchProducts('wiskey',undefined,'LA')).length, 0);
  const sellerProducts = await storage.searchProducts('Whiskey Chef');
  assert.equal(sellerProducts.length, 2, 'seller display-name discovery must return real active products');
  assert.ok(sellerProducts.every(p => p.sellerId === owner));
});

test('short/partial/literal wildcard and injection-like input remain bounded matches', async () => {
  process.env.SEARCH_TRIGRAM_ENABLED = 'true';
  assert.equal((await storage.searchProducts('wh')).length, 2);
  const literalIds = (await local.query(`INSERT INTO products(seller_id,name,description,price,category) VALUES
    ($1,'50%_sale','literal',1,'tools'), ($1,'50 sale','decoy',1,'tools') RETURNING id`, [owner])).rows.map(r => r.id);
  try {
    assert.deepEqual((await storage.searchProducts('50%_')).map(p => p.name), ['50%_sale'], 'wildcard characters are literal, not fuzzy punctuation');
  } finally { await local.query('DELETE FROM products WHERE id = ANY($1::varchar[])', [literalIds]); }
  assert.equal((await storage.searchProducts("x' OR 1=1 --")).length, 0);
  assert.equal((await storage.searchProducts('zzzzzzzzz')).length, 0);
});

test('real HTTP search routes use fuzzy matching and keep response contracts, filters and viewer privacy', async () => {
  process.env.SEARCH_TRIGRAM_ENABLED = 'true';
  const { default: express } = await import('express');
  const { testAuthHeader } = await import('../test-support/auth-test-env');
  const app = express();
  app.use('/api/search', (await import('../routes/search')).default);
  app.use('/api/users', (await import('../routes/users')).default);
  app.use('/api/recipes', (await import('../routes/recipes')).default);
  app.use('/api/marketplace', (await import('../routes/marketplace')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(r => server.on('listening',r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    assert.ok(String(input).startsWith(base), 'no external provider call is expected for ChefSire-only search');
    return realFetch(input,init);
  }) as typeof fetch;
  const get = async (path: string, signedIn = false) => {
    const response = await fetch(base + path, signedIn ? { headers: testAuthHeader(owner) } : undefined);
    assert.equal(response.status,200,path);
    return response.json();
  };
  try {
    const autocomplete = await get('/api/search/autocomplete?q=spagetti&source=chefsire');
    for (const category of ['users','recipes','drinks','reviews','petFoods']) assert.ok(Array.isArray(autocomplete[category]),category);
    assert.deepEqual(autocomplete.recipes.map((r: any) => r.title),['Spaghetti','Spaghetti Bolognese']);
    assert.equal(autocomplete.source,'chefsire');
    assert.equal(autocomplete.query,'spagetti');
    const users = await get('/api/users/search?q=wiskey');
    assert.deepEqual(users.users.map((u: any) => u.username),['whiskey']);
    assert.ok(!JSON.stringify(users).includes('a@test'),'existing public user serializer stays in use');
    const products = await get('/api/marketplace/products?query=wiskey&category=ingredients&location=NY');
    assert.deepEqual(products.products.map((p: any) => p.name),['Whiskey','Bourbon Whiskey']);
    assert.equal(products.total,2);
    assert.equal((await get('/api/marketplace/products?query=wiskey&location=LA')).products.length,0);
    const sellerFixtures = [
      ['juniper-exact-seller', 'Juniper Grove', 'Stone Bowl', '2022-01-01'],
      ['juniper-prefix-seller', 'Juniper Grove Pantry', 'Steel Plate', '2023-01-01'],
      ['juniper-fuzzy-seller', 'Juniper Grov', 'Glass Pitcher', '2024-01-01'],
      ['juniper-title-decoy', 'Oak Pantry', 'Juniper Grove Kit', '2025-01-01'],
      ['saffronmarket', 'Copper Kitchen', 'Wood Spoon', '2022-01-01'],
      ['saffronmarkets', 'Bronze Kitchen', 'Saffronmarket Bag', '2025-01-01'],
    ];
    const sellerIds: string[] = [];
    try {
      for (const [username, displayName, title, createdAt] of sellerFixtures) {
        const { id } = (await local.query(
          'INSERT INTO users(username,email,password,display_name) VALUES ($1,$2,$3,$4) RETURNING id',
          [username, `${username}@test`, 'x', displayName]
        )).rows[0];
        sellerIds.push(id);
        await local.query(
          `INSERT INTO products(seller_id,name,description,price,category,is_active,pickup_location,created_at)
           VALUES ($1,$2,'Shelf item',10,'ingredients',true,'NY',$3)`,
          [id, title, createdAt]
        );
      }
      const searchNames = async (query: string) => {
        const result = await get(`/api/marketplace/products?query=${encodeURIComponent(query)}&category=ingredients&location=NY`);
        return result.products.map((p: any) => p.name);
      };
      assert.deepEqual(await searchNames('Juniper Grove'),
        ['Stone Bowl', 'Juniper Grove Kit', 'Steel Plate', 'Glass Pitcher'],
        'an exact seller display name beats newer product and seller prefixes and fuzzy candidates');
      assert.deepEqual(await searchNames('saffronmarket'), ['Wood Spoon', 'Saffronmarket Bag'],
        'an exact seller username beats a newer product and username prefix');
    } finally {
      if (sellerIds.length) {
        await local.query('DELETE FROM products WHERE seller_id = ANY($1::varchar[])', [sellerIds]);
        await local.query('DELETE FROM users WHERE id = ANY($1::varchar[])', [sellerIds]);
      }
    }
    const recipes = await get('/api/recipes/search?q=spagetti&source=chefsire');
    assert.equal(recipes.ok,true);
    assert.ok(Array.isArray(recipes.items),'existing recipe route serializes results as items');
    assert.equal('results' in recipes,false,'do not change the existing response contract');
    assert.deepEqual(recipes.items.map((r: any) => r.title),['Spaghetti','Spaghetti Bolognese']);
    const member = await get('/api/search/autocomplete?q=spagetti&source=chefsire',true);
    assert.ok(member.recipes.some((r: any) => r.title === 'Spaghetti Secret'),'viewer comes from the verified session');
    for (const path of ['/api/search/autocomplete','/api/users/search','/api/recipes/search','/api/marketplace/products']) {
      assert.equal((await fetch(base + path + '?q[]=bad')).status,400,path);
    }
    delete process.env.SEARCH_TRIGRAM_ENABLED;
    const legacy = await get('/api/marketplace/products?query=wiskey');
    assert.deepEqual(legacy.products,[],'flag-off HTTP route retains the legacy match set');
  } finally {
    globalThis.fetch = realFetch;
    await new Promise<void>(r => server.close(() => r()));
  }
});

test('20k-product corpus selects the trigram index for the actual candidate predicate', async () => {
  process.env.SEARCH_TRIGRAM_ENABLED = 'true';
  await local.query(`INSERT INTO products(seller_id,name,description,price,category) SELECT $1,'Kitchen item ' || i,md5(i::text),1,'tools' FROM generate_series(1,20000) i`, [owner]);
  await local.query('VACUUM ANALYZE products');
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const { sql } = await import('drizzle-orm');
  const { trigramMatch } = await import('./search-trigram');
  const query = new PgDialect().sqlToQuery(sql`SELECT id FROM products WHERE ${trigramMatch(schema.products.name,'wiskey')}`);
  const plan = (await local.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ${query.sql}`,query.params)).rows[0]['QUERY PLAN'];
  assert.match(JSON.stringify(plan), /search_products_name_trgm_idx/);
  console.log('local 20k candidate execution milliseconds:', plan[0]['Execution Time']);
  assert.ok((await storage.searchProducts('wiskey')).length >= 2);
});

test('profile the full emitted recipe, user and Marketplace search SQL on representative native fixtures', async () => {
  // connectLocalPg enforces the disposable loopback database. No production/Neon connection.
  process.env.SEARCH_TRIGRAM_ENABLED = 'true';
  await local.query(`INSERT INTO users(username,email,password,display_name,bio,specialty)
    SELECT 'fixturecook' || i, 'fixturecook' || i || '@test.invalid', 'x',
           'Fixture Cook ' || i, 'Kitchen notes ' || md5(i::text), 'Cooking'
    FROM generate_series(1,20000) i`);
  await local.query(`INSERT INTO recipes(title,ingredients,instructions,cuisine,meal_type)
    SELECT 'Fixture recipe ' || i, '["rice","beans"]', '["simmer"]', 'Italian','Dinner'
    FROM generate_series(1,20000) i`);
  await local.query(`INSERT INTO products(seller_id,name,description,price,category,is_active,pickup_location)
    SELECT id, 'Fixture pantry item ' || username, 'Shelf item ' || md5(username), 1,
      CASE WHEN length(username) % 2 = 0 THEN 'ingredients' ELSE 'tools' END,
      true, CASE WHEN length(username) % 2 = 0 THEN 'NY' ELSE 'LA' END
    FROM users WHERE username LIKE 'fixturecook%'`);
  await local.query('ANALYZE users; ANALYZE recipes; ANALYZE products; ANALYZE posts; ANALYZE account_status; ANALYZE clubs; ANALYZE club_memberships; ANALYZE follows;');
  const sizes = (await local.query(`SELECT
    (SELECT count(*)::int FROM users) AS users,
    (SELECT count(*)::int FROM recipes) AS recipes,
    (SELECT count(*)::int FROM products) AS products`)).rows[0];
  assert.ok(sizes.users >= 20000 && sizes.recipes >= 20000 && sizes.products >= 40000);
  console.log('CHE10 native full-query corpus', JSON.stringify(sizes));

  const original = local.query.bind(local);
  type Statement = { text: string, values: any[] };
  const profile = async <T,>(label: string, table: string, run: () => Promise<T>) => {
    const statements: Statement[] = [];
    (local as any).query = (q: any, ...args: any[]) => {
      const text = typeof q === 'string' ? q : q.text;
      if (typeof text === 'string' && /^\s*select\b/i.test(text)) {
        statements.push({text, values: typeof q === 'string' ? (args[0] ?? []) : (q.values ?? args[0] ?? [])});
      }
      return (original as any)(q,...args);
    };
    let result: T;
    try { result = await run(); } finally { (local as any).query = original; }
    const matching = statements.filter(s => s.text.toLowerCase().includes('from "' + table + '"'));
    assert.equal(matching.length, 1, label + ': capture the exact full query, not a reconstructed candidate');
    const statement = matching[0];
    const explain = await local.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + statement.text, statement.values);
    const report = explain.rows[0]['QUERY PLAN'][0];
    assert.ok(Number.isFinite(report['Execution Time']), label + ': native execution time');
    const nodes: any[] = [];
    function visit(node: any) {
      nodes.push({type:node['Node Type'], relation:node['Relation Name'], index:node['Index Name'],
        rows:node['Actual Rows'], loops:node['Actual Loops'], removed:node['Rows Removed by Filter'],
        hits:node['Shared Hit Blocks'], reads:node['Shared Read Blocks']});
      for (const child of node.Plans ?? []) visit(child);
    }
    visit(report.Plan);
    console.log('CHE10 native full-query profile', JSON.stringify({label,planningMs:report['Planning Time'],executionMs:report['Execution Time'],nodes}));
    return result;
  };

  const exact = await profile('recipe exact rare guest', 'recipes', () => searchRecipes('spaghetti'));
  assert.equal(exact[0]?.title, 'Spaghetti');
  const typo = await profile('recipe typo rare guest', 'recipes', () => searchRecipes('spagetti'));
  assert.deepEqual(typo.map(r=>r.title), ['Spaghetti','Spaghetti Bolognese']);
  const member = await profile('recipe typo rare member', 'recipes', () => searchRecipes('spagetti',owner));
  assert.ok(member.some(r=>r.title==='Spaghetti Secret'));
  const commonRecipes = await profile('recipe common title, structured filter', 'recipes', () => RecipeService.searchLocalRecipes(db,{q:'fixture recipe', cuisines:['Italian'],pageSize:24}));
  assert.equal(commonRecipes.length,24);
  assert.equal((await profile('recipe no match','recipes',()=>searchRecipes('zzzzzzzzz'))).length,0);

  assert.equal((await profile('user exact rare', 'users', () => storage.searchUsers('whiskey')))[0]?.username,'whiskey');
  assert.deepEqual((await profile('user typo rare/hidden accounts', 'users', () => storage.searchUsers('wiskey'))).map(u=>u.username),['whiskey']);
  assert.equal((await profile('user common display name','users',()=>storage.searchUsers('Fixture Cook'))).length,20);
  assert.equal((await profile('user no match','users',()=>storage.searchUsers('zzzzzzzzz'))).length,0);

  const market = await profile('product typo rare scoped', 'products', () => storage.searchProducts('wiskey','ingredients','NY'));
  assert.deepEqual(market.map(p=>p.name),['Whiskey','Bourbon Whiskey']);
  assert.equal((await profile('product exact rare scoped','products',()=>storage.searchProducts('whiskey','ingredients','NY')))[0]?.name,'Whiskey');
  assert.equal((await profile('product common title','products',()=>storage.searchProducts('Fixture pantry item'))).length,20);
  assert.equal((await profile('product common description','products',()=>storage.searchProducts('Shelf item'))).length,20);
  assert.equal((await profile('product no match','products',()=>storage.searchProducts('zzzzzzzzz'))).length,0);
  // Profile seller-only discovery at the SAME scale, with a listing-text decoy
  // and an exact-name hidden seller whose own listing also matches the text.
  // Use opaque synthetic fixtures; the existing loopback-only harness owns them.
  const sellerFixtureIds: string[] = [];
  try {
    for (const [username, displayName, title, createdAt, status] of [
      ['profile-juniper-exact','Juniper Grove','Stone Bowl','2022-01-01',null],
      ['profile-juniper-decoy','Oak Pantry','Juniper Grove Kit','2025-01-01',null],
      ['profile-juniper-hidden','Juniper Grove','Juniper Grove Hidden','2026-01-01','suspended'],
    ] as const) {
      const { id } = (await local.query(
        'INSERT INTO users(username,email,password,display_name) VALUES ($1,$2,$3,$4) RETURNING id',
        [username, `${username}@test.invalid`, 'x', displayName]
      )).rows[0];
      sellerFixtureIds.push(id);
      if (status) await local.query('INSERT INTO account_status(user_id,status) VALUES ($1,$2)', [id,status]);
      await local.query(
        `INSERT INTO products(seller_id,name,description,price,category,is_active,pickup_location,created_at)
         VALUES ($1,$2,'Shelf item',10,'ingredients',true,'NY',$3)`, [id,title,createdAt]);
    }
    await local.query('ANALYZE users; ANALYZE products; ANALYZE account_status;');
    const sellerQuery = () => storage.searchProducts('Juniper Grove','ingredients','NY');
    const optedIn = await profile('product seller display-name only, decoy and hidden seller (on)', 'products', sellerQuery);
    assert.deepEqual(optedIn.map(p=>p.name), ['Stone Bowl','Juniper Grove Kit'],
      'exact seller name ranks before newer listing prefix and hidden seller is excluded');
    assert.equal(optedIn[0].sellerId, sellerFixtureIds[0]);
    assert.ok(optedIn.every(p=>p.sellerId !== sellerFixtureIds[2]));

    // A product may satisfy all three branches simultaneously. A seller with an unrelated
    // display name can still contribute via username/title; inactive and wrong-scope
    // products must not appear even when their seller and listing both match.
    const overlapSeller = (await local.query(
      'INSERT INTO users(username,email,password,display_name) VALUES ($1,$2,$3,$4) RETURNING id',
      ['sumacridge', 'sumacridge@test.invalid', 'x', 'Sumac Ridge']
    )).rows[0].id;
    sellerFixtureIds.push(overlapSeller);
    const otherNameSeller = (await local.query(
      'INSERT INTO users(username,email,password,display_name) VALUES ($1,$2,$3,$4) RETURNING id',
      ['sumacridge2', 'sumacridge2@test.invalid', 'x', 'Unrelated Kitchen']
    )).rows[0].id;
    sellerFixtureIds.push(otherNameSeller);
    const overlapIds: string[] = [];
    for (const [seller,title,description,active,category,location] of [
      [overlapSeller,'Sumac Ridge','Sumac Ridge',true,'ingredients','NY'],
      [otherNameSeller,'Sumac Ridge Bowl','Sumac Ridge',true,'ingredients','NY'],
      [overlapSeller,'Plain Bowl','Plain description',true,'ingredients','NY'],
      [overlapSeller,'Sumac Ridge Inactive','Sumac Ridge',false,'ingredients','NY'],
      [overlapSeller,'Sumac Ridge Wrong Category','Sumac Ridge',true,'tools','NY'],
      [overlapSeller,'Sumac Ridge Wrong Location','Sumac Ridge',true,'ingredients','LA'],
    ] as const) {
      const {id} = (await local.query(
        `INSERT INTO products(seller_id,name,description,price,category,is_active,pickup_location)
         VALUES ($1,$2,$3,10,$4,$5,$6) RETURNING id`, [seller,title,description,category,active,location])).rows[0];
      overlapIds.push(id);
    }
    const overlaps = await storage.searchProducts('Sumac Ridge','ingredients','NY',0,20);
    const overlapResults = overlaps.filter(row => overlapIds.includes(row.id)).map(row=>row.id);
    assert.equal(overlapResults.length,3,'overlapping candidates occur once, only in active requested scope');
    assert.deepEqual([...overlapResults].sort(),overlapIds.slice(0,3).sort());
    assert.equal(new Set(overlaps.map(row=>row.id)).size,overlaps.length);
    await local.query('ANALYZE users; ANALYZE products;');

    // Compare the actual candidate storage query against the exact previous enabled
    // cross-table OR (same full projection, filters, rank, offset and limit). Run
    // both against this same corpus; compare ordered IDs rather than just counts.
    const { eq, and, or, ilike, desc, sql } = await import('drizzle-orm');
    const { trigramMatch, trigramOrder, literalContains, searchTerm } = await import('./search-trigram');
    const { accountHidden } = await import('./account-hidden-sql');
    const baseline = async (raw: string, category: string | undefined, location: string | undefined, offset: number, limit: number) => {
      const query = searchTerm(raw);
      const { products, users } = schema;
      const conditions: any[] = [eq(products.isActive,true), sql`NOT ${accountHidden(products.sellerId)}`];
      if (category) conditions.push(eq(products.category,category));
      if (location) conditions.push(eq(products.pickupLocation,location));
      conditions.push(or(trigramMatch(products.name,query),ilike(products.description,literalContains(query)),
        trigramMatch(users.username,query),trigramMatch(users.displayName,query)));
      const [bestNameRank,...nameScores] = trigramOrder([products.name,users.username,users.displayName],query);
      const [titleRank,...titleScores] = trigramOrder([products.name],query);
      const rows = await db.select({product:products,seller:users}).from(products)
        .innerJoin(users,eq(products.sellerId,users.id)).where(and(...conditions))
        .orderBy(bestNameRank,titleRank,...nameScores,...titleScores,desc(products.createdAt),products.id)
        .offset(offset).limit(limit);
      return rows.map(row=>({...row.product,seller:row.seller}));
    };
    for (const [q, category, location] of [
      ['Juniper Grove','ingredients','NY'], ['whiskey','ingredients','NY'], ['wiskey','ingredients','NY'],
      ['Sumac Ridge','ingredients','NY'],
      ['Fixture pantry item',undefined,undefined], ['Shelf item',undefined,undefined],
      ['Fixture Cook',undefined,undefined], ['zzzzzzzzz',undefined,undefined]
    ] as const) {
      for (const offset of [0,10]) {
        // The paired plan samples are evidence, not machine-dependent speed thresholds.
        const tag = JSON.stringify({q,category,location,offset,limit:10});
        const before = await profile('product prior enabled cross-table OR ' + tag,'products',
          () => baseline(q,category,location,offset,10));
        const after = await profile('product candidate union-set ' + tag,'products',
          () => storage.searchProducts(q,category,location,offset,10));
        assert.deepEqual(after.map(row=>row.id),before.map(row=>row.id),'ordered product identity ' + tag);
        assert.equal(new Set(after.map(row=>row.id)).size,after.length,'no union duplicates ' + tag);
        assert.deepEqual(after.map(row=>row.sellerId),before.map(row=>row.sellerId),'seller identity ' + tag);
        assert.ok(after.every(row=>row.sellerId!==sellerFixtureIds[2]),'hidden seller stays excluded ' + tag);
      }
    }

    delete process.env.SEARCH_TRIGRAM_ENABLED;
    const legacySeller = await profile('product seller display-name only, decoy and hidden seller (off)', 'products', sellerQuery);
    assert.deepEqual(legacySeller.map(p=>p.name), ['Juniper Grove Kit'],
      'legacy listing-text search intentionally does not discover seller name alone');
    assert.ok(legacySeller.every(p=>p.sellerId !== sellerFixtureIds[2]));
    assert.equal((await profile('product exact rare scoped (off)','products',()=>storage.searchProducts('whiskey','ingredients','NY'))).length,2);
    assert.equal((await profile('product common title (off)','products',()=>storage.searchProducts('Fixture pantry item'))).length,20);
    assert.equal((await profile('product no match (off)','products',()=>storage.searchProducts('zzzzzzzzz'))).length,0);
    assert.equal((await profile('recipe exact rare guest (off)','recipes',()=>searchRecipes('spaghetti'))).length,2);
  } finally {
    process.env.SEARCH_TRIGRAM_ENABLED = 'true';
    if (sellerFixtureIds.length) {
      await local.query('DELETE FROM products WHERE seller_id = ANY($1::varchar[])', [sellerFixtureIds]);
      await local.query('DELETE FROM account_status WHERE user_id = ANY($1::varchar[])', [sellerFixtureIds]);
      await local.query('DELETE FROM users WHERE id = ANY($1::varchar[])', [sellerFixtureIds]);
    }
  }
  // These are synthetic observations, not latency thresholds or evidence for enabling the live flag.
});

test('flag-off rollback remains usable without the new indexes', async () => {
  delete process.env.SEARCH_TRIGRAM_ENABLED;
  for (const name of ['search_recipes_title_trgm_idx','search_users_username_trgm_idx','search_users_display_name_trgm_idx','search_products_name_trgm_idx']) await local.query(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`);
  assert.equal((await storage.searchProducts('wiskey')).length, 0);
  assert.equal((await storage.searchProducts('whisk')).length, 2);
  assert.ok((await searchRecipes('spaghetti')).length >= 2);
});

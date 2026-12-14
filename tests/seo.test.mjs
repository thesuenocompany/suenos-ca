import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const read = path => readFileSync(path, 'utf8');
test('public SEO declarations consistently use the primary non-www host', () => {
  let declarations=0;
  for(const {path} of JSON.parse(read('config/public-manifest.json')).files.filter(f=>f.path.endsWith('.html'))){
    for(const tag of read(path).match(/<link\b[^>]*>/gi)||[]){
      if(!/rel=["'](?:canonical|alternate)["']/i.test(tag))continue;
      const href=tag.match(/href=["']([^"']+)/i)?.[1];
      if(!href?.includes('suenos.ca'))continue;
      assert.equal(new URL(href).origin,'https://suenos.ca',path);
      declarations++;
    }
  }
  assert.ok(declarations>40,'Expected to inspect the public locale pages');
  for(const path of ['sitemap.xml','image-sitemap.xml','robots.txt','data/brand-facts.json']){
    assert.ok(read(path).includes('https://suenos.ca'),path);
    assert.ok(!read(path).includes('https://www.suenos.ca'),path);
  }
});
test('public manifest hashes match the reviewed files', () => {
  for (const file of JSON.parse(read('config/public-manifest.json')).files) assert.equal(createHash('sha256').update(readFileSync(file.path)).digest('hex'), file.sha256, file.path);
});
test('finder retains its interactive map without making the server depend on the locator HTML', () => {
  const current=read('locator/index.html');
  assert.match(read('en-ca/find-a-bottle/index.html'),/<iframe[^>]+src="\/locator\/"/);
  assert.match(current,/id="search"/);
  assert.match(current,/fetch\('\/api\/public-stockists'/);
  assert.match(read('netlify.toml'),/\[functions.public-stockists\]\s+included_files = \["en-ca\/find-a-bottle\/index.html"\]/);
  assert.doesNotMatch(read('netlify/functions/public-stockists.mjs'),/readFile\('locator\//);
});
test('sitemap contains only self-canonical index targets with reciprocal alternates', () => {
  const xml=read('sitemap.xml');
  const entries=[...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)];
  const byUrl=new Map(entries.map(([,entry])=>[entry.match(/<loc>(.*?)<\/loc>/)[1],entry]));
  const prop=(tag,key)=>tag.match(new RegExp('\\b'+key+'="([^"]+)"'))?.[1];
  assert.equal(byUrl.size,entries.length);
  assert.equal([...byUrl.keys()].filter(u=>/\/(?:cocktails|cocteles)\/[^/]+\/$/.test(u)).length,22);
  for(const [url,entry] of byUrl) {
    const route=new URL(url);
    assert.equal(route.origin,'https://suenos.ca');
    assert.notEqual(route.pathname,'/');
    assert.doesNotMatch(route.pathname,/\/locator\/|\/recipe\//);
    const s=read(route.pathname.slice(1)+'index.html');
    const tags=[...s.matchAll(/<link\b[^>]*>/gi)].map(m=>m[0]);
    assert.deepEqual(tags.filter(tag=>prop(tag,'rel')==='canonical').map(tag=>prop(tag,'href')),[url]);
    assert.doesNotMatch(s,/<meta[^>]*noindex/);
    if(route.pathname==='/en-ca/') {
      assert.match(s,/<title>Sueños Tequila \| BC-Owned Tequila Made in Jalisco, Mexico<\/title>/);
      assert.match(s,/<h1[^>]*>A little vacation in a very tall bottle\.<\/h1>/);
      assert.match(s,/British Columbia-owned tequila brand founded by Gord Erickson/);
    } else assert.match(s,/<title>[^<]+ \| Sueños Tequila<\/title>/);
    const alternates=text=>Object.fromEntries([...text.matchAll(/<(?:xhtml:)?link[^>]*hreflang[^>]*>/gi)].map(([tag])=>[prop(tag,'hreflang'),prop(tag,'href')]));
    const alts=alternates(entry);
    assert.deepEqual(alts,alternates(s));
    for(const other of Object.values(alts)) assert.deepEqual(alternates(byUrl.get(other)),alts,other);
    const graphs=[...s.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)].map(([,json])=>JSON.parse(json));
    assert.ok(graphs.some(g=>g['@graph']?.some(entity=>entity['@type']==='Organization')));
    if (/\/(?:cocktails|cocteles)\/[^/]+\/$/.test(route.pathname)) {
      assert.ok(graphs.some(g=>g['@graph']?.some(entity=>entity['@type']==='Recipe'&&entity.recipeIngredient.length&&entity.recipeInstructions.length&&entity.image.length)));
    }
  }
  assert.match(read('locator/index.html'),/<meta name="robots" content="noindex, follow">/);
  assert.match(read('netlify.toml'),/for = "\/locator\/\*"[\s\S]*?X-Robots-Tag = "noindex, follow"/);
  assert.doesNotMatch(read('robots.txt'),/^Disallow:\s+\/locator/m);
  assert.match(read('en-ca/find-a-bottle/index.html'),/<details[^>]+stockist-list-fallback[^>]*>[\s\S]*?<!-- stockists:start -->[\s\S]*?<!-- stockists:end --><\/details>/);
});
test('only public sitemap index.html variants redirect to their self-canonical paths',()=>{
  const xml=read('sitemap.xml');
  const publicPaths=[...xml.matchAll(/<loc>https:\/\/suenos\.ca(\/(?:en-ca|es-mx)\/[^<]*)<\/loc>/g)].map(m=>m[1]);
  const publicSet=new Set(publicPaths);
  const redirects=read('_redirects').split('\n');
  for(const path of publicPaths) {
    assert.equal(redirects.filter(line=>line===`${path}index.html ${path} 301!`).length,1,path);
    for(const m of read(path.slice(1)+'index.html').matchAll(/\bhref=["']([^"']*)["']/g)) {
      if(!m[1]) continue;
      const url=new URL(m[1],`https://suenos.ca${path}`);
      if(!['suenos.ca','www.suenos.ca'].includes(url.hostname)) continue;
      const route=url.pathname;
      if(route.endsWith('/index.html')) assert.ok(!publicSet.has(route.slice(0,-10)),`${path} linked to duplicate ${route}`);
    }
  }
  assert.doesNotMatch(read('_redirects'),/^\/(?:investors|admin|identity-emails)[^\n]+index\.html\s+\S+\s+301!/m);
  assert.doesNotMatch(read('_redirects'),/^\/index\.html\s/m);
});

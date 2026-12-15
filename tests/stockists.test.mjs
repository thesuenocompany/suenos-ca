import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {category,loadStockists,createStockistHandler,publicAccounts,publicMunicipality,renderDirectory,PUBLIC_ACCOUNT_COLUMNS} from '../lib/stockists.mjs';
const template=readFileSync('en-ca/find-a-bottle/index.html','utf8');
const record=(overrides={})=>({id:'test-retailer',name:'Synthetic Test Retailer',type:'Liquor Store',address:'1 Test Street',lat:48,lng:-123,city:'Test City',province:'BC',phone:'250-555-0100',website:'https://example.invalid',logo_url:null,status:'Listed',deleted_at:null,notes:'PRIVATE_SENTINEL',contact:'PRIVATE_SENTINEL',budget_total:777,...overrides});
const response=(rows,total=rows.length)=>new Response(JSON.stringify(rows),{headers:{'Content-Range':`${rows.length?'0-'+(rows.length-1):'*'}/${total}`}});
const req=(path='/en-ca/find-a-bottle/',method='GET')=>new Request(`https://suenos.ca${path}`,{method});
test('current status and deletions remove accounts from both uncached HTML and API',async()=>{
  let rows=[record()],calls=0;
  const fetcher=async(url,options)=>{calls++;assert.equal(url.searchParams.get('status'),'eq.Listed');assert.equal(url.searchParams.get('deleted_at'),'is.null');assert.equal(url.searchParams.get('select'),PUBLIC_ACCOUNT_COLUMNS);assert.equal(options.cache,'no-store');return response(rows);};
  const handler=createStockistHandler({template,load:()=>loadStockists({url:'https://example.invalid',key:'public-test',fetcher})});
  for(const state of ['listed','unlisted','relisted','soft-deleted','hard-deleted']){
    rows=state==='hard-deleted'?[]:[record({status:state==='unlisted'?'Not Listed':'Listed',deleted_at:state==='soft-deleted'?'2026-11-17T00:00:00Z':null})];
    const expected=['listed','relisted'].includes(state);
    for(const path of ['/api/public-stockists','/en-ca/find-a-bottle/']){
      const result=await handler(req(path));assert.equal(result.status,200);
      assert.equal(result.headers.get('cache-control'),'no-store');assert.equal(result.headers.get('netlify-cdn-cache-control'),'no-store');
      const body=await result.text();assert.equal(body.includes('Synthetic Test Retailer'),expected,state);assert.ok(!body.includes('PRIVATE_SENTINEL'));
    }
  }
  assert.equal(calls,10,'each request must read the current source');
});
test('source failure never reuses successful retailer data and differs from an empty list',async()=>{
  let fail=false;const handler=createStockistHandler({template,load:async()=>{if(fail)throw Error('PRIVATE_SENTINEL');return publicAccounts([record()]);}});
  assert.match(await (await handler(req())).text(),/Synthetic Test Retailer/);fail=true;
  for(const path of ['/api/public-stockists','/en-ca/find-a-bottle/']){const r=await handler(req(path));assert.equal(r.status,503);assert.equal(r.headers.get('retry-after'),'60');assert.equal(r.headers.get('cache-control'),'no-store');const body=await r.text();assert.ok(!body.includes('Synthetic Test Retailer'));assert.ok(!body.includes('PRIVATE_SENTINEL'));assert.match(body,/temporarily unavailable/);}
});
test('crawler receives escaped retailer HTML without executing JavaScript; missing coordinates still appear in directory',async()=>{
  const handler=createStockistHandler({template,now:()=>new Date('2026-11-17T12:00:00Z'),load:async()=>publicAccounts([record({name:'<script>bad()</script>',lat:null,lng:null,website:'javascript:alert(1)'}),record({id:'bar',name:'Test Bar',type:'Restaurant'})])});
  const r=await handler(req());const html=await r.text();assert.equal(r.status,200);assert.match(html,/&lt;script&gt;bad\(\)&lt;\/script&gt;/);assert.ok(!html.includes('javascript:alert'));assert.match(html,/<h3[^>]*>Test City, BC<\/h3>/);assert.equal((html.match(/Confirm stock or menu availability/g)||[]).length,1);assert.match(html,/2026-11-17T12:00:00.000Z/);assert.match(html,/href="https:\/\/suenos.ca\/en-ca\/find-a-bottle\/" rel="canonical"/);assert.match(html,/iframe[^>]*src="\/locator\/"/);assert.ok(!html.includes('<h4>Test Bar</h4>'));
  assert.deepEqual((await (await handler(req('/api/public-stockists'))).json()).stores.map(s=>s.id).sort(),['bar','test-retailer']);
});
test('public projection strips private fields and unsafe URLs, rejects unknown identity/status',()=>{
  const s=publicAccounts([record({website:'data:text/html,secret',logo_url:'https://user:pass@example.invalid/logo'})])[0];
  assert.deepEqual(Object.keys(s).sort(),['id','name','type','address','lat','lng','phone','website','logo_url','city','province'].sort());assert.equal(s.website,'');assert.equal(s.logo_url,'');
  assert.throws(()=>publicAccounts([{id:'x',name:'x'}]));assert.throws(()=>publicAccounts([record(),record()]));
  assert.match(renderDirectory(publicAccounts([record({city:null})]),'2026-11-17T00:00:00Z'),/Retailers without a city label/);
});
test('pagination completes deterministically and incomplete/malformed/oversized sources fail',async()=>{
  let calls=0;
  const stores=await loadStockists({url:'https://example.invalid',key:'public',fetcher:async(url)=>{const offset=Number(url.searchParams.get('offset'));calls++;return response(Array.from({length:offset?1:500},(_,i)=>record({id:`test-${offset+i}`})),501);}});
  assert.equal(stores.length,501);assert.equal(calls,2);
  for(const fetcher of [async()=>response([record()],501),async()=>response([record()],10001),async()=>new Response('{}'),async()=>new Response('private',{status:500}),async()=>response({unexpected:true})])await assert.rejects(loadStockists({url:'https://example.invalid',key:'public',fetcher}));
});
test('missing municipalities use explicit public B.C. address segments without mutating stored rows',()=>{
  const row=record({city:null,province:null,address:'110-2700 Sample Road, Port Moody, B.C. V3H 1X1, Canada'});
  assert.deepEqual(publicMunicipality(row),{city:'Port Moody',province:'BC'});
  assert.deepEqual(publicMunicipality({...row,address:'8 Sample Road, New Westminster, British Columbia'}),{city:'New Westminster',province:'BC'});
  assert.deepEqual(publicMunicipality({...row,city:'  Approved   City ',province:'British Columbia'}),{city:'Approved City',province:'BC'});
  const stores=publicAccounts([row,record({id:'variant',city:'PORT MOODY',province:'BC'})]);
  const html=renderDirectory(stores,'2026-12-14T00:00:00Z');
  assert.equal((html.match(/<h3\b/g)||[]).length,1);
  assert.match(html,/<h3[^>]*>Port Moody, BC<\/h3>/i);
  assert.equal(row.city,null);
  assert.equal(row.province,null);
});
test('ambiguous, mailing-only, conflicting province, and Mexico addresses never produce guessed B.C. municipalities',()=>{
  for(const address of ['100 Sample Road Port Moody, BC V3H 1X1','100 Sample Road, Unit 2, BC V3H 1X1','PO Box 4, Port Moody, BC','100 Avenida Playa, Barra de Navidad, Jalisco, Mexico','Port Moody, BC','100 Sample Road, Port Moody, BC, other notes']) {
    assert.deepEqual(publicMunicipality({address}),{city:'',province:''},address);
  }
  assert.deepEqual(publicMunicipality({address:'100 Sample Road, Port Moody, BC',province:'AB'}),{city:'',province:'AB'});
  assert.deepEqual(publicMunicipality({address:'100 Avenida Playa, Barra de Navidad, Jalisco',city:'Barra de Navidad',province:'Jalisco'}),{city:'Barra de Navidad',province:'Jalisco'});
});
test('Canada finder redirects duplicate URLs before any stockist read and preserves campaign queries', async()=>{
  const handler=createStockistHandler({template,load:async()=>{throw Error('Duplicate URLs must not load the feed');}});
  for(const path of ['/en-ca/find-a-bottle','/en-ca/find-a-bottle/index.html']){
    const result=await handler(req(`${path}?utm_source=guide`));
    assert.equal(result.status,301);
    assert.equal(result.headers.get('location'),'/en-ca/find-a-bottle/?utm_source=guide');
  }
});
test('timeout, HEAD and unsupported methods behave safely',async()=>{
  await assert.rejects(loadStockists({url:'https://example.invalid',key:'public',timeout:5,fetcher:(_,options)=>new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(Error('timeout'))))}));
  const h=createStockistHandler({template,load:async()=>[]});assert.equal(await (await h(req('/api/public-stockists','HEAD'))).text(),'');assert.equal((await h(req('/api/public-stockists','POST'))).status,405);
});
test('only the public JSON supports a credential-free read by the production CRM origin',async()=>{
  const h=createStockistHandler({template,load:async()=>publicAccounts([record()])});
  const req=(path,origin,method='GET')=>new Request(`https://suenos.ca${path}`,{method,headers:origin?{Origin:origin}:{}});
  const crm='https://crm.suenos.ca';
  const granted=await h(req('/api/public-stockists',crm));
  assert.equal(granted.headers.get('access-control-allow-origin'),crm);
  assert.equal(granted.headers.get('vary'),'Origin');
  assert.equal(granted.headers.get('access-control-allow-credentials'),null);
  assert.ok(!JSON.stringify(await granted.json()).includes('PRIVATE_SENTINEL'));
  for(const origin of [null,'null','https://crm.suenos.ca.example.invalid','https://preview.netlify.app']) {
    const rejected=await h(req('/api/public-stockists',origin));
    assert.equal(rejected.headers.get('access-control-allow-origin'),null);
    assert.equal(rejected.headers.get('vary'),'Origin');
  }
  assert.equal((await h(req('/en-ca/find-a-bottle/',crm))).headers.get('access-control-allow-origin'),null);
  assert.equal((await h(req('/api/public-stockists',crm,'POST'))).headers.get('access-control-allow-origin'),null);
});
test('public presentation corrects exact stockists without changing status or addresses', () => {
  const rows=[
    record({id:'d196e789-0eb3-4c2d-8b90-1c231bb1ddac',name:'Liquor Plus Nanaimo',type:'Bar'}),
    record({id:'2ffb8aee-fbb8-4378-b94a-1bbdf3bfa1dd',name:'Par-Tee Putt',type:'Private Liquor Store'}),
    record({id:'983a2f71-aa17-4694-8412-c3e0a95a94b4',name:'Black Swan Pub & Liquor Store'}),
    record({id:'lp8mu0rf',name:'Black Swan Pub & Liquor Store',type:'Bar'}),
    record({id:'qhz31hbf',name:'Blind Bay Village Grocer RAS 602',type:'Other',address:'Blind Bay'}),
    record({id:'7d4c161d-2b44-466b-b7e5-00a5685ad525',name:'Biltmore Caberet',status:'Not Listed'}),
    record({id:'other-account',name:'Liquor Plus Nanaimo',type:'Bar'}),
  ];
  const stores=publicAccounts(rows);
  const byId=id=>stores.find(s=>s.id===id);
  assert.equal(category(byId(rows[0].id)), 'retail');
  assert.equal(category(byId(rows[1].id)), 'hospitality');
  assert.equal(byId(rows[2].id).name,'Black Swan Liquor Store');
  assert.equal(byId(rows[3].id).name,'Black Swan Pub');
  assert.equal(byId(rows[4].id).address,'Blind Bay');
  assert.equal(category(byId(rows[4].id)), 'retail');
  assert.equal(byId(rows[5].id),undefined);
  assert.equal(category(byId(rows[6].id)), 'hospitality');
  assert.equal(rows[0].type,'Bar');
});

test('city shortcuts open unique readable locations, withholding Mill Bay only from shopper-facing results', async()=>{
  const millBay=record({id:'wamxcvfm',name:'BCLIQUOR Mill Bay',address:'270-2720 Mill Bay Rd, Mill Bay, BC V8H 1H9',city:'Mill Bay'});
  const other=record({id:'other-bay-retailer',name:'Separate Retailer',address:'140 Example Rd, Mill Bay, BC V8H 1H9',city:'Mill Bay'});
  const stores=publicAccounts([millBay,other,record()]);
  const html=renderDirectory(stores,'2026-12-15T00:00:00Z');
  assert.ok(!html.includes('BCLIQUOR Mill Bay'));
  assert.match(html,/Separate Retailer/);
  assert.match(html,/href="#retail-city-mill-bay-bc"/);
  assert.match(html,/<h3 id="retail-city-mill-bay-bc"/);
  assert.equal((html.match(/id="retail-city-mill-bay-bc"/g)||[]).length,1);
  assert.ok(stores.some(store=>store.id==='wamxcvfm'),'QA feed still carries the unconfirmed record');
});

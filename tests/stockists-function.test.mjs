import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../netlify/functions/public-stockists.mjs';

test('deployed stockist function uses its existing anonymous source independently of locator scripts',async(t)=>{
  const mock=t.mock.method(globalThis,'fetch',async(url,{headers})=>{
    assert.match(url.origin,/^https:\/\/[a-z0-9]+\.supabase\.co$/);
    assert.equal(url.pathname,'/rest/v1/accounts');
    assert.equal(url.searchParams.get('status'),'eq.Listed');
    assert.equal(headers.Authorization,`Bearer ${headers.apikey}`);
    assert.equal(JSON.parse(Buffer.from(headers.apikey.split('.')[1],'base64url')).role,'anon');
    return new Response(JSON.stringify([{id:'directory-test',name:'Test bottle shop',type:'Liquor Store',address:'10 Example Road, Victoria, BC',city:'Victoria',province:'BC',status:'Listed',deleted_at:null,notes:'never public'}]),{headers:{'Content-Range':'0-0/1'}});
  });
  const json=await handler(new Request('https://suenos.ca/api/public-stockists'));
  const page=await handler(new Request('https://suenos.ca/en-ca/find-a-bottle/'));
  assert.equal(json.status,200);assert.equal(page.status,200);
  const {stores}=await json.json();
  assert.equal(stores.length,1);assert.equal(stores[0].city,'Victoria');assert.equal('notes' in stores[0],false);
  assert.equal((await page.text()).includes('Test bottle shop'),true);
  assert.equal(mock.mock.callCount(),2);
});

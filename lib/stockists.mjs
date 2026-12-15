import { actionsFor, category, normalizeSearch, visibleStores } from '../assets/js/locator-rules.js';
export { category };
// Jason confirmed: CRM status Listed means the account carries Sueños tequila.
// Use public anonymous access only. No orders, contacts, notes or private fields.
export const PUBLIC_ACCOUNT_COLUMNS = 'id,name,type,address,lat,lng,phone,website,logo_url,city,province,status,deleted_at';
export const NO_CACHE = {'Cache-Control':'no-store', 'Netlify-CDN-Cache-Control':'no-store'};
const text = value => typeof value === 'string' ? value.trim() : '';
const bc = /^(?:bc|b\.c\.?|british columbia)$/i;
const canadaPostal = '[ABCEGHJ-NPRSTVXY]\\d[ABCEGHJ-NPRSTV-Z]\\s?\\d[ABCEGHJ-NPRSTV-Z]\\d';
const bcAddressTail = new RegExp(`,\\s*(?:B\\.?C\\.?|British Columbia)(?:[\\s,]+${canadaPostal})?(?:\\s*,\\s*Canada)?\\s*$`, 'i');
const cityLabel = value => text(value).replace(/\s+/g,' ');

// Public presentation only: derive a city only from an explicit municipality
// segment of an already-public, comma-delimited B.C. storefront address.
// Never geocode or infer it from a retailer name, and do not backfill the CRM.
export function publicMunicipality(row) {
  const city = cityLabel(row.city);
  const province = cityLabel(row.province);
  if (province && !bc.test(province)) return {city,province};
  const address = text(row.address);
  const tail = address.match(bcAddressTail);
  if (!tail || /\b(?:P\.?\s*O\.?\s*Box|Post Office Box|RR\s*\d)\b/i.test(address)) return {city,province:bc.test(province)?'BC':province};
  const parts = address.slice(0,tail.index).split(',').map(cityLabel);
  const explicit = parts.pop();
  const isStreet = parts.some(part=>/\d/.test(part) && /\p{L}/u.test(part));
  const isLocality = /^\p{L}[\p{L}\p{M} .’'-]{1,69}$/u.test(explicit??'');
  if (!isStreet || !isLocality) return {city,province:bc.test(province)?'BC':province};
  return {city:city||explicit,province:'BC'};
}
// Reviewed corrections for exact public account IDs. This does not write to the CRM
// or affect listing eligibility. Black Swan has separate retail and pub listings.
const DISPLAY_OVERRIDES = new Map([
  ['7d4c161d-2b44-466b-b7e5-00a5685ad525', {name:'Biltmore Cabaret'}],
  ['983a2f71-aa17-4694-8412-c3e0a95a94b4', {name:'Black Swan Liquor Store'}],
  ['lp8mu0rf', {name:'Black Swan Pub'}],
  ['d196e789-0eb3-4c2d-8b90-1c231bb1ddac', {type:'Retail Store'}],
  ['72bb0c0f-b206-49c2-b27f-33b581d0a2ec', {type:'Retail Store'}],
  ['29b664fa-3b7b-4824-bfec-c8552302864d', {type:'Retail Store'}],
  ['0a1482f1-e91b-45d4-9c0b-b4ecf2fb2e04', {type:'Retail Store'}],
  ['qhz31hbf', {type:'Retail Store'}],
  ['2ffb8aee-fbb8-4378-b94a-1bbdf3bfa1dd', {type:'Bar/Restaurant'}],
  ['290c8c65-fb94-4fae-814d-f921d339ec5b', {name:'West Coast Liquor Company – West Boulevard'}],
  ['45c361bf-334c-4b7f-8038-1be83de99b58', {name:'West Coast Liquor Company – Fraser Street'}],
  ['eea877f2-235b-4359-81d6-2638469f83ea', {name:'West Coast Liquor Company – Royal Oak, Burnaby'}],
]);

export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function safeUrl(value) {
  if (!text(value)) return '';
  try { const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`); return ['https:','http:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''; } catch { return ''; }
}
export function publicAccounts(rows) {
  const ids = new Set();
  return rows.flatMap(row => {
    if (!row || typeof row.status !== 'string' || !Object.hasOwn(row,'deleted_at')) throw Error('Invalid account response');
    if (row.status !== 'Listed' || row.deleted_at !== null) return [];
    if (!text(row.id) || !text(row.name) || ids.has(row.id)) throw Error('Invalid account identity');
    ids.add(row.id);
    const number = (value, limit) => value !== null && value !== '' && Number.isFinite(Number(value)) && Math.abs(Number(value)) <= limit ? Number(value) : null;
    // Reconstruct the response explicitly; never spread a database record.
    return [{id:row.id,name:text(row.name),type:text(row.type),address:text(row.address),lat:number(row.lat,90),lng:number(row.lng,180),phone:text(row.phone),website:safeUrl(row.website),logo_url:safeUrl(row.logo_url),...publicMunicipality(row),...DISPLAY_OVERRIDES.get(row.id)}];
  }).sort((a,b)=>a.name.localeCompare(b.name));
}
export async function loadStockists({url,key,fetcher=fetch,timeout=8000}) {
  const abort = new AbortController(); const timer = setTimeout(()=>abort.abort(),timeout);
  try {
    const rows=[]; let expected;
    for (let offset=0; offset<10000; offset+=500) {
      const endpoint = new URL('/rest/v1/accounts',url);
      for (const [name,value] of Object.entries({select:PUBLIC_ACCOUNT_COLUMNS,status:'eq.Listed',deleted_at:'is.null',order:'id',offset:String(offset),limit:'500'})) endpoint.searchParams.set(name,value);
      const response=await fetcher(endpoint,{headers:{apikey:key,Authorization:`Bearer ${key}`,Prefer:'count=exact','Cache-Control':'no-cache'},cache:'no-store',signal:abort.signal});
      if (!response.ok) throw Error('Stockist source unavailable');
      const range=response.headers.get('content-range')?.match(/^(?:\d+-\d+|\*)\/(\d+)$/);
      if (!range) throw Error('Incomplete stockist response');
      const total=Number(range[1]); if (total>10000 || (expected!==undefined && total!==expected)) throw Error('Stockist source changed during read');
      expected=total; const page=await response.json();
      if (!Array.isArray(page) || page.length>500) throw Error('Invalid stockist response');
      rows.push(...page);
      if (rows.length===expected) return publicAccounts(rows);
      if (page.length!==500 || rows.length>expected) throw Error('Incomplete stockist response');
    }
    throw Error('Stockist response limit exceeded');
  } finally { clearTimeout(timer); }
}
function directoryAction(action,label,links,store) {
  const href=links[action];
  if (!href) return '';
  const style=action==='directions'?'font-weight:700;':'';
  const type=category(store);
  const tracking=type&&/^[a-zA-Z0-9_-]{1,80}$/.test(store.id) ? ` data-location-action="${escape(action)}" data-public-location-id="${escape(store.id)}" data-venue-type="${escape(type)}"` : '';
  return `<a href="${escape(href)}"${action==='call'?'':' rel="noopener noreferrer"'}${tracking} aria-label="${escape(label+' – '+store.name)}" style="display:inline-flex;align-items:center;min-height:44px;margin-right:12px;${style}">${label}</a>`;
}
export function renderDirectory(stores,checkedAt) {
  const groups=new Map();
  for (const store of visibleStores(stores, { country: 'ca', type: 'retail' })) {
    // Addresses without an explicit locality remain uncategorized.
    const city=store.city ? [store.city,store.province].filter(Boolean).join(', ') : 'Retailers without a city label';
    const key=city.toLocaleLowerCase('en-CA');
    if(!groups.has(key)) groups.set(key,{city,rows:[]});
    groups.get(key).rows.push(store);
  }
  const ordered=[...groups.values()].sort((a,b)=>Number(!a.rows[0].city)-Number(!b.rows[0].city)||a.city.localeCompare(b.city,'en-CA'));
  const used=new Set();
  for(const group of ordered){
    const base='retail-city-'+(normalizeSearch(group.city).replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'other');
    let id=base, suffix=2;
    while(used.has(id))id=base+'-'+suffix++;
    used.add(id);
    group.id=id;
  }
  const cityLinks=ordered.filter(group=>group.rows[0].city).map(({city,id})=>
    `<a href="#${id}" style="display:inline-flex;align-items:center;min-height:44px;margin-right:14px">${escape(city)}</a>`).join('');
  const jump=cityLinks?`<nav aria-label="Jump to a B.C. city" style="margin:1rem 0"><strong>Jump to a city</strong><div>${cityLinks}</div></nav>`:'';
  const sections=ordered.map(({city,id,rows})=>`<h3 id="${id}" style="scroll-margin-top:6rem">${escape(city)}</h3><ul style="list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:1rem">${rows.map(s=>{
    const links=actionsFor(s);
    return `<li style="padding:1rem;border:1px solid #343434"><h4>${escape(s.name)}</h4>${s.address?`<p>${escape(s.address)}</p>`:''}<div class="stockist-actions">${directoryAction('directions','Directions',links,s)}${directoryAction('call','Call',links,s)}${directoryAction('website','Website',links,s)}</div></li>`;
  }).join('')}</ul>`).join('');
  return `<section class="panel stockist-directory" aria-labelledby="stockist-heading" style="margin-top:2rem;position:relative;background:#101010;border-top:3px solid var(--teal)"><h2 id="stockist-heading">Listed Sueños tequila retailers in B.C.</h2><p>This directory is not a live inventory check. Call the store to confirm Sueños Blanco is on the shelf.</p><p>Source: Sueños retailer records. Directory retrieved <time datetime="${escape(checkedAt)}">${escape(checkedAt.slice(0,10))}</time>.</p>${jump}${sections||'<p>No retailers are currently listed. Please contact Sueños for help finding a bottle.</p>'}</section>`;
}
export function createStockistHandler({load,template,now=()=>new Date()}) {
  return async request => {
    const url=new URL(request.url);
    const json=url.pathname==='/api/public-stockists';
    const headers={...NO_CACHE,'Content-Type':json?'application/json; charset=utf-8':'text/html; charset=utf-8'};
    if(!['GET','HEAD'].includes(request.method)) return new Response('Method not allowed',{status:405,headers:{...NO_CACHE,Allow:'GET, HEAD'}});
    if(json) {
      headers.Vary='Origin';
      if(request.headers.get('Origin')==='https://crm.suenos.ca') headers['Access-Control-Allow-Origin']='https://crm.suenos.ca';
    }
    if(['/en-ca/find-a-bottle','/en-ca/find-a-bottle/index.html'].includes(url.pathname)) {
      url.pathname='/en-ca/find-a-bottle/';
      return new Response(null,{status:301,headers:{...NO_CACHE,Location:url.pathname+url.search}});
    }
    let body,status=200;
    try {
      const stores=await load(); const checkedAt=now().toISOString();
      body=json?JSON.stringify({stores,checkedAt}):template.replace(/<!-- stockists:start -->[\s\S]*?<!-- stockists:end -->/,`<!-- stockists:start -->${renderDirectory(stores,checkedAt)}<!-- stockists:end -->`);
      if(!json && !template.includes('<!-- stockists:start -->')) throw Error('Directory template missing');
    } catch {
      status=503; headers['Retry-After']='60';
      body=json?JSON.stringify({error:'Retailer information is temporarily unavailable.'}):template.replace(/<!-- stockists:start -->[\s\S]*?<!-- stockists:end -->/,'<!-- stockists:start --><section class="panel stockist-directory" style="margin-top:2rem"><h2>Retailer information is temporarily unavailable</h2><p>Please try again shortly or contact Sueños. We could not check the current retailer list.</p></section><!-- stockists:end -->');
    }
    return new Response(request.method==='HEAD'?null:body,{status,headers});
  };
}

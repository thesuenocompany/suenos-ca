import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { normaliseEvent, EVENT_LABELS, KEY_EVENTS } from '../../netlify/functions/_analytics-model.mjs';
const source=fs.readFileSync('assets/js/locator-actions.js','utf8');
function setup({consent=true,origin='https://suenos.ca',standalone=false}={}){
  const events=[],handlers={};
  const x={consent, events, handlers};
  const parent={location:{origin},SuenosLocatorAnalytics:{record:(child,name,params)=>{
    if(!x.consent)return false;
    events.push({child,name,params});
    return true;
  }}};
  const window={parent,location:{origin:'https://suenos.ca',pathname:'/locator/'}};
  if(standalone)window.parent=window;
  vm.runInNewContext(source,{window,document:{addEventListener:(name,fn)=>handlers[name]=fn}});
  return {...x,window,emit:window.SuenosLocatorTracking.emit,setConsent:v=>x.consent=v};
}
function click(h,{action='website',id='store-123',venue='retail',trusted=true}={}){
  h.click({isTrusted:trusted,target:{closest:()=>({dataset:{retailerAction:action,retailerId:id,venueType:venue}})}});
}
test('an action delegates once per deliberate click in both modes',()=>{
  const x=setup();
  for(const action of ['website','call','directions'])click(x.handlers,{action});
  click(x.handlers,{action:'directions',venue:'hospitality'});
  assert.deepEqual(x.events.map(e=>e.name),['retailer_website','retailer_call','retailer_directions','venue_directions']);
  assert.deepEqual(Object.keys(x.events[0].params).sort(),['public_location_id','venue_type']);
  assert.equal(x.events[0].child,x.window);
});
test('foreign origin, standalone, synthetic clicks and unsupported actions never delegate',()=>{
  for(const option of [{origin:'https://example.test'},{standalone:true}]){
    const x=setup(option);click(x.handlers);assert.equal(x.events.length,0);
  }
  const x=setup();click(x.handlers,{trusted:false});click(x.handlers,{action:'invalid'});click(x.handlers,{venue:'other'});
  assert.equal(x.events.length,0);
});
test('the bridge sends no legacy, startup, consent replay or direct Google event',()=>{
  const x=setup({consent:false});click(x.handlers);
  x.setConsent(true);assert.equal(x.events.length,0);
  click(x.handlers,{action:'call'});assert.equal(x.events.length,1);
  x.setConsent(false);click(x.handlers);assert.equal(x.events.length,1);
  assert.doesNotMatch(source,/retailer_action|retail_locator_action|gtag\(/);
  const html=fs.readFileSync('locator/index.html','utf8');
  assert.doesNotMatch(html,/map_analytics|supabase/);
  assert.match(html,/\['directions','call','website'\]\.filter/);
  assert.match(html,/data-retailer-action=/);
  assert.match(html,/locator-actions\.js/);
});
test('the event model retains history and only accepts bounded, deliberate locator metadata',()=>{
  const base={consent:'granted',path:'/en-ca/?postal=A1A1A1',query:'A1A1A1',userLatitude:48.2};
  assert.equal(normaliseEvent({...base,event:'locator_visible',consent:'denied'}),null);
  const r=normaliseEvent({...base,event:'retailer_call',locator_market:'ca',venue_type:'retail',public_location_id:'store_123'});
  assert.equal(r.public_location_id,'store_123');
  assert.equal(r.venue_type,'retail');
  assert.equal(r.locator_market,'ca');
  assert.equal(r.path,'/en-ca/');
  assert.ok(!JSON.stringify(r).includes('A1A1A1')&&!Object.hasOwn(r,'userLatitude'));
  const blocked=normaliseEvent({...base,event:'retailer_call',public_location_id:'person@example.test'});
  assert.ok(!Object.hasOwn(blocked,'public_location_id'));
  for(const [event,number,expected] of [['locator_results',99,99],['locator_no_results',0,0],
    ['locator_no_results',12,undefined],['locator_results',20000,undefined],['locator_results','1',undefined]]){
    assert.equal(normaliseEvent({...base,event,result_count:number}).result_count,expected);
  }
  assert.match(EVENT_LABELS.retailer_locator_view,/legacy/);
  assert.equal(KEY_EVENTS.includes('retailer_directions'),false);
});

const app=fs.readFileSync('assets/js/app.js','utf8');
const hostSource=app.slice(app.indexOf('  // Distinguish real locator'),app.indexOf("  document.querySelectorAll('[data-random-cocktails]')"));
function hostSetup({market='ca',ga=true,consent=true}={}){
  const origin='https://suenos.test';
  let stored=JSON.stringify({analytics:consent}),blocked=false,observer,mutate,clock=0,lastTimer=0;
  const domEvents={},windowEvents={},classes=new Set(),timers=new Map(),gaEvents=[],internal=[];
  const pathname=market==='ca'?'/en-ca/':'/es-mx/';
  const child={location:{origin,pathname:'/locator/'},SuenosLocatorTracking:{}};
  const frame={isConnected:true,src:origin+'/locator/'+(market==='mx'?'?market=mx':''),contentWindow:child,addEventListener(){}};
  const document={
    body:{classList:{contains:v=>classes.has(v)}},referrer:origin+'/other/?postal=A1A1A1',
    visibilityState:'visible',querySelectorAll:()=>[frame],addEventListener:(k,fn)=>domEvents[k]=fn
  };
  const window={
    addEventListener:(k,fn)=>windowEvents[k]=fn,SuenosAnalytics:{track:(...args)=>internal.push(args)}
  };
  if(ga){window.SuenosConsentBootstrap={gaId:'G-WX9XT6TEYG'};window.gtag=(...args)=>gaEvents.push(args.slice(1));}
  class IntersectionObserver{
    constructor(fn,{threshold}){observer=fn;assert.equal(threshold.includes(.5),true);}
    observe(next){assert.equal(next,frame);}
    disconnect(){}
  }
  class MutationObserver{
    constructor(fn){mutate=fn;}
    observe(){}
  }
  vm.runInNewContext(hostSource,{
    window,document,location:{origin,pathname},localStorage:{getItem(){if(blocked)throw Error('Blocked');return stored;}},
    URL,IntersectionObserver,MutationObserver,setTimeout(fn,time){timers.set(++lastTimer,{fn,at:clock+time});return lastTimer;},
    clearTimeout(id){timers.delete(id);}
  });
  return {
    child,gaEvents,internal,
    elVisible(ratio){observer([{isIntersecting:ratio>0,intersectionRatio:ratio}]);},
    hidden(state){document.visibilityState=state?'hidden':'visible';domEvents.visibilitychange();},
    locked(name,state){if(state)classes.add(name);else classes.delete(name);mutate();},
    denyStorage(){blocked=true;windowEvents.storage({key:null});},
    consent(next){stored=JSON.stringify({analytics:next});domEvents['suenos:consent-changed']();},
    tick(ms){clock+=ms;for(const [key,value] of timers)if(value.at<=clock){timers.delete(key);value.fn();}},
    record(name,data,frameWindow=child){return window.SuenosLocatorAnalytics.record(frameWindow,name,data);},
    link(href,dataset={},trusted=true){domEvents.click({isTrusted:trusted,target:{closest:()=>({href,dataset})}});}
  };
}
test('owned iframe dwell requires a continuous 2s at 50%, consent and no blocking overlays',()=>{
  const x=hostSetup({consent:false});
  x.elVisible(.50);x.tick(2500);assert.equal(x.internal.length,0);
  x.locked('age-lock',true);x.consent(true);x.tick(2500);assert.equal(x.internal.length,0);
  x.locked('age-lock',false);x.tick(1000);x.locked('cookie-lock',true);x.tick(2000);assert.equal(x.internal.length,0);
  x.locked('cookie-lock',false);x.tick(1000);x.elVisible(.49);x.tick(2500);assert.equal(x.internal.length,0);
  x.elVisible(.50);x.tick(1900);x.hidden(true);x.tick(300);assert.equal(x.internal.length,0);
  x.hidden(false);x.tick(1999);assert.equal(x.internal.length,0);
  x.tick(1);x.elVisible(1);x.tick(2500);
  assert.deepEqual(x.internal.map(e=>e[0]),['locator_visible']);
  assert.deepEqual(x.gaEvents.map(e=>e[0]),['locator_visible']);
  assert.equal(x.internal[0][1].locator_market,'ca');
});
test('trusted CTA and directory links send exactly one intent and no full query or URL',()=>{
  const x=hostSetup({market:'mx'});
  x.link('https://spoof.test/es-mx/encuentra-una-botella/');
  x.link('/es-mx/encuentra-una-botella/',{},false);
  x.link('/es-mx/encuentra-una-botella/?postal=A1A1A1');
  x.link('https://directions.test/?destination=exact',{locationAction:'directions',publicLocationId:'mxvenue-11',venueType:'hospitality'});
  assert.deepEqual(x.internal.map(e=>e[0]),['find_bottle_click','venue_directions']);
  assert.deepEqual(x.gaEvents.map(e=>e[0]),['find_bottle_click','venue_directions']);
  assert.equal(x.internal[0][1].locator_market,'mx');
  assert.equal(x.internal[0][1].destination,'/es-mx/encuentra-una-botella/');
  assert.doesNotMatch(JSON.stringify([x.internal,x.gaEvents]),/A1A1A1|spoof.test|directions.test|destination=exact/);
});
test('same-origin iframe sanitizes metadata with Google unavailable or storage blocked',()=>{
  const x=hostSetup({market:'mx',ga:false});
  const hostile={venue_type:'retail',query:'someone@example.test',latitude:48.12345,postal:'A1A1A1',locator_market:'ca'};
  assert.equal(x.record('locator_search',hostile,{location:x.child.location}),false);
  assert.equal(x.record('locator_search',hostile),true);
  assert.equal(x.record('locator_results',{...hostile,result_count:1}),true);
  assert.equal(x.record('locator_no_results',{...hostile,result_count:1}),false);
  assert.equal(x.record('retailer_selected',{...hostile,public_location_id:'someone@example.test'}),false);
  assert.equal(x.record('retailer_selected',{...hostile,public_location_id:'store-1'}),true);
  assert.equal(x.internal.length,3);
  assert.equal(x.gaEvents.length,0);
  assert.equal(x.internal[0][1].locator_market,'mx');
  assert.doesNotMatch(JSON.stringify(x.internal),/someone@example|48.12345|A1A1A1/);
  x.consent(false);assert.equal(x.record('locator_geolocation',hostile),false);
  x.consent(true);x.denyStorage();assert.equal(x.record('locator_geolocation',hostile),false);
});

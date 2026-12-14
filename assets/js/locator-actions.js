// Only the owned, same-origin parent may record locator analytics.
(()=>{
  if(window.SuenosLocatorTracking)return;
  const actions=new Set(['website','call','directions']);
  function emit(name,fields={}){
    try{
      const host=window.parent;
      if(host===window||host.location.origin!==window.location.origin)return false;
      return host.SuenosLocatorAnalytics?.record(window,name,fields)===true;
    }catch{return false;}
  }
  document.addEventListener('click',event=>{
    if(!event.isTrusted)return;
    const link=event.target.closest?.('a[data-retailer-action]');
    if(!link)return;
    const {retailerAction,retailerId,venueType}=link.dataset;
    if(!actions.has(retailerAction)||!['retail','hospitality'].includes(venueType))return;
    emit((venueType==='retail'?'retailer_':'venue_')+retailerAction,{public_location_id:retailerId,venue_type:venueType});
  });
  window.SuenosLocatorTracking={emit};
})();

import {createAmazonImageDelivery} from './listing-amazon-image-delivery.js';
import {createHash} from 'node:crypto';
import {isIP} from 'node:net';
import {buildSandboxPayload} from './listing-amazon-sandbox.js';
import {normalizeAmazonDetail} from './listing-catalog.js';
import {createListingCatalogStore} from './listing-catalog-store.js';
import {listingError,normalizeAmazonProductionDetails} from './listing-store.js';
import {createProductionAttemptStore} from './listing-amazon-production-store.js';
import {createAmazonProductionClient,hasAmazonProductionConfig} from './amazon-production-client.js';
import {applyRequirements,describeRequirements} from './amazon-product-requirements.js';
import {colorProblems,colorsOf,groupEntries,photosFor} from '../../src/amazon-colors.js';
import {createListingPhotoRemoval,pendingPhotos,shownPhotos} from './listing-photo-removal.js';
import {requiredAttributes} from './amazon-schema-rules.js';
import {BADGE_HOLDER,detailProblems,isProductType,productTypeLabel,productTypeOf} from '../../src/amazon-product-details.js';
const MARKETPLACE='ATVPDKIKX0DER';
const SKU_UNKNOWN='The app has not read this listing\'s Etsy SKU yet. Press Refresh on the Listings page, then reload this draft.';
export const PRODUCTION_NOTICE='Production creates a real product-only listing without price or inventory. Acceptance does not confirm the listing is inactive; check its Amazon status.';
const GROUP_NOTICE='Creates a main entry that nobody can buy, and one listing per variation, without price or inventory. Amazon needs a while to process them; check their status afterward.';
const RESEND_AFTER_MS=30*60_000;
const isLinkError=issue=>issue.severity==='ERROR'&&(issue.attributeNames||[]).length>0&&issue.attributeNames.every(name=>VARIATION_LINK.includes(name));
export function isPublicImageUrl(value){try {const u=new URL(value);const host=u.hostname.replace(/^\[|\]$/g,'');return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&!isIP(host)&&host.includes('.')&&!/(^|\.)(localhost|local|internal|test|ts\.net)$/.test(host);}catch{return false;}}
export function buildProductionPayload(draft){
 const {payload,issues}=buildSandboxPayload(draft);const productType=productTypeOf(draft.amazonProductionDetails);const isReel=productType===BADGE_HOLDER;payload.productType=productType;
 const attr=value=>[{value,marketplace_id:MARKETPLACE}];
 Object.assign(payload.attributes,{country_of_origin:attr('US'),batteries_required:attr(false),supplier_declared_dg_hz_regulation:attr('not_applicable')});
 try {
  const details=normalizeAmazonProductionDetails(draft.amazonProductionDetails);
  // What another type needs is only known once its Amazon requirements are read; see applyRequirements.
  const text=value=>[{value,language_tag:'en_US',marketplace_id:MARKETPLACE}];
  if(isReel)Object.assign(payload.attributes,{
   item_package_dimensions:[{length:{value:details.packageLengthInches,unit:'inches'},width:{value:details.packageWidthInches,unit:'inches'},height:{value:details.packageHeightInches,unit:'inches'},marketplace_id:MARKETPLACE}],
   item_package_weight:[{value:details.packageWeightOunces,unit:'ounces',marketplace_id:MARKETPLACE}],
   manufacturer:text(details.manufacturer),part_number:attr(details.partNumber),special_feature:text(details.specialFeature),
   closure:[{type:[{value:details.closureType,language_tag:'en_US'}],marketplace_id:MARKETPLACE}],
  });
 } catch { issues.push('Amazon production details are missing or invalid.'); }
 if(draft.variation)Object.assign(payload.attributes,variationAttributes(draft.variation));
 const images=(draft.images||[]).filter(i=>i.selected);
 if(images.some(i=>!isPublicImageUrl(i.url)))issues.push('Publish selected images to public HTTPS cloud storage before production preview. Local and Tailscale images cannot be downloaded by Amazon.');
 const contentAttributes=Object.fromEntries(Object.entries(payload.attributes).filter(([key])=>!key.includes('image_locator')));
 const hash=createHash('sha256').update(JSON.stringify({attributes:contentAttributes,...(isReel&&!draft.amazonProductionDetails?.attributes?{}:{details:draft.amazonProductionDetails}),revision:draft.revision,images:images.map(i=>({id:i.id,main:i.main}))})).digest('hex');
 return {payload,hash,issues};
}
const VARIATION_LINK=['parentage_level','child_parent_sku_relationship','variation_theme'];
const variationAttributes=({role,parentSku,name})=>({
 parentage_level:[{value:role==='parent'?'parent':'child',marketplace_id:MARKETPLACE}],
 child_parent_sku_relationship:[{child_relationship_type:'variation',...(role==='parent'?{}:{parent_sku:parentSku}),marketplace_id:MARKETPLACE}],
 variation_theme:[{name:'COLOR',marketplace_id:MARKETPLACE}],
 ...(role==='parent'?{}:{color:[{value:name,language_tag:'en_US',marketplace_id:MARKETPLACE}]}),
});
// The draft as it is for one entry of its color group: shared text and facts, and that entry's own photos.
function entryDraft(draft,entry){
 const {colors,...details}=draft.amazonProductionDetails;
 const photos=new Set(photosFor(draft,entry.imageId).map(i=>i.id));
 return {...draft,amazonProductionDetails:details,variation:{role:entry.role,parentSku:colors.parentSku,name:entry.name},images:(draft.images||[]).map(i=>({...i,selected:photos.has(i.id),main:i.id===entry.imageId}))};
}
// Facts of one package, which the main entry does not have.
const PARENT_OMITS=['item_package_dimensions','item_package_weight','batteries_required'];
// Fits the group's own attributes to this product type's schema.
function completeVariation({payload,draft,definitions}){
 const {schema}=definitions;const properties=schema.properties;
 const type=productTypeLabel(payload.productType);
 if([...VARIATION_LINK,...(draft.variation.role==='color'?['color']:[])].some(name=>!properties[name]))throw listingError(422,`Amazon does not offer color variations for ${type}.`);
 const itemProperties=name=>{let node=properties[name].items||{};if(node.$ref)node=schema.$defs?.[node.$ref.replace('#/$defs/','')]||{};return node.properties||{};};
 const theme=itemProperties('variation_theme').name||{};
 const themes=[theme,...(theme.anyOf||[]),...(theme.oneOf||[])].flatMap(node=>node.enum||[]);
 const name=!themes.length||themes.includes('COLOR')?'COLOR':themes.find(value=>/^colou?r([_ ]?name)?$/i.test(value));
 if(!name)throw listingError(422,`Amazon does not offer color variations for ${type}.`);
 const attributes={...payload.attributes};
 for(const key of VARIATION_LINK)attributes[key]=attributes[key].map(({marketplace_id,...value})=>({...value,...(key==='variation_theme'?{name}:{}),...(itemProperties(key).marketplace_id?{marketplace_id}:{})}));
 if(draft.variation.role==='parent'){const required=requiredAttributes(schema,attributes);for(const key of PARENT_OMITS)if(!required.has(key))delete attributes[key];}
 return {...payload,attributes};
}
// The colors list answers these, so the draft page does not ask for them again.
const withoutVariationFields=requirements=>({...requirements,...Object.fromEntries(['fields','unsupported'].map(key=>[key,requirements[key].filter(entry=>![...VARIATION_LINK,'color'].includes(entry.attribute))]))});
// Fills in the facts Amazon asks for this type, or says which are missing.
function completePayload({payload,draft,definitions}){
 const details=draft.amazonProductionDetails;
 // Badge reels are sent as they always were, unless someone answered an extra field.
 if(payload.productType===BADGE_HOLDER&&!details.attributes)return payload;
 const described=describeRequirements(definitions,{include:Object.keys(details.attributes||{}),payload,details});const requirements=draft.variation?withoutVariationFields(described):described;
 const problems=detailProblems(details,requirements);if(problems.length)throw listingError(422,problems.join(' '));
 return applyRequirements({payload,details,definitions,requirements});
}
// Photos to send to a listing that is already on Amazon: the main photo first, then the other selected ones.
export function selectAmazonPhotos(draft){
 const selected=(draft.images||[]).filter(i=>i.selected);const main=selected.filter(i=>i.main);const issues=[];
 if(main.length!==1)issues.push('Choose one main image.');
 if(selected.some(i=>!i.approved))issues.push('Approve every selected image.');
 if(selected.length>9)issues.push('Select at most nine images.');
 const photos=[...main,...selected.filter(i=>!i.main)];
 return {photos,issues,hash:createHash('sha256').update(JSON.stringify({kind:'images',revision:draft.revision,images:photos.map(i=>i.id)})).digest('hex')};
}
const isImageIssue=issue=>(issue.attributeNames||[]).some(name=>name.includes('image_locator'));
const publicImageIssue=issue=>issue.startsWith('Publish selected images');
function usableProductDefinitions(definitions,payload){
 if(!definitions||typeof definitions!=='object'||Array.isArray(definitions))return false;
 if(definitions.productType!==payload?.productType||definitions.requirements!=='LISTING_PRODUCT_ONLY')return false;
 const attributes=payload?.attributes;
 return Boolean(attributes&&typeof attributes==='object'&&!Array.isArray(attributes)&&Array.isArray(definitions.attributeNames)
  &&Object.entries(attributes).every(([name,value])=>Array.isArray(value)&&value.length&&definitions.attributeNames.includes(name)));
}
export function createListingAmazonProductionService({attempts=createProductionAttemptStore(),client=null,configured=()=>hasAmazonProductionConfig(process.env),sellerId=()=>process.env.AMAZON_PRODUCTION_SELLER_ID,imageDelivery=createAmazonImageDelivery(),getEtsySkus=context=>createListingCatalogStore().getEtsySkus(context),fetchPhoto=null}={}){
 const localIssues=draft=>buildProductionPayload(draft).issues.filter(issue=>!imageDelivery.configured()||!publicImageIssue(issue));
 const api=()=>client||createAmazonProductionClient({env:process.env});
 // The Etsy SKU, or the Etsy listing ID when the listing has none. Once sent, the SKU is fixed.
 async function readSkuChoices({workspaceId,draft}){
  const submitted=await attempts.submittedSku({workspaceId,draftId:draft.id,sellerId:sellerId()});
  if(submitted)return {submitted,choices:[submitted]};
  const etsySkus=await getEtsySkus({workspaceId,draft});
  return {submitted:null,choices:etsySkus&&!etsySkus.length?[draft.etsyListingId]:etsySkus||[]};
 }
 function chooseSku({submitted,choices},requested,action){
  if(submitted)return submitted;
  if(action==='reconcile')throw listingError(409,'This draft has not been sent to Amazon yet.');
  if(!choices.length)throw listingError(409,SKU_UNKNOWN);
  if(requested!=null&&!choices.includes(requested))throw listingError(409,'The SKU changed on Etsy. Reload this draft and validate again.');
  if(requested==null&&choices.length>1)throw listingError(400,'This Etsy listing has several SKUs. Choose the one this Amazon listing is for.');
  return requested??choices[0];
 }
 async function describe({workspaceId,draft}){if(colorsOf(draft))return describeGroup({workspaceId,draft});const {choices}=await readSkuChoices({workspaceId,draft});return {sku:choices.length===1?choices[0]:'',skuChoices:choices,notice:PRODUCTION_NOTICE,localIssues:[...localIssues(draft),...(choices.length?[]:[SKU_UNKNOWN])],attempts:await attempts.list({workspaceId,draftId:draft.id,sellerId:sellerId()})};}
 const sentEntries=({workspaceId,draft})=>attempts.sent({workspaceId,draftId:draft.id,sellerId:sellerId()});
 /** Each entry of a color group: whether it was sent, its last check, and what Amazon last said. */
 async function describeGroup({workspaceId,draft}){
  const [log,sent]=await Promise.all([attempts.list({workspaceId,draftId:draft.id,sellerId:sellerId(),limit:400}),sentEntries({workspaceId,draft})]);
  const sentSkus=new Set(sent.map(entry=>entry.sku));const issues=new Set(colorProblems(draft).map(problem=>problem.message));
  const entries=groupEntries(draft).map(entry=>{
   for(const issue of localIssues(entryDraft(draft,entry)))issues.add(issue);
   const own=log.filter(attempt=>entry.sku&&attempt.sku===entry.sku);
   const wasSent=sentSkus.has(entry.sku);const send=own.find(attempt=>attempt.action==='submit'&&(!wasSent||['accepted','unknown','running'].includes(attempt.status)))||null;const check=own.find(attempt=>attempt.action==='validate'&&attempt.revision===draft.revision)||null;
   const seen=wasSent&&send?own.find(attempt=>attempt.action==='reconcile'&&attempt.createdAt>send.createdAt)||null:null;
   const isLost=seen?.status==='unconfirmed'&&Date.parse(seen.createdAt)-Date.parse(send.createdAt)>RESEND_AFTER_MS;
   const answer=wasSent?seen||send:[send,check].filter(Boolean).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
   return {role:entry.role,index:entry.index,sku:entry.sku,name:entry.name,sent:wasSent,canSend:!wasSent||isLost,checked:check?.status==='checked',onAmazon:['inactive','buyable'].includes(seen?.status),answer:answer?{action:answer.action,status:answer.status,createdAt:answer.createdAt,issues:answer.issues||[]}:null};
  });
  return {sku:'',skuChoices:[],notice:GROUP_NOTICE,localIssues:[...issues],attempts:log.slice(0,30),group:{entries}};
 }
 // The entry a request is about, as a draft of its own.
 function findEntry({draft,sku}){
  const entry=groupEntries(draft).find(candidate=>candidate.sku&&candidate.sku===sku);
  if(!entry)throw listingError(409,'That variation is not on this draft any more. Reload the draft and try again.');
  return entry;
 }
 // Replaces only the photos of a listing this draft created. The preview is checked by Amazon but changes nothing.
 async function runImages({workspaceId,draft:savedDraft,action,confirmed=false,sku:requestedSku=null}){
  const entry=colorsOf(savedDraft)?findEntry({draft:savedDraft,sku:requestedSku}):null;const draft=entry?entryDraft(savedDraft,entry):savedDraft;
  if(!configured())throw listingError(409,'Production Amazon credentials are not configured.');
  if(!['validate_images','submit_images'].includes(action))throw listingError(400,'Unsupported photo action.');
  if(action==='submit_images'&&confirmed!==true)throw listingError(400,'Confirm sending these photos to Amazon.');
  if(!imageDelivery.configured())throw listingError(422,'Configure cloud image storage before sending photos. Amazon cannot download local images.');
  const {photos,issues,hash}=selectAmazonPhotos(draft);
  if(issues.length)throw listingError(422,issues.join(' '));
  const sku=entry?(await sentEntries({workspaceId,draft})).find(sent=>sent.sku===entry.sku)?.sku:await attempts.submittedSku({workspaceId,draftId:draft.id,sellerId:sellerId()});
  if(!sku)throw listingError(409,'This draft has not been sent to Amazon yet.');
  const claim=await attempts.claim({workspaceId,draftId:draft.id,revision:draft.revision,action,hash,sellerId:sellerId(),sku});
  let status='failed',remoteIssues=[],result={},imagePreview=null,sending=false;
  try{
   const amazon=api();
   const item=await amazon.read({sku})||{};const live=normalizeAmazonDetail(item);
   if(!live.sku||!live.productType)throw listingError(409,`Amazon did not return SKU ${sku}, so its photos cannot be changed. Check the listing in Seller Central.`);
   let staged;
   try{staged=await imageDelivery.prepare({workspaceId,draft});}catch{throw listingError(422,'Image delivery failed. Check the cloud delivery bucket configuration and selected approved images, then try again.');}
   const images=photos.map(photo=>staged.images.find(i=>i.id===photo.id)?.url);
   if(images.some(url=>!isPublicImageUrl(url)))throw listingError(422,'The selected images have no public download link, so Amazon cannot read them.');
   sending=action==='submit_images';
   // Deleting a photo leaves an empty position, so the ones after it are further back than their number.
   const shown=shownPhotos(item,pendingPhotos(await attempts.list({workspaceId,draftId:draft.id,sellerId:sellerId(),limit:400}),sku).pending);
   const clearedPositions=shown.slice(0,images.length).map(photo=>photo.position).filter(position=>position>=images.length);
   const current=shown.length?shown.map(photo=>photo.url).filter(Boolean):live.images;
   const response=await(sending?amazon.submitImages:amazon.previewImages)({sku,productType:live.productType,images,...(clearedPositions.length?{clearedPositions}:{})});
   remoteIssues=response.issues||[];
   result={status:response.status||null,sku,submissionId:response.submissionId||null,requestId:response.requestId||null,imageIds:photos.map(i=>i.id),previousImages:live.images};
   // Problems elsewhere on the listing do not stop a photo update.
   if(response.status==='INVALID'||remoteIssues.some(i=>i.severity==='ERROR'&&isImageIssue(i)))status='invalid';
   else if(['ACCEPTED','VALID'].includes(response.status))status=sending?'accepted':'checked';
   else {status=sending?'unknown':'failed';remoteIssues=[...remoteIssues,{code:'UNEXPECTED_STATUS',severity:'ERROR',message:'Unexpected Amazon response. Check the photos on Amazon before sending them again.'}];}
   if(status==='checked')imagePreview={sku,current,next:photos.map((photo,index)=>({id:photo.id,url:images[index]}))};
  }catch(error){status=sending&&error.uncertain!==false?'unknown':'failed';remoteIssues=[{code:status==='unknown'?'UNCERTAIN_SUBMISSION':'PRODUCTION_REQUEST_FAILED',severity:'ERROR',message:error.expose?error.message:'The Amazon photo request failed. Try again in a few minutes.'}];}
  await attempts.finish({workspaceId,id:claim.id,status,issues:remoteIssues,result});
  return {imagePreview};
 }
 // The SKU of a draft that is on Amazon, or null when it has not been sent.
 const submittedSku=({workspaceId,draft})=>attempts.submittedSku({workspaceId,draftId:draft.id,sellerId:sellerId()});
 // Amazon's own guesses from a title. A person picks one.
 async function suggestProductTypes({title}){
  if(typeof title!=='string'||!title.trim())throw listingError(400,'Enter a title or a few words first.');
  return api().searchProductTypes({itemName:title.trim().slice(0,200)});
 }
 async function describeProductType({workspaceId,draft,productType,include=[]}){
  if(!isProductType(productType))throw listingError(400,'Choose an Amazon product type.');
  // Some rules depend on other answers, so Amazon can ask for a field only when it checks the listing.
  const attempt=(await attempts.list({workspaceId,draftId:draft.id,sellerId:sellerId()})).find(a=>a.action==='validate');
  const refused=attempt&&(attempt.result?.productType||BADGE_HOLDER)===productType?(attempt.issues||[]).filter(i=>i.severity==='ERROR').flatMap(i=>i.attributeNames||[]):[];
  const details={...draft.amazonProductionDetails,productType};
  const colors=colorsOf(draft);const own={...draft,amazonProductionDetails:details};
  // A color asks for the most, so its requirements stand for the whole group.
  const target=colors?entryDraft(own,{role:'color',name:colors.items[0]?.name||'Color',imageId:colors.items[0]?.imageId||null}):own;
  const requirements=describeRequirements(await api().definitions({productType}),{include:[...include,...refused],payload:buildProductionPayload(target).payload,details:target.amazonProductionDetails});
  return colors?withoutVariationFields(requirements):requirements;
 }
 const photoRemoval=createListingPhotoRemoval({attempts,api,sellerId,imageDelivery,...(fetchPhoto?{fetchPhoto}:{})});
 return {configured,describe,runImages,photoRemoval,submittedSku,sentEntries,suggestProductTypes,describeProductType,async run({workspaceId,draft:savedDraft,action,confirmed=false,sku:requestedSku=null}){
  if(!configured())throw listingError(409,'Production Amazon credentials are not configured.');
  if(!['validate','submit','reconcile'].includes(action))throw listingError(400,'Unsupported production action.');
  if(action==='submit'&&confirmed!==true)throw listingError(400,'Confirm creation of a real Amazon product-only listing.');
  const entry=colorsOf(savedDraft)?findEntry({draft:savedDraft,sku:requestedSku}):null;const draft=entry?entryDraft(savedDraft,entry):savedDraft;
  if(entry&&action!=='reconcile'){
   const problems=colorProblems(savedDraft).filter(problem=>problem.index===null||problem.index===entry.index);
   if(problems.length)throw listingError(422,problems.map(problem=>problem.message).join(' '));
  }
  let {payload,hash,issues}=buildProductionPayload(draft);
  if(action!=='reconcile'){
   if(!imageDelivery.configured())throw listingError(422,`${issues.join(' ')} Configure cloud image storage before production validation. Local image URLs cannot be fetched by Amazon.`.trim());
   const nonDeliveryIssues=issues.filter(issue=>!publicImageIssue(issue));
   if(nonDeliveryIssues.length)throw listingError(422,nonDeliveryIssues.join(' '));
  }
  const sent=entry?await sentEntries({workspaceId,draft}):[];const parentSent=sent.some(other=>other.role==='parent');
  if(entry&&action==='reconcile'&&!sent.some(other=>other.sku===entry.sku))throw listingError(409,`${entry.name} has not been sent to Amazon yet.`);
  const sku=entry?entry.sku:chooseSku(await readSkuChoices({workspaceId,draft}),requestedSku,action);
  const claim=await attempts.claim({workspaceId,draftId:draft.id,revision:draft.revision,action,hash,sellerId:sellerId(),sku,...(entry?{role:entry.role}:{})});
  let status='failed',remoteIssues=[],result={},submitStarted=false;
  try{
   const amazon=api();let response;
   if(action!=='reconcile'){
    let staged;
    try{staged=buildProductionPayload(await imageDelivery.prepare({workspaceId,draft}));}catch{throw listingError(422,'Image delivery failed. Check the cloud delivery bucket configuration and selected approved images, then try again.');}
    if(staged.hash!==hash)throw listingError(409,'Selected image identity changed during delivery staging. Reload the draft and try again.');
    if(staged.issues.length)throw listingError(422,staged.issues.join(' '));
    payload=staged.payload;
    let definitions;
    try{definitions=await amazon.definitions({productType:payload.productType});}catch{throw listingError(503,'Unable to verify Amazon product requirements. Check production authorization and seller product-type access, then try again.');}
    if(definitions?.schema&&definitions.productType===payload.productType){payload=completePayload({payload,draft,definitions});if(draft.variation)payload=completeVariation({payload,draft,definitions});}
    if(!usableProductDefinitions(definitions,payload))throw listingError(422,`Amazon product requirements could not be verified for ${productTypeLabel(payload.productType)}. Check seller eligibility and product-only requirements, then try again.`);
   }
   if(action==='submit'||(entry&&action==='validate'&&!sent.some(other=>other.sku===sku))){
    if(await amazon.get({sku}))throw listingError(409,`SKU ${sku} already exists on Amazon. Creation stopped to avoid overwriting it. ${entry?'Choose another SKU for it here.':'Match that Amazon listing on the Listings page, or give this Etsy listing its own SKU.'}`);
   }
   if(action==='submit'){
    submitStarted=true;
    response=await amazon.submit({sku,payload});
   }else response=await(action==='validate'?amazon.preview({sku,payload}):amazon.get({sku}));
   remoteIssues=response?.issues||[];
   let previewStatus=response?.status;
   // Amazon can't check the link to a main entry that does not exist yet. Everything else still counts.
   if(action==='validate'&&entry?.role==='color'&&!parentSent&&remoteIssues.some(isLinkError)){
    remoteIssues=remoteIssues.map(issue=>isLinkError(issue)?{...issue,severity:'WARNING',message:`${issue.message} Amazon checks this again when the variation is sent, after the main entry exists.`}:issue);
    if(previewStatus==='INVALID'&&!remoteIssues.some(i=>i.severity==='ERROR'))previewStatus='VALID';
   }
   result={productType:payload.productType,status:response?.status||null,sku:response?.sku||null,submissionId:response?.submissionId||null,requestId:response?.requestId||null,...(action==='submit'?{imageIds:selectAmazonPhotos(draft).photos.map(i=>i.id)}:{})};
   if(action==='reconcile'){
    const summary=response?.summaries?.find(s=>s.marketplaceId===MARKETPLACE);
    const states=summary?.status;
    status=!Array.isArray(states)?'unconfirmed':states.includes('BUYABLE')?'buyable':'inactive';
    result.listingStatuses=states||[];
    if(status==='unconfirmed')remoteIssues.push({code:'NOT_CONFIRMED',severity:'WARNING',message:'Amazon has not returned a US listing status. Check again later; do not resubmit.'});
    if(status==='buyable')remoteIssues.push({code:'BUYABLE',severity:'INFO',message:'Amazon reports this listing is for sale.'});
   }else if(remoteIssues.some(i=>i.severity==='ERROR')||previewStatus==='INVALID')status='invalid';
   else if(['ACCEPTED','VALID'].includes(previewStatus))status=action==='validate'?'checked':'accepted';
   else {status=action==='submit'?'unknown':'failed';remoteIssues.push({code:'UNEXPECTED_STATUS',severity:'ERROR',message:'Unexpected Amazon response. Check status before attempting another submission.'});}
  }catch(error){status=submitStarted&&error.uncertain!==false?'unknown':'failed';remoteIssues=[{code:status==='unknown'?'UNCERTAIN_SUBMISSION':'PRODUCTION_REQUEST_FAILED',severity:'ERROR',message:error.expose?error.message:'Amazon production request failed. Check status before attempting another submission.'}];}
  await attempts.finish({workspaceId,id:claim.id,status,issues:remoteIssues,result});return describe({workspaceId,draft:savedDraft});
 }};
}

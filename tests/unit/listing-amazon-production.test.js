import { describe,it,expect,vi } from 'vitest';
import { buildProductionPayload,createListingAmazonProductionService } from '../../api/_lib/listing-amazon-production.js';
const draft={id:'abc',etsyListingId:'4639494304',revision:1,title:'Title',description:'Description',bullets:['a','b','c','d','e'],copyApproved:true,amazonProductionDetails:{packageLengthInches:3,packageWidthInches:2,packageHeightInches:1,packageWeightOunces:1.1,manufacturer:'Thankful For You',partNumber:'TFY-4357670739',specialFeature:'Personalized',closureType:'Clip'},images:[{id:'img',url:'https://images.example.com/a.jpg',selected:true,main:true,approved:true}]};
const definitions={productType:'BADGE_HOLDER',requirements:'LISTING_PRODUCT_ONLY',attributeNames:Object.keys(buildProductionPayload(draft).payload.attributes)};
function setup(client={},imageDelivery={configured:()=>true,prepare:vi.fn(async({draft})=>draft)},etsySkus=[]){const attempts={submittedSku:vi.fn(async()=>null),list:vi.fn(async()=>[]),claim:vi.fn(async()=>({id:'attempt'})),finish:vi.fn(async()=>{})};return {attempts,imageDelivery,service:createListingAmazonProductionService({attempts,client:{definitions:vi.fn(async()=>definitions),...client},configured:()=>true,sellerId:()=> 'seller',imageDelivery,getEtsySkus:async()=>etsySkus})};}
describe('production listing workflow',()=>{
 it('maps saved package facts for every listing',()=>{
  const attributes=buildProductionPayload({...draft,etsyListingId:'different',amazonProductionDetails:{packageLengthInches:3,packageWidthInches:2,packageHeightInches:1,packageWeightOunces:1.1,manufacturer:'Thankful For You',partNumber:'TFY-4357670739',specialFeature:'Personalized',closureType:'Clip'}}).payload.attributes;
  expect(attributes.item_package_weight[0]).toMatchObject({value:1.1,unit:'ounces'});
  expect(attributes.item_package_dimensions[0]).toMatchObject({length:{value:3,unit:'inches'},width:{value:2,unit:'inches'},height:{value:1,unit:'inches'}});
  expect(attributes.part_number[0].value).toBe('TFY-4357670739');
  expect(attributes.manufacturer[0].value).toBe('Thankful For You');
  expect(attributes.special_feature[0].value).toBe('Personalized');
  expect(attributes.closure[0].type[0].value).toBe('Clip');
 });
 it('blocks production validation when saved package facts are missing',()=>{
  expect(buildProductionPayload({...draft,amazonProductionDetails:{}}).issues.join(' ')).toMatch(/production details/i);
 });
 it('binds the production content hash to saved production details',()=>{
  const changed={...draft,amazonProductionDetails:{...draft.amazonProductionDetails,partNumber:'TFY-OTHER'}};
  expect(buildProductionPayload(changed).hash).not.toBe(buildProductionPayload(draft).hash);
 });
 it('builds product-only payload without offer or price',()=>{const result=buildProductionPayload(draft);expect(result.issues).toEqual([]);expect(result.payload.productType).toBe('BADGE_HOLDER');expect(result.payload.requirements).toBe('LISTING_PRODUCT_ONLY');expect(result.payload.attributes.country_of_origin[0].value).toBe('US');expect(JSON.stringify(result.payload)).not.toContain('purchasable_offer');});
 it.each(['http://localhost/a','https://127.0.0.1/a','https://10.1.2.3/a','https://mark.tail123.ts.net/a','https://[::1]/a'])('rejects private image URL %s',(url)=>{expect(buildProductionPayload({...draft,images:[{...draft.images[0],url}]}).issues.join(' ')).toMatch(/public/i);});
 it.each(['validate','submit'])('blocks %s before claiming or calling Amazon when cloud image delivery is unconfigured',async action=>{
  const client={definitions:vi.fn(),preview:vi.fn(),get:vi.fn(),submit:vi.fn()};const imageDelivery={configured:()=>false,prepare:vi.fn()};const {service,attempts}=setup(client,imageDelivery);
  await expect(service.run({workspaceId:'w',draft,action,confirmed:action==='submit'})).rejects.toThrow(/cloud image storage/i);
  expect(attempts.claim).not.toHaveBeenCalled();expect(client.definitions).not.toHaveBeenCalled();expect(client.preview).not.toHaveBeenCalled();expect(client.get).not.toHaveBeenCalled();expect(client.submit).not.toHaveBeenCalled();
 });
 it('records a claimed validation failure without previewing when image staging fails',async()=>{
  const client={definitions:vi.fn(),preview:vi.fn()};const imageDelivery={configured:()=>true,prepare:vi.fn(async()=>{throw new Error('cloud secret');})};const {service,attempts}=setup(client,imageDelivery);
  await service.run({workspaceId:'w',draft,action:'validate'});
  expect(attempts.claim).toHaveBeenCalledOnce();expect(attempts.finish.mock.calls[0][0].status).toBe('failed');expect(client.definitions).not.toHaveBeenCalled();expect(client.preview).not.toHaveBeenCalled();
 });
 it('verifies seller product definitions before previewing production payloads',async()=>{
  const client={definitions:vi.fn(async()=>definitions),preview:vi.fn(async()=>({status:'VALID',issues:[]}))};const {service,attempts}=setup(client);
  await service.run({workspaceId:'w',draft,action:'validate'});
  expect(client.definitions).toHaveBeenCalledOnce();expect(client.preview).toHaveBeenCalledOnce();expect(attempts.claim).toHaveBeenCalledOnce();
 });
 it.each(['validate','submit'])('stages images exactly once before %s',async action=>{
  const imageDelivery={configured:()=>true,prepare:vi.fn(async({draft})=>draft)};
  const client=action==='validate'?{preview:vi.fn(async()=>({status:'VALID',issues:[]}))}:{get:vi.fn(async()=>null),submit:vi.fn(async()=>({status:'ACCEPTED',issues:[]}))};
  const {service}=setup(client,imageDelivery);
  await service.run({workspaceId:'w',draft,action,confirmed:action==='submit'});
  expect(imageDelivery.prepare).toHaveBeenCalledOnce();
 });
 it('uses the claim to keep concurrent validation to one staging and Amazon path',async()=>{
  let releaseStage;const stageGate=new Promise(resolve=>{releaseStage=resolve});let signalFirstStage;const firstStage=new Promise(resolve=>{signalFirstStage=resolve});
  let claimCount=0;const attempts={submittedSku:vi.fn(async()=>null),list:vi.fn(async()=>[]),claim:vi.fn(async()=>{claimCount+=1;if(claimCount===2)throw new Error('claim conflict');return {id:'attempt'}}),finish:vi.fn(async()=>{})};
  const imageDelivery={configured:()=>true,prepare:vi.fn(async({draft})=>{signalFirstStage();await stageGate;return draft})};
  const client={definitions:vi.fn(async()=>definitions),preview:vi.fn(async()=>({status:'VALID',issues:[]}))};
  const service=createListingAmazonProductionService({attempts,client,configured:()=>true,sellerId:()=> 'seller',imageDelivery,getEtsySkus:async()=>[]});
  const first=service.run({workspaceId:'w',draft,action:'validate'});await firstStage;
  const second=service.run({workspaceId:'w',draft,action:'validate'});releaseStage();
  await expect(first).resolves.toBeDefined();await expect(second).rejects.toThrow(/claim conflict/);
  expect(attempts.claim).toHaveBeenCalledTimes(2);expect(imageDelivery.prepare).toHaveBeenCalledOnce();expect(client.definitions).toHaveBeenCalledOnce();expect(client.preview).toHaveBeenCalledOnce();
 });
 it.each([null,{}, {productType:'OTHER',requirements:'LISTING_PRODUCT_ONLY',attributeNames:definitions.attributeNames}, {productType:'BADGE_HOLDER',requirements:'LISTING_PRODUCT_ONLY',attributeNames:[]}])('blocks production preview when product definitions are unusable',async response=>{
  const client={definitions:vi.fn(async()=>response),preview:vi.fn()};const {service,attempts}=setup(client);
  await service.run({workspaceId:'w',draft,action:'validate'});
  expect(attempts.claim).toHaveBeenCalledOnce();expect(attempts.finish.mock.calls[0][0].status).toBe('failed');expect(client.preview).not.toHaveBeenCalled();
 });
 it('records a claimed submit failure without submitting when product definitions cannot be retrieved',async()=>{
  const client={definitions:vi.fn(async()=>{throw new Error('provider secret');}),get:vi.fn(),submit:vi.fn()};const {service,attempts}=setup(client);
  await service.run({workspaceId:'w',draft,action:'submit',confirmed:true});
  expect(attempts.claim).toHaveBeenCalledOnce();expect(attempts.finish.mock.calls[0][0].status).toBe('failed');expect(client.get).not.toHaveBeenCalled();expect(client.submit).not.toHaveBeenCalled();
 });
 it('requires explicit submission confirmation',async()=>{const {service,attempts}=setup({});await expect(service.run({workspaceId:'w',draft,action:'submit'})).rejects.toThrow(/confirm/i);expect(attempts.claim).not.toHaveBeenCalled();});
 describe('Amazon SKU',()=>{
  const amazon=()=>({preview:vi.fn(async()=>({status:'VALID'})),get:vi.fn(async()=>null),submit:vi.fn(async()=>({status:'ACCEPTED'}))});
  const run=(service,action,sku)=>service.run({workspaceId:'w',draft,action,confirmed:true,sku});
  it.each([[[],'4639494304'],[['NURSE-1'],'NURSE-1']])('uses the Etsy SKU %j, or the listing ID without one',async(etsySkus,expected)=>{
   const client=amazon();const {service,attempts}=setup(client,undefined,etsySkus);
   expect((await run(service,'validate')).sku).toBe(expected);await run(service,'submit');
   expect(client.preview.mock.calls[0][0].sku).toBe(expected);expect(client.get.mock.calls[0][0].sku).toBe(expected);expect(client.submit.mock.calls[0][0].sku).toBe(expected);
   expect(attempts.claim.mock.calls.map(([claim])=>claim.sku)).toEqual([expected,expected]);
  });
  it('needs a choice between several SKUs, and refuses one that is not on Etsy',async()=>{
   const client=amazon();const {service,attempts}=setup(client,undefined,['A','B']);
   expect(await service.describe({workspaceId:'w',draft})).toMatchObject({sku:'',skuChoices:['A','B']});
   await expect(run(service,'validate')).rejects.toThrow(/several SKUs/);await expect(run(service,'validate','OLD')).rejects.toThrow(/changed on Etsy/);
   expect(attempts.claim).not.toHaveBeenCalled();await run(service,'validate','B');expect(client.preview.mock.calls[0][0].sku).toBe('B');
  });
  it('blocks validation until Etsy has been asked for the SKU',async()=>{
   const {service}=setup(amazon(),undefined,null);
   expect((await service.describe({workspaceId:'w',draft})).localIssues.join(' ')).toMatch(/Press Refresh/);await expect(run(service,'validate')).rejects.toThrow(/Press Refresh/);
  });
  it('keeps the SKU a listing was sent with after its Etsy SKU changes',async()=>{
   const client=amazon();const {service,attempts}=setup(client,undefined,['NEW']);
   await expect(run(service,'reconcile')).rejects.toThrow(/not been sent/);
   attempts.submittedSku.mockResolvedValue('TFY-OLD');expect((await run(service,'reconcile')).sku).toBe('TFY-OLD');expect(client.get.mock.lastCall[0].sku).toBe('TFY-OLD');
  });
 });
 it('never overwrites an existing SKU',async()=>{const client={get:vi.fn(async()=>({summaries:[]})),submit:vi.fn()};const {service,attempts}=setup(client);await service.run({workspaceId:'w',draft,action:'submit',confirmed:true});expect(client.submit).not.toHaveBeenCalled();expect(attempts.finish.mock.calls[0][0].status).toBe('failed');});
 it('keeps accepted separate from inactive',async()=>{const {service,attempts}=setup({get:async()=>null,submit:async()=>({status:'ACCEPTED'})});await service.run({workspaceId:'w',draft,action:'submit',confirmed:true});expect(attempts.finish.mock.calls[0][0].status).toBe('accepted');});
 it('does not confirm missing listing inactive',async()=>{const {service,attempts}=setup({get:async()=>null});attempts.submittedSku.mockResolvedValue('SENT');await service.run({workspaceId:'w',draft,action:'reconcile'});expect(attempts.finish.mock.calls[0][0].status).toBe('unconfirmed');});
 it('flags buyable listings',async()=>{const {service,attempts}=setup({get:async()=>({summaries:[{marketplaceId:'ATVPDKIKX0DER',status:['BUYABLE']} ]})});attempts.submittedSku.mockResolvedValue('SENT');await service.run({workspaceId:'w',draft,action:'reconcile'});expect(attempts.finish.mock.calls[0][0].status).toBe('buyable');expect(attempts.finish.mock.calls[0][0].issues).toEqual([expect.objectContaining({severity:'INFO'})]);});
 it('keeps preview identity stable across expiring delivery URLs',()=>{expect(buildProductionPayload(draft).hash).toBe(buildProductionPayload({...draft,images:[{...draft.images[0],url:'https://images.example.com/a.jpg?token=another'}]}).hash);});
 it('treats unexpected errors after submitting as uncertain',async()=>{const {service,attempts}=setup({get:async()=>null,submit:async()=>{throw new Error('network')}});await service.run({workspaceId:'w',draft,action:'submit',confirmed:true});expect(attempts.finish.mock.calls[0][0].status).toBe('unknown');});
});

describe('replacing the photos of a listing on Amazon',()=>{
 const photos={...draft,copyApproved:false,images:[{id:'b',url:'https://x.example.com/b.jpg',selected:true,main:false,approved:true},{id:'a',url:'https://x.example.com/a.jpg',selected:true,main:true,approved:true},{id:'c',url:'https://x.example.com/c.jpg',selected:false}]};
 const live={sku:'TFY-abc',summaries:[{marketplaceId:'ATVPDKIKX0DER',productType:'BADGE_HOLDER',status:[]}],attributes:{main_product_image_locator:[{media_location:'https://m.media-amazon.com/old.jpg',marketplace_id:'ATVPDKIKX0DER'}]},issues:[]};
 const setupPhotos=(client={})=>{const api={read:vi.fn(async()=>live),previewImages:vi.fn(async()=>({status:'VALID',issues:[]})),submitImages:vi.fn(async()=>({status:'ACCEPTED',submissionId:'s',issues:[]})),...client};const made=setup(api);made.attempts.submittedSku.mockResolvedValue('TFY-abc');return {...made,api};};
 it('previews with the main photo first and returns both sets without sending',async()=>{
  const {service,api,attempts}=setupPhotos();
  const {imagePreview}=await service.runImages({workspaceId:'w',draft:photos,action:'validate_images'});
  expect(imagePreview).toEqual({sku:'TFY-abc',current:['https://m.media-amazon.com/old.jpg'],next:[{id:'a',url:'https://x.example.com/a.jpg'},{id:'b',url:'https://x.example.com/b.jpg'}]});
  expect(api.previewImages).toHaveBeenCalledWith({sku:'TFY-abc',productType:'BADGE_HOLDER',images:['https://x.example.com/a.jpg','https://x.example.com/b.jpg']});
  expect(api.submitImages).not.toHaveBeenCalled();expect(attempts.finish.mock.calls[0][0].status).toBe('checked');
 });
 it('leaves out photos Amazon already agreed to take off',async()=>{
  const at=id=>[{media_location:`https://m.media-amazon.com/${id}.jpg`,marketplace_id:'ATVPDKIKX0DER'}];
  const {service,attempts}=setupPhotos({read:vi.fn(async()=>({...live,attributes:{main_product_image_locator:at('a'),other_product_image_locator_1:at('gone'),other_product_image_locator_2:at('b')}}))});
  attempts.list.mockResolvedValue([{action:'submit_images',sku:'TFY-abc',status:'accepted',createdAt:new Date().toISOString(),result:{removal:{imageId:'x',plan:{mainId:null,cleared:[1]}}}}]);
  const {imagePreview}=await service.runImages({workspaceId:'w',draft:photos,action:'validate_images'});
  expect(imagePreview.current).toEqual(['https://m.media-amazon.com/a.jpg','https://m.media-amazon.com/b.jpg']);
 });
 it('sends only after confirmation and records the photos it replaced',async()=>{
  const {service,api,attempts}=setupPhotos();
  await expect(service.runImages({workspaceId:'w',draft:photos,action:'submit_images'})).rejects.toThrow(/Confirm/);
  expect(attempts.claim).not.toHaveBeenCalled();
  await service.runImages({workspaceId:'w',draft:photos,action:'submit_images',confirmed:true});
  expect(api.submitImages).toHaveBeenCalledOnce();
  expect(attempts.finish.mock.calls[0][0]).toMatchObject({status:'accepted',result:{imageIds:['a','b'],previousImages:['https://m.media-amazon.com/old.jpg'],submissionId:'s'}});
 });
 it('stops for photo problems, but not for problems elsewhere on the listing',async()=>{
  const issue=name=>({status:'VALID',issues:[{code:'1',severity:'ERROR',message:'Problem',attributeNames:[name]}]});
  const bad=setupPhotos({previewImages:vi.fn(async()=>issue('main_product_image_locator'))});
  expect((await bad.service.runImages({workspaceId:'w',draft:photos,action:'validate_images'})).imagePreview).toBeNull();
  expect(bad.attempts.finish.mock.calls[0][0].status).toBe('invalid');
  const other=setupPhotos({previewImages:vi.fn(async()=>issue('purchasable_offer'))});
  expect((await other.service.runImages({workspaceId:'w',draft:photos,action:'validate_images'})).imagePreview).not.toBeNull();
 });
 it('refuses drafts not on Amazon, unapproved photos, and a missing main photo',async()=>{
  const {service,attempts,api}=setupPhotos({read:vi.fn(async()=>null)});
  await expect(service.runImages({workspaceId:'w',draft:{...photos,images:photos.images.map(i=>({...i,main:false}))},action:'validate_images'})).rejects.toThrow(/main image/);
  await expect(service.runImages({workspaceId:'w',draft:{...photos,images:photos.images.map(i=>({...i,approved:false}))},action:'validate_images'})).rejects.toThrow(/Approve/);
  await service.runImages({workspaceId:'w',draft:photos,action:'validate_images'});
  expect(attempts.finish.mock.calls[0][0]).toMatchObject({status:'failed',issues:[{message:expect.stringContaining('did not return SKU')}]});expect(api.previewImages).not.toHaveBeenCalled();
  attempts.submittedSku.mockResolvedValue(null);
  await expect(service.runImages({workspaceId:'w',draft:photos,action:'validate_images'})).rejects.toThrow(/not been sent/);
 });
 it('marks an interrupted send as unknown',async()=>{
  const {service,attempts}=setupPhotos({submitImages:vi.fn(async()=>{throw Object.assign(new Error('lost'),{uncertain:true,expose:true});})});
  await service.runImages({workspaceId:'w',draft:photos,action:'submit_images',confirmed:true});
  expect(attempts.finish.mock.calls[0][0].status).toBe('unknown');
 });
});

import { describe, expect, it, vi } from "vitest";
import { createAmazonProductionClient, hasAmazonProductionConfig } from "../../api/_lib/amazon-production-client.js";
const env = Object.fromEntries(["CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN", "SELLER_ID"].map(key => [`AMAZON_PRODUCTION_${key}`, `test-${key}`]));
const response = (body, status = 200) => new Response(JSON.stringify(body), {status});
const token = () => response({access_token:"token",expires_in:3600});
const payload = {productType:"BADGE_HOLDER",requirements:"LISTING_PRODUCT_ONLY",attributes:{item_name:[{value:"Badge"}]}};
const setup = (...responses) => {
  const fetchImpl = vi.fn().mockResolvedValueOnce(token());
  for (const result of responses) result instanceof Error ? fetchImpl.mockRejectedValueOnce(result) : fetchImpl.mockResolvedValueOnce(result);
  return {fetchImpl, client:createAmazonProductionClient({env,fetchImpl})};
};
describe("production listing client", () => {
  it("changes only photos on an existing listing, and previews them without saving", async()=>{
    const images=["https://x.supabase.co/a.jpg","https://x.supabase.co/b.jpg"];
    const {client,fetchImpl}=setup(response({status:"VALID",issues:[]}),response({status:"ACCEPTED",submissionId:"s",issues:[]}));
    await client.previewImages({sku:"TFY-1",productType:"BADGE_HOLDER",images});
    expect(await client.submitImages({sku:"TFY-1",productType:"BADGE_HOLDER",images})).toMatchObject({status:"ACCEPTED",submissionId:"s"});
    const [preview,send]=fetchImpl.mock.calls.slice(1);
    expect(new URL(preview[0]).searchParams.get("mode")).toBe("VALIDATION_PREVIEW");
    expect(new URL(send[0]).searchParams.has("mode")).toBe(false);
    expect(send[1]).toMatchObject({method:"PATCH",headers:{"Content-Type":"application/json"}});
    expect(JSON.parse(send[1].body)).toEqual({productType:"BADGE_HOLDER",patches:[
      {op:"replace",path:"/attributes/main_product_image_locator",value:[{media_location:images[0],marketplace_id:"ATVPDKIKX0DER"}]},
      {op:"replace",path:"/attributes/other_product_image_locator_1",value:[{media_location:images[1],marketplace_id:"ATVPDKIKX0DER"}]}]});
  });
  it("empties only the photo positions it is given, and replaces the main photo when asked",async()=>{
    const {client,fetchImpl}=setup(response({sku:"S",status:"VALID",issues:[]}));
    await client.previewPhotoRemoval({sku:"S",productType:"BADGE_HOLDER",mainUrl:"https://x.com/new.jpg",clearedPositions:[2]});
    const [url,request]=fetchImpl.mock.calls[1];
    expect(url).toContain("mode=VALIDATION_PREVIEW");
    expect(JSON.parse(request.body).patches).toEqual([
      {op:"replace",path:"/attributes/main_product_image_locator",value:[{media_location:"https://x.com/new.jpg",marketplace_id:"ATVPDKIKX0DER"}]},
      {op:"delete",path:"/attributes/other_product_image_locator_2",value:[{marketplace_id:"ATVPDKIKX0DER"}]}]);
    for(const bad of [{clearedPositions:[]},{clearedPositions:[0]},{clearedPositions:[9]},{clearedPositions:[1,1]}])await expect((async()=>client.submitPhotoRemoval({sku:"S",productType:"BADGE_HOLDER",...bad}))()).rejects.toThrow();
    await expect((async()=>client.submitImages({sku:"S",productType:"BADGE_HOLDER",images:["https://x.com/a.jpg"],clearedPositions:[0]}))()).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it.each([{images:[]},{images:["http://x.com/a.jpg"]},{images:Array(10).fill("https://x.com/a.jpg")},{productType:"bad type"}])("rejects an unusable photo update before network %#",async change=>{
    const {client,fetchImpl}=setup();
    await expect((async()=>client.submitImages({sku:"TFY-1",productType:"BADGE_HOLDER",images:["https://x.com/a.jpg"],...change}))()).rejects.toMatchObject({statusCode:422});
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("sends a reviewed change for a SKU with spaces, and previews it without saving", async()=>{
    const {client,fetchImpl}=setup(response({status:"VALID",issues:[]}),response({status:"ACCEPTED",issues:[]}));
    const change={sku:"LVN 1/2",productType:"BADGE_HOLDER",patches:[{op:"replace",path:"/attributes/material",value:[{value:"Acrylic"}]},...["recommended_uses_for_product","subject_character"].map((name)=>({op:"replace",path:`/attributes/${name}`,value:[{value:"Dental"}]})),{op:"merge",path:"/attributes/fulfillment_availability",value:[{quantity:4}]}]};
    await client.previewPatches({...change,patches:change.patches.map((patch)=>({...patch,op:"replace"}))}); await client.submitPatches(change);
    const [preview,send]=fetchImpl.mock.calls.slice(1);
    expect(new URL(preview[0]).searchParams.get("mode")).toBe("VALIDATION_PREVIEW");
    expect(send[0]).toContain("/LVN%201%2F2?");
    expect(JSON.parse(send[1].body)).toEqual({productType:"BADGE_HOLDER",patches:change.patches});
  });
  it.each([
    {op:"replace",path:"/attributes/purchasable_offer",value:[{}]},{op:"delete",path:"/attributes/fulfillment_availability",value:[{}]},
    {op:"replace",path:"/attributes/main_product_image_locator",value:[{}]},{op:"replace",path:"/attributes/constructor",value:[{}]},{op:"replace",path:"/attributes",value:[{}]},{op:"replace",path:"/attributes/material",value:[]},
  ])("refuses an update outside the reviewed kinds before network %#",async patch=>{
    const {client,fetchImpl}=setup();
    await expect((async()=>client.submitPatches({sku:"A",productType:"BADGE_HOLDER",patches:[patch]}))()).rejects.toMatchObject({statusCode:422});
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("never sends a merge to Amazon's check-only mode, which refuses it",async()=>{
    const {client,fetchImpl}=setup();
    await expect((async()=>client.previewPatches({sku:"A",productType:"BADGE_HOLDER",patches:[{op:"merge",path:"/attributes/purchasable_offer",value:[{}]}]}))()).rejects.toMatchObject({statusCode:422});
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('says nothing Amazon wrote about a credentials failure',async()=>{
    const {client}=setup(response({errors:[{code:'Unauthorized',message:'token detail'}]},403));
    await expect(client.submit({sku:'TFY-1',payload})).rejects.toMatchObject({message:expect.not.stringContaining('token detail')});
  });
  it('omits preview-only identifiers when creating a listing',async()=>{
    const {client,fetchImpl}=setup(response({status:'ACCEPTED',issues:[]}));
    await client.submit({sku:'TFY-1',payload});
    const query=new URL(fetchImpl.mock.calls[1][0]).searchParams;
    expect(query.get('includedData')).toBe('issues');
    expect(query.has('mode')).toBe(false);
  });
  it('reports HTTP status and safe Amazon error codes and why it refused, without credentials',async()=>{
    const {client}=setup(response({errors:[{code:'InvalidInput',message:`Merge is not supported for ${env.AMAZON_PRODUCTION_SELLER_ID} Atza|abc.def`}],other:'must not expose'},400));
    await expect(client.submit({sku:'TFY-1',payload})).rejects.toMatchObject({message:'Amazon submission failed (HTTP 400; InvalidInput). Amazon says: Merge is not supported for [hidden] [hidden]. Review the request and Amazon requirements before trying again.'});
  });
  it("requires isolated production credentials and seller ID", () => {
    expect(hasAmazonProductionConfig(env)).toBe(true);
    expect(hasAmazonProductionConfig({...env,AMAZON_PRODUCTION_SELLER_ID:""})).toBe(false);
    expect(hasAmazonProductionConfig({AMAZON_SP_API_CLIENT_ID:"sandbox"})).toBe(false);
  });
  it("uses fixed NA seller-specific preview and preserves issue attributes", async () => {
    const issues=[{code:"missing",message:"Required",severity:"ERROR",attributeNames:["color"]}];
    const {client,fetchImpl}=setup(response({status:"INVALID",submissionId:"abc",issues}));
    expect(await client.preview({sku:"TFY-1",payload})).toMatchObject({status:"INVALID",submissionId:"abc",issues,sku:"TFY-1"});
    const [url,options]=fetchImpl.mock.calls[1];
    expect(url).toContain("https://sellingpartnerapi-na.amazon.com/listings/2021-08-01/items/test-SELLER_ID/TFY-1?");
    expect(new URL(url).searchParams.get("mode")).toBe("VALIDATION_PREVIEW");
    expect(options).toMatchObject({method:"PUT",redirect:"error",body:JSON.stringify(payload)});
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });
  it.each(["purchasable_offer","fulfillment_availability","list_price","merchant_shipping_group","condition_type"])("rejects commercial attribute %s before network",async key=>{
    const {client,fetchImpl}=setup();
    await expect(client.submit({sku:"TFY-1",payload:{...payload,attributes:{[key]:[]}}})).rejects.toMatchObject({statusCode:422});
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each([{...payload,requirements:"LISTING"},{...payload,productType:"name tag"}])("rejects other submission types",async body=>{
    const {client,fetchImpl}=setup();
    await expect(client.submit({sku:"TFY-1",payload:body})).rejects.toMatchObject({statusCode:422});
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each([401,429,500])("does not retry submission HTTP %s",async status=>{
    const {client,fetchImpl}=setup(response({secret:"must not expose"},status));
    await expect(client.submit({sku:"TFY-1",payload})).rejects.toMatchObject({uncertain:status>=500});
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it("marks interrupted submission uncertain without leaking error or retrying",async()=>{
    const {client,fetchImpl}=setup(new Error("secret-token"));
    await expect(client.submit({sku:"TFY-1",payload})).rejects.toMatchObject({uncertain:true,message:expect.stringContaining("Check listing status")});
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it("returns null for absent listing and reuses token",async()=>{
    const summaries=[{status:["DISCOVERABLE"]}];
    const {client,fetchImpl}=setup(response({},404),response({sku:"TFY-1",summaries,attributes:payload.attributes,issues:[]}));
    expect(await client.get({sku:"TFY-1"})).toBeNull();
    expect(await client.get({sku:"TFY-1"})).toMatchObject({summaries,attributes:payload.attributes});
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(new URL(fetchImpl.mock.calls[1][0]).searchParams.get("includedData")).toBe("summaries,issues,attributes");
  });
  it("requests seller-specific product-only definitions",async()=>{
    const body={productType:"BADGE_HOLDER",requirements:"LISTING_PRODUCT_ONLY",schema:{link:{resource:"https://example.com/schema"}}};
    const schema={properties:{item_name:{},product_description:{},bullet_point:{},brand:{},country_of_origin:{},batteries_required:{},supplier_declared_dg_hz_regulation:{}}};
    const {client,fetchImpl}=setup(response(body),response(schema));
    expect(await client.definitions()).toEqual({productType:"BADGE_HOLDER",requirements:"LISTING_PRODUCT_ONLY",attributeNames:Object.keys(schema.properties),schema});
    const url=new URL(fetchImpl.mock.calls[1][0]);
    expect(url.pathname).toBe("/definitions/2020-09-01/productTypes/BADGE_HOLDER");
    expect(url.searchParams.get("sellerId")).toBe(env.AMAZON_PRODUCTION_SELLER_ID);
    expect(url.searchParams.get("requirements")).toBe("LISTING_PRODUCT_ONLY");
    expect(fetchImpl.mock.calls[2][0]).toBe("https://example.com/schema");
  });
  it("asks Amazon for types that fit a title, and reads the chosen type", async()=>{
    const {client,fetchImpl}=setup(response({productTypes:[{name:"NAME_TAG",displayName:"Name Tag",marketplaceIds:[]},{name:"../x"},{name:"BADGE_HOLDER"}]}),response({productType:"NAME_TAG",requirements:"LISTING_PRODUCT_ONLY",schema:{link:{resource:"https://example.com/schema"}}}),response({properties:{item_name:{}}}),response({status:"VALID",issues:[]}));
    expect(await client.searchProductTypes({itemName:"Nurse name tag"})).toEqual([{name:"NAME_TAG",label:"Name Tag"},{name:"BADGE_HOLDER",label:null}]);
    const url=new URL(fetchImpl.mock.calls[1][0]);
    expect(url.pathname).toBe("/definitions/2020-09-01/productTypes");expect(url.searchParams.get("itemName")).toBe("Nurse name tag");expect(url.searchParams.has("keywords")).toBe(false);
    expect(await client.definitions({productType:"NAME_TAG"})).toMatchObject({productType:"NAME_TAG"});
    expect(new URL(fetchImpl.mock.calls[2][0]).pathname).toBe("/definitions/2020-09-01/productTypes/NAME_TAG");
    await expect(client.preview({sku:"TFY-1",payload:{...payload,productType:"NAME_TAG",attributes:{item_package_quantity:[{value:1}]}}})).resolves.toMatchObject({status:"VALID"});
    await expect(client.definitions({productType:"../orders"})).rejects.toMatchObject({statusCode:400});
  });
  it("refuses a non-public schema link before retrieving it",async()=>{
    const body={productType:"BADGE_HOLDER",requirements:"LISTING_PRODUCT_ONLY",schema:{link:{resource:"https://127.0.0.1/schema"}}};
    const {client,fetchImpl}=setup(response(body));
    await expect(client.definitions()).rejects.toMatchObject({statusCode:502});
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it("rejects oversized response and marks outcome uncertain",async()=>{
    const {client}=setup(response({status:"ACCEPTED",padding:"x".repeat(1024*1024)}));
    await expect(client.submit({sku:"TFY-1",payload})).rejects.toMatchObject({uncertain:true});
  });
});

import { expect, it, vi } from "vitest";
import sharp from "sharp";
import { createAmazonImageDelivery, hasAmazonImageDeliveryConfig, toAmazonRaster } from "../../api/_lib/listing-amazon-image-delivery.js";
it("rejects local and unrelated cloud hosts", () => {
 for (const url of ["http://127.0.0.1:57320", "https://evil.example", "https://mark.tailnet.ts.net"]) expect(hasAmazonImageDeliveryConfig({AMAZON_IMAGE_STORAGE_URL:url,AMAZON_IMAGE_STORAGE_SERVICE_ROLE_KEY:"key"})).toBe(false);
});
it("copies only approved owned bytes and returns signed cloud URLs", async () => {
 const bytes=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);bytes.writeUInt32BE(13,8);bytes.write("IHDR",12);bytes.writeUInt32BE(10,16);bytes.writeUInt32BE(10,20);
 const query={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),in:vi.fn().mockResolvedValue({data:[{id:"a",selected:true,approved:true,storage_bucket:"local",storage_path:"a",mime_type:"image/png"}]})};
 const upload=vi.fn().mockResolvedValue({}); const createSignedUrl=vi.fn().mockResolvedValue({data:{signedUrl:"https://cloud.supabase.co/signed"}});
 const source={from:()=>query,storage:{from:()=>({download:vi.fn().mockResolvedValue({data:new Blob([bytes])})})}};
 const destination={storage:{from:()=>({upload,createSignedUrl})}};
 const delivery=createAmazonImageDelivery({source,destination});
 const draft={id:"draft",images:[{id:"a",selected:true,approved:true,url:"http://local"},{id:"b",selected:false}]};
 const result=await delivery.prepare({workspaceId:"workspace",draft});
 expect(query.eq.mock.calls).toEqual([["workspace_id","workspace"],["draft_id","draft"]]);
 expect(upload).toHaveBeenCalledOnce();expect(createSignedUrl.mock.calls[0][1]).toBe(604800);
 expect(result.images[0].url).toBe("https://cloud.supabase.co/signed");expect(draft.images[0].url).toBe("http://local");
 await expect(delivery.prepare({workspaceId:"workspace",draft:{...draft,images:[{id:"a",selected:true,approved:false}]}})).rejects.toThrow(/approve/);
});
it("turns WebP into JPEG for Amazon, with transparent areas white, and leaves other files alone", async () => {
 const webp=await sharp({create:{width:40,height:30,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).webp().toBuffer();
 const jpeg=await toAmazonRaster({bytes:webp,mimeType:"image/webp",extension:"webp"});
 expect(jpeg).toMatchObject({mimeType:"image/jpeg",extension:"jpg",width:40,height:30});
 expect((await sharp(jpeg.bytes).metadata()).format).toBe("jpeg");
 expect([...(await sharp(jpeg.bytes).raw().toBuffer()).subarray(0,3)]).toEqual([255,255,255]);
 const png={bytes:Buffer.from("x"),mimeType:"image/png",extension:"png"};
 expect(await toAmazonRaster(png)).toBe(png);
});
it("deletes only the copies of one draft, and never fails the delete when storage does", async () => {
 const bucket={list:vi.fn().mockResolvedValue({data:[{name:"a.jpg"},{name:"b.png"}]}),remove:vi.fn(async paths=>({data:paths}))};
 const delivery=createAmazonImageDelivery({destination:{storage:{from:()=>bucket}}});
 await delivery.deleteStaged({workspaceId:"workspace",draftId:"draft"});
 expect(bucket.list.mock.calls).toEqual([["workspace/draft",{limit:1000}]]);
 expect(bucket.remove.mock.calls).toEqual([[["workspace/draft/a.jpg","workspace/draft/b.png"]]]);
 const log=vi.spyOn(console,"error").mockImplementation(()=>{});
 bucket.list.mockResolvedValueOnce({error:new Error("down")});
 await expect(delivery.deleteStaged({workspaceId:"workspace",draftId:"draft"})).resolves.toBeUndefined();
 expect(log).toHaveBeenCalledOnce();log.mockRestore();
 await createAmazonImageDelivery({env:{}}).deleteStaged({workspaceId:"workspace",draftId:"draft"});
});

import {createHash} from "node:crypto";
import {assetMetaSchema} from "@systemarch/domain";
import type {ArchitectureDocument} from "@systemarch/domain";
import type Database from "better-sqlite3";
import {ProjectProblem} from "./project-problem.js";
const limit=10*1024*1024,projectLimit=100*1024*1024;
type Meta=ReturnType<typeof assetMetaSchema.parse>;
type Image=Meta&{bytes:Buffer};
const dimensions=(w:number,h:number)=>w>0&&h>0&&w<=16384&&h<=16384&&w*h<=40_000_000;
function imageHeader(mime:string,b:Buffer):boolean{
 if(mime==="image/png"){
   if(b.length<45||!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||b.readUInt32BE(8)!==13||b.toString("ascii",12,16)!=="IHDR"||!dimensions(b.readUInt32BE(16),b.readUInt32BE(20)))return false;
   let pos=8,hasData=false;while(pos+12<=b.length){const n=b.readUInt32BE(pos),kind=b.toString("ascii",pos+4,pos+8);if(n>b.length-pos-12)return false;pos+=12+n;if(kind==="IDAT")hasData=true;if(kind==="IEND")return n===0&&pos===b.length&&hasData;}return false;
 }
 if(mime==="image/jpeg"){
   if(b.length<12||b[0]!==255||b[1]!==216||b[b.length-2]!==255||b[b.length-1]!==217)return false;
   let p=2;while(p+4<b.length){if(b[p++]!==255)return false;while(b[p]===255)p++;const marker=b[p++]!;if(marker===218||marker===217||p+2>b.length)return false;const n=b.readUInt16BE(p);if(n<2||p+n>b.length)return false;if([192,193,194].includes(marker))return n>=8&&dimensions(b.readUInt16BE(p+5),b.readUInt16BE(p+3));p+=n;}return false;
 }
 if(mime==="image/webp"){
   if(b.length<30||b.toString("ascii",0,4)!=="RIFF"||b.toString("ascii",8,12)!=="WEBP"||b.readUInt32LE(4)!==b.length-8)return false;
   let p=12,valid=false;while(p+8<=b.length){const kind=b.toString("ascii",p,p+4),n=b.readUInt32LE(p+4),d=p+8;if(n>b.length-d)return false;
     if(kind==="VP8X"&&n===10){if(!dimensions(1+b.readUIntLE(d+4,3),1+b.readUIntLE(d+7,3)))return false;}
     if(kind==="VP8 "&&n>=10&&b[d+3]===157&&b[d+4]===1&&b[d+5]===42)valid=dimensions(b.readUInt16LE(d+6)&16383,b.readUInt16LE(d+8)&16383);
     if(kind==="VP8L"&&n>=5&&b[d]===47){const bits=b.readUInt32LE(d+1);valid=dimensions(1+(bits&16383),1+((bits>>>14)&16383));}
     p=d+n+(n%2);
   }return p===b.length&&valid;
 }
 return false;
}
export function assetRepository(db:Database.Database){
 const requireProject=(id:string)=>{if(!db.prepare("SELECT 1 FROM projects WHERE id=?").get(id))throw new ProjectProblem(404,"project_not_found","Project does not exist.");};
 const metadata=db.prepare<[string,string],Meta>("SELECT a.hash,a.mime,a.size FROM assets a JOIN project_assets p ON p.hash=a.hash WHERE p.project_id=? AND a.hash=?");
 const find=db.prepare<[string,string],Image>("SELECT a.hash,a.mime,a.size,a.bytes FROM assets a JOIN project_assets p ON p.hash=a.hash WHERE p.project_id=? AND a.hash=?");
 const list=(id:string)=>{requireProject(id);return db.prepare<[string],Meta>("SELECT a.hash,a.mime,a.size FROM assets a JOIN project_assets p ON p.hash=a.hash WHERE p.project_id=? ORDER BY a.hash").all(id);};
 const put=db.transaction((id:string,mime:string,bytes:Buffer)=>{
   requireProject(id);
   if(bytes.length>limit)throw new ProjectProblem(413,"asset_too_large","Maximum image size is 10 MiB.");
   if(!imageHeader(mime,bytes))throw new ProjectProblem(415,"invalid_image","Choose a valid bounded PNG, JPEG or WebP raster image.");
   const hash=createHash("sha256").update(bytes).digest("hex"),meta=assetMetaSchema.parse({hash,mime,size:bytes.length});
   if(metadata.get(id,hash))return meta;
   const total=db.prepare<[string],{size:number}>("SELECT coalesce(sum(a.size),0) AS size FROM assets a JOIN project_assets p ON p.hash=a.hash WHERE project_id=?").get(id)!.size;
   if(total+bytes.length>projectLimit)throw new ProjectProblem(413,"asset_quota","Maximum project attachment storage is 100 MiB. Release unused attachments.");
   db.prepare("INSERT OR IGNORE INTO assets(hash,mime,size,bytes) VALUES(?,?,?,?)").run(hash,mime,bytes.length,bytes);
   const asset=db.prepare<[string],Image>("SELECT * FROM assets WHERE hash=?").get(hash)!;
   if(asset.mime!==mime||asset.size!==bytes.length||!asset.bytes.equals(bytes))throw new ProjectProblem(409,"asset_conflict","The stored image hash conflicts with this upload.");
   db.prepare("INSERT INTO project_assets(project_id,hash) VALUES(?,?)").run(id,hash);return meta;
 });
 const release=db.transaction((id:string,hash:string)=>{
   if(!metadata.get(id,hash))throw new ProjectProblem(404,"asset_not_found","Image is unavailable in this project.");
   // Conservative substring reachability also protects history, receipt snapshots and pinned definitions.
   const used=db.prepare(`SELECT 1 FROM branches WHERE project_id=? AND instr(semantic_json,?)>0
     UNION ALL SELECT 1 FROM undo_entries u JOIN branches b ON b.id=u.branch_id WHERE b.project_id=? AND (instr(u.before_json,?)>0 OR instr(u.after_json,?)>0)
     UNION ALL SELECT 1 FROM command_receipts c JOIN branches b ON b.id=c.branch_id WHERE b.project_id=? AND instr(c.outcome,?)>0
     UNION ALL SELECT 1 FROM revisions r JOIN revision_blobs b ON b.hash=r.semantic_hash WHERE r.project_id=? AND instr(b.content,?)>0
     UNION ALL SELECT 1 FROM catalog_definitions WHERE instr(definition_json,?)>0 LIMIT 1`).get(id,hash,id,hash,hash,id,hash,id,hash,hash);
   if(used)throw new ProjectProblem(409,"asset_referenced","Image is retained by a document, saved revision, undo/redo history, command receipt or reusable definition.");
   db.prepare("DELETE FROM project_assets WHERE project_id=? AND hash=?").run(id,hash);
   // Bytes stay in the shared table; other projects may hold the same content.
 });
 return {list,put:put.immediate,release:release.immediate,get(id:string,hash:string){
   const image=find.get(id,hash);if(!image)throw new ProjectProblem(404,"asset_not_found","Image is unavailable in this project.");
   if(createHash("sha256").update(image.bytes).digest("hex")!==hash||image.bytes.length!==image.size)throw new ProjectProblem(500,"asset_corrupt","Stored image failed its integrity check.");
   return image;
 },validAttachments(id:string,doc:ArchitectureDocument){
   return Object.values(doc.semantic.artifacts??{}).every(a=>a.kind!=="documentation"||(a.body.attachments??[]).every(ref=>{const m=metadata.get(id,ref.hash);return !!m&&m.mime===ref.mime&&m.size===ref.size;}));
 }};
}

export type CompanyNewsImage = { full: string; thumbnail: string; alt: string };
export type DraftNewsImage = Omit<CompanyNewsImage, "alt">;

const MAX_INPUT = 8 * 1024 * 1024;

export function inspectNewsImage(bytes: Uint8Array) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v) &&
      d.getUint32(8) === 13 && d.getUint32(12) === 0x49484452) {
    return [d.getUint32(16), d.getUint32(20)];
  }
  if (bytes.length >= 4 && bytes[0]===0xff && bytes[1]===0xd8) {
    for(let i=2;i+6<bytes.length;){
      if(bytes[i++]!==0xff) break;
      while(bytes[i]===0xff) i++;
      const marker=bytes[i++];
      if(marker===0xd9||marker===0xda) break;
      if(marker===0x01||(marker>=0xd0&&marker<=0xd7)) continue;
      const size=d.getUint16(i);
      if(size<2||i+size>bytes.length) break;
      const sof=[0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf];
      if(sof.includes(marker)&&size>=7)return [d.getUint16(i+5),d.getUint16(i+3)];
      i+=size;
    }
  }
  throw new Error("Choose a valid JPEG or PNG image.");
}

function dataUrl(blob: Blob) {
  return new Promise<string>((resolve,reject) => {
    const reader=new FileReader();
    reader.onload=()=>typeof reader.result==="string"?resolve(reader.result):reject(new Error("Could not read the image."));
    reader.onerror=()=>reject(new Error("Could not read the image."));
    reader.readAsDataURL(blob);
  });
}

export type NewsFraming = { zoom:number; horizontal:number; vertical:number };
export const FULL_NEWS_FRAMING:NewsFraming={zoom:1,horizontal:50,vertical:50};

export function newsImageFrame(width:number,height:number,framing:NewsFraming){
  const zoom=Math.max(1,Math.min(3,framing.zoom));
  const w=width/zoom,h=height/zoom;
  return {x:(width-w)*Math.max(0,Math.min(100,framing.horizontal))/100,y:(height-h)*Math.max(0,Math.min(100,framing.vertical))/100,w,h};
}

async function jpeg(source: ImageBitmap | HTMLImageElement, maxSide: number, budget: number, framing=FULL_NEWS_FRAMING) {
  const {x,y,w,h}=newsImageFrame(source.width,source.height,framing);
  const canvas=document.createElement("canvas");
  for(const shrink of [1,.8,.65,.5]){
    const scale=Math.min(1,maxSide*shrink/Math.max(w,h));
    canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
    const c=canvas.getContext("2d");
    if(!c) throw new Error("Image preview is not available on this browser.");
    c.fillStyle="#fff";c.fillRect(0,0,canvas.width,canvas.height);
    c.drawImage(source,x,y,w,h,0,0,canvas.width,canvas.height);
    for(const quality of [.88,.78,.66,.55]){
      const b=await new Promise<Blob|null>((resolve)=>canvas.toBlob(resolve,"image/jpeg",quality));
      if(b&&b.size<=budget&&b.type==="image/jpeg")return dataUrl(b);
    }
  }
  throw new Error("This image is too detailed. Try a smaller copy.");
}

export async function prepareNewsImage(file: File): Promise<DraftNewsImage> {
  if(file.size>MAX_INPUT)throw new Error("Choose a JPEG or PNG under 8 MB.");
  const [w,h]=inspectNewsImage(new Uint8Array(await file.arrayBuffer()));
  if(w<64||h<64||w>6000||h>6000||w*h>18_000_000)throw new Error("Choose an image between 64 px and 6,000 px per side, under 18 megapixels.");
  let close=()=>{};
  let source: ImageBitmap | HTMLImageElement;
  try {source=await createImageBitmap(file);close=()=>{(source as ImageBitmap).close();};}
  catch {
    const url=URL.createObjectURL(file);
    close=()=>URL.revokeObjectURL(url);
    try{
      const img=new Image();img.src=url;
      await img.decode();
      source=img;
    }catch{close();throw new Error("Could not open that image. Try another JPEG or PNG.");}
  }
  try {
    const [full,thumbnail]=await Promise.all([jpeg(source,1800,500_000),jpeg(source,520,42_000)]);
    return {full,thumbnail};
  } finally {close();}
}

// The editor changes only the generated Home copy, never the reader artwork.
export async function frameNewsThumbnail(full:string,framing:NewsFraming){
  const img=new Image();
  img.src=full;
  await img.decode();
  return jpeg(img,520,42_000,framing);
}

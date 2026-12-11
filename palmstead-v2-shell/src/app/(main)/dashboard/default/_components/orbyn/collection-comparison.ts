export type Period = { from:string; to:string };
type Bucket = {key:string; amount:number};
const duration = ({from,to}:Period) => Date.parse(to+"T00:00:00Z")-Date.parse(from+"T00:00:00Z");
const year = ({from,to}:Period) => /^\d{4}-01-01$/.test(from) && from.slice(0,4)+"-12-31"===to;

// For full calendar years, Jan is compared to Jan even when one year has 366 days.
export function canOverlayCollections(today:Period,previous:Period,current:Bucket[],prior:Bucket[]) {
  if(!current.length || current.length!==prior.length) return false;
  if (year(today)&&year(previous)&&current.length===12) {
    return current.every((bucket,i)=>{
      const m=String(i+1).padStart(2,"0");
      return bucket.key===today.from.slice(0,4)+"-"+m&&prior[i]?.key===previous.from.slice(0,4)+"-"+m;
    });
  }
  return Number.isFinite(duration(today)) && duration(today)===duration(previous)
    && current.every((bucket,i)=>bucket.key.length===prior[i]?.key.length);
}

type Draft = { name: string; lat: string; lng: string; radius: string };
export type OfficeDraftResult = { ok: true; value: { name:string; lat:number; lng:number; radiusMeters:number } } |
  { ok: false; error:string };
const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
export function validateOfficeDraft(input:Draft): OfficeDraftResult {
  const name=input.name.trim(), latText=input.lat.trim(), lngText=input.lng.trim(), radiusText=input.radius.trim();
  if(name.length<2||name.length>80)return {ok:false,error:"Enter an office name between 2 and 80 characters."};
  if(!decimal.test(latText)||!decimal.test(lngText))return {ok:false,error:"Enter both latitude and longitude, or use your current location."};
  const lat=Number(latText),lng=Number(lngText);
  if(Math.abs(lat)>90||Math.abs(lng)>180||(!lat&&!lng))return {ok:false,error:"Enter a valid office pin. Latitude must be −90 to 90 and longitude −180 to 180."};
  const radiusMeters=Number(radiusText);
  if(!/^\d+$/.test(radiusText)||!Number.isSafeInteger(radiusMeters)||radiusMeters<25||radiusMeters>2000)
    return {ok:false,error:"Enter a whole-number radius between 25 and 2,000 metres."};
  return {ok:true,value:{name,lat,lng,radiusMeters}};
}
export function parseOfficeCoordinates(input:string) {
  const parts=input.trim().split(/\s*,\s*/);
  if(parts.length!==2)return null;
  const parsed=validateOfficeDraft({name:"Office",lat:parts[0],lng:parts[1],radius:"150"});
  return parsed.ok?{lat:parts[0],lng:parts[1]}:null;
}
export function officeLocationError(error: {code?:number}|null) {
  if(error?.code===1)return "Location permission was denied. Allow it in your browser or paste the office pin manually.";
  if(error?.code===2)return "Your device couldn’t find a location. Turn on Location Services or paste the office pin manually.";
  if(error?.code===3)return "Getting your location timed out. Try again near a window or paste the office pin manually.";
  return "Your current location is unavailable. You can still paste coordinates from Google Maps.";
}
export function canUseOfficeFix(accuracy:number,radius:number) {
  return Number.isFinite(accuracy)&&accuracy>=0&&accuracy<=Math.min(radius,100);
}

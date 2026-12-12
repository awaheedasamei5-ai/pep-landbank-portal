"use client";

import { useEffect, useRef, useState } from 'react';
import { MapPin, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { FormItem } from '@/components/form-item';
import type { NewOfficeLocation, OfficeLocation } from '../../../types/domain';
import { canUseOfficeFix, officeLocationError, parseOfficeCoordinates, validateOfficeDraft } from '../lib/officeLocationInput';

const initial={name:"",lat:"",lng:"",radius:"150"};
export function OfficeLocationsCard({ locations, loading, unavailable, retry, onCreate, onUpdate }:{
  locations:OfficeLocation[];loading:boolean;unavailable:boolean;retry:()=>Promise<OfficeLocation[]|null>;
  onCreate:(input:NewOfficeLocation)=>Promise<OfficeLocation>;
  onUpdate:(id:string,patch:Partial<NewOfficeLocation&{isActive:boolean}>)=>Promise<OfficeLocation>;
}) {
  const [draft,setDraft]=useState(initial);
  const [editing,setEditing]=useState<string|null>(null);
  const [pair,setPair]=useState("");
  const [locating,setLocating]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [needsRefresh,setNeedsRefresh]=useState(false);
  const ownsRequest=useRef(false);
  const locateEpoch=useRef(0);
  useEffect(()=>()=>{locateEpoch.current++;},[]);
  const patch=(k:keyof typeof initial,v:string)=>setDraft(prev=>({...prev,[k]:v}));

  function useCurrentLocation(){
    if(!window.isSecureContext||!navigator.geolocation){setError(officeLocationError(null));return;}
    setError("");setNotice("");setLocating(true);
    const token=++locateEpoch.current;
    navigator.geolocation.getCurrentPosition(pos=>{
      if(token!==locateEpoch.current)return;
      setLocating(false);
      if(!canUseOfficeFix(pos.coords.accuracy,Number(draft.radius)||150)){
        setError("This GPS reading is too imprecise to set the office pin. Try again outdoors or paste the exact coordinates.");return;
      }
      const fix=parseOfficeCoordinates(`${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}`);
      if(!fix){setError("Your device returned an invalid location. Paste the office pin manually.");return;}
      setDraft(d=>({...d,...fix}));
      setNotice(`Location entered (about ${Math.round(pos.coords.accuracy)} m accuracy). Confirm you’re standing at the office before saving.`);
    },err=>{
      if(token!==locateEpoch.current)return;
      setLocating(false);setError(officeLocationError(err));
    },{enableHighAccuracy:true,timeout:12000,maximumAge:0});
  }
  async function save(){
    if(ownsRequest.current||locating||loading||unavailable||needsRefresh)return;
    setError("");setNotice("");
    const checked=validateOfficeDraft(draft);
    if(!checked.ok){setError(checked.error);return;}
    ownsRequest.current=true;setBusy(true);
    try{
      const saved=editing?await onUpdate(editing,checked.value):await onCreate(checked.value);
      if(!saved?.id)throw Error("Missing confirmation");
      setDraft(initial);setPair("");setEditing(null);setNotice(`${saved.name} saved.`);
    }catch{
      setNeedsRefresh(true);
      setError("Could not confirm the save. Refresh the location list before trying again.");
    }finally{ownsRequest.current=false;setBusy(false);}
  }
  async function refreshAfterFailure(){
    if(ownsRequest.current)return;
    ownsRequest.current=true;setBusy(true);
    try{
      const current=await retry();
      if(!current)throw Error("Reload failed");
      const checked=validateOfficeDraft(draft);
      const existing=checked.ok?current.find(site=>(!editing||site.id===editing)&&
        site.name===checked.value.name&&site.lat===checked.value.lat&&site.lng===checked.value.lng&&
        site.radiusMeters===checked.value.radiusMeters):null;
      setNeedsRefresh(false);setError("");
      if(existing){
        setNotice(`${existing.name} is already saved.`);
        setDraft(initial);setPair("");setEditing(null);
      } else setNotice("The saved list is up to date. Review it before retrying.");
    }catch{setError("Could not refresh saved locations. Please try refreshing again.");}
    finally{ownsRequest.current=false;setBusy(false);}
  }

  async function toggle(site:OfficeLocation){
    if(ownsRequest.current||needsRefresh)return;
    ownsRequest.current=true;setBusy(true);setError("");setNotice("");
    try{
      const saved=await onUpdate(site.id,{isActive:!site.isActive});
      if(!saved?.id)throw Error("Missing confirmation");
      setNotice(saved.isActive?"Office activated.":"Office deactivated.");
    }catch{setNeedsRefresh(true);setError("Could not confirm the status change. Refresh the list before retrying.");}
    finally{ownsRequest.current=false;setBusy(false);}
  }

  return <Card className="min-w-0">
    <CardHeader>
      <h2 className="text-base font-semibold">Office locations</h2>
      <CardDescription>Set an exact pin and radius. Use your location only while you’re at the office, or paste coordinates from a dropped map pin.</CardDescription>
    </CardHeader>
    <CardContent className="grid min-w-0 gap-4">
      {loading?<p role="status" className="text-sm">Checking saved locations…</p>:unavailable?
        <p role="alert" className="text-sm">Office locations could not load. <button type="button" className="underline" onClick={()=>void retry()}>Retry</button></p>:
        locations.length===0?<p className="rounded-md border p-3 text-sm text-muted-foreground">No office locations are configured yet.</p>:
        <ul className="grid gap-2">{locations.map(site=><li key={site.id} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_auto]">
          <div className="min-w-0"><p className="flex items-center gap-2 break-words text-sm font-medium"><MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true"/>{site.name}</p>
          <p className="text-xs text-muted-foreground">{site.lat.toFixed(5)}, {site.lng.toFixed(5)} · {site.radiusMeters} m radius</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={site.isActive?"default":"outline"}>{site.isActive?"Active":"Inactive"}</Badge>
            <Button type="button" variant="outline" size="sm" disabled={busy||locating} onClick={()=>{
              setEditing(site.id);setDraft({name:site.name,lat:String(site.lat),lng:String(site.lng),radius:String(site.radiusMeters)});setError("");setNotice("");setPair("");
            }}>Edit<span className="sr-only"> {site.name}</span></Button>
            <Button type="button" variant="outline" size="sm" disabled={busy||locating||needsRefresh} onClick={()=>void toggle(site)}>
              {site.isActive?"Deactivate":"Activate"}<span className="sr-only"> {site.name}</span>
            </Button>
          </div>
        </li>)}</ul>}
      {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
      {needsRefresh&&<Button type="button" variant="outline" disabled={busy} onClick={()=>void refreshAfterFailure()}>Refresh saved locations</Button>}
      {notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      <form className="grid min-w-0 gap-3 border-t pt-4 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void save();}}>
        <h3 className="text-sm font-medium sm:col-span-2">{editing?"Edit office":"Add an office"}</h3>
        <FormItem label="Office name" htmlFor="locName"><Input id="locName" value={draft.name} maxLength={80} onChange={e=>patch("name",e.target.value)} /></FormItem>
        <FormItem label="Radius (metres)" htmlFor="locRadius"><Input id="locRadius" inputMode="numeric" value={draft.radius} onChange={e=>patch("radius",e.target.value)} /></FormItem>
        <FormItem label="Latitude" htmlFor="locLat"><Input id="locLat" inputMode="decimal" value={draft.lat} onChange={e=>patch("lat",e.target.value)} /></FormItem>
        <FormItem label="Longitude" htmlFor="locLng"><Input id="locLng" inputMode="decimal" value={draft.lng} onChange={e=>patch("lng",e.target.value)} /></FormItem>
        <div className="grid gap-2 sm:col-span-2">
          <FormItem label="Paste map coordinates (optional)" htmlFor="locPair"><Input id="locPair" placeholder="Latitude, longitude" value={pair} onChange={e=>setPair(e.target.value)} /></FormItem>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={locating||busy||!pair.trim()} onClick={()=>{
              const parsed=parseOfficeCoordinates(pair);
              setNotice("");setError(parsed?"":"Paste a latitude and longitude separated by a comma.");
              if(parsed)setDraft(d=>({...d,...parsed}));
            }}>Use pasted pin</Button>
            <Button type="button" variant="outline" onClick={useCurrentLocation} disabled={locating||busy}><MapPin/>{locating?"Locating…":"Use my location"}</Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" disabled={busy||locating||loading||unavailable||needsRefresh}><Plus/>{busy?"Saving…":editing?"Save office changes":"Add location"}</Button>
          {editing&&<Button type="button" variant="ghost" disabled={busy||locating} onClick={()=>{setEditing(null);setDraft(initial);setError("");setNotice("");setPair("");}}>Cancel edit</Button>}
        </div>
      </form>
    </CardContent>
  </Card>;
}

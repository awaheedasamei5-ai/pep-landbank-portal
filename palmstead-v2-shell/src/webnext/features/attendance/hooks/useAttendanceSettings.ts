"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getDataSource } from "../../../data/source";
import { useSessionStore } from "../../../auth/useSessionStore";
import type { NewOfficeLocation } from "../../../types/domain";

export function useAttendanceSettings() {
  const profile=useSessionStore(s=>s.profile);
  const demo=useSessionStore(s=>s.demoMode);
  const qc=useQueryClient();
  const enabled=profile?.active===true&&profile.role==="manager";
  const locations=useQuery({queryKey:["officeLocations","settings",profile?.key],enabled,retry:false,
    queryFn:()=>getDataSource(demo).officeLocations.list()});
  const policy=useQuery({queryKey:["attendancePolicy"],enabled,retry:false,
    queryFn:()=>getDataSource(demo).attendancePolicy.current()});
  function manager() {
    if(!enabled||!profile?.key)throw Error("Management access is required.");
    return profile;
  }
  const reread=()=>qc.invalidateQueries({queryKey:["officeLocations"]});
  return {
    locations,policy,
    updatePolicy:async(input:{workStartTime:string;workEndTime:string;graceMinutes:number;workDays:number[]})=>{
      const m=manager();await getDataSource(demo).attendancePolicy.update(m.key,m.name,input);
      await qc.invalidateQueries({queryKey:["attendancePolicy"]});
    },
    create:async(input:NewOfficeLocation)=>{
      const m=manager();const saved=await getDataSource(demo).officeLocations.create(m.key,m.name,input);
      await reread();return saved;
    },
    update:async(id:string,patch:Partial<NewOfficeLocation & {isActive:boolean}>)=>{
      manager();const saved=await getDataSource(demo).officeLocations.update(id,patch);
      await reread();return saved;
    },
  };
}

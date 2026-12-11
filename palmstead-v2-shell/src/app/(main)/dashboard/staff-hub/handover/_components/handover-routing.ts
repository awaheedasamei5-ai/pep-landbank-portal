export type HandoverOwner = {id:string; agentKey:string; name:string; department:string|null; active:boolean};
export type HandoverFilter = 'all' | 'active' | 'inactive';

export function pipelineForHandover(agentKey:string) {
  return '/dashboard/pipeline?' + new URLSearchParams({view:'register',agent:agentKey}).toString();
}
export function visibleHandoverOwners(owners:readonly HandoverOwner[], input:string, filter:HandoverFilter) {
  const q=input.trim().toLocaleLowerCase();
  return owners.filter(o =>
    (filter==='all'||o.active===(filter==='active'))
    && (!q || [o.name,o.department??''].some(part=>part.toLocaleLowerCase().includes(q))),
  ).sort((a,b)=>Number(a.active)-Number(b.active)||a.name.localeCompare(b.name)||a.agentKey.localeCompare(b.agentKey));
}

export function archiveForHandover(agentKey: string) {
  return '/dashboard/staff-hub/handover?' + new URLSearchParams({ archived: agentKey }).toString();
}

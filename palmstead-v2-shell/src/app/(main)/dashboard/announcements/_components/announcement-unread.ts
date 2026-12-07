export type AnnouncementWindow = {id:string; publish_at:string; expires_at:string | null};

export function unreadBadgeState(rows: readonly AnnouncementWindow[], readIds: ReadonlySet<string>, now:number) {
  let count=0;
  let nextChange=Infinity;
  for (const row of rows) {
    if(readIds.has(row.id)) continue;
    const publish=Date.parse(row.publish_at);
    const expire=row.expires_at ? Date.parse(row.expires_at) : Infinity;
    if(!Number.isFinite(publish) || !(expire>now) || !(expire>publish)) continue;
    if(publish>now) nextChange=Math.min(nextChange,publish);
    else {
      count++;
      nextChange=Math.min(nextChange,expire);
    }
  }
  return {count,nextChange};
}

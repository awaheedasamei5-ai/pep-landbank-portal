"use client";
import { useRef } from "react";
import { CalendarDays,ChevronDown } from "lucide-react";
import { monthHomeDateScope } from "./reference-period";
import styles from "./vision-home-layout.module.css";

const monthLabel=new Intl.DateTimeFormat("en-GH",{month:"long",year:"numeric",timeZone:"Africa/Accra"});
export function VisionMonthControl({selected,today,onChange}:{selected:string;today:string;onChange:(month:string)=>void}) {
  const ref=useRef<HTMLDetailsElement>(null);
  function choose(value:string){
    if(value&&!monthHomeDateScope(value,today))return;
    onChange(value);
    if(ref.current){ref.current.open=false;ref.current.querySelector("summary")?.focus();}
  }
  return <details ref={ref} className={styles.monthPicker} onKeyDown={e=>{
    if(e.key==="Escape"&&ref.current?.open){e.preventDefault();ref.current.open=false;ref.current.querySelector("summary")?.focus();}
  }}>
    <summary className={styles.periodShortcut}><CalendarDays size={15} aria-hidden="true"/><span>{selected?monthLabel.format(new Date(selected+"-01T00:00:00Z")):"This month"}</span><ChevronDown size={13} aria-hidden="true"/></summary>
    <form key={selected} className={styles.monthFlyout} onSubmit={event=>{event.preventDefault();choose(String(new FormData(event.currentTarget).get("month")??""));}}>
      <label>Reporting month<input type="month" name="month" defaultValue={selected||today.slice(0,7)} max={today.slice(0,7)} required/></label>
      <button type="submit">Apply month</button><button type="button" onClick={()=>choose("")}>Reset to default</button>
      <p>Filters sales, received payments and lead creation trends. Current balances and upcoming visits stay current.</p>
    </form>
  </details>;
}

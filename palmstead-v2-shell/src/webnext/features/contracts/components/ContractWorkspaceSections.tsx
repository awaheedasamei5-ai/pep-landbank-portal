"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

type Section = { id: string; title: string; description: string; content: ReactNode };
export function ContractWorkspaceSections({ sections, initialSection }: { sections: readonly Section[]; initialSection?: string }) {
  const [activeId, setActiveId] = useState(initialSection ?? sections[0]?.id);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const prefix = useId();
  const section = sections.find((candidate) => candidate.id === activeId) ?? sections[0];
  if (!section) return null;
  const index = sections.indexOf(section);
  function open(id: string) {
    setActiveId(id);
    requestAnimationFrame(() => titleRef.current?.focus());
  }
  return <div className="space-y-4">
    <div className="space-y-2 rounded-xl border bg-muted/30 p-3 md:hidden">
      <div className="flex items-center justify-between gap-2 text-xs font-semibold">
        <label htmlFor={prefix + "section-picker"}>Contract step</label>
        <span className="text-muted-foreground">{index + 1} of {sections.length}</span>
      </div>
      <div aria-hidden="true" className="flex gap-1.5">
        {sections.map((entry, i) => <span key={entry.id} className={`h-1 flex-1 rounded-full ${i === index ? "bg-primary" : "bg-muted-foreground/20"}`} />)}
      </div>
      <select id={prefix + "section-picker"} className="min-h-12 w-full rounded-md border bg-background px-3 text-base font-medium" value={section.id}
        aria-controls={prefix + "panel"} onChange={(event) => open(event.target.value)}>
        {sections.map((entry, i) => <option key={entry.id} value={entry.id}>{i + 1}. {entry.title}</option>)}
      </select>
    </div>
    <nav aria-label="Contract sections" className="hidden rounded-lg border bg-muted/20 p-2 md:block">
      <ol className="grid grid-cols-2 gap-1 md:grid-cols-4">
        {sections.map((entry, i) => <li key={entry.id} className="min-w-0">
          <Button type="button" variant={entry.id === section.id ? "default" : "ghost"} className="h-auto min-h-12 w-full justify-start whitespace-normal px-2 text-left" aria-current={entry.id === section.id ? "step" : undefined} aria-controls={prefix + "panel"} onClick={() => open(entry.id)}>
            <span aria-hidden="true">{i + 1}.</span>{entry.title}
          </Button>
        </li>)}
      </ol>
    </nav>
    <section id={prefix + "panel"} aria-labelledby={prefix + "title"} className="min-w-0 space-y-4 rounded-lg border p-3 max-md:[&_input:not([type=checkbox])]:min-h-12 max-md:[&_input:not([type=checkbox])]:text-base max-md:[&_select]:min-h-12 max-md:[&_select]:text-base max-md:[&_[role=combobox]]:min-h-12 max-md:[&_[role=combobox]]:text-base max-md:[&_textarea]:text-base sm:p-5">
      <div className="space-y-1">
        <h2 id={prefix + "title"} tabIndex={-1} ref={titleRef} className="text-base font-semibold scroll-mt-24 outline-offset-4">{section.title}</h2>
        <p className="text-sm text-muted-foreground">{section.description}</p>
      </div>
      {section.content}
      <div className="flex items-stretch justify-between gap-2 border-t pt-3">
        {index > 0 && <Button className="min-h-12" type="button" variant="outline" onClick={() => open(sections[index - 1].id)}><ChevronLeft />Back</Button>}
        {index < sections.length - 1 && <Button className="ml-auto h-auto min-h-12 flex-1 whitespace-normal md:flex-none" type="button" variant="outline" onClick={() => open(sections[index + 1].id)}>Next: {sections[index + 1].title}<ChevronRight /></Button>}
      </div>
    </section>
  </div>;
}

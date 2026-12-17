"use client";

import { useId, useRef, useState, type ReactNode } from "react";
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
    <nav aria-label="Contract sections" className="rounded-lg border bg-muted/20 p-2">
      <ol className="grid grid-cols-2 gap-1 md:grid-cols-4">
        {sections.map((entry, i) => <li key={entry.id} className="min-w-0">
          <Button type="button" variant={entry.id === section.id ? "default" : "ghost"} className="h-auto min-h-12 w-full justify-start whitespace-normal px-2 text-left" aria-current={entry.id === section.id ? "step" : undefined} aria-controls={prefix + "panel"} onClick={() => open(entry.id)}>
            <span aria-hidden="true">{i + 1}.</span>{entry.title}
          </Button>
        </li>)}
      </ol>
    </nav>
    <section id={prefix + "panel"} aria-labelledby={prefix + "title"} className="min-w-0 space-y-4 rounded-lg border p-3 sm:p-5">
      <div className="space-y-1">
        <h2 id={prefix + "title"} tabIndex={-1} ref={titleRef} className="text-base font-semibold outline-offset-4">{section.title}</h2>
        <p className="text-sm text-muted-foreground">{section.description}</p>
      </div>
      {section.content}
      <div className="flex flex-wrap justify-between gap-2 border-t pt-3">
        {index > 0 && <Button className="min-h-12" type="button" variant="outline" onClick={() => open(sections[index - 1].id)}>Back</Button>}
        {index < sections.length - 1 && <Button className="ml-auto min-h-12" type="button" variant="outline" onClick={() => open(sections[index + 1].id)}>Next: {sections[index + 1].title}</Button>}
      </div>
    </section>
  </div>;
}

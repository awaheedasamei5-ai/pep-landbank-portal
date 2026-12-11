export function ReferenceWave() {
  return <svg aria-hidden="true" focusable="false" data-reference-wave viewBox="0 0 150 160" fill="none">
    {Array.from({length:21},(_,line)=><path key={line} d="M12 -13 C112 -16 103 42 70 70 C39 97 53 128 145 161" stroke="currentColor" strokeWidth=".48" transform={`translate(${line*3-22} ${line*1.8-19})`} />)}
  </svg>;
}

"use client";

import { useState } from "react";
import { readReceiptText } from "@/app/(main)/dashboard/finance/_components/receipt-reader";

export default function ReceiptQa() {
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  return <main style={{ padding: 32, maxWidth: 720 }}>
    <h1>Receipt reader preview check</h1>
    <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={async (event) => {
      const file = event.target.files?.[0]; if (!file) return;
      setStatus("Reading");
      try { setText(await readReceiptText(file)); setStatus("Read complete"); }
      catch (error) { setStatus(error instanceof Error ? error.message : "Read failed"); }
    }} />
    <p role="status">{status}</p><pre style={{ whiteSpace: "pre-wrap" }}>{text}</pre>
  </main>;
}


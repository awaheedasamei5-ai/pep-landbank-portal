// Runs on the user's device. No receipt bytes are sent to a document-reading service.
export async function readReceiptText(file: Blob): Promise<string> {
  if (file.size === 0 || file.size > 5 * 1024 * 1024) throw new Error("Choose a receipt of up to 5 MB.");
  const name = file instanceof File ? file.name.toLowerCase() : "";
  const type = file.type || (name.endsWith(".pdf") ? "application/pdf" :
    name.endsWith(".png") ? "image/png" : /\.jpe?g$/.test(name) ? "image/jpeg" : "");
  if (type === "image/png" || type === "image/jpeg") return recognize(file);
  if (type !== "application/pdf") throw new Error("Only PDF, JPEG and PNG receipts can be read.");

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  const document = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const text: string[] = [];
    for (let i = 1; i <= Math.min(document.numPages, 3); i++) {
      const page = await document.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items.map((item) => "str" in item ? item.str : "").join(" ");
      if (pageText.trim().length >= 20) { text.push(pageText); continue; }
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This device cannot read the scanned PDF.");
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not render receipt page.")), "image/png"));
      text.push(await recognize(image));
    }
    return text.join("\n");
  } finally {
    await document.destroy();
  }
}

async function recognize(image: Blob) {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng");
  try {
    const result = await worker.recognize(image);
    return result.data.text;
  } finally {
    await worker.terminate();
  }
}


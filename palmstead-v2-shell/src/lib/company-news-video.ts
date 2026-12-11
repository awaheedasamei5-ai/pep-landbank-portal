export const NEWS_VIDEO_BUCKET = "company-news-video";
export const NEWS_VIDEO_MAX_BYTES = 6_000_000;
export const NEWS_VIDEO_LINK_SECONDS = 300;

export async function verifyNewsVideo(file:File) {
  if(file.size<16||file.size>NEWS_VIDEO_MAX_BYTES)throw new Error("Choose an MP4 up to 6 MB.");
  const head=new Uint8Array(await file.slice(0,32).arrayBuffer());
  if(file.type!=="video/mp4"||String.fromCharCode(...head.slice(4,8))!=="ftyp")throw new Error("Choose a valid MP4 video.");
}

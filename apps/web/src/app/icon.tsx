import { ImageResponse } from "next/og";
import { iconDataUri } from "../lib/icon-svg";

/* PNG icons rendered at build time: /icon/32 (favicon), /icon/192 and /icon/512 (install), /icon/maskable (Android). */

export function generateImageMetadata() {
  return [
    { id: "32", size: { width: 32, height: 32 }, contentType: "image/png" },
    { id: "192", size: { width: 192, height: 192 }, contentType: "image/png" },
    { id: "512", size: { width: 512, height: 512 }, contentType: "image/png" },
    { id: "maskable", size: { width: 512, height: 512 }, contentType: "image/png" },
  ];
}

export default async function Icon({ id }: { id: Promise<string> }) {
  const which = await id;
  const px = which === "32" ? 32 : which === "192" ? 192 : 512;
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={iconDataUri({ maskable: which === "maskable" })} width={px} height={px} alt="" />,
    { width: px, height: px },
  );
}

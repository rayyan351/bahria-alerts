import { ImageResponse } from "next/og";
import { iconDataUri } from "../lib/icon-svg";

/* The iPhone Home Screen icon (iOS rounds the corners itself). */

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element
    <img src={iconDataUri()} width={180} height={180} alt="" />,
    size,
  );
}

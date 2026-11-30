/** The app's bell icon (public/icon.svg), where a picture helps: empty screens, sign-in, setup and the landing hero. */
export function BellMark() {
  // A static SVG from our own origin; next/image would add nothing here.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/icon.svg" alt="" width={96} height={96} style={{ display: "block", width: "100%", height: "auto" }} />;
}

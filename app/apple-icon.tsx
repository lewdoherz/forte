import { ImageResponse } from "next/og";
import { ForteMark } from "@/components/forte-mark";

// Keep the same runtime rendering policy as /icon and the PWA icons.
export const dynamic = "force-dynamic";
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<ForteMark size={180} />, { ...size });
}

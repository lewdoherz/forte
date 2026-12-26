import { ImageResponse } from "next/og";
import { ForteMark } from "@/components/forte-mark";

// Layout revalidation must not rewrite .next/server/app in the non-root image.
export const dynamic = "force-dynamic";
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(<ForteMark size={32} />, { ...size });
}

export type LogoVariant = "light" | "dark";

export const logoTypes = ["image/png", "image/jpeg", "image/webp"];
export const maxLogoBytes = 512 * 1024;

// checkLogoFile says before the upload what Kagi would refuse by type or size; the pixel limits stay Kagi's.
export function checkLogoFile(file: File): "logoType" | "logoTooLarge" | "" {
  if (!logoTypes.includes(file.type)) return "logoType";
  if (file.size > maxLogoBytes) return "logoTooLarge";
  return "";
}

// readLogoFile is the preview of a chosen file as a data URL, which the console's img-src allows.
export function readLogoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(typeof reader.result === "string" ? reader.result : ""));
    reader.addEventListener("error", () => reject(reader.error ?? new Error("the file could not be read")));
    reader.readAsDataURL(file);
  });
}

// buildLogoPath is the logo through the console's proxy; the version in it lets the browser keep it for good.
export function buildLogoPath(variant: LogoVariant, version: string): string {
  return `/api/kagi/v1/branding/logo/${variant}?v=${encodeURIComponent(version)}`;
}

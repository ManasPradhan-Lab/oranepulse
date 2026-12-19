import { describe, expect, it } from "vitest";
import { photoType, photoMime } from "@/lib/photo";

describe("profile photo type check", () => {
  it("accepts PNG, JPEG and WebP by their bytes", () => {
    expect(photoType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.ext).toBe("png");
    expect(photoType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg");
    expect(photoType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))?.ext).toBe("webp");
  });
  it("refuses SVG, HTML and anything else", () => {
    expect(photoType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'>"))).toBeNull();
    expect(photoType(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(photoType(new Uint8Array([]))).toBeNull();
  });
  it("serves by the stored extension", () => {
    expect(photoMime("avatars/u/2026-12/x-photo.png")).toBe("image/png");
    expect(photoMime("avatars/u/2026-12/x-photo.jpg")).toBe("image/jpeg");
  });
});

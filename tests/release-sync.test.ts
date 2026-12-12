import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { validateRelease } from "../scripts/sync-release.mjs";

function fixture() {
  const revision = "a".repeat(40);
  const bytes = Buffer.from("test archive");
  const base = "https://github.com/gthgomez/Babel/releases/";
  const archive = "babel-harness-1.2.3.tgz";
  const release = {
    draft: false, prerelease: false, tag_name: "v1.2.3", published_at: "2026-01-01T00:00:00Z",
    html_url: base + "tag/v1.2.3",
    assets: [archive, "Babel-Desktop-Setup-1.2.3-win-x64.exe", "Babel-Desktop-1.2.3-win-x64.zip",
      "Babel-Desktop-1.2.3-linux-x64.AppImage"].map(name => ({
      state:"uploaded", name, browser_download_url: base + "download/v1.2.3/" + name,
      digest:"sha256:" + createHash("sha256").update(bytes).digest("hex"),
    })),
  };
  const pkg = { name:"babel-harness",version:"1.2.3",dist:{
    integrity:"sha512-" + createHash("sha512").update(bytes).digest("base64"),
    tarball:"https://registry.npmjs.org/babel-harness/-/" + archive,
  }};
  return {release, pkg, check: (resolved = revision) =>
    validateRelease("v1.2.3", revision, resolved, release, pkg, Uint8Array.from(bytes).buffer)};
}

describe("release refresh", () => {
  it("matches all release assets to one GitHub tag and npm archive", () => {
    const {check, pkg} = fixture();
    const assets = check();
    expect(Object.keys(assets)).toHaveLength(4);
    expect(assets["npm-package"].assetUrl).toBe(pkg.dist.tarball);
  });
  it("rejects different source commits and unpublished releases", () => {
    const {release,check} = fixture();
    expect(() => check("b".repeat(40))).toThrow(/commit/);
    release.draft = true;
    expect(() => check()).toThrow(/published/);
  });
  it("rejects missing Linux packages or redirected download links", () => {
    const {release,check} = fixture();
    release.assets[1].browser_download_url += "?redirect";
    expect(() => check()).toThrow(/Setup/);
    release.assets[1].browser_download_url = release.assets[1].browser_download_url.split("?")[0];
    release.assets.pop();
    expect(() => check()).toThrow(/AppImage/);
  });
  it("rejects mismatched GitHub hashes or npm integrity", () => {
    const {release,check} = fixture();
    release.assets[0].digest = "sha256:" + "a".repeat(64);
    expect(() => check()).toThrow(/integrity/);
    const other = fixture();
    other.pkg.dist.integrity = "sha512-fake";
    expect(other.check).toThrow(/integrity/);
  });
});

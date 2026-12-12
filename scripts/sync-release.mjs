// Explicit maintenance command only. Site builds consume reviewed, committed data.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = "https://github.com/gthgomez/Babel";
const registry = "https://registry.npmjs.org/babel-harness";

export function validateRelease(tag, revision, resolved, release, pkg, archive) {
  const bytes = Buffer.from(archive);
  if (!/^v\d+\.\d+\.\d+$/.test(tag) || !/^[a-f0-9]{40}$/.test(revision) || revision !== resolved)
    throw Error("Expected a stable release tag resolving to the reviewed commit");
  if (release.tag_name !== tag || release.draft !== false || release.prerelease !== false ||
      !release.published_at || release.html_url !== repository + "/releases/tag/" + tag)
    throw Error("A published stable GitHub release is required");
  const version = tag.slice(1);
  const tarball = "babel-harness-" + version + ".tgz";
  const names = {
    "npm-package": tarball,
    "desktop-windows-setup": "Babel-Desktop-Setup-" + version + "-win-x64.exe",
    "desktop-windows-portable": "Babel-Desktop-" + version + "-win-x64.zip",
    "desktop-linux-appimage": "Babel-Desktop-" + version + "-linux-x64.AppImage",
  };
  const assets = {};
  for (const [id, name] of Object.entries(names)) {
    const asset = release.assets.find(a => a.name === name);
    const url = repository + "/releases/download/" + tag + "/" + name;
    if (asset?.state !== "uploaded" || asset.browser_download_url !== url ||
        !/^sha256:[0-9a-f]{64}$/.test(asset.digest)) throw Error("Missing or invalid release file " + name);
    assets[id] = { version: tag, revision, assetUrl: url, checksum: asset.digest };
  }
  const url = registry + "/-/" + tarball;
  if (pkg.name !== "babel-harness" || pkg.version !== version || pkg.dist.tarball !== url ||
      pkg.dist.integrity !== "sha512-" + createHash("sha512").update(bytes).digest("base64") ||
      assets["npm-package"].checksum !== "sha256:" + createHash("sha256").update(bytes).digest("hex"))
    throw Error("npm archive must match registry integrity and the GitHub tarball");
  assets["npm-package"].assetUrl = url;
  return assets;
}

async function sync(tag, revision) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag) || !/^[a-f0-9]{40}$/.test(revision))
    throw Error("Usage: node scripts/sync-release.mjs vX.Y.Z <reviewed full commit>");
  const github = path => JSON.parse(execFileSync("gh", ["api", "repos/gthgomez/Babel/" + path], {encoding:"utf8"}));
  const release = github("releases/tags/" + tag);
  const resolved = github("commits/" + tag).sha;
  const get = async url => {
    let response = await fetch(url, {redirect: "error"});
    // A CDN may retain a negative lookup from before publication. Retry the
    // same registry path once, still checking both archive digests below.
    if (response.status === 404)
      response = await fetch(url + "?verify=" + revision, {redirect:"error"});
    if (!response.ok) throw Error(url + " returned " + response.status);
    return response;
  };
  const version = tag.slice(1);
  const pkg = await (await get(registry + "/" + version)).json();
  const bytes = await (await get(registry + "/-/babel-harness-" + version + ".tgz")).arrayBuffer();
  const assets = validateRelease(tag, revision, resolved, release, pkg, bytes);
  const path = "src/data/product-status.json";
  const snapshot = JSON.parse(readFileSync(path, "utf8"));
  const changelog = JSON.parse(readFileSync("src/data/changelog.json", "utf8"));
  const latest = changelog.find(entry => entry.category === "release");
  if (latest.revision !== revision || latest.sourceUrl !== release.html_url ||
      latest.date !== release.published_at.slice(0, 10))
    throw Error("Add a reviewed changelog entry for the published release before syncing");
  const today = new Date().toISOString().slice(0,10);
  const previous = snapshot.sourceRevision;
  const previousVersion = snapshot.distributions.find(d => d.kind === "npm").version.slice(1);
  for (const dist of snapshot.distributions) {
    if (dist.kind === "source") dist.revision = revision;
    else if (assets[dist.id]) Object.assign(dist, assets[dist.id]);
  }
  for (const record of snapshot.evidence) {
    if (record.id === "current-release") record.url = release.html_url;
    else if (record.kind === "source" && record.revision === previous)
      record.url = record.url.replace("/blob/" + previous + "/", "/blob/" + revision + "/");
    else continue;
    record.revision = revision;
    record.observationDate = today;
  }
  const docs = "src/content/docs";
  for (const file of readdirSync(docs,{recursive:true}).filter(f => /\.mdx?$/.test(f))) {
    const full = resolve(docs,file);
    const guide = readFileSync(full, "utf8")
      .replaceAll("babel-harness@" + previousVersion, "babel-harness@" + version)
      .replaceAll("--branch v" + previousVersion + " ", "--branch " + tag + " ")
      .replaceAll("/blob/v" + previousVersion + "/babel-desktop/", "/blob/" + tag + "/babel-desktop/")
      .replaceAll("Babel-Desktop-" + previousVersion + "-", "Babel-Desktop-" + version + "-")
      .replaceAll("Babel-Desktop-Setup-" + previousVersion + "-", "Babel-Desktop-Setup-" + version + "-")
      .replaceAll("sourceRevision: " + previous, "sourceRevision: " + revision)
      .replaceAll('sourceRevision="' + previous + '"', 'sourceRevision="' + revision + '"')
      .replaceAll("reviewedAt: " + snapshot.reviewedAt, "reviewedAt: " + today)
      .replaceAll('reviewedAt="' + snapshot.reviewedAt + '"', 'reviewedAt="' + today + '"');
    writeFileSync(full, guide);
  }
  Object.assign(snapshot, {sourceRevision:revision, reviewedAt:today});
  writeFileSync(path, JSON.stringify(snapshot,null,2) + "\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await sync(...process.argv.slice(2));
}

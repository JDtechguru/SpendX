// SpendX Loader — paste this short script into Scriptable once.
// Replace the two values below with your public GitHub account and repository name.
const GITHUB_USER = "YOUR_GITHUB_USERNAME";
const REPOSITORY = "SpendX";
const BRANCH = "main";

const sourceURL = `https://raw.githubusercontent.com/${GITHUB_USER}/${REPOSITORY}/${BRANCH}/SpendX.js`;
const fm = FileManager.iCloud();
const docs = fm.documentsDirectory();
const target = fm.joinPath(docs, "SpendX.js");

if (GITHUB_USER === "YOUR_GITHUB_USERNAME") {
  throw new Error("Edit GITHUB_USER in SpendX Loader before running it.");
}

const req = new Request(sourceURL);
req.timeoutInterval = 30;
const code = await req.loadString();
if (!code.includes("// SPENDX v5.1 PUBLIC SOURCE") || !code.includes('const SCRIPT_NAME = "SpendX";')) {
  throw new Error("Download did not look like the official SpendX.js source. Check the GitHub user, repo, branch and file name.");
}

if (fm.fileExists(target)) {
  if (!fm.isFileDownloaded(target)) await fm.downloadFileFromiCloud(target);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = fm.joinPath(docs, `SpendX Backup ${stamp}.js`);
  fm.copy(target, backup);
}

fm.writeString(target, code);
const check = fm.readString(target);
if (check !== code) throw new Error("SpendX was downloaded, but the saved file did not verify.");

const alert = new Alert();
alert.title = "SpendX installed";
alert.message = "The latest SpendX.js is in iCloud Drive/Scriptable. Your expenses.txt, rules, inbox and history were not changed.";
alert.addAction("OK");
await alert.presentAlert();
Script.complete();

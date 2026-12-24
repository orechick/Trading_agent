import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform, userInfo } from "node:os";
import { dirname, join } from "node:path";

const NAME = "Financial Hub Connector";
const LABEL = "com.financialhub.connector";
const plistFile = () => join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const canSchedule = () => ["darwin", "win32"].includes(platform());

/** `every` is "day" or "week" (Sunday); both at 20:00. */
export const windowsArgs = (every, node, script) => [
  "/Create", "/F", "/TN", NAME, "/ST", "20:00", "/SC", ...(every === "day" ? ["DAILY"] : ["WEEKLY", "/D", "SUN"]), "/TR", `"${node}" "${script}" --run`,
];
export const macPlist = (every, node, script) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(script)}</string><string>--run</string></array>
<key>StartCalendarInterval</key><dict>${every === "week" ? "<key>Weekday</key><integer>0</integer>" : ""}<key>Hour</key><integer>20</integer><key>Minute</key><integer>0</integer></dict>
</dict></plist>
`;

export function schedule(every, script) {
  const quiet = { stdio: "ignore" };
  if (platform() === "win32") {
    if (every === "off") execFileSync("schtasks", ["/Delete", "/F", "/TN", NAME], quiet);
    else execFileSync("schtasks", windowsArgs(every, process.execPath, script), quiet);
    return;
  }
  const domain = `gui/${userInfo().uid}`;
  try {
    execFileSync("launchctl", ["bootout", `${domain}/${LABEL}`], quiet);
  } catch { /* it was not scheduled */ }
  if (every === "off") return rmSync(plistFile(), { force: true });
  mkdirSync(dirname(plistFile()), { recursive: true });
  writeFileSync(plistFile(), macPlist(every, process.execPath, script));
  execFileSync("launchctl", ["bootstrap", domain, plistFile()], quiet);
}
